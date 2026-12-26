// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — OSM-Export: Abgleich mit OSM, JOSM-Datei, Bestätigung.
//
// Freigaben, Zustände und das Löschen nach der Bestätigung liegen in der
// Datenbank (Migration 015). Hier wird aus OSM nur gelesen.
import type { FeatureKlasse } from "../klassen";
import { klassenObjekte } from "../klassen/types";
import { ApiFehler } from "../sitzungen/fehler";
import { abfrage, ladeEinheit, tab, type Kontext } from "../sitzungen/sitzung";
import { quoteIdent } from "../workflow/utils";
import { JosmDatei, MAX_ELEMENTE, vonHand, type JosmObjekt } from "./josm";
import { leseOsmChange, leseOverpass, overpassAbfrage, type OsmBestand, type OsmObjekt } from "./osm";
import type { ExportAbgleich, ExportEinheit, ExportErgebnis, ExportHinweis, OffenerExport } from "./typen";

export * from "./typen";

/** Lesender Zugang zu OSM; `hole` ist austauschbar für Tests. */
export interface OsmZugang {
  overpass: string;
  api: string;
  hole?: typeof fetch;
}

const fn = (k: Kontext, name: string) => `${quoteIdent(k.schema)}.${name}`;
const iso = (d: Date | string) => new Date(d).toISOString();

/** Bricht ab, bevor ein Proxy davor die Verbindung schließt (üblich sind 60 s); sonst entstünde ein Export, dessen Datei niemand bekommt. */
async function lies(url: string, osm: OsmZugang, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await (osm.hole ?? fetch)(url, { ...init, headers: { "User-Agent": "p2d2-export", ...init.headers }, signal: AbortSignal.timeout(45_000) });
  } catch (e) {
    throw new ApiFehler(502, "OSM_NICHT_ERREICHBAR", "OpenStreetMap ist gerade nicht erreichbar. Bitte später erneut versuchen.", {}, e);
  }
  if (r.status === 404 || r.status === 410) throw new ApiFehler(404, "CHANGESET_UNBEKANNT", "Dieses Changeset gibt es in OpenStreetMap nicht.");
  if (!r.ok) throw new ApiFehler(502, "OSM_NICHT_ERREICHBAR", "OpenStreetMap antwortet gerade nicht wie erwartet. Bitte später erneut versuchen.", {}, `HTTP ${r.status}`);
  return r;
}

const unlesbar = (e: unknown) => new ApiFehler(502, "OSM_NICHT_ERREICHBAR", "Die Antwort von OpenStreetMap ist unvollständig. Bitte später erneut versuchen.", {}, e);

// ------------------------------------------------------------------ Übersicht

export async function ladeExportEinheiten(k: Kontext, filter: { kommune?: string | null; klasse?: string | null } = {}): Promise<ExportEinheit[]> {
  const zeilen = await abfrage(
    k,
    `SELECT e.feature_type, c.label, e.einheit_id, e.bezeichnung, k.wp_name, e.freigegeben_version_nr, m.anzahl, m.gesperrt,
            coalesce(v.osm_frei, false) AS osm_frei, coalesce(v.demodaten, false) AS demodaten, x.export_id, x.erzeugt_am, x.anzahl AS im_export, b.changesets
       FROM ${tab(k, "wf_arbeitseinheiten")} e
       JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv AND c.osm IS NOT NULL
       JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
       LEFT JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} v ON v.kommune_id = e.kommune_id AND v.feature_type = e.feature_type AND v.kommune_frei
      CROSS JOIN LATERAL (SELECT count(*)::int AS anzahl, count(s.feature_id)::int AS gesperrt
                            FROM ${tab(k, "wf_einheit_mitglieder")} g
                            LEFT JOIN ${tab(k, "wf_sperrvermerke")} s ON s.feature_type = g.feature_type AND s.feature_id = g.feature_id AND s.attribute IS NULL
                           WHERE g.feature_type = e.feature_type AND g.einheit_id = e.einheit_id) m
       LEFT JOIN LATERAL (SELECT o.export_id, o.erzeugt_am, (SELECT count(*)::int FROM ${tab(k, "wf_osm_export_objekte")} z WHERE z.export_id = o.export_id) AS anzahl
                            FROM ${tab(k, "wf_osm_exporte")} o
                           WHERE o.feature_type = e.feature_type AND o.einheit_id = e.einheit_id AND o.status = 'datei_erzeugt') x ON true
      CROSS JOIN LATERAL (SELECT coalesce(json_agg(o.changeset ORDER BY o.export_id), '[]') AS changesets FROM ${tab(k, "wf_osm_exporte")} o
                           WHERE o.feature_type = e.feature_type AND o.einheit_id = e.einheit_id AND o.version_nr = e.freigegeben_version_nr AND o.changeset IS NOT NULL) b
      WHERE e.state = 'exportbereit' AND ($1::text IS NULL OR normalize(k.wp_name::text) = normalize($1::text)) AND ($2::text IS NULL OR e.feature_type = $2::text)
      ORDER BY x.export_id NULLS LAST, osm_frei DESC, k.wp_name, c.label, e.bezeichnung LIMIT 500`,
    [filter.kommune ?? null, filter.klasse ?? null],
  );
  return zeilen.map((z) => ({
    featureType: z.feature_type,
    klasse: z.label,
    einheitId: z.einheit_id,
    bezeichnung: z.bezeichnung,
    kommune: z.wp_name,
    versionNr: z.freigegeben_version_nr,
    anzahl: z.anzahl,
    gesperrt: z.gesperrt,
    osmFrei: z.osm_frei,
    demodaten: z.demodaten,
    offen: z.export_id === null ? null : { exportId: Number(z.export_id), erzeugt: iso(z.erzeugt_am), anzahl: z.im_export },
    changesets: z.changesets,
  }));
}

