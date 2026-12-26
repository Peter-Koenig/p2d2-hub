// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Angaben zur Arbeitseinheit für die Editorseite
import type { Geometry } from "geojson";
import { findeKlasse, type FeatureKlasse } from "@p2d2/core/klassen";
import { parseGebiet, type Gebiet } from "@p2d2/core/navigation";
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
  /** Der Zustand lässt eine neue Bearbeitung zu, oder es läuft schon eine. */
  bearbeitbar: boolean;
  anzahl: number;
  /** Von der Kommune veröffentlicht; Voraussetzung für den offenen Modus */
  freigegeben: boolean;
  /** EPSG:4326; `null` bei Objekten ohne Gebiet */
  grenze: Geometry | null;
  /** West, Süd, Ost, Nord in EPSG:4326 */
  ausdehnung: [number, number, number, number];
  versionen: VersionsKopf[];
  /** Offene Mängel der letzten Prüfung */
  maengel: QsMangel[];
}

const MAX_VERSIONEN = 50;

export interface KategorieZeile {
  wpName: string;
  thema: string;
  /** Bezeichnung der Objekte in der Mehrzahl */
  mehrzahl: string;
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

/** Kategorien der angegebenen Kommunen mit der Anzahl ihrer Objekte. */
export async function ladeKategorien(k: Kontext, wpNamen: readonly string[]): Promise<KategorieZeile[]> {
  try {
    const zeilen = await k.db.unsafe(
      `SELECT k.wp_name, c.thema, c.label_mehrzahl, count(*)::int AS n
         FROM ${tab(k, "wf_einheit_mitglieder")} m
         JOIN ${tab(k, "wf_arbeitseinheiten")} e USING (einheit_id)
         JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
         JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv
        WHERE normalize(k.wp_name::text) = ANY (SELECT jsonb_array_elements_text($1::text::jsonb))
        GROUP BY 1, 2, 3 ORDER BY 3`,
      [JSON.stringify(wpNamen.map((n) => n.normalize("NFC")))],
    );
    return zeilen.map((z) => ({ wpName: z.wp_name, thema: z.thema, mehrzahl: z.label_mehrzahl, anzahl: z.n }));
  } catch (e) {
    throw fehlerAusDb(e);
  }
}

export interface GebietZeile {
  gebiet: Gebiet;
  /** EPSG:4326 */
  geometrie: Geometry;
}

/** Ein veröffentlichtes Gebiet eines Themas mit seinen Teilgebieten; `null`, wenn es das Gebiet nicht gibt. */
export async function ladeGebiete(k: Kontext, thema: string, gebietId: number) {
  try {
    const zeilen = await k.db.unsafe(
      `SELECT thema, gebiet_id, eltern_id, ebene, bezeichnung, ist_kommune, anzahl, klassen, wp_name, ST_AsGeoJSON(geom, 9) AS geom,
              ARRAY[ST_XMin(geom), ST_YMin(geom), ST_XMax(geom), ST_YMax(geom)] AS ausdehnung
         FROM ${tab(k, "v_gebiete")} WHERE thema = $1 AND (gebiet_id = $2 OR eltern_id = $2)`,
      [thema, gebietId],
    );
    const eigene = zeilen.find((z) => z.gebiet_id === gebietId);
    if (!eigene) return null;
    return {
      wpName: eigene.wp_name as string,
      ausdehnung: eigene.ausdehnung as Ausdehnung,
      zeilen: zeilen.map((z): GebietZeile => ({ gebiet: parseGebiet(z), geometrie: JSON.parse(z.geom) })),
    };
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
              e.state = 'in_bearbeitung' OR EXISTS (SELECT 1 FROM ${tab(k, "wf_uebergaenge")} WHERE von = e.state AND nach = 'in_bearbeitung') AS bearbeitbar,
              coalesce(f.kommune_frei, false) AS frei,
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
      bearbeitbar: e.bearbeitbar,
      anzahl: e.n,
      freigegeben: e.frei,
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
