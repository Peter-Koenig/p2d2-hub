// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Angaben zur Arbeitseinheit für die Editorseite
import type { Geometry } from "geojson";
import { findeKlasse, type FeatureKlasse } from "@p2d2/core/klassen";
import { ladeMaengel, type QsMangel } from "@p2d2/core/qs";
import { ApiFehler, fehlerAusDb, tab, type Kontext } from "@p2d2/core/sitzungen";

export interface VersionsKopf {
  nr: number;
  basis: number;
  herkunft: "abschluss" | "timeout" | "ruecksetzen";
  publikationsfaehig: boolean;
  erstellt: string;
  geaendert: number;
}

export interface EinheitAngaben {
  klasse: FeatureKlasse;
  einheitId: number;
  bezeichnung: string;
  wpName: string;
  zustand: string;
  anzahl: number;
  /** Von der Kommune veröffentlicht; Voraussetzung für den offenen Modus */
  freigegeben: boolean;
  demodaten: boolean;
  /** EPSG:4326; `null` bei Objekten ohne Gebiet */
  grenze: Geometry | null;
  /** West, Süd, Ost, Nord in EPSG:4326 */
  ausdehnung: [number, number, number, number];
  versionen: VersionsKopf[];
  /** Offene Mängel der letzten Prüfung */
  maengel: QsMangel[];
}

const MAX_VERSIONEN = 50;

export interface EinheitZeile {
  thema: string;
  featureType: string;
  klasse: string;
  einheitId: number;
  bezeichnung: string;
  zustand: string;
  version: number;
  anzahl: number;
}

/** Rechteck in EPSG:4326: West, Süd, Ost, Nord */
export type Ausdehnung = [number, number, number, number];

/**
 * Arbeitseinheit eines Themas, deren Gebiet dem Rechteck entspricht. Namen taugen dafür nicht:
 * Eine Fläche heißt in OSM oft anders („Deutzer Friedhof“) als die Arbeitseinheit („Deutz“).
 * Das Verhältnis zweier Flächen am selben Ort lässt sich auch in Grad bilden.
 */
export async function findeEinheitAnOrt(k: Kontext, wpName: string, thema: string, ausdehnung: Ausdehnung) {
  try {
    const [z] = await k.db.unsafe(
      `SELECT e.feature_type, e.einheit_id
         FROM ${tab(k, "wf_arbeitseinheiten")} e
         JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
         JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv
        CROSS JOIN ST_MakeEnvelope($3::float8, $4::float8, $5::float8, $6::float8, 4326) r
        CROSS JOIN LATERAL (SELECT ST_Area(ST_Intersection(r, ST_Envelope(e.gebiet))) / ST_Area(ST_Union(r, ST_Envelope(e.gebiet))) AS deckung) d
        WHERE normalize(k.wp_name::text) = normalize($1::text) AND c.thema = $2 AND e.gebiet && r AND d.deckung > 0.5
        ORDER BY d.deckung DESC LIMIT 1`,
      [wpName, thema, ...ausdehnung],
    );
    return z ? { thema, featureType: z.feature_type as string, einheitId: z.einheit_id as number } : null;
  } catch (e) {
    throw fehlerAusDb(e);
  }
}

/** Arbeitseinheiten der angegebenen Kommunen für die Übersicht der Verwaltung. */
export async function ladeUebersicht(k: Kontext, wpNamen: readonly string[]): Promise<EinheitZeile[]> {
  try {
    const zeilen = await k.db.unsafe(
      `SELECT c.thema, e.feature_type, c.label, e.einheit_id, e.bezeichnung, e.state, e.head_version_nr, m.n
         FROM ${tab(k, "wf_arbeitseinheiten")} e
         JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
         JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv
         JOIN (SELECT einheit_id, count(*)::int AS n FROM ${tab(k, "wf_einheit_mitglieder")} GROUP BY 1) m USING (einheit_id)
        WHERE normalize(k.wp_name::text) = ANY (SELECT jsonb_array_elements_text($1::text::jsonb))`,
      [JSON.stringify(wpNamen.map((n) => n.normalize("NFC")))],
    );
    return zeilen.map((z) => ({
      thema: z.thema,
      featureType: z.feature_type,
      klasse: z.label,
      einheitId: z.einheit_id,
      bezeichnung: z.bezeichnung,
      zustand: z.state,
      version: z.head_version_nr,
      anzahl: z.n,
    }));
  } catch (e) {
    throw fehlerAusDb(e);
  }
}

/** `null`, wenn es Klasse oder Einheit unter dieser Adresse nicht gibt. */
export async function ladeEinheitAngaben(k: Kontext, thema: string, featureType: string, einheitId: number): Promise<EinheitAngaben | null> {
  const klasse = findeKlasse(featureType);
  if (!klasse || klasse.thema !== thema) return null;
  try {
    const [e] = await k.db.unsafe(
      `SELECT e.bezeichnung, e.state, k.wp_name, m.n, ST_AsGeoJSON(e.gebiet, 9) AS grenze,
              coalesce(f.kommune_frei, false) AS frei, coalesce(f.demodaten, false) AS demo,
              ARRAY[ST_XMin(b.box), ST_YMin(b.box), ST_XMax(b.box), ST_YMax(b.box)] AS ausdehnung
         FROM ${tab(k, "wf_arbeitseinheiten")} e
         JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
         LEFT JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} f ON f.kommune_id = e.kommune_id AND f.feature_type = e.feature_type
        CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM ${tab(k, "wf_einheit_mitglieder")} WHERE einheit_id = e.einheit_id) m
        CROSS JOIN LATERAL (
          SELECT coalesce(e.gebiet::box2d, (SELECT ST_Extent(x.geom) FROM ${tab(k, `p2d2_${klasse.name}`)} x
                   JOIN ${tab(k, "wf_einheit_mitglieder")} y ON y.feature_id = x.p2d2_uuid WHERE y.einheit_id = e.einheit_id)) AS box) b
        WHERE e.feature_type = $1 AND e.einheit_id = $2`,
      [featureType, einheitId],
    );
    if (!e || e.ausdehnung.includes(null)) return null;
    const versionen = await k.db.unsafe(
      `SELECT version_nr, basis_version_nr, herkunft, publikationsfaehig, created_at, anzahl_geaendert
         FROM ${tab(k, "wf_versionen")} WHERE feature_type = $1 AND einheit_id = $2 ORDER BY version_nr DESC LIMIT ${MAX_VERSIONEN}`,
      [featureType, einheitId],
    );
    return {
      klasse,
      einheitId,
      bezeichnung: e.bezeichnung,
      wpName: e.wp_name,
      zustand: e.state,
      anzahl: e.n,
      freigegeben: e.frei,
      demodaten: e.demo,
      grenze: e.grenze && JSON.parse(e.grenze),
      ausdehnung: e.ausdehnung,
      versionen: versionen.map((v) => ({
        nr: v.version_nr,
        basis: v.basis_version_nr,
        herkunft: v.herkunft,
        publikationsfaehig: v.publikationsfaehig,
        erstellt: new Date(v.created_at).toISOString(),
        geaendert: v.anzahl_geaendert,
      })),
      maengel: await ladeMaengel(k, featureType, einheitId),
    };
  } catch (e) {
    throw e instanceof ApiFehler ? e : fehlerAusDb(e);
  }
}