// ------------------------------------------------------------- Datei erzeugen

interface Mitglied {
  id: string;
  titel: string | null;
  geometrie: JosmObjekt["geometrie"];
  tags: Record<string, string>;
  osmTyp: string | null;
  osmId: number | null;
  /** Liegt mit anderen Objekten der Version am selben Platz, ist also noch nicht verortet */
  imStapel: boolean;
}

type Vergleichsobjekt = Pick<Mitglied, "id" | "geometrie" | "osmTyp" | "osmId">;

/** In den Fachdaten sind Nummern mit Nullen aufgefüllt (`002A`), in OSM nicht (`2A`). */
const ohneFuehrendeNullen = (ref: string) => ref.replace(/(^|-)0+(?=\d)/g, "$1");

/** Klassentags und die vereinbarten Attribute; mehrere Attribute mit demselben Tag werden verbunden, z. B. Vor- und Nachname. */
export function osmTags(klasse: FeatureKlasse, vereinbart: readonly string[], werte: Record<string, string | null>): Record<string, string> {
  const teile = new Map<string, string[]>();
  for (const a of klasse.attribute) {
    const wert = werte[a.name]?.trim();
    if (a.klasse !== "osm" || !a.osmTag || !vereinbart.includes(a.name) || !wert) continue;
    teile.set(a.osmTag, [...(teile.get(a.osmTag) ?? []), a.osmTag === "ref" ? ohneFuehrendeNullen(wert) : wert]);
  }
  return { ...Object.fromEntries([...teile].map(([tag, w]) => [tag, w.join(" ")])), ...klasse.osm!.tags };
}

/** Objekte der Version, die noch in p2d2 liegen und keinen Sperrvermerk haben; gesperrte Attribute sind leer. */
async function ladeMitglieder(k: Kontext, klasse: FeatureKlasse, einheitId: number, versionNr: number, vereinbart: readonly string[]): Promise<Mitglied[]> {
  const o = klassenObjekte(klasse);
  const attribute = klasse.attribute.filter((a) => a.klasse === "osm");
  const zeilen = await abfrage(
    k,
    `SELECT v.${o.fkSpalte}::text AS id, v.${klasse.titel}::text AS titel, v.osm_type, v.osm_id, ST_AsGeoJSON(v.geom, 7) AS geometrie, v.n > 1 AS im_stapel,
            json_build_object(${attribute.map((a) => `'${a.name}', CASE WHEN '${a.name}' = ANY (s.attribute) THEN NULL ELSE v.${a.name}::text END`).join(", ")}) AS werte
       FROM (SELECT x.*, count(*) OVER (PARTITION BY ST_SnapToGrid(ST_Centroid(ST_Envelope(x.geom)), 1e-7)) AS n
               FROM ${tab(k, o.versionen)} x WHERE x.einheit_id = $1 AND x.version_nr = $2) v
       JOIN ${tab(k, o.tabelle)} f ON f.p2d2_uuid = v.${o.fkSpalte}
       LEFT JOIN ${tab(k, "wf_sperrvermerke")} s ON s.feature_type = $3 AND s.feature_id = f.p2d2_uuid
      WHERE s.feature_id IS NULL OR s.attribute IS NOT NULL
      ORDER BY v.${klasse.titel}, v.${o.fkSpalte}`,
    [einheitId, versionNr, klasse.featureType],
  );
  return zeilen.map((z) => ({
    id: z.id,
    titel: z.werte[klasse.titel] ?? null,
    geometrie: JSON.parse(z.geometrie),
    tags: osmTags(klasse, vereinbart, z.werte),
    osmTyp: z.osm_type,
    osmId: z.osm_id === null ? null : Number(z.osm_id),
    imStapel: z.im_stapel,
  }));
}

const nummer = (z: { osm_type: string; osm_id: number | string }) => `${z.osm_type}/${z.osm_id}`;

/** OSM-Objekte, die aus einem früheren Export stammen und damit schon zu einem anderen Objekt gehören */
async function frueherExportiert(k: Kontext, featureType: string, nummern: string[]): Promise<Set<string>> {
  const zeilen = await abfrage(
    k,
    `SELECT DISTINCT o.osm_type, o.osm_id FROM jsonb_array_elements_text($2::text::jsonb) n
       JOIN ${tab(k, "wf_osm_export_objekte")} o ON o.osm_type = split_part(n, '/', 1) AND o.osm_id = split_part(n, '/', 2)::bigint AND o.status IN ('uebernommen', 'identisch')
       JOIN ${tab(k, "wf_osm_exporte")} x ON x.export_id = o.export_id AND x.status = 'bestaetigt' AND x.feature_type = $1`,
    [featureType, JSON.stringify(nummern)],
  );
  return new Set(zeilen.map(nummer));
}

