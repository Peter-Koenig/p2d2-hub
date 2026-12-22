// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Tests des OSM-Exports ohne Datenbank: Lesen aus OSM, Zuordnung, JOSM-Datei
import { DOMParser } from "@xmldom/xmldom";
import { describe, expect, it } from "vitest";
import { findeKlasse } from "@p2d2/core/klassen";
import { ordneZu, osmTags } from "../../packages/core/src/export/index";
import { JosmDatei, vonHand, type JosmObjekt } from "../../packages/core/src/export/josm";
import { leseOsmChange, leseOverpass, overpassAbfrage, type OsmObjekt, type Position } from "../../packages/core/src/export/osm";

const TAGS = { cemetery: "sector" };
const quadrat = (x: number, y: number, k = 0.0001): Position[] => [[x, y], [x + k, y], [x + k, y + k], [x, y + k], [x, y]];
const knoten = (id: number, [lon, lat]: Position, tags = {}) => ({ type: "node", id, version: 3, lon, lat, tags });
const antwort = (elements: any[]) => ({ osm3s: { timestamp_osm_base: "2026-12-22T00:00:00Z" }, elements });
/** Weg 10 mit vier Stützpunkten; Punkt 2 gehört auch zu Weg 11 */
const weg = antwort([
  ...quadrat(10, 5).slice(0, 4).map((p, i) => knoten(i + 1, p)),
  { type: "way", id: 10, version: 7, nodes: [1, 2, 3, 4, 1], tags: { ...TAGS, ref: "A", note: "bleibt" } },
  { type: "way", id: 11, nodes: [2, 99] },
  { type: "relation", id: 12, version: 1, members: [], tags: TAGS },
]);
const neu = (geometrie: JosmObjekt["geometrie"], tags = {}): JosmObjekt => ({ geometrie, tags, osm: null, geometrieAendern: false });
const lies = (d: JosmDatei) => {
  const doc = new DOMParser().parseFromString(d.alsText(), "text/xml").documentElement!;
  const alle = (typ: string) =>
    Array.from(doc.getElementsByTagName(typ)).map((e) => ({
      id: Number(e.getAttribute("id")),
      action: e.getAttribute("action"),
      version: e.getAttribute("version"),
      lage: [Number(e.getAttribute("lon")), Number(e.getAttribute("lat"))],
      refs: Array.from(e.getElementsByTagName("nd")).map((n) => Number(n.getAttribute("ref"))),
      tags: Object.fromEntries(Array.from(e.getElementsByTagName("tag")).map((t) => [t.getAttribute("k"), t.getAttribute("v")])),
    }));
  return { node: alle("node"), way: alle("way"), relation: alle("relation") };
};

describe("OSM lesen", () => {
  it("fragt im Rechteck Süd, West, Nord, Ost und maskiert Werte", () => {
    const text = overpassAbfrage({ 'a"b': "c" }, [6.9, 50.9, 7, 51]);
    expect(text).toContain('nwr["a\\"b"="c"](50.9000000,6.9000000,51.0000000,7.0000000)');
    expect(text).toContain("way(bn.b);out skel;");
  });

  it("liest Flächen mit Stützpunkten und erkennt geteilte", () => {
    const b = leseOverpass(weg, TAGS);
    expect(b.objekte.map((o) => [o.typ, o.id, o.geometrie?.type ?? null])).toEqual([["way", 10, "Polygon"], ["relation", 12, null]]);
    expect([...b.geteilt]).toEqual([2]);
  });

  it("lehnt eine abgebrochene Antwort ab", () => {
    expect(() => leseOverpass({ ...weg, remark: "runtime error: Query timed out" }, TAGS)).toThrow(/unvollständig/);
    expect(() => leseOverpass({ elements: [] }, TAGS)).toThrow();
  });

  it("liest angelegte und geänderte Objekte eines Changesets", () => {
    const nd = (id: number, [lon, lat]: Position) => `<node id="${id}" version="1" lon="${lon}" lat="${lat}"/>`;
    const objekte = leseOsmChange(`<osmChange><create>${quadrat(10, 5).slice(0, 4).map((p, i) => nd(i + 1, p)).join("")}
      <way id="20" version="1"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/><nd ref="1"/><tag k="cemetery" v="sector"/></way></create>
      <modify><way id="10" version="8"><nd ref="500"/><nd ref="1"/></way></modify><delete><way id="30" version="2"/></delete></osmChange>`);
    expect(objekte.filter((o) => o.typ === "way").map((o) => [o.id, o.version, o.geometrie?.type ?? null])).toEqual([[20, 1, "Polygon"], [10, 8, null]]);
    expect(() => leseOsmChange("<html></html>")).toThrow();
  });
});

