// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Integrationstests für Freigaben und Sperrvermerke, an einer erfundenen
// Kommune in einer Transaktion mit Rücknahme. Übersprungen ohne P2D2_TEST_URL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aendereFreigabe, ladeFreigaben, ladeSperrvermerke, loescheSperrvermerk, setzeSperrvermerk, sucheObjekte, type FreigabeRechte } from "@p2d2/core/veroeffentlichung";
import { KOMMUNE, flur, mast, oeffneTestkommune, type Testkommune } from "./testkommune";

const VERWALTUNG: FreigabeRechte = { akteur: "iss#test-verwaltung", darfKommune: true, darfOsm: false };
const EXPORT: FreigabeRechte = { akteur: "iss#test-export", darfKommune: false, darfOsm: true };
const fehler = (p: Promise<unknown>) => p.then(() => null, (e) => [e.status, e.code]);
const KOMMUNAL = { frei: true, beleg: "Beschluss vom 1.12.2026", datenlizenz: " ", beschwerdestelle: "Testamt" };
const ZUSTIMMUNG = { frei: true, beleg: "https://forum.example/1", attribute: ["flur_nr"] };

describe.skipIf(!process.env.P2D2_TEST_URL)("Veröffentlichung an einer erfundenen Kommune", () => {
  let t: Testkommune;
  const von = async (r = VERWALTUNG) => (await ladeFreigaben(t.k, KOMMUNE, r)).find((f) => f.featureType === "grabflur")!;
  const aendere = async (r: FreigabeRechte, teil: object, stand?: string | null) => aendereFreigabe(t.k, KOMMUNE, "grabflur", r, { stand: stand === undefined ? (await von()).stand : stand, ...teil });
  const protokoll = async (art: string) => t.q("SELECT details->>'aktion' AS aktion, created_by FROM wf_protokoll WHERE event_type = $1::text::wf_event_type AND created_by LIKE 'iss#test-%' ORDER BY id", [art]);

  beforeAll(async () => {
    t = await oeffneTestkommune();
    await t.importiere("grabflur", [1, 2, 3].map((i) => ({ schluessel: `S${i}`, geom: { type: "MultiPolygon", coordinates: [[flur(i)]] }, attribute: { flur_nr: i === 3 ? "50%_a" : `F${i}` } })));
    await t.importiere("fahnenmast", [{ schluessel: "M1", geom: { type: "Point", coordinates: mast(1) }, attribute: { hoehe: 7 } }]);
  }, 60_000);
  afterAll(() => t?.beende());

  it("zeigt Klassen ohne Freigabe als nicht freigegeben", async () => {
    expect(await von()).toMatchObject({ stand: null, demodaten: false, kommune: { frei: false }, osm: { frei: false, attribute: [] }, osmAttribute: [{ name: "flur_nr", tag: "ref" }], darfKommune: true, darfOsm: false });
    expect(await fehler(ladeFreigaben(t.k, "xx-Nirgends", VERWALTUNG))).toEqual([404, "KOMMUNE_UNBEKANNT"]);
  });

  it("verlangt Beleg und Beschwerdestelle und zuerst die Kommune", async () => {
    expect(await fehler(aendere(EXPORT, { osm: ZUSTIMMUNG }))).toEqual([409, "FREIGABE_FEHLT"]);
    expect(await fehler(aendere(VERWALTUNG, { kommune: { ...KOMMUNAL, beleg: " " } }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await fehler(aendere(VERWALTUNG, { kommune: { ...KOMMUNAL, beschwerdestelle: "" } }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await fehler(aendere(EXPORT, { kommune: KOMMUNAL }))).toEqual([403, "KEIN_RECHT"]);
    expect(await fehler(aendere(VERWALTUNG, {}))).toEqual([400, "ANFRAGE_UNGUELTIG"]);
    expect(await aendere(VERWALTUNG, { kommune: KOMMUNAL })).toMatchObject({ kommune: { ...KOMMUNAL, datenlizenz: null }, osm: { frei: false } });
  });

  it("nimmt die Zustimmung nur mit Link und erlaubten Attributen an", async () => {
    expect(await fehler(aendere(VERWALTUNG, { osm: ZUSTIMMUNG }))).toEqual([403, "KEIN_RECHT"]);
    expect(await fehler(aendere(EXPORT, { osm: { ...ZUSTIMMUNG, beleg: "http://forum.example" } }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await fehler(aendere(EXPORT, { osm: { ...ZUSTIMMUNG, attribute: ["fried_nr"] } }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    const alt = (await von()).stand;
    expect(await aendere(EXPORT, { osm: ZUSTIMMUNG })).toMatchObject({ osm: ZUSTIMMUNG });
    expect(await fehler(aendere(EXPORT, { osm: ZUSTIMMUNG }, alt))).toEqual([409, "INZWISCHEN_GEAENDERT"]);
  });

  it("beendet mit der Freigabe der Kommune auch die Zustimmung", async () => {
    expect(await aendere(VERWALTUNG, { kommune: { ...KOMMUNAL, frei: false } })).toMatchObject({ kommune: { frei: false }, osm: { frei: false, beleg: ZUSTIMMUNG.beleg } });
    expect(await fehler(aendere(EXPORT, { osm: ZUSTIMMUNG }))).toEqual([409, "FREIGABE_FEHLT"]);
    expect(await aendere(VERWALTUNG, { kommune: KOMMUNAL })).toMatchObject({ kommune: { frei: true }, osm: { frei: false } });
    expect((await protokoll("veroeffentlichung")).map((p) => `${p.aktion} ${p.created_by}`)).toEqual(["insert iss#test-verwaltung", "update iss#test-export", "update iss#test-verwaltung", "update iss#test-verwaltung"]);
  });

  it("lässt Demodaten nie nach OSM", async () => {
    await t.q("UPDATE wf_veroeffentlichungsfreigaben SET demodaten = true WHERE kommune_id = $1", [t.kommune]);
    expect(await fehler(aendere(EXPORT, { osm: ZUSTIMMUNG }))).toEqual([409, "DEMODATEN"]);
  });

  it("stellt Demodaten nur mit dem Recht zur Zustimmung um", async () => {
    expect(await fehler(aendere(VERWALTUNG, { demodaten: false }))).toEqual([403, "KEIN_RECHT"]);
    expect(await fehler(aendere(EXPORT, { demodaten: "nein" }))).toEqual([400, "ANFRAGE_UNGUELTIG"]);
    expect(await fehler(aendere(EXPORT, { demodaten: false, osm: ZUSTIMMUNG }))).toEqual([400, "ANFRAGE_UNGUELTIG"]);
    expect(await aendere(EXPORT, { demodaten: false })).toMatchObject({ demodaten: false, kommune: { frei: true }, osm: { frei: false } });
    await aendere(EXPORT, { osm: ZUSTIMMUNG });
    expect(await fehler(aendere(EXPORT, { demodaten: true }))).toEqual([409, "OSM_ZUSTIMMUNG"]);
    await aendere(EXPORT, { osm: { ...ZUSTIMMUNG, frei: false } });
    expect(await aendere(EXPORT, { demodaten: true })).toMatchObject({ demodaten: true });
  });

  it("findet Objekte nach allen Wörtern und nimmt % und _ wörtlich", async () => {
    const suche = (text: string) => sucheObjekte(t.k, KOMMUNE, "grabflur", text).then((o) => o.map((x) => x.titel));
    expect(await suche("f1")).toEqual(["F1"]);
    expect(await suche("%_")).toEqual(["50%_a"]);
    expect(await suche("a 50")).toEqual(["50%_a"]);
    expect(await suche("\\'")).toEqual([]);
    expect(await fehler(suche(" f "))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await sucheObjekte(t.k, KOMMUNE, "fahnenmast", "7 7")).toMatchObject([{ gesperrt: false }]);
  });

  it("sperrt, ändert und hebt auf; das Protokoll nennt die handelnde Person", async () => {
    const [{ feature }] = await sucheObjekte(t.k, KOMMUNE, "grabflur", "F1");
    const setze = (body: object, id = feature) => setzeSperrvermerk(t.k, KOMMUNE, "grabflur", id, "iss#test-a", body);
    expect(await fehler(setze({ attribute: [] }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await fehler(setze({ attribute: ["gkey"] }))).toEqual([422, "EINGABE_UNGUELTIG"]);
    expect(await fehler(setze({ attribute: null }, "x"))).toEqual([404, "OBJEKT_UNBEKANNT"]);
    expect(await setze({ attribute: ["flur_nr"], grund: "Widerspruch" })).toEqual({ offenerExport: null });
    expect(await setze({ attribute: null })).toEqual({ offenerExport: null });
    expect(await ladeSperrvermerke(t.k, KOMMUNE, "grabflur")).toMatchObject([{ feature, titel: "F1", einheit: "Testfriedhof", gesperrt: true, attribute: null, grund: null }]);
    // Ein Objekt einer anderen Kommune ist hier unbekannt
    const [fremd] = await t.q("SELECT p2d2_uuid::text AS id FROM p2d2_grabflure WHERE kommune_id <> $1 LIMIT 1", [t.kommune]);
    expect(await fehler(setze({ attribute: null }, fremd.id))).toEqual([404, "OBJEKT_UNBEKANNT"]);

    await loescheSperrvermerk(t.k, KOMMUNE, "grabflur", feature, "iss#test-b");
    expect(await ladeSperrvermerke(t.k, KOMMUNE, "grabflur")).toEqual([]);
    expect(await fehler(loescheSperrvermerk(t.k, KOMMUNE, "grabflur", feature, "iss#test-b"))).toEqual([404, "SPERRE_UNBEKANNT"]);
    expect((await protokoll("sperrvermerk")).at(-1)).toEqual({ aktion: "delete", created_by: "iss#test-b" });
  });
});