/**
 * Alle übrigen Objekte im Rechteck, auch gesperrte, gestapelte und solche anderer Einheiten.
 * Sie nehmen am Vergleich teil, damit kein Objekt das OSM-Objekt seines Nachbarn bekommt.
 */
async function ladeNachbarn(k: Kontext, klasse: FeatureKlasse, ohne: string[], [west, sued, ost, nord]: readonly number[]): Promise<Vergleichsobjekt[]> {
  const o = klassenObjekte(klasse);
  const zeilen = await abfrage(
    k,
    `SELECT DISTINCT ON (ST_SnapToGrid(ST_Centroid(ST_Envelope(g.geom)), 1e-7)) f.p2d2_uuid::text AS id, ST_AsGeoJSON(g.geom, 7) AS geometrie,
            coalesce(v.osm_type, f.osm_type) AS osm_type, coalesce(v.osm_id, f.osm_id) AS osm_id
       FROM ${tab(k, o.tabelle)} f
       LEFT JOIN ${tab(k, "wf_einheit_mitglieder")} m ON m.feature_type = $1 AND m.feature_id = f.p2d2_uuid
       LEFT JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.feature_type = m.feature_type AND e.einheit_id = m.einheit_id
       LEFT JOIN ${tab(k, o.versionen)} v ON v.${o.fkSpalte} = f.p2d2_uuid AND v.einheit_id = e.einheit_id AND v.version_nr = e.head_version_nr
      CROSS JOIN LATERAL (SELECT coalesce(v.geom, f.geom) AS geom) g
      WHERE g.geom && ST_MakeEnvelope($2, $3, $4, $5, 4326) AND f.p2d2_uuid NOT IN (SELECT unnest($6::text::uuid[]))`,
    [klasse.featureType, west, sued, ost, nord, `{${ohne.join(",")}}`],
  );
  return zeilen.map((z) => ({ id: z.id, geometrie: JSON.parse(z.geometrie), osmTyp: z.osm_type, osmId: z.osm_id === null ? null : Number(z.osm_id) }));
}

interface Paar {
  id: string;
  nr: number;
  /** Übereinstimmung, 1 ist gleich; `null`: nur in der Nähe */
  guete: number | null;
  /** Kein Stützpunkt weicht mehr als 0,2 m ab */
  gleich: boolean;
}

/**
 * Vergleicht Mitglieder mit OSM-Objekten in der Nähe. Dasselbe Objekt sind Flächen,
 * die sich zu 80 % decken und höchstens 1 m abweichen, und Punkte bis 1 m Abstand.
 */
async function vergleiche(k: Kontext, mitglieder: Vergleichsobjekt[], objekte: OsmObjekt[]): Promise<Paar[]> {
  const mitGeometrie = objekte.flatMap((o, nr) => (o.geometrie ? [{ nr, g: o.geometrie }] : []));
  if (mitGeometrie.length === 0 || mitglieder.length === 0) return [];
  const zeilen = await abfrage(
    k,
    // Aus Linien wird die umschlossene Fläche, notfalls ihr Rechteck: So fallen auch Relationen auf.
    // Den Umkreis brauchen nur Punkte. Puffer sind teuer und werden erst gerechnet, wenn sich zwei Flächen ausreichend decken.
    `WITH o AS MATERIALIZED (SELECT (x->>'nr')::int AS nr, ST_Dimension(g) AS dim, g FROM jsonb_array_elements($1::text::jsonb) x CROSS JOIN LATERAL ST_SetSRID(ST_GeomFromGeoJSON(x->>'g'), 4326) r
                               CROSS JOIN LATERAL (SELECT CASE WHEN ST_Dimension(r) = 1 THEN coalesce(ST_BuildArea(r), ST_Envelope(r)) ELSE ST_CollectionExtract(ST_MakeValid(r), ST_Dimension(r) + 1) END AS g) y),
          f AS MATERIALIZED (SELECT x->>'id' AS id, ST_Dimension(r) AS dim, ST_CollectionExtract(ST_MakeValid(r), ST_Dimension(r) + 1) AS g FROM jsonb_array_elements($2::text::jsonb) x CROSS JOIN LATERAL ST_SetSRID(ST_GeomFromGeoJSON(x->>'g'), 4326) r),
          punkte AS MATERIALIZED (
            SELECT f.id, o.nr, o.dim, ST_Distance(f.g::geography, o.g::geography) AS m
              FROM f JOIN o ON o.g && ST_Expand(f.g, 0.0001 / greatest(cos(radians(ST_YMax(f.g))), 0.01), 0.0001) WHERE f.dim = 0),
          flaechen AS MATERIALIZED (
            SELECT f.id, o.nr, f.g AS f, o.g AS o,
                   CASE WHEN o.dim = 2 THEN ST_Area(ST_Intersection(f.g, o.g)::geography) / ST_Area(ST_Union(f.g, o.g)::geography) ELSE 0 END AS deckung
              FROM f JOIN o ON o.g && f.g WHERE f.dim = 2 AND ST_Relate(f.g, o.g, 'T********'))
     SELECT id, nr, CASE WHEN dim = 0 AND m <= 1 THEN 1 - m / 2 END AS guete, dim = 0 AND m <= 0.2 AS gleich FROM punkte WHERE m <= 10
     UNION ALL
     SELECT id, nr,
            CASE WHEN deckung >= 0.8 THEN CASE WHEN ST_Covers(ST_Buffer(o::geography, 1)::geometry, f) AND ST_Covers(ST_Buffer(f::geography, 1)::geometry, o) THEN deckung END END,
            CASE WHEN deckung >= 0.8 THEN ST_Covers(ST_Buffer(o::geography, 0.2)::geometry, f) AND ST_Covers(ST_Buffer(f::geography, 0.2)::geometry, o) ELSE false END
       FROM flaechen`,
    [JSON.stringify(mitGeometrie), JSON.stringify(mitglieder.map((m) => ({ id: m.id, g: m.geometrie })))],
  );
  return zeilen.map((z) => ({ id: z.id, nr: z.nr, guete: z.guete === null ? null : Number(z.guete), gleich: z.gleich }));
}