describe("Zuordnung", () => {
  const objekt = (id: number): OsmObjekt => ({ typ: "way", id, version: 1, tags: {}, geometrie: null, knoten: [] });
  const m = (id: string, osmId: number | null = null) => ({ id, osmTyp: osmId ? "way" : null, osmId });

  it("vergibt jedes OSM-Objekt einmal, das beste Paar zuerst", () => {
    const paare = [{ id: "a", nr: 0, guete: 0.85, gleich: false }, { id: "b", nr: 0, guete: 0.99, gleich: true }, { id: "a", nr: 1, guete: null, gleich: false }];
    expect([...ordneZu([m("a"), m("b")], [objekt(1), objekt(2)], paare)]).toEqual([["b", { nr: 0, gleich: true }]]);
  });

  it("bevorzugt die bekannte OSM-Nummer", () => {
    const paare = [{ id: "b", nr: 0, guete: 0.99, gleich: true }];
    expect([...ordneZu([m("a", 1), m("b")], [objekt(1)], paare)]).toEqual([["a", { nr: 0, gleich: false }]]);
  });

  it("überträgt nur vereinbarte Attribute und verbindet gleiche Tags", () => {
    const grab = findeKlasse("grab")!;
    const werte = { grabnummer: " 12 ", vorname: "Vor", nachname: "Nach", gkey: "geheim", grabart: "x", sterbedatum: "2000-01-01" };
    expect(osmTags(grab, ["grabnummer", "vorname", "nachname", "gkey", "grabart", "sterbedatum"], werte)).toEqual({ cemetery: "grave", ref: "12", name: "Vor Nach" });
    expect(osmTags(grab, [], werte)).toEqual({ cemetery: "grave" });
  });
});

