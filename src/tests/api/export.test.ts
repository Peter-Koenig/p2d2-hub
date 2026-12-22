// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Integrationstests für OSM-Export und Feed gegen die Datenbank einer Stage
//
// Übersprungen ohne P2D2_TEST_URL. Alles läuft in einer Transaktion, die immer
// zurückgerollt wird, an einer erfundenen Kommune außerhalb Europas. Die Antworten
// von OpenStreetMap sind nachgebildet; es geht keine Anfrage nach außen.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DOMParser } from "@xmldom/xmldom";
import postgres from "postgres";
import { bestaetigeExport, erzeugeExport, gleicheAb, ladeExportEinheiten, ladeOffenenExport, verwirfExport, type ExportErgebnis, type OsmZugang } from "@p2d2/core/export";
import { SEITENGROESSE, ladeFeed, ladeFreigabe } from "@p2d2/core/feed";
import type { Kontext } from "@p2d2/core/sitzungen";

const { P2D2_TEST_URL, P2D2_STAGE } = process.env;
const AKTEUR = "iss#test-export";
const KOMMUNE = "xx-Testhausen";
const BASIS = "https://p2d2.example";
type P = [number, number];

/** Rechteck Nr. i, rund 11 × 11 m, nach Osten um `dx` Grad verschoben */
const flur = (i: number, dx = 0): P[] => {
  const x = Number((10.001 + i * 0.0002 + dx).toFixed(7));
  const o = Number((x + 0.0001).toFixed(7));
  return [[x, 5.001], [o, 5.001], [o, 5.0011], [x, 5.0011], [x, 5.001]];
};
const mast = (i: number, dx = 0): P => [Number((10.005 + i * 0.0005 + dx).toFixed(7)), 5.005];