/** Eins-zu-eins-Zuordnung: erst über die bekannte OSM-Nummer, dann die beste Übereinstimmung zuerst. Objekte in `belegt` sind schon vergeben. */
export function ordneZu(mitglieder: Pick<Mitglied, "id" | "osmTyp" | "osmId">[], objekte: OsmObjekt[], paare: Paar[], belegt: ReadonlySet<string> = new Set()): Map<string, { nr: number; gleich: boolean }> {
  const treffer = new Map<string, { nr: number; gleich: boolean }>();
  const vergeben = new Set(objekte.flatMap((o, nr) => (belegt.has(nenne(o)) ? [nr] : [])));
  const nimm = (id: string, nr: number, gleich: boolean) => {
    if (treffer.has(id) || vergeben.has(nr)) return;
    treffer.set(id, { nr, gleich });
    vergeben.add(nr);
  };
  const nummern = new Map(objekte.map((o, nr) => [nenne(o), nr]));
  for (const m of mitglieder) {
    const nr = m.osmId === null ? undefined : nummern.get(`${m.osmTyp}/${m.osmId}`);
    if (nr !== undefined) nimm(m.id, nr, paare.some((p) => p.id === m.id && p.nr === nr && p.gleich));
  }
  for (const p of paare.filter((p) => p.guete !== null).sort((a, b) => b.guete! - a.guete! || a.id.localeCompare(b.id) || a.nr - b.nr)) nimm(p.id, p.nr, p.gleich);
  return treffer;
}

const nenne = (o: OsmObjekt) => `${o.typ}/${o.id}`;