describe("JOSM-Datei", () => {
  it("legt Nachbarflächen mit gemeinsamen Ecken an", () => {
    const d = new JosmDatei(new Set());
    d.fuegeHinzu(neu({ type: "MultiPolygon", coordinates: [[quadrat(10, 5)]] }, { ...TAGS, ref: 'A & "B" <c>' }));
    d.fuegeHinzu(neu({ type: "MultiPolygon", coordinates: [[quadrat(10.0001, 5)]] }, TAGS));
    const { node, way } = lies(d);
    expect(node).toHaveLength(6);
    expect(way.map((w) => [w.refs.length, w.refs[0] === w.refs[4], w.tags.ref])).toEqual([[5, true, 'A & "B" <c>'], [5, true, undefined]]);
    expect([...node, ...way].every((e) => e.id < 0 && e.action === "modify" && !e.version)).toBe(true);
    expect(d.elemente).toBe(8);
  });

  it("schreibt mehrteilige Flächen als Relation mit Rollen", () => {
    const d = new JosmDatei(new Set());
    d.fuegeHinzu(neu({ type: "MultiPolygon", coordinates: [[quadrat(10, 5), quadrat(10.00002, 5.00002, 0.00001)], [quadrat(11, 5)]] }, TAGS));
    expect(lies(d).relation).toMatchObject([{ tags: { type: "multipolygon", ...TAGS } }]);
    expect([...d.alsText().matchAll(/role="(\w+)"/g)].map((x) => x[1])).toEqual(["outer", "inner", "outer"]);
    expect(lies(d).way.every((w) => Object.keys(w.tags).length === 0)).toBe(true);
  });

  it("ändert nur Tags, wenn die Lage stimmt, und behält fremde Tags", () => {
    const { objekte, geteilt } = leseOverpass(weg, TAGS);
    const d = new JosmDatei(geteilt);
    d.fuegeHinzu({ geometrie: { type: "Polygon", coordinates: [quadrat(10, 5)] }, tags: { ...TAGS, ref: "B" }, osm: objekte[0], geometrieAendern: false });
    const { node, way } = lies(d);
    expect(way).toMatchObject([{ id: 10, action: "modify", version: "7", refs: [1, 2, 3, 4, 1], tags: { ...TAGS, ref: "B", note: "bleibt" } }]);
    expect(node.every((n) => !n.action && n.version === "3")).toBe(true);
    expect(d.elemente).toBe(1);
  });

  it("verschiebt eigene Stützpunkte, aber keine geteilten, und löscht nichts", () => {
    const { objekte, geteilt } = leseOverpass(weg, TAGS);
    const d = new JosmDatei(geteilt);
    d.fuegeHinzu({ geometrie: { type: "Polygon", coordinates: [quadrat(10.00001, 5.00001)] }, tags: TAGS, osm: objekte[0], geometrieAendern: true });
    const { node, way } = lies(d);
    expect(node.filter((n) => n.id > 0).map((n) => n.id).sort()).toEqual([1, 3, 4]);
    expect(node.filter((n) => n.id < 0)).toHaveLength(1);
    const lagen = way[0].refs.map((r) => node.find((n) => n.id === r)!.lage);
    expect(lagen.map(([x, y]) => [x.toFixed(5), y.toFixed(5)])).toEqual(quadrat(10.00001, 5.00001).map(([x, y]) => [x.toFixed(5), y.toFixed(5)]));
    expect(d.alsText()).not.toContain("delete");

    const kleiner = new JosmDatei(new Set());
    kleiner.fuegeHinzu({ geometrie: { type: "Polygon", coordinates: [[[10, 5], [10.0001, 5], [10.0001, 5.0001], [10, 5]]] }, tags: TAGS, osm: objekte[0], geometrieAendern: true });
    expect([lies(kleiner).way[0].refs, kleiner.frei]).toEqual([[1, 2, 3, 1], 1]);
  });

  it("hält die Größe ein und bleibt nach einer Ablehnung unverändert", () => {
    const d = new JosmDatei(new Set());
    expect(d.fuegeHinzu(neu({ type: "Polygon", coordinates: [quadrat(10, 5)] }, TAGS), 8)).toBe(true);
    const vorher = d.alsText();
    expect(d.fuegeHinzu(neu({ type: "Polygon", coordinates: [quadrat(10.0001, 5)] }, TAGS), 7)).toBe(false);
    expect([d.alsText(), d.elemente]).toEqual([vorher, 5]);
    expect(d.fuegeHinzu(neu({ type: "Polygon", coordinates: [quadrat(10.0001, 5)] }, TAGS), 8)).toBe(true);
    expect(lies(d).node).toHaveLength(6);
  });

  it("nennt, was von Hand zu übertragen ist", () => {
    const { objekte } = leseOverpass(weg, TAGS);
    const f: JosmObjekt["geometrie"] = { type: "MultiPolygon", coordinates: [[quadrat(10, 5)], [quadrat(11, 5)]] };
    expect(vonHand(neu(f))).toBeNull();
    expect(vonHand({ ...neu(f), osm: objekte[0], geometrieAendern: true })).toMatch(/mehreren Umrissen/);
    expect(vonHand({ ...neu(f), osm: objekte[1] })).toMatch(/Relation/);
    expect(vonHand(neu(f, { ref: "x".repeat(256) }))).toMatch(/255/);
    expect(vonHand(neu({ type: "Polygon", coordinates: [Array.from({ length: 2001 }, (_, i): Position => [i / 1e4, 0])] }))).toMatch(/2000/);
  });
});