/** Nachgebildeter Bestand in OSM: Wege und Punkte, dazu die Antworten der beiden Dienste */
class Osm {
  anfragen: string[] = [];
  elemente: any[] = [];
  changeset = "";
  extra: object = {};
  #nr = 100;
  weg(id: number, ring: P[], tags: object) {
    const nodes = ring.slice(0, -1).map(([lon, lat]) => (this.elemente.push({ type: "node", id: ++this.#nr, version: 1, lon, lat }), this.#nr));
    this.elemente.push({ type: "way", id, version: 5, nodes: [...nodes, nodes[0]], tags });
  }
  punkt(id: number, [lon, lat]: P, tags: object) {
    this.elemente.push({ type: "node", id, version: 2, lon, lat, tags });
  }
  zugang: OsmZugang = {
    overpass: "https://overpass.example",
    api: "https://osm.example",
    hole: (async (url: string, init: RequestInit) => {
      this.anfragen.push(url);
      if (url.startsWith("https://overpass.example")) {
        expect(String(init.body)).toContain("nwr");
        return Response.json({ osm3s: { timestamp_osm_base: "2026-12-22T00:00:00Z" }, elements: this.elemente, ...this.extra });
      }
      return url.endsWith("/changeset/404/download") ? new Response("", { status: 404 }) : new Response(this.changeset);
    }) as any,
  };
}

const wegXml = (id: number, ring: P[], tags: Record<string, string>, version = 1) => {
  const punkte = ring.slice(0, -1).map(([lon, lat], i) => `<node id="${id * 10 + i}" version="1" lon="${lon}" lat="${lat}"/>`);
  const nds = [0, 1, 2, 3, 0].map((i) => `<nd ref="${id * 10 + i}"/>`);
  return `${punkte.join("")}<way id="${id}" version="${version}">${nds.join("")}${Object.entries(tags).map(([k, v]) => `<tag k="${k}" v="${v}"/>`).join("")}</way>`;
};

describe.skipIf(!P2D2_TEST_URL)("OSM-Export und Feed an einer erfundenen Kommune", () => {
  let sql: postgres.Sql<{}>;
  let k: Kontext;
  let tx: any;
  let fertig: () => void;
  let ablauf: Promise<unknown>;
  let kommune: number;
  const ids: Record<string, string> = {};
  const osm = new Osm();
  const q = (text: string, werte: unknown[] = []): Promise<any[]> => tx.unsafe(text, werte);
  const fehler = (p: Promise<unknown>) => p.then(() => null, (e) => [e.status, e.code]);
  const einheit = async (klasse: string) => (await q("SELECT einheit_id, state, freigegeben_version_nr FROM wf_arbeitseinheiten WHERE kommune_id = $1 AND feature_type = $2", [kommune, klasse]))[0];
  const vorhanden = async () => (await q("SELECT string_agg(flur_nr, ',' ORDER BY flur_nr) AS x FROM p2d2_grabflure WHERE kommune_id = $1", [kommune]))[0].x;

  /** Neue Version mit einem geänderten Objekt, dann bis `exportbereit` */
  async function gibFrei(klasse: string, versionen: string, spalten: string) {
    const { einheit_id: e } = await einheit(klasse);
    const [{ s }] = await q("SELECT wf_session_oeffnen($1, $2, 'geschuetzt', 'iss#test-verwaltung', $3) AS s", [klasse, e, `hash-${klasse}`]);
    await q("UPDATE wf_sessions SET abschluss = $2::text::jsonb WHERE id = $1", [s, JSON.stringify({ herkunft: "abschluss", umfang: "differenz", anzahl: 1, publikationsfaehig: true, kommentar: "Test" })]);
    await q(`INSERT INTO ${versionen} (session_id, ${spalten}) SELECT $1, p2d2_uuid::uuid, geom, ${spalten.split(",").slice(2).join(",")} FROM v_${versionen.slice(5, -10)}_bearbeitung WHERE einheit_id = $2 ORDER BY p2d2_uuid LIMIT 1`, [s, e]);
    await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED");
    await q("SELECT wf_uebergang($1, $2, 'exportbereit', $3, 'offen', '{}')", [klasse, e, AKTEUR]);
  }

  async function importiere(klasse: string, zeilen: { schluessel: string; geom: object; attribute: object }[]) {
    await tx.unsafe("DROP TABLE IF EXISTS pg_temp.wf_t_import; CREATE TEMP TABLE wf_t_import (nr int, schluessel text, geom geometry, attribute jsonb) ON COMMIT DROP");
    await q("INSERT INTO pg_temp.wf_t_import SELECT row_number() OVER (), z->>'schluessel', ST_SetSRID(ST_GeomFromGeoJSON(z->>'geom'), 4326), z->'attribute' FROM jsonb_array_elements($1::text::jsonb) z", [JSON.stringify(zeilen)]);
    return (await q("SELECT wf_import_uebernehmen($1, $2, 'test') AS b", [klasse, kommune]))[0].b;
  }
  const lieferung = (n: number) => Array.from({ length: n }, (_, i) => ({ schluessel: `S${i + 1}`, geom: { type: "MultiPolygon", coordinates: [[flur(i + 1)]] }, attribute: { flur_nr: `F${i + 1}` } }));

  beforeAll(async () => {
    const { DB_HOST: host, DB_PORT, DB_NAME: database, DB_USER: username, DB_PASSWORD: password } = process.env;
    sql = postgres({ host, port: Number(DB_PORT), database, username, password, max: 1, onnotice: () => {}, connection: { search_path: `p2d2_${P2D2_STAGE},public`, application_name: "p2d2-test" } });
    await new Promise<void>((bereit, abbruch) => {
      ablauf = sql
        .begin(async (t) => {
          tx = t;
          bereit();
          await new Promise<void>((r) => (fertig = r));
          throw new Error("ROLLBACK");
        })
        .catch((e) => (e.message === "ROLLBACK" ? undefined : abbruch(e)));
    });
    k = { db: { begin: (fn: any) => tx.savepoint(fn), unsafe: (t: string, w: any) => tx.unsafe(t, w) } as any, schema: `p2d2_${P2D2_STAGE}`, wfst: {} as any };

    [{ id: kommune }] = await q("INSERT INTO p2d2_kommunen (wp_name, name, osm_relation_id, country_code) VALUES ($1, 'Testhausen', -1, 'XX') RETURNING id", [KOMMUNE]);
    await q(
      `INSERT INTO p2d2_containers (id, container_type, osm_admin_level, osm_id, osm_name, wp_name, municipality, kommune_id, geometry)
       VALUES (-1, 'administrative', 8, 'relation_-1', 'Testhausen', $1, 'Testhausen', $2, ST_Multi(ST_MakeEnvelope(9.9, 4.9, 10.1, 5.1, 4326))),
              (-2, 'cemetery', 8, 'way_-1', 'Testfriedhof', $1, 'Testhausen', $2, ST_Multi(ST_MakeEnvelope(10, 5, 10.01, 5.01, 4326)))`,
      [KOMMUNE, kommune],
    );
    await q("INSERT INTO wf_ebenen (kommune_id, thema, position, container_type, level, bezeichnung) VALUES ($1, 'fahnenmaste', 1, 'administrative', 8, 'Stadt'), ($1, 'friedhoefe', 1, 'cemetery', 8, 'Friedhof')", [kommune]);
    for (const thema of ["fahnenmaste", "friedhoefe"]) await q("SELECT wf_gebiete_bilden($1, $2)", [kommune, thema]);
    for (const [klasse, felder] of [["grabflur", { flur_nr: "NR" }], ["fahnenmast", { hoehe: "H" }]] as const) {
      await q("INSERT INTO wf_importprofile (kommune_id, feature_type, quelle, crs, felder, schluessel, lizenz) VALUES ($1, $2, '{\"name\": \"erfunden\", \"format\": \"geojson\"}', 'EPSG:4326', $3::text::jsonb, 'ID', NULL)", [kommune, klasse, JSON.stringify(felder)]);
    }
    await importiere("grabflur", [...lieferung(6), ...lieferung(9).slice(7).map((z) => ({ ...z, geom: { type: "MultiPolygon", coordinates: [[flur(12)]] } }))]); // F8 und F9 im Stapel
    await importiere("fahnenmast", [1, 2, 3].map((i) => ({ schluessel: `M${i}`, geom: { type: "Point", coordinates: mast(i) }, attribute: { hoehe: i } })));
    await q(
      `INSERT INTO wf_veroeffentlichungsfreigaben (kommune_id, feature_type, kommune_frei, kommune_beleg, osm_frei, osm_beleg, osm_attribute, beschwerdestelle, geaendert_von)
       SELECT $1, f, true, 'Test', true, 'siehe https://wiki.example/Import (Test)', a, 'Testamt', 'test' FROM (VALUES ('grabflur', '{flur_nr}'::text[]), ('fahnenmast', '{hoehe}')) v (f, a)`,
      [kommune],
    );
    await gibFrei("grabflur", "p2d2_grabflure_versionen", "grabflur_id, geom, flur_nr");
    for (const f of await q("SELECT p2d2_uuid::text AS id, flur_nr FROM p2d2_grabflure WHERE kommune_id = $1", [kommune])) ids[f.flur_nr] = f.id;
    await q("INSERT INTO wf_sperrvermerke (feature_type, feature_id, erfasst_von) VALUES ('grabflur', $1, 'test')", [ids.F6]);

    osm.weg(2, flur(2), { cemetery: "sector", ref: "F2", name: "Zwei" }); // gleich
    osm.weg(3, flur(3), { cemetery: "sector", ref: "alt", note: "bleibt" }); // nur Tags
    osm.weg(4, flur(4, 0.0000045), { cemetery: "sector", ref: "F4" }); // 0,5 m daneben
    osm.weg(5, flur(5, 0.00005), { cemetery: "sector" }); // deckt sich nur halb
    osm.weg(9, flur(20), { cemetery: "sector" }); // fehlt in p2d2
  }, 60_000);

  afterAll(async () => {
    fertig?.();
    await ablauf;
    await sql?.end({ timeout: 5 });
  });

  it("lehnt Demodaten ab, ohne OSM zu fragen", async () => {
    const [d] = await q("SELECT einheit_id FROM wf_arbeitseinheiten e JOIN p2d2_kommunen k ON k.id = e.kommune_id WHERE k.wp_name = 'de-Köln' AND feature_type = 'grabflur' LIMIT 1");
    expect(await fehler(erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", d.einheit_id, { versionNr: 1 }))).toEqual([409, "FREIGABE_FEHLT"]);
    expect(await fehler(erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", (await einheit("grabflur")).einheit_id, { versionNr: 9 }))).toEqual([409, "ZUSTAND_UNZULAESSIG"]);
    expect(osm.anfragen).toEqual([]);
  });

  it("zeigt die Einheit mit Freigabe und Anzahl", async () => {
    expect(await ladeExportEinheiten(k, { kommune: KOMMUNE, klasse: "grabflur" })).toMatchObject([{ kommune: KOMMUNE, versionNr: 1, anzahl: 8, gesperrt: 1, osmFrei: true, demodaten: false, offen: null, changesets: [] }]);
  });

  it("legt bei unvollständiger OSM-Antwort keinen Export an", async () => {
    const { einheit_id } = await einheit("grabflur");
    osm.extra = { remark: "runtime error: Query timed out" };
    expect(await fehler(erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", einheit_id, { versionNr: 1 }))).toEqual([502, "OSM_NICHT_ERREICHBAR"]);
    osm.extra = {};
    expect((await ladeExportEinheiten(k, { kommune: KOMMUNE, klasse: "grabflur" }))[0].offen).toBeNull();
  });

  let x: ExportErgebnis;
  it("erzeugt die Datei: neu, geändert, identisch; Gesperrtes fehlt", async () => {
    const { einheit_id } = await einheit("grabflur");
    x = await erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", einheit_id, { versionNr: 1 });
    expect(x).toMatchObject({ neu: 2, geaendert: 2, identisch: 1, spaeter: 0, imStapel: 2, nurInOsm: ["way/5", "way/9"], osmStand: "2026-12-22T00:00:00.000Z" });
    expect(x.changesetTags).toEqual({ comment: "Grabflure: Testfriedhof, Testhausen", source: "Testhausen; p2d2", import: "yes", url: "https://wiki.example/Import" });
    expect(x.hinweise.map((h) => `${h.titel} ${h.text}`)).toEqual(["F3 Ändert way/3: ref „alt“ → „F3“", "F4 Ändert way/4: Lage", expect.stringMatching(/^F5 Neu, liegt aber an way\/5\./)]);
    const wege = Array.from(new DOMParser().parseFromString(x.datei, "text/xml").getElementsByTagName("way"));
    expect(wege.map((w) => Array.from(w.getElementsByTagName("tag")).map((t) => `${t.getAttribute("k")}=${t.getAttribute("v")}`).sort().join(" ")).sort()).toEqual([
      "cemetery=sector note=bleibt ref=F3",
      "cemetery=sector ref=F1",
      "cemetery=sector ref=F4",
      "cemetery=sector ref=F5",
    ]);
    expect(x.datei).not.toMatch(/F6|F8|F9|delete|Testfriedhof/);
    expect(await vorhanden()).toBe("F1,F2,F3,F4,F5,F6,F8,F9");
    expect(await fehler(erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", einheit_id, { versionNr: 1 }))).toEqual([409, "EXPORT_OFFEN"]);
  });

  it("nennt den offenen Export mit seinen Objekten", async () => {
    const o = await ladeOffenenExport(k, x.exportId);
    expect(o.objekte.map((z) => [z.titel, z.status, z.osmId])).toEqual([["F1", "in_datei", null], ["F2", "identisch", 2], ["F3", "in_datei", 3], ["F4", "in_datei", 4], ["F5", "in_datei", null]]);
    expect(await fehler(ladeOffenenExport(k, 999999))).toEqual([404, "EXPORT_UNBEKANNT"]);
  });

  it("verworfen ist die Einheit frei; die Größe begrenzt den nächsten Export", async () => {
    await verwirfExport(k, AKTEUR, x.exportId);
    expect(await fehler(verwirfExport(k, AKTEUR, x.exportId))).toEqual([409, "ZUSTAND_UNZULAESSIG"]);
    const { einheit_id } = await einheit("grabflur");
    const klein = await erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", einheit_id, { versionNr: 1 }, 6);
    expect(klein).toMatchObject({ neu: 1, geaendert: 1, identisch: 1, spaeter: 2 });
    await verwirfExport(k, AKTEUR, klein.exportId);
    x = await erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", einheit_id, { versionNr: 1 });
  });

  it("findet die Objekte im Changeset", async () => {
    // F1 neu, F3 ohne seine Stützpunkte geändert, F4 verschoben; F5 wurde nicht hochgeladen
    osm.changeset = `<osmChange><create>${wegXml(71, flur(1), { cemetery: "sector", ref: "F1" })}${wegXml(72, flur(30), { cemetery: "sector" })}</create>
      <modify><way id="3" version="6"><nd ref="1"/><nd ref="2"/><tag k="cemetery" v="sector"/></way>${wegXml(4, flur(4), { cemetery: "sector" }, 6)}</modify></osmChange>`;
    const a = await gleicheAb(k, osm.zugang, x.exportId, "77");
    expect(a.gefunden.map((g) => [g.titel, g.osmTyp, g.osmId, g.osmVersion])).toEqual([["F1", "way", 71, 1], ["F3", "way", 3, 6], ["F4", "way", 4, 6]]);
    expect(a.offen).toEqual([{ feature: ids.F5, titel: "F5" }]);
    expect(osm.anfragen.at(-1)).toBe("https://osm.example/api/0.6/changeset/77/download");
    expect(await fehler(gleicheAb(k, osm.zugang, x.exportId, "404"))).toEqual([404, "CHANGESET_UNBEKANNT"]);
    expect(await fehler(gleicheAb(k, osm.zugang, x.exportId, "abc"))).toEqual([422, "CHANGESET_FEHLT"]);
  });

  const feed = async (seite: number | null = null, klasse: string | null = "grabflur") => {
    const text = await ladeFeed(k, { kommune: KOMMUNE, klasse, seite, basis: BASIS });
    const doc = new DOMParser().parseFromString(text, "text/xml").documentElement!;
    return { text, doc, eintraege: Array.from(doc.getElementsByTagName("entry")).map(liesEintrag) };
  };
  const inhalt = (e: any, name: string) => Array.from(e.childNodes as any[]).filter((c) => c.nodeName === name).map((c) => c.textContent as string);
  const links = (e: any, rel: string) => Array.from(e.childNodes as any[]).filter((c) => c.nodeName === "link" && c.getAttribute("rel") === rel).map((c) => c.getAttribute("href") as string);
  const liesEintrag = (e: any) => ({ id: inhalt(e, "id")[0], published: inhalt(e, "published")[0], updated: inhalt(e, "updated")[0], summary: inhalt(e, "summary")[0], changesets: links(e, "related").map((l) => Number(l.split("/").at(-1))) });

  it("löscht erst mit vollständiger Bestätigung und nur Übernommenes", async () => {
    const a = await gleicheAb(k, osm.zugang, x.exportId, 77);
    expect(await fehler(bestaetigeExport(k, AKTEUR, x.exportId, { changeset: 77, objekte: a.gefunden }))).toEqual([422, "ERGEBNIS_UNVOLLSTAENDIG"]);
    const objekte = [...a.gefunden, { feature: ids.F5, status: "nicht_uebernommen" }];
    expect(await fehler(bestaetigeExport(k, AKTEUR, x.exportId, { objekte }))).toEqual([422, "CHANGESET_FEHLT"]);
    expect(await fehler(bestaetigeExport(k, AKTEUR, x.exportId, { changeset: 77, objekte: objekte.map((o) => ({ ...o, osmId: null })) }))).toEqual([422, "ERGEBNIS_UNVOLLSTAENDIG"]);
    expect((await feed()).eintraege).toEqual([]);
    expect(await vorhanden()).toBe("F1,F2,F3,F4,F5,F6,F8,F9");

    expect(await bestaetigeExport(k, AKTEUR, x.exportId, { changeset: 77, objekte })).toEqual({ zustand: "exportbereit" });
    expect(await vorhanden()).toBe("F5,F6,F8,F9");
    expect((await ladeExportEinheiten(k, { kommune: KOMMUNE, klasse: "grabflur" }))[0]).toMatchObject({ anzahl: 4, gesperrt: 1, changesets: [77] });
    const { eintraege } = await feed();
    expect(eintraege).toMatchObject([{ changesets: [77], summary: expect.stringContaining("Changeset 77") }]);
    expect(JSON.parse(await ladeFreigabe(k, Number(eintraege[0].id.split(":").at(-1)))).features).toHaveLength(7);
  });

  it("zeigt den Eintrag nach dem nächsten Export erneut, und Übernommenes entsteht nicht neu", async () => {
    const vorher = (await feed()).eintraege[0];
    await q("DELETE FROM wf_sperrvermerke WHERE feature_id = $1", [ids.F6]);
    osm.elemente = [];
    const y = await erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", (await einheit("grabflur")).einheit_id, { versionNr: 1 });
    expect(y).toMatchObject({ neu: 2, geaendert: 0, identisch: 0, hinweise: [] });
    osm.changeset = `<osmChange><create>${wegXml(75, flur(5), { cemetery: "sector" })}${wegXml(76, flur(6), { cemetery: "sector" })}</create></osmChange>`;
    const { gefunden } = await gleicheAb(k, osm.zugang, y.exportId, 78);
    expect(await bestaetigeExport(k, AKTEUR, y.exportId, { changeset: 78, objekte: gefunden })).toEqual({ zustand: "exportbereit" });
    const { eintraege } = await feed();
    expect(eintraege).toMatchObject([{ id: vorher.id, published: vorher.published, changesets: [77, 78] }]);
    expect(Date.parse(eintraege[0].updated)).toBeGreaterThan(Date.parse(vorher.updated));
    expect(await importiere("grabflur", lieferung(6))).toMatchObject({ neu: 0, in_osm: 6 });
    // Übrig sind nur Objekte ohne genaue Lage
    expect(await vorhanden()).toBe("F8,F9");
    expect(await fehler(erzeugeExport(k, osm.zugang, AKTEUR, "grabflur", (await einheit("grabflur")).einheit_id, { versionNr: 1 }))).toEqual([422, "NICHTS_ZU_EXPORTIEREN"]);
  });

  it("überträgt auch Punkte: gleich, versetzt, neu", async () => {
    await gibFrei("fahnenmast", "p2d2_fahnenmasten_versionen", "fahnenmast_id, geom, hoehe");
    const tags = { man_made: "flagpole" };
    osm.elemente = [];
    osm.punkt(501, mast(1), { ...tags, height: "1", operator: "x" });
    osm.punkt(502, mast(2, 0.0000045), { ...tags, height: "2" });
    osm.punkt(503, mast(3, 0.00005), tags); // 5,5 m entfernt
    const y = await erzeugeExport(k, osm.zugang, AKTEUR, "fahnenmast", (await einheit("fahnenmast")).einheit_id, { versionNr: 1 });
    expect(y).toMatchObject({ neu: 1, geaendert: 1, identisch: 1, nurInOsm: ["node/503"] });
    expect(y.hinweise.map((h) => h.text).sort()).toEqual([expect.stringMatching(/^Neu, liegt aber an node\/503\./), "Ändert node/502: Lage"]);
    osm.changeset = `<osmChange><create><node id="900" version="1" lon="${mast(3)[0]}" lat="5.005"><tag k="man_made" v="flagpole"/></node></create><modify><node id="502" version="3" lon="${mast(2)[0]}" lat="5.005"><tag k="man_made" v="flagpole"/></node></modify></osmChange>`;
    const { gefunden, offen } = await gleicheAb(k, osm.zugang, y.exportId, 79);
    expect([gefunden.map((g) => g.osmId).sort(), offen]).toEqual([[502, 900], []]);
    expect(await bestaetigeExport(k, AKTEUR, y.exportId, { changeset: 79, objekte: gefunden })).toEqual({ zustand: "exportiert" });
  });

  it("erfüllt die Pflichten von RFC 4287 und hält Archivseiten fest (RFC 5005)", async () => {
    // 120 erfundene Einträge an derselben Einheit; mit dem erneut erschienenen sind es 122 Ereignisse
    const n = 120;
    await q("INSERT INTO wf_versionen SELECT feature_type, einheit_id, version_nr + i, version_nr + i - 1, NULL, herkunft, publikationsfaehig, anzahl, 0, pruefliste, akteur, kommentar, now() FROM wf_versionen, generate_series(1, $2::int) i WHERE feature_type = 'grabflur' AND einheit_id = $1", [(await einheit("grabflur")).einheit_id, n]);
    const fuege = (von: number, bis: number) =>
      q(
        `INSERT INTO wf_freigaben (feature_type, einheit_id, version_nr, kommune_id, anlass, sichtbar_ab, ausdehnung, features, sha256, anzahl)
         SELECT feature_type, einheit_id, version_nr + i, kommune_id, anlass, clock_timestamp() + i * interval '1 second', ausdehnung, '[]', 'x', anzahl
           FROM wf_freigaben, generate_series($2::int, $3::int) i WHERE kommune_id = $1 AND feature_type = 'grabflur' AND version_nr = 1`,
        [kommune, von, bis],
      );
    await fuege(1, n - 30);
    const seite1 = (await feed(1)).text;
    expect((await feed()).eintraege).toHaveLength(SEITENGROESSE);
    await fuege(n - 29, n);
    expect((await feed(1)).text).toBe(seite1);
    expect(await fehler(feed(3))).toEqual([404, "SEITE_UNBEKANNT"]);

    const seiten = [await feed(), await feed(2), await feed(1)];
    // Der Kette von prev-archive folgend, ist jeder Eintrag zu finden
    expect(seiten.map(({ doc }) => links(doc, "prev-archive"))).toEqual([[`${BASIS}/feeds/${KOMMUNE}/grabflur.atom?seite=2`], [`${BASIS}/feeds/${KOMMUNE}/grabflur.atom?seite=1`], []]);
    expect(new Set(seiten.flatMap((s) => s.eintraege.map((e) => e.id))).size).toBe(n + 1);

    for (const { doc } of [...seiten, await feed(null, null), await feed(null, "fahnenmast")]) {
      for (const name of ["id", "title", "updated"]) expect(inhalt(doc, name).filter(Boolean)).toHaveLength(1);
      expect(inhalt(doc, "author")).toHaveLength(1);
      expect(links(doc, "self")).toHaveLength(1);
      const eintraege = Array.from(doc.getElementsByTagName("entry"));
      expect(eintraege.length).toBeGreaterThan(0);
      for (const e of eintraege) {
        for (const name of ["id", "title", "updated", "published", "summary"]) expect(inhalt(e, name).filter(Boolean)).toHaveLength(1);
        // Ohne Text im Eintrag verlangt der Standard content/@src mit Typ und eine Zusammenfassung
        const [content] = Array.from(e.getElementsByTagName("content"));
        expect([content.getAttribute("type"), content.getAttribute("src")]).toEqual(["application/geo+json", links(e, "enclosure")[0]]);
      }
      const zeiten = eintraege.map((e) => Date.parse(inhalt(e, "updated")[0]));
      expect([...zeiten].sort((a, b) => b - a)).toEqual(zeiten);
      expect(Date.parse(inhalt(doc, "updated")[0])).toBe(zeiten[0]);
      expect(new Set(eintraege.map((e) => inhalt(e, "id")[0])).size).toBe(eintraege.length);
    }
  });
});