export async function erzeugeExport(
  k: Kontext,
  osm: OsmZugang,
  akteur: string,
  featureType: string,
  einheitId: number,
  body: unknown,
  maxElemente = MAX_ELEMENTE,
): Promise<ExportErgebnis> {
  const { klasse } = await ladeEinheit(k, featureType, einheitId, "geschuetzt");
  const versionNr = (body as { versionNr?: unknown } | null)?.versionNr;
  if (!Number.isSafeInteger(versionNr) || (versionNr as number) <= 0) throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "versionNr ist erforderlich.");
  const [e] = await abfrage(
    k,
    `SELECT CASE WHEN e.quelle_container_id IS NOT NULL THEN e.bezeichnung END AS gebiet, e.state, e.freigegeben_version_nr, k.name AS kommune_name, v.osm_attribute, v.osm_beleg, clock_timestamp()::text AS gelesen, coalesce(v.kommune_frei AND v.osm_frei, false) AS frei,
            EXISTS (SELECT 1 FROM ${tab(k, "wf_osm_exporte")} x WHERE x.feature_type = e.feature_type AND x.einheit_id = e.einheit_id AND x.status = 'datei_erzeugt') AS offen
       FROM ${tab(k, "wf_arbeitseinheiten")} e JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
       LEFT JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} v ON v.kommune_id = e.kommune_id AND v.feature_type = e.feature_type
      WHERE e.feature_type = $1 AND e.einheit_id = $2`,
    [featureType, einheitId],
  );
  // Dasselbe prüft die Datenbank beim Anlegen; hier vorab, damit OSM nicht unnötig abgefragt wird
  if (!e.frei || !klasse.osm) throw new ApiFehler(409, "FREIGABE_FEHLT", "Für den Export fehlt die Freigabe der Kommune oder der OSM-Gruppe.");
  if (e.offen) throw new ApiFehler(409, "EXPORT_OFFEN", "Für diese Arbeitseinheit ist schon ein Export offen.");
  if (e.state !== "exportbereit" || e.freigegeben_version_nr !== versionNr) throw new ApiFehler(409, "ZUSTAND_UNZULAESSIG", "Diese Version ist nicht exportbereit. Bitte die Ansicht neu laden.");

  const alle = await ladeMitglieder(k, klasse, einheitId, versionNr as number, e.osm_attribute);
  const mitglieder = alle.filter((m) => !m.imStapel);
  if (mitglieder.length === 0) {
    throw new ApiFehler(422, "NICHTS_ZU_EXPORTIEREN", alle.length === 0 ? "Es gibt keine Objekte für den Export." : "Alle Objekte liegen noch im Stapel, also ohne genaue Lage.");
  }
  const rechteck = umgebung(mitglieder);
  const bestand = await holeBestand(osm, klasse, rechteck);
  const nachbarn = bestand.objekte.length > 0 ? await ladeNachbarn(k, klasse, mitglieder.map((m) => m.id), rechteck) : [];
  const paare = await vergleiche(k, [...mitglieder, ...nachbarn], bestand.objekte);
  const belegt = await frueherExportiert(k, featureType, bestand.objekte.map(nenne));
  const treffer = ordneZu([...mitglieder, ...nachbarn], bestand.objekte, paare, belegt);
  const paareVon = new Map<string, Paar[]>();
  for (const p of paare) paareVon.set(p.id, [...(paareVon.get(p.id) ?? []), p]);

  const datei = new JosmDatei(bestand.geteilt);
  const hinweise: ExportHinweis[] = [];
  const objekte: { feature: string; status: "in_datei" | "identisch"; osm_type?: string; osm_id?: number; osm_version?: number }[] = [];
  let neu = 0;
  let geaendert = 0;
  let identisch = 0;
  let spaeter = 0;
  for (const m of mitglieder) {
    const t = treffer.get(m.id);
    const vorhanden = t ? bestand.objekte[t.nr] : null;
    const hinweis = (text: string) => hinweise.push({ feature: m.id, titel: m.titel, text });
    const kennung = vorhanden && { osm_type: vorhanden.typ, osm_id: vorhanden.id, osm_version: vorhanden.version };
    if (vorhanden && t!.gleich && Object.entries(m.tags).every(([tag, wert]) => vorhanden.tags[tag] === wert)) {
      objekte.push({ feature: m.id, status: "identisch", ...kennung });
      identisch++;
      continue;
    }
    const eintrag: JosmObjekt = { geometrie: m.geometrie, tags: m.tags, osm: vorhanden, geometrieAendern: vorhanden !== null && !t!.gleich };
    const frueher = !vorhanden && paareVon.get(m.id)?.find((p) => p.guete !== null && belegt.has(nenne(bestand.objekte[p.nr])));
    const grund = frueher ? `An dieser Stelle steht ${nenne(bestand.objekte[frueher.nr])} aus einem früheren Export.` : vonHand(eintrag, bestand.geteilt);
    if (grund) {
      hinweis(`Nicht in der Datei: ${grund}${vorhanden ? ` (${nenne(vorhanden)})` : ""}`);
      continue;
    }
    if (!datei.fuegeHinzu(eintrag, maxElemente)) {
      spaeter++;
      continue;
    }
    objekte.push({ feature: m.id, status: "in_datei", ...kennung });
    if (vorhanden) {
      geaendert++;
      const ersetzt = Object.entries(m.tags).filter(([tag, wert]) => vorhanden.tags[tag] !== undefined && vorhanden.tags[tag] !== wert);
      hinweis(
        `Ändert ${nenne(vorhanden)}: ${[...(eintrag.geometrieAendern ? ["Lage"] : []), ...ersetzt.map(([tag, wert]) => `${tag} „${vorhanden.tags[tag]}“ → „${wert}“`)].join(", ") || "ergänzt Tags"}`,
      );
    } else {
      neu++;
      const nah = (paareVon.get(m.id) ?? []).map((p) => nenne(bestand.objekte[p.nr]));
      if (nah.length > 0) hinweis(`Neu, liegt aber an ${nah.join(", ")}. Bitte in JOSM prüfen, ob es dasselbe Objekt ist.`);
    }
  }
  if (objekte.length === 0) throw new ApiFehler(422, "NICHTS_ZU_EXPORTIEREN", "Kein Objekt lässt sich automatisch übertragen.", { hinweise });
  if (datei.frei > 0) hinweise.push({ feature: "", titel: null, text: `${datei.frei} bisherige Stützpunkte gehören zu keinem Umriss mehr. p2d2 löscht nichts; bitte in JOSM entfernen, falls sie niemand sonst benutzt.` });

  const getroffen = new Set([...treffer.values()].map((t) => t.nr));
  const [{ id }] = await abfrage(k, `SELECT ${fn(k, "wf_export_anlegen")}($1, $2, $3, $4, $5::timestamptz, $6::text::jsonb, $7::text::timestamptz) AS id`, [
    featureType,
    einheitId,
    versionNr,
    akteur,
    bestand.stand,
    JSON.stringify(objekte),
    e.gelesen,
  ]);
  return {
    exportId: Number(id),
    dateiname: `p2d2-${featureType}-${einheitId}-v${versionNr}-export${id}.osm`,
    datei: datei.alsText(),
    neu,
    geaendert,
    identisch,
    spaeter,
    imStapel: alle.length - mitglieder.length,
    hinweise,
    nurInOsm: bestand.objekte.map(nenne).filter((o, nr) => !getroffen.has(nr) && !belegt.has(o)),
    changesetTags: changesetTags(klasse, e),
    osmStand: bestand.stand,
  };
}

