// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Feed für die Kommune: Atom 1.0 (RFC 4287) mit GeoRSS Simple und
// Archivseiten (RFC 5005). Einträge und Nutzlast bildet die Datenbank (Migration 014).
//
// Ein Eintrag erscheint, sobald er sichtbar wird, und mit jedem später bestätigten
// OSM-Export (Migration 015) erneut: gleiche `id`, neues `updated`.
import { ApiFehler } from "../sitzungen/fehler";
import { abfrage, tab, type Kontext } from "../sitzungen/sitzung";
import { quoteIdent } from "../workflow/utils";
import { xml } from "../xml";

/** Ereignisse je Seite; die Einträge einer Archivseite ändern sich nicht mehr. */
export const SEITENGROESSE = 50;

const zeit = (d: Date | string) => new Date(d).toISOString();

export interface FeedAnfrage {
  /** wp_name, z. B. `de-Köln` */
  kommune: string;
  /** feature_type; `null`: alle Klassen */
  klasse: string | null;
  /** Archivseite ab 1; `null`: aktuelle Einträge */
  seite: number | null;
  /** Öffentliche Adresse der Stage ohne Schrägstrich am Ende */
  basis: string;
}

/** Atom-Dokument; ohne Freigabe der Kommune 404. */
export async function ladeFeed(k: Kontext, { kommune, klasse, seite, basis }: FeedAnfrage): Promise<string> {
  const klassen = await abfrage(
    k,
    `SELECT k.id, k.wp_name, k.name, v.feature_type, c.label_mehrzahl, v.beschwerdestelle, v.geaendert_am
       FROM ${tab(k, "p2d2_kommunen")} k
       JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} v ON v.kommune_id = k.id AND v.kommune_frei
       JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = v.feature_type AND c.aktiv
      WHERE normalize(k.wp_name::text) = normalize($1::text) AND ($2::text IS NULL OR v.feature_type = $2::text) ORDER BY c.label_mehrzahl`,
    [kommune, klasse],
  );
  if (klassen.length === 0) throw new ApiFehler(404, "UNBEKANNT", "Für diese Kommune und Klasse gibt es keinen Feed.");
  const { id, wp_name, name } = klassen[0];
  const exporte = `FROM ${tab(k, "wf_osm_exporte")} o WHERE o.freigabe_id = f.freigabe_id AND o.changeset IS NOT NULL`;
  // Zählt auch Klassen mit, deren Freigabe zurückgenommen ist: Sonst rückten andere Einträge auf ältere Seiten
  const auswahl = `FROM ${tab(k, "wf_freigaben")} f
     JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} v ON v.kommune_id = f.kommune_id AND v.feature_type = f.feature_type
     JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = f.feature_type
     JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.feature_type = f.feature_type AND e.einheit_id = f.einheit_id
     CROSS JOIN LATERAL (SELECT f.sichtbar_ab AS am UNION SELECT o.entschieden_am ${exporte} AND o.entschieden_am > f.sichtbar_ab) x
    WHERE f.kommune_id = $1 AND ($2::text IS NULL OR f.feature_type = $2::text) AND f.sichtbar_ab IS NOT NULL`;
  // Eine Transaktion dauert höchstens 30 s. Jüngeres kommt noch nicht ins Archiv, weil sich davor noch etwas einreihen könnte.
  const [{ gesamt, fest }] = await abfrage(k, `SELECT count(*)::int AS gesamt, (count(*) FILTER (WHERE x.am < now() - interval '1 minute'))::int AS fest ${auswahl}`, [id, klasse]);
  const archive = Math.floor(fest / SEITENGROESSE);
  if (seite !== null && seite > archive) throw new ApiFehler(404, "SEITE_UNBEKANNT", "Diese Archivseite gibt es nicht.");
  // Archivseiten zählen ab dem ältesten Eintrag, damit neue Ereignisse sie nicht verschieben
  const ab = seite === null ? Math.max(0, gesamt - SEITENGROESSE) : (seite - 1) * SEITENGROESSE;
  const ereignisse = await abfrage(
    k,
    `SELECT * FROM (
       SELECT f.freigabe_id, f.feature_type, f.version_nr, f.vorherige_id, f.sichtbar_ab, x.am, f.ausdehnung, f.anzahl, v.datenlizenz, v.demodaten, c.label_mehrzahl, e.bezeichnung, v.kommune_frei AND c.aktiv AS frei,
              (SELECT coalesce(json_agg(o.changeset ORDER BY o.export_id), '[]') ${exporte} AND o.entschieden_am <= x.am) AS changesets
         ${auswahl} ORDER BY x.am, f.freigabe_id OFFSET $3 LIMIT ${SEITENGROESSE}
     ) y WHERE frei ORDER BY am DESC, freigabe_id DESC`,
    [id, klasse, ab],
  );
  // Auf einer Seite steht jeder Eintrag einmal, mit seinem jüngsten Stand
  const eintraege = ereignisse.filter((e, i) => ereignisse.findIndex((x) => x.freigabe_id === e.freigabe_id) === i);

  const pfad = `${basis}/feeds/${encodeURIComponent(wp_name)}${klasse ? `/${klasse}` : ""}.atom`;
  const seitenlink = (rel: string, n: number) => `<link rel="${rel}" type="application/atom+xml" href="${xml(`${pfad}?seite=${n}`)}"/>`;
  // Die aktuelle Seite überschneidet sich mit der jüngsten Archivseite, so bleibt keine Lücke
  const vorher = seite !== null ? seite - 1 : gesamt > SEITENGROESSE ? archive : 0;
  const marke = `tag:${new URL(basis).hostname},2026:p2d2`;
  const teile = [
    `<id>${xml(`${marke}:feed:${encodeURIComponent(wp_name)}${klasse ? `:${klasse}` : ""}`)}</id>`,
    `<title>${xml(`${name}: freigegebene Geodaten${klasse ? ` · ${klassen[0].label_mehrzahl}` : ""}`)}</title>`,
    `<subtitle>${xml(`Klassen: ${klassen.map((c) => c.label_mehrzahl).join(", ")}. Beschwerdestelle: ${[...new Set(klassen.map((c) => c.beschwerdestelle))].join("; ")}`)}</subtitle>`,
    `<updated>${zeit(eintraege[0]?.am ?? klassen.map((c) => c.geaendert_am).sort((a, b) => b - a)[0])}</updated>`,
    `<author><name>${xml(name)}</name></author>`,
    `<link rel="self" type="application/atom+xml" href="${xml(seite === null ? pfad : `${pfad}?seite=${seite}`)}"/>`,
    ...(seite === null ? [] : [`<fh:archive/>`, `<link rel="current" type="application/atom+xml" href="${xml(pfad)}"/>`]),
    ...(vorher > 0 ? [seitenlink("prev-archive", vorher)] : []),
    ...eintraege.map((e) => eintrag(e, basis, marke)),
  ];
  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom" xmlns:georss="http://www.georss.org/georss" xmlns:fh="http://purl.org/syndication/history/1.0" xml:lang="de">
  ${teile.join("\n  ")}
</feed>
`;
}

function eintrag(e: any, basis: string, marke: string): string {
  const { neu, geaendert, unveraendert, entfernt, weggelassen } = e.anzahl;
  const zusammenfassung = [
    `${neu} neu, ${geaendert} geändert, ${unveraendert} unverändert, ${entfernt} entfernt${e.vorherige_id ? ` gegenüber Freigabe ${e.vorherige_id}` : " (erste Freigabe)"}`,
    ...(weggelassen ? [`${weggelassen} mit Geometrie aus OpenStreetMap weggelassen`] : []),
    ...(e.changesets.length ? [`in OpenStreetMap veröffentlicht mit Changeset ${e.changesets.join(", ")}`] : []),
  ].join("; ");
  const [west, sued, ost, nord] = e.ausdehnung ?? [];
  const datei = xml(`${basis}/api/freigaben/${e.freigabe_id}.geojson`);
  return `<entry>
    <id>${xml(`${marke}:freigabe:${e.freigabe_id}`)}</id>
    <title>${xml(`${e.demodaten ? "Demodaten · " : ""}${e.label_mehrzahl} · ${e.bezeichnung} · Version ${e.version_nr}`)}</title>
    <published>${zeit(e.sichtbar_ab)}</published>
    <updated>${zeit(e.am)}</updated>
    <category term="${xml(e.feature_type)}" label="${xml(e.label_mehrzahl)}"/>
    <summary>${xml(zusammenfassung)}</summary>${e.ausdehnung ? `\n    <georss:box>${sued} ${west} ${nord} ${ost}</georss:box>` : ""}
    <content type="application/geo+json" src="${datei}"/>
    <link rel="enclosure" type="application/geo+json" href="${datei}"/>${e.changesets.map((n: number) => `\n    <link rel="related" type="text/html" href="https://www.openstreetmap.org/changeset/${n}"/>`).join("")}${e.datenlizenz ? `\n    <rights>${xml(e.datenlizenz)}</rights>` : ""}
  </entry>`;
}

/** Nutzlast eines Eintrags als GeoJSON-Text, ohne inzwischen Gesperrtes. */
export async function ladeFreigabe(k: Kontext, id: number): Promise<string> {
  const [{ features }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_freigabe_nutzlast($1::bigint)::text AS features`, [id]);
  if (features === null) throw new ApiFehler(404, "UNBEKANNT", "Diese Freigabe gibt es nicht.");
  return `{"type":"FeatureCollection","features":${features}}`;
}
