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

async function lies(url: string, osm: OsmZugang, init: RequestInit = {}): Promise<Response> {
  let r: Response;
  try {
    r = await (osm.hole ?? fetch)(url, { ...init, headers: { "User-Agent": "p2d2-export", ...init.headers }, signal: AbortSignal.timeout(90_000) });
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
                           WHERE o.feature_type = e.feature_type AND o.einheit_id = e.einheit_id AND o.version_nr = e.freigegeben_version_nr AND o.status = 'bestaetigt') b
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

/** Klassentags und die vereinbarten Attribute; mehrere Attribute mit demselben Tag werden verbunden, z. B. Vor- und Nachname. */
export function osmTags(klasse: FeatureKlasse, vereinbart: readonly string[], werte: Record<string, string | null>): Record<string, string> {
  const teile = new Map<string, string[]>();
  for (const a of klasse.attribute) {
    const wert = werte[a.name]?.trim();
    if (a.klasse !== "osm" || !a.osmTag || !vereinbart.includes(a.name) || !wert) continue;
    teile.set(a.osmTag, [...(teile.get(a.osmTag) ?? []), wert]);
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
async function vergleiche(k: Kontext, mitglieder: Mitglied[], objekte: OsmObjekt[]): Promise<Paar[]> {
  const mitGeometrie = objekte.flatMap((o, nr) => (o.geometrie ? [{ nr, g: o.geometrie }] : []));
  if (mitGeometrie.length === 0 || mitglieder.length === 0) return [];
  const zeilen = await abfrage(
    k,
    // Den Umkreis brauchen nur Punkte. Puffer sind teuer und werden erst gerechnet, wenn sich zwei Flächen ausreichend decken.
    `WITH o AS MATERIALIZED (SELECT (x->>'nr')::int AS nr, ST_Dimension(g) AS dim, g FROM jsonb_array_elements($1::text::jsonb) x CROSS JOIN LATERAL ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(x->>'g'), 4326)) g),
          f AS MATERIALIZED (SELECT x->>'id' AS id, ST_Dimension(g) AS dim, g FROM jsonb_array_elements($2::text::jsonb) x CROSS JOIN LATERAL ST_MakeValid(ST_SetSRID(ST_GeomFromGeoJSON(x->>'g'), 4326)) g),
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

/** Eins-zu-eins-Zuordnung: erst über die bekannte OSM-Nummer, dann die beste Übereinstimmung zuerst. */
export function ordneZu(mitglieder: Pick<Mitglied, "id" | "osmTyp" | "osmId">[], objekte: OsmObjekt[], paare: Paar[]): Map<string, { nr: number; gleich: boolean }> {
  const treffer = new Map<string, { nr: number; gleich: boolean }>();
  const vergeben = new Set<number>();
  const nimm = (id: string, nr: number, gleich: boolean) => {
    if (treffer.has(id) || vergeben.has(nr)) return;
    treffer.set(id, { nr, gleich });
    vergeben.add(nr);
  };
  const nummern = new Map(objekte.map((o, nr) => [`${o.typ}/${o.id}`, nr]));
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
    `SELECT CASE WHEN e.quelle_container_id IS NOT NULL THEN e.bezeichnung END AS gebiet, e.state, e.freigegeben_version_nr, k.name AS kommune, v.osm_attribute, v.osm_beleg, coalesce(v.kommune_frei AND v.osm_frei, false) AS frei,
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
  const bestand = await holeBestand(osm, klasse, mitglieder);
  const paare = await vergleiche(k, mitglieder, bestand.objekte);
  const treffer = ordneZu(mitglieder, bestand.objekte, paare);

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
    const grund = vonHand(eintrag);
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
      const nah = paare.filter((p) => p.id === m.id).map((p) => nenne(bestand.objekte[p.nr]));
      if (nah.length > 0) hinweis(`Neu, liegt aber an ${nah.join(", ")}. Bitte in JOSM prüfen, ob es dasselbe Objekt ist.`);
    }
  }
  if (objekte.length === 0) throw new ApiFehler(422, "NICHTS_ZU_EXPORTIEREN", "Kein Objekt lässt sich automatisch übertragen.", { hinweise });
  if (datei.frei > 0) hinweise.push({ feature: "", titel: null, text: `${datei.frei} bisherige Stützpunkte gehören zu keinem Umriss mehr. p2d2 löscht nichts; bitte in JOSM entfernen, falls sie niemand sonst benutzt.` });

  const getroffen = new Set([...treffer.values()].map((t) => t.nr));
  const [{ id }] = await abfrage(k, `SELECT ${fn(k, "wf_export_anlegen")}($1, $2, $3, $4, $5::timestamptz, $6::text::jsonb) AS id`, [
    featureType,
    einheitId,
    versionNr,
    akteur,
    bestand.stand,
    JSON.stringify(objekte),
  ]);
  const beleg = /https:\/\/[^\s"<>]+/.exec(e.osm_beleg ?? "")?.[0];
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
    nurInOsm: bestand.objekte.filter((_, nr) => !getroffen.has(nr)).map(nenne),
    changesetTags: { comment: `${klasse.labelMehrzahl}: ${e.gebiet ? `${e.gebiet}, ` : ""}${e.kommune}`, source: `${e.kommune}; p2d2`, import: "yes", ...(beleg ? { url: beleg } : {}) },
    osmStand: bestand.stand,
  };
}

async function holeBestand(osm: OsmZugang, klasse: FeatureKlasse, mitglieder: Mitglied[]): Promise<OsmBestand> {
  const rahmen = [Infinity, Infinity, -Infinity, -Infinity];
  const erweitere = (c: any): void => {
    if (typeof c[0] !== "number") return c.forEach(erweitere);
    rahmen[0] = Math.min(rahmen[0], c[0]);
    rahmen[1] = Math.min(rahmen[1], c[1]);
    rahmen[2] = Math.max(rahmen[2], c[0]);
    rahmen[3] = Math.max(rahmen[3], c[1]);
  };
  for (const m of mitglieder) erweitere(m.geometrie.coordinates);
  // Rund 50 m Rand; in Grad der Länge zum Pol hin mehr
  const y = 0.0005;
  const x = y / Math.max(Math.cos((Math.max(Math.abs(rahmen[1]), Math.abs(rahmen[3])) * Math.PI) / 180), 0.01);
  const abfrageText = overpassAbfrage(klasse.osm!.tags, [rahmen[0] - x, rahmen[1] - y, rahmen[2] + x, rahmen[3] + y]);
  const antwort = await lies(osm.overpass, osm, { method: "POST", body: new URLSearchParams({ data: abfrageText }) });
  try {
    return leseOverpass(await antwort.json(), klasse.osm!.tags);
  } catch (e) {
    throw unlesbar(e);
  }
}

// ---------------------------------------------------- Bestätigen und verwerfen

async function ladeExport(k: Kontext, id: number) {
  const [x] = await abfrage(
    k,
    `SELECT x.*, e.bezeichnung, k.wp_name, c.label FROM ${tab(k, "wf_osm_exporte")} x
       JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.feature_type = x.feature_type AND e.einheit_id = x.einheit_id
       JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = x.feature_type
      WHERE x.export_id = $1`,
    [id],
  );
  if (!x) throw new ApiFehler(404, "EXPORT_UNBEKANNT", "Diesen Export gibt es nicht.");
  if (x.status !== "datei_erzeugt") throw new ApiFehler(409, "ZUSTAND_UNZULAESSIG", "Über diesen Export ist schon entschieden.");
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
    objekte: objekte.map((z) => ({ feature: z.feature_id, titel: z.titel, status: z.status, osmTyp: z.osm_type, osmId: z.osm_id === null ? null : Number(z.osm_id) })),
  };
}

/** Sucht die Objekte der Datei in einem hochgeladenen Changeset. */
export async function gleicheAb(k: Kontext, osm: OsmZugang, id: number, changeset: unknown): Promise<ExportAbgleich> {
  const { x, klasse } = await ladeExport(k, id);
  const nummer = pruefeChangeset(changeset);
  const antwort = await lies(`${osm.api}/api/0.6/changeset/${nummer}/download`, osm);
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
  const treffer = ordneZu(mitglieder, objekte, await vergleiche(k, mitglieder.filter((m) => m.osmId === null), objekte));
  const ergebnis: ExportAbgleich = { changeset: nummer, gefunden: [], offen: [] };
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

/** Löscht die übernommenen Objekte aus p2d2; Versionen, Protokoll und Feed-Eintrag bleiben. */
export async function bestaetigeExport(k: Kontext, akteur: string, id: number, body: unknown): Promise<{ zustand: string }> {
  await ladeExport(k, id);
  const { changeset, objekte } = (body ?? {}) as Record<string, unknown>;
  const nummer = pruefeChangeset(changeset);
  const gueltig = (o: any) =>
    typeof o?.feature === "string" &&
    /^[0-9a-f-]{36}$/.test(o.feature) &&
    (o.status === "nicht_uebernommen" ||
      (o.status === "uebernommen" && ["node", "way", "relation"].includes(o.osmTyp) && Number.isSafeInteger(o.osmId) && o.osmId > 0 && (o.osmVersion == null || (Number.isSafeInteger(o.osmVersion) && o.osmVersion > 0))));
  if (!Array.isArray(objekte) || !objekte.every(gueltig)) {
    throw new ApiFehler(422, "ERGEBNIS_UNVOLLSTAENDIG", "Jedes Objekt braucht ein Ergebnis, übernommene auch Typ und Nummer in OpenStreetMap.");
  }
  const zeilen = objekte.map((o) => (o.status === "uebernommen" ? { feature: o.feature, status: o.status, osm_type: o.osmTyp, osm_id: o.osmId, osm_version: o.osmVersion } : { feature: o.feature, status: o.status }));
  const [{ fehlt }] = await abfrage(
    k,
    `SELECT count(*)::int AS fehlt FROM ${tab(k, "wf_osm_export_objekte")} WHERE export_id = $1 AND status = 'in_datei'
        AND feature_id NOT IN (SELECT (o->>'feature')::uuid FROM jsonb_array_elements($2::text::jsonb) o)`,
    [id, JSON.stringify(zeilen)],
  );
  if (fehlt > 0) throw new ApiFehler(422, "ERGEBNIS_UNVOLLSTAENDIG", fehlt === 1 ? "Für 1 Objekt fehlt das Ergebnis." : `Für ${fehlt} Objekte fehlt das Ergebnis.`);
  const [{ zustand }] = await abfrage(k, `SELECT ${fn(k, "wf_export_bestaetigen")}($1, $2, $3, $4::text::jsonb) AS zustand`, [id, akteur, nummer, JSON.stringify(zeilen)]);
  return { zustand };
}

export async function verwirfExport(k: Kontext, akteur: string, id: number): Promise<void> {
  await ladeExport(k, id);
  await abfrage(k, `SELECT ${fn(k, "wf_export_verwerfen")}($1, $2)`, [id, akteur]);
}