function changesetTags(klasse: FeatureKlasse, e: { gebiet: string | null; kommune_name: string; osm_beleg: string | null }): Record<string, string> {
  const beleg = /https:\/\/[^\s"<>]+/.exec(e.osm_beleg ?? "")?.[0];
  return { comment: `${klasse.labelMehrzahl}: ${e.gebiet ? `${e.gebiet}, ` : ""}${e.kommune_name}`, source: `${e.kommune_name}; p2d2`, import: "yes", ...(beleg ? { url: beleg } : {}) };
}

/** Rechteck [West, Süd, Ost, Nord] um die Mitglieder mit rund 50 m Rand; in Grad der Länge zum Pol hin mehr */
function umgebung(mitglieder: Mitglied[]): number[] {
  const rahmen = [Infinity, Infinity, -Infinity, -Infinity];
  const erweitere = (c: any): void => {
    if (typeof c[0] !== "number") return c.forEach(erweitere);
    rahmen[0] = Math.min(rahmen[0], c[0]);
    rahmen[1] = Math.min(rahmen[1], c[1]);
    rahmen[2] = Math.max(rahmen[2], c[0]);
    rahmen[3] = Math.max(rahmen[3], c[1]);
  };
  for (const m of mitglieder) erweitere(m.geometrie.coordinates);
  const y = 0.0005;
  const x = y / Math.max(Math.cos((Math.max(Math.abs(rahmen[1]), Math.abs(rahmen[3])) * Math.PI) / 180), 0.01);
  return [rahmen[0] - x, rahmen[1] - y, rahmen[2] + x, rahmen[3] + y];
}

async function holeBestand(osm: OsmZugang, klasse: FeatureKlasse, rechteck: number[]): Promise<OsmBestand> {
  const antwort = await lies(osm.overpass, osm, { method: "POST", body: new URLSearchParams({ data: overpassAbfrage(klasse.osm!.tags, rechteck) }) });
  try {
    return leseOverpass(await antwort.json(), klasse.osm!.tags);
  } catch (e) {
    throw unlesbar(e);
  }
}

/** Höchstens so viele Nummern je Abfrage; die API begrenzt die Länge der Adresse */
const NUMMERN_JE_ABFRAGE = 400;

/** Versionen der Objekte, die es in OSM jetzt gibt und die die Klassentags tragen. Alle anderen fehlen. */
async function holeVersionen(osm: OsmZugang, klasse: FeatureKlasse, nummern: string[]): Promise<Map<string, number>> {
  const versionen = new Map<string, number>();
  const tags = Object.entries(klasse.osm!.tags);
  const hole = async (typ: string, ids: string[]): Promise<void> => {
    let antwort: Response;
    try {
      antwort = await lies(`${osm.api}/api/0.6/${typ}s.json?${typ}s=${ids.join(",")}`, osm);
    } catch (e) {
      if (!(e instanceof ApiFehler && e.status === 404)) throw e;
      // Schon eine Nummer, die es nie gab, lässt die ganze Abfrage scheitern
      if (ids.length > 1) for (const teil of [ids.slice(0, ids.length / 2), ids.slice(ids.length / 2)]) await hole(typ, teil);
      return;
    }
    const inhalt: any = await antwort.json().catch(() => null);
    if (!Array.isArray(inhalt?.elements)) throw unlesbar("elements fehlt");
    for (const x of inhalt.elements) if (x.visible !== false && tags.every(([tag, wert]) => x.tags?.[tag] === wert)) versionen.set(`${typ}/${x.id}`, x.version);
  };
  for (const typ of ["node", "way", "relation"]) {
    const ids = nummern.filter((n) => n.startsWith(`${typ}/`)).map((n) => n.slice(typ.length + 1));
    for (let i = 0; i < ids.length; i += NUMMERN_JE_ABFRAGE) await hole(typ, ids.slice(i, i + NUMMERN_JE_ABFRAGE));
  }
  return versionen;
}

// ---------------------------------------------------- Bestätigen und verwerfen

async function ladeExport(k: Kontext, id: number) {
  const [x] = await abfrage(
    k,
    `SELECT x.*, e.bezeichnung, CASE WHEN e.quelle_container_id IS NOT NULL THEN e.bezeichnung END AS gebiet, k.wp_name, k.name AS kommune_name, c.label, v.osm_beleg
       FROM ${tab(k, "wf_osm_exporte")} x
       JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.feature_type = x.feature_type AND e.einheit_id = x.einheit_id
       JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = x.feature_type
       JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} v ON v.kommune_id = e.kommune_id AND v.feature_type = x.feature_type
      WHERE x.export_id = $1`,
    [id],
  );
  if (!x) throw new ApiFehler(404, "EXPORT_UNBEKANNT", "Diesen Export gibt es nicht.");
  if (x.status !== "datei_erzeugt") throw new ApiFehler(409, "EXPORT_ENTSCHIEDEN", "Über diesen Export ist schon entschieden.");
  const { klasse } = await ladeEinheit(k, x.feature_type, x.einheit_id, "geschuetzt");
  return { x, klasse };
}

export async function ladeOffenenExport(k: Kontext, id: number): Promise<OffenerExport> {
  const { x, klasse } = await ladeExport(k, id);
  const o = klassenObjekte(klasse);
  const objekte = await abfrage(
    k,
    `SELECT z.feature_id, z.status, z.osm_type, z.osm_id, v.${klasse.titel}::text AS titel FROM ${tab(k, "wf_osm_export_objekte")} z
       LEFT JOIN ${tab(k, o.versionen)} v ON v.${o.fkSpalte} = z.feature_id AND v.einheit_id = $2 AND v.version_nr = $3
      WHERE z.export_id = $1 ORDER BY v.${klasse.titel}, z.feature_id`,
    [id, x.einheit_id, x.version_nr],
  );
  return {
    exportId: id,
    featureType: x.feature_type,
    klasse: x.label,
    einheitId: x.einheit_id,
    bezeichnung: x.bezeichnung,
    kommune: x.wp_name,
    versionNr: x.version_nr,
    erzeugt: iso(x.erzeugt_am),
    osmStand: iso(x.osm_stand),
    changesetTags: changesetTags(klasse, x),
    objekte: objekte.map((z) => ({ feature: z.feature_id, titel: z.titel, status: z.status, osmTyp: z.osm_type, osmId: z.osm_id === null ? null : Number(z.osm_id) })),
  };
}

/** Sucht die Objekte der Datei in einem hochgeladenen Changeset. */
export async function gleicheAb(k: Kontext, osm: OsmZugang, id: number, changeset: unknown): Promise<ExportAbgleich> {
  const { x, klasse } = await ladeExport(k, id);
  const changesetNr = pruefeChangeset(changeset);
  const antwort = await lies(`${osm.api}/api/0.6/changeset/${changesetNr}/download`, osm);
  let objekte: OsmObjekt[];
  try {
    objekte = leseOsmChange(await antwort.text());
  } catch (e) {
    throw unlesbar(e);
  }
  const klassenTags = Object.entries(klasse.osm!.tags);
  objekte = objekte.filter((o) => klassenTags.every(([tag, wert]) => o.tags[tag] === wert));
  const gesucht = new Map((await abfrage(k, `SELECT feature_id, osm_type, osm_id FROM ${tab(k, "wf_osm_export_objekte")} WHERE export_id = $1 AND status = 'in_datei'`, [id])).map((z) => [z.feature_id as string, z]));
  // Bei geänderten Objekten steht die OSM-Nummer seit dem Erzeugen der Datei fest
  const mitglieder = (await ladeMitglieder(k, klasse, x.einheit_id, x.version_nr, [])).flatMap((m) => {
    const z = gesucht.get(m.id);
    return z ? [{ ...m, osmTyp: z.osm_type, osmId: z.osm_id === null ? null : Number(z.osm_id) }] : [];
  });
  const belegt = await frueherExportiert(k, x.feature_type, objekte.map(nenne));
  const treffer = ordneZu(mitglieder, objekte, await vergleiche(k, mitglieder.filter((m) => m.osmId === null), objekte), belegt);
  const ergebnis: ExportAbgleich = { changeset: changesetNr, gefunden: [], offen: [] };
  for (const { id: feature, titel } of mitglieder) {
    const o = treffer.has(feature) ? objekte[treffer.get(feature)!.nr] : null;
    if (o) ergebnis.gefunden.push({ feature, titel, status: "uebernommen", osmTyp: o.typ, osmId: o.id, osmVersion: o.version });
    else ergebnis.offen.push({ feature, titel });
  }
  // Seit dem Erzeugen gesperrte Objekte fehlen oben, stehen aber in der Datei
  for (const feature of gesucht.keys()) if (!mitglieder.some((m) => m.id === feature)) ergebnis.offen.push({ feature, titel: null });
  return ergebnis;
}

function pruefeChangeset(wert: unknown): number {
  const n = typeof wert === "string" && /^\d{1,15}$/.test(wert) ? Number(wert) : wert;
  if (!Number.isSafeInteger(n) || (n as number) <= 0) throw new ApiFehler(422, "CHANGESET_FEHLT", "Bitte die Nummer des Changesets angeben.");
  return n as number;
}

const beispiele = (nummern: string[]) => `${nummern.slice(0, 5).join(", ")}${nummern.length > 5 ? ` und ${nummern.length - 5} weitere` : ""}`;

/**
 * Löscht aus p2d2, was übernommen ist oder schon vorher in OSM stand; Versionen, Protokoll
 * und Feed-Eintrag bleiben. Weil das endgültig ist, muss jedes dieser Objekte jetzt in OSM
 * stehen: Ein Upload kann zurückgenommen, eine Nummer falsch eingetragen sein.
 */
export async function bestaetigeExport(k: Kontext, osm: OsmZugang, akteur: string, id: number, body: unknown): Promise<{ zustand: string; geloescht: number }> {
  const { x, klasse } = await ladeExport(k, id);
  const { changeset, objekte } = (body ?? {}) as Record<string, unknown>;
  const gueltig = (o: any) =>
    typeof o?.feature === "string" &&
    (o.status === "nicht_uebernommen" ||
      (o.status === "uebernommen" && ["node", "way", "relation"].includes(o.osmTyp) && Number.isSafeInteger(o.osmId) && o.osmId > 0 && (o.osmVersion == null || (Number.isSafeInteger(o.osmVersion) && o.osmVersion > 0))));
  if (!Array.isArray(objekte) || !objekte.every(gueltig)) {
    throw new ApiFehler(422, "ERGEBNIS_UNVOLLSTAENDIG", "Jedes Objekt braucht ein Ergebnis, übernommene auch Typ und Nummer in OpenStreetMap.");
  }
  const ergebnisse = new Map(objekte.map((o) => [o.feature as string, o]));
  const alle = await abfrage(
    k,
    `SELECT z.feature_id::text AS feature, z.status, z.osm_type, z.osm_id, s.feature_id IS NOT NULL AS gesperrt FROM ${tab(k, "wf_osm_export_objekte")} z
       LEFT JOIN ${tab(k, "wf_sperrvermerke")} s ON s.feature_type = $2 AND s.feature_id = z.feature_id AND s.attribute IS NULL WHERE z.export_id = $1`,
    [id, x.feature_type],
  );
  const fehlt = alle.filter((z) => z.status === "in_datei" && !ergebnisse.has(z.feature)).length;
  if (fehlt > 0) throw new ApiFehler(422, "ERGEBNIS_UNVOLLSTAENDIG", fehlt === 1 ? "Für 1 Objekt fehlt das Ergebnis." : `Für ${fehlt} Objekte fehlt das Ergebnis.`);

  const uebernommen = alle.flatMap((z) => {
    const o = z.status === "in_datei" ? ergebnisse.get(z.feature) : null;
    return o?.status === "uebernommen" ? [{ feature: z.feature, status: "uebernommen", osm_type: o.osmTyp, osm_id: o.osmId, osm_version: o.osmVersion ?? null }] : [];
  });
  const identisch = alle.filter((z) => z.status === "identisch");
  const changesetNr = uebernommen.length > 0 ? pruefeChangeset(changeset) : null;

  const nummern = [...uebernommen, ...identisch].map(nummer);
  const belegt = await frueherExportiert(k, x.feature_type, nummern);
  const gesehen = new Set<string>();
  const doppelt = nummern.filter((n) => belegt.has(n) || gesehen.has(n) || !gesehen.add(n));
  if (doppelt.length > 0) throw new ApiFehler(422, "OSM_NUMMER_VERGEBEN", `Schon einem anderen Objekt zugeordnet: ${beispiele(doppelt)}. Bitte die Nummern prüfen.`);

  const versionen = await holeVersionen(osm, klasse, nummern);
  const falsch = uebernommen.map(nummer).filter((n) => !versionen.has(n));
  if (falsch.length > 0) {
    throw new ApiFehler(422, "NICHT_IN_OSM", `Nicht in OpenStreetMap oder dort ohne die Tags der Klasse: ${beispiele(falsch)}. Bitte die Nummern prüfen oder „nicht übernommen“ eintragen.`);
  }
  // Inzwischen Gesperrtes bleibt in p2d2, wenn es nicht schon in der Datei stand
  const bleibt = identisch.filter((z) => z.gesperrt || !versionen.has(nummer(z)));
  if (uebernommen.length + identisch.length === bleibt.length) {
    throw new ApiFehler(422, "NICHT_IN_OSM", "Es gibt nichts zu bestätigen: Alle Objekte sind gesperrt oder stehen nicht mehr in OpenStreetMap. Bitte den Export verwerfen.");
  }
  const zeilen = [
    ...uebernommen.map((z) => ({ ...z, osm_version: z.osm_version ?? versionen.get(nummer(z)) })),
    ...alle.filter((z) => z.status === "in_datei" && ergebnisse.get(z.feature)!.status === "nicht_uebernommen").map((z) => ({ feature: z.feature, status: "nicht_uebernommen" })),
    ...bleibt.map((z) => ({ feature: z.feature, status: "nicht_uebernommen" })),
  ];
  const [{ zustand }] = await abfrage(k, `SELECT ${fn(k, "wf_export_bestaetigen")}($1, $2, $3, $4::text::jsonb) AS zustand`, [id, akteur, changesetNr, JSON.stringify(zeilen)]);
  const [{ geloescht }] = await abfrage(k, `SELECT count(*)::int AS geloescht FROM ${tab(k, "wf_osm_export_objekte")} WHERE export_id = $1 AND status IN ('uebernommen', 'identisch')`, [id]);
  return { zustand, geloescht };
}

export async function verwirfExport(k: Kontext, akteur: string, id: number): Promise<void> {
  await ladeExport(k, id);
  await abfrage(k, `SELECT ${fn(k, "wf_export_verwerfen")}($1, $2)`, [id, akteur]);
}
