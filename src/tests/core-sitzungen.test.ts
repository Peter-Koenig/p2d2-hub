// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ERKLAERUNG_FASSUNG, pruefeErklaerung } from "@p2d2/core/erklaerung";
import { findeKlasse, type FeatureKlasse } from "@p2d2/core/klassen";
import {
  ApiFehler, PRUEFPUNKTE, akteurAnonym, akteurPerson, entwurfKennungen, ladeEinheit, pruefeAttributwert, pruefeAuftrag, pruefeEntwurf,
  pruefeGeometrie, pruefeInhaber, pruefeVerwaltung, schliesseAb, sha256Hex, type AbschlussAuftrag, type Aufrufer, type Kontext, type Sitzung,
} from "@p2d2/core/sitzungen";

const grab = findeKlasse("grab")!;
const grabflur = findeKlasse("grabflur")!;
const ID = "11111111-1111-4111-8111-111111111111";
const ID2 = "22222222-2222-4222-8222-222222222222";
const QUADRAT = { type: "MultiPolygon", coordinates: [[[[6, 50], [7, 50], [7, 51], [6, 50]]]] };

const fehlerVon = (fn: () => unknown): ApiFehler => {
  try {
    fn();
  } catch (e) {
    return e as ApiFehler;
  }
  throw new Error("kein Fehler");
};

describe("Attributwerte", () => {
  const attribut = (typ: string, extra = {}) => ({ name: "x", label: "X", typ, klasse: "verwaltung", bearbeitbar: { offen: true, geschuetzt: true }, ...extra }) as any;
  const text = attribut("text"), zahl = attribut("zahl"), datum = attribut("datum"), auswahl = attribut("auswahl", { auswahl: ["a", "b"] });

  it.each([
    [text, "  Zoë \n", {}, "Zoë"], [text, "   ", {}, null], [text, null, {}, null], [text, "😀😀", { maxLaenge: 2 }, "😀😀"],
    [zahl, 1.5, {}, 1.5], [zahl, 3, { ganzzahl: true }, 3], [datum, "2024-02-29", {}, "2024-02-29"], [auswahl, "b", {}, "b"],
  ])("%# nimmt an", (a, wert, grenze, soll) => expect(pruefeAttributwert(a, wert, grenze)).toEqual({ wert: soll }));

  it.each([
    [text, 5, {}], [text, "abc", { maxLaenge: 2 }], [text, "a\u0000b", {}], [text, "a\u001fb", {}], [text, "\ud800", {}],
    [zahl, "3", {}], [zahl, NaN, {}], [zahl, 1.5, { ganzzahl: true }], [zahl, 3e9, { ganzzahl: true }],
    [datum, "2023-02-29", {}], [datum, "01.02.2023", {}], [datum, "1582-10-10", {}], [datum, "2023-13-01", {}], [auswahl, "c", {}],
  ])("%# lehnt ab", (a, wert, grenze) => expect(pruefeAttributwert(a, wert, grenze)).toHaveProperty("grund"));
});

describe("pruefeGeometrie", () => {
  it("macht aus einem Polygon das MultiPolygon der Klasse und ändert keine Zahl", () => {
    const ring = [[6.900000000000001, 50.123456789012344], [7, 50], [7, 51], [6.900000000000001, 50.123456789012344]];
    expect(pruefeGeometrie({ type: "Polygon", coordinates: [ring] }, "MultiPolygon")).toEqual({ geometrie: { type: "MultiPolygon", coordinates: [[ring]] } });
  });

  it.each([
    ["fehlt", null, "MultiPolygon"], ["falscher Typ", { type: "Point", coordinates: [1, 2] }, "MultiPolygon"],
    ["mehrfach statt einfach", QUADRAT, "Polygon"], ["leer", { type: "MultiPolygon", coordinates: [] }, "MultiPolygon"],
    ["Ring offen", { type: "Polygon", coordinates: [[[0, 0], [1, 0], [1, 1], [0, 1]]] }, "MultiPolygon"],
    ["Ring zu kurz", { type: "Polygon", coordinates: [[[0, 0], [1, 0], [0, 0]]] }, "MultiPolygon"],
    ["Höhe", { type: "Point", coordinates: [1, 2, 3] }, "Point"], ["Text", { type: "Point", coordinates: ["1", 2] }, "Point"],
    ["außerhalb", { type: "Point", coordinates: [181, 2] }, "Point"], ["Meter statt Grad", { type: "Point", coordinates: [356000, 5640000] }, "Point"],
    ["zu viele Punkte", { type: "LineString", coordinates: Array(10_001).fill([1, 1]) }, "LineString"],
  ])("lehnt ab: %s", (_name, g, soll) => expect(pruefeGeometrie(g, soll as FeatureKlasse["geometrie"])).toHaveProperty("fehler"));
});

describe("pruefeEntwurf", () => {
  const regeln = new Map([[ID, { gesperrt: [] as string[] }]]);
  const feature = (properties: Record<string, unknown>, rest = {}) => ({ id: ID, seq: 1, geometry: QUADRAT, properties, ...rest });
  const pruefe = (modus: "offen" | "geschuetzt", f: unknown, r = regeln) => pruefeEntwurf(grabflur, modus, { features: [f] }, r, { flur_nr: { maxLaenge: 20 } });
  const felder = (fn: () => unknown) => (fehlerVon(fn).details.felder as { feld: string }[]).map((f) => f.feld);

  it("übernimmt genau die im Modus bearbeitbaren Attribute", () => {
    expect(pruefe("offen", feature({ flur_nr: " 7 " }))).toEqual([{ id: ID, seq: 1, osmAbgeleitet: false, geometrie: QUADRAT, attribute: { flur_nr: "7" } }]);
    expect(pruefe("geschuetzt", feature({ flur_nr: null, fh_name: "Süd" }, { osmAbgeleitet: true }))[0]).toMatchObject({ osmAbgeleitet: true, attribute: { flur_nr: null, fh_name: "Süd" } });
  });

  it("nennt jedes unzulässige Feld", () => {
    const f = fehlerVon(() => pruefe("offen", feature({ fh_name: "x", id_intern: 1, ["__proto__x"]: 1 }, { seq: 0, geometry: null, osmAbgeleitet: "ja" })));
    expect(f).toMatchObject({ status: 422, code: "ENTWURF_UNGUELTIG" });
    expect((f.details.felder as any[]).map((x) => [x.feld, x.grund])).toEqual([
      ["seq", "positive ganze Zahl erwartet"], ["osmAbgeleitet", "true oder false erwartet"], ["geometry", "Geometrie vom Typ MultiPolygon erwartet"],
      ["fh_name", "hier nicht bearbeitbar"], ["id_intern", "unbekanntes Attribut"], ["__proto__x", "unbekanntes Attribut"], ["flur_nr", "fehlt (null für leer)"],
    ]);
  });

  it("nimmt weder fremde Features noch Attribute mit Sperrvermerk an", () => {
    expect(felder(() => pruefe("offen", feature({ flur_nr: "1" }, { id: ID2 })))).toEqual(["id"]);
    const gesperrt = new Map([[ID, { gesperrt: ["flur_nr"] }]]);
    expect(felder(() => pruefe("offen", feature({ flur_nr: "1" }), gesperrt))).toEqual(["flur_nr"]);
    expect(pruefe("offen", feature({}), gesperrt)[0].attribute).toEqual({});
  });

  it.each([[{}], [{ features: [] }], [{ features: [{ id: "x" }] }], [{ features: [{ id: ID }, { id: ID }] }], [null]])("lehnt die Anfrage %j ab", (body) => {
    expect(fehlerVon(() => entwurfKennungen(body, 10)).status).toBe(400);
  });
  it("begrenzt die Anzahl", () => expect(fehlerVon(() => entwurfKennungen({ features: Array(11).fill({ id: ID }) }, 10)).status).toBe(413));
});

describe("Rechte", () => {
  const person = { akteur: akteurPerson("https://iam.example/realms/x/", "sub-1"), berechtigt: true, wpNamen: ["de-Köln"] };
  const aufrufer = (extra: Partial<Aufrufer>): Aufrufer => ({ person: null, tokenHash: null, ...extra });

  it("bildet Akteure ohne E-Mail und ohne vollen Hash", async () => {
    expect(person.akteur).toBe("https://iam.example/realms/x#sub-1");
    const hash = await sha256Hex("abc");
    expect(hash).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
    expect(akteurAnonym(hash)).toBe("anon#ba7816bf8f01");
  });

  it("verlangt Anmeldung, Rolle und Mitgliedschaft in der Kommune", () => {
    expect(pruefeVerwaltung(aufrufer({ person }), "de-K\u00f6ln".normalize("NFD"))).toBe(person.akteur);
    expect(fehlerVon(() => pruefeVerwaltung(aufrufer({}), "de-Köln")).status).toBe(401);
    expect(fehlerVon(() => pruefeVerwaltung(aufrufer({ person: { ...person, berechtigt: false } }), "de-Köln")).code).toBe("KEIN_RECHT");
    expect(fehlerVon(() => pruefeVerwaltung(aufrufer({ person }), "de-Bonn")).code).toBe("FREMDE_KOMMUNE");
    expect(fehlerVon(() => pruefeVerwaltung(aufrufer({ person: { ...person, wpNamen: [] } }), "de-Köln")).status).toBe(403);
  });

  it("lässt nur die Inhaberin der Sitzung zu", () => {
    const geschuetzt = { modus: "geschuetzt" as const, akteur: person.akteur, inhaberHash: "h", wpName: "de-Köln" };
    expect(() => pruefeInhaber(geschuetzt, aufrufer({ person }))).not.toThrow();
    expect(fehlerVon(() => pruefeInhaber(geschuetzt, aufrufer({ tokenHash: "h" }))).status).toBe(401);
    expect(fehlerVon(() => pruefeInhaber(geschuetzt, aufrufer({ person: { ...person, akteur: "anders" } }))).code).toBe("FREMDE_SITZUNG");
    expect(fehlerVon(() => pruefeInhaber(geschuetzt, aufrufer({ person: { ...person, berechtigt: false } }))).code).toBe("KEIN_RECHT");
    const offen = { ...geschuetzt, modus: "offen" as const, akteur: "anon#h" };
    expect(() => pruefeInhaber(offen, aufrufer({ tokenHash: "h" }))).not.toThrow();
    expect(fehlerVon(() => pruefeInhaber(offen, aufrufer({ person, tokenHash: "x" }))).status).toBe(403);
    expect(fehlerVon(() => pruefeInhaber(offen, aufrufer({}))).status).toBe(403);
  });
});

describe("ladeEinheit", () => {
  const k = (zeilen: unknown[]) => ({ schema: "p2d2_fv", db: { begin: (fn: any) => fn({ unsafe: async (sql: string) => (/kommune_frei/.test(sql) ? zeilen : []) }) } }) as unknown as Kontext;
  const antwort = async (zeilen: unknown[], modus: "offen" | "geschuetzt") =>
    ladeEinheit(k(zeilen), "grab", 1, modus).then((r) => r.wpName, ({ status, code, message, details }) => ({ status, code, message, details }));

  it("behandelt eine Einheit ohne Freigabe der Kommune im offenen Modus wie eine unbekannte", async () => {
    const unbekannt = await antwort([], "offen");
    expect(unbekannt).toMatchObject({ status: 404, code: "EINHEIT_UNBEKANNT" });
    expect(await antwort([{ wp_name: "de-Köln", frei: false }], "offen")).toEqual(unbekannt);
    expect(await antwort([{ wp_name: "de-Köln", frei: true }], "offen")).toBe("de-Köln");
  });
  it("lässt den geschützten Modus auch ohne Freigabe zu", async () => {
    expect(await antwort([{ wp_name: "de-Köln", frei: false }], "geschuetzt")).toBe("de-Köln");
  });
});

describe("pruefeAuftrag", () => {
  const liste = Object.fromEntries(PRUEFPUNKTE.map((p) => [p, true]));
  it("verlangt die Prüfliste nur für die Freigabe im geschützten Modus", () => {
    const s = { klasse: grab, modus: "geschuetzt" as const };
    expect(pruefeAuftrag(s, { publikationsfaehig: false }).pruefliste).toBeNull();
    expect(pruefeAuftrag(s, { publikationsfaehig: true, pruefliste: { ...liste, extra: 1 } }).pruefliste).toEqual(liste);
    expect(fehlerVon(() => pruefeAuftrag(s, { publikationsfaehig: true, pruefliste: { ...liste, attribute: "ja" } })).details).toEqual({ fehlend: ["attribute"] });
    expect(fehlerVon(() => pruefeAuftrag(s, { publikationsfaehig: true })).status).toBe(422);
    expect(pruefeAuftrag({ klasse: grab, modus: "offen" }, { publikationsfaehig: true, pruefliste: liste }).pruefliste).toBeNull();
  });
  it("fragt die OSM-Übernahme nur bei Klassen mit OSM-Abbildung", () => {
    const { osm: _osm, ...ohneOsm } = grab;
    const { osm_uebernahme: _p, ...rest } = liste;
    expect(pruefeAuftrag({ klasse: ohneOsm, modus: "geschuetzt" }, { publikationsfaehig: true, pruefliste: rest }).pruefliste).toEqual(rest);
  });
  it.each([[null, 400], [{}, 400], [{ publikationsfaehig: true, letzteSeq: "1" }, 400], [{ publikationsfaehig: false, kommentar: "x".repeat(501) }, 422]])("lehnt %j ab", (body, status) => {
    expect(fehlerVon(() => pruefeAuftrag({ klasse: grab, modus: "offen" }, body)).status).toBe(status);
  });
});

// Ablauf des Abschlusses mit nachgestellter Datenbank. Der Vergleich selbst ist
// SQL (standSql) und wird im Integrationstest geprüft.
describe("schliesseAb", () => {
  const sitzung = { id: 7, klasse: grabflur, einheitId: 4, modus: "geschuetzt", akteur: "a", letzteSeq: 3, zustand: "active" } as Sitzung;
  const auftrag: AbschlussAuftrag = { herkunft: "abschluss", publikationsfaehig: false, pruefliste: null, kommentar: null, letzteSeq: null };
  const zeile = (id: string, geaendert: boolean) => ({ id, geojson: JSON.stringify(QUADRAT), flur_nr: id[0], fh_nr: "9", fh_name: null, seq: 3, osm_abgeleitet: false, geaendert, gesperrt: [] });

  let db: { uebernahme: unknown[]; entwuerfe: unknown[]; ungueltig: unknown[]; version: unknown[][]; befehle: string[]; werte: Map<string, readonly unknown[]> };
  let gesendet: string[];
  const antwort = (sql: string): unknown[] => {
    if (/SET abschluss = \$2/.test(sql)) return db.uebernahme;
    if (/'anzahl'/.test(sql)) return [{ id: 7 }];
    if (/ST_IsValidDetail/.test(sql)) return db.ungueltig;
    if (/WHERE x\.seq IS NOT NULL/.test(sql)) return db.entwuerfe;
    if (/LIMIT 1$/.test(sql)) return [zeile(ID2, false)];
    if (/wf_versionen/.test(sql)) return db.version.shift() ?? [];
    if (/SELECT state/.test(sql)) return [{ state: "unbearbeitet" }];
    return [];
  };
  const tx = Object.assign(() => {}, {
    unsafe: async (sql: string, werte: readonly unknown[] = []) => {
      const name = sql.match(/SET abschluss = (\$2|NULL)|'anzahl'|wf_session_beenden/)?.[0];
      if (name) {
        db.befehle.push(name);
        db.werte.set(name, werte);
      }
      return antwort(sql);
    },
  });
  const k = { schema: "p2d2_fv", db: { begin: (fn: any) => fn(tx) }, wfst: { endpoint: "http://gs", username: "u", password: "p", workspace: "fv" } } as unknown as Kontext;
  const V = { version_nr: 5, anzahl_geaendert: 1, herkunft: "abschluss", publikationsfaehig: false, state: "bearbeitet" };

  beforeEach(() => {
    db = { uebernahme: [{ id: 7 }], entwuerfe: [], ungueltig: [], version: [], befehle: [], werte: new Map() };
    gesendet = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: { body: string }) => {
      gesendet.push(init.body);
      return new Response(`<wfs:totalInserted>${init.body.split("<f:grabflur_id>").length - 1}</wfs:totalInserted>`);
    }));
  });
  afterEach(() => vi.unstubAllGlobals());

  it("sendet nur geänderte Features in einem Vorgang", async () => {
    db.entwuerfe = [zeile(ID, true), zeile(ID2, false)];
    db.version = [[V]];
    await expect(schliesseAb(k, sitzung, auftrag)).resolves.toEqual({ versionNr: 5, geaendert: 1, zustand: "bearbeitet" });
    expect(gesendet).toHaveLength(1);
    expect(gesendet[0]).toContain(`<f:grabflure_versionen><f:grabflur_id>${ID}</f:grabflur_id><f:session_id>7</f:session_id><f:flur_nr>1</f:flur_nr><f:geom>`);
    expect(gesendet[0]).not.toContain(ID2);
    expect(gesendet[0]).not.toContain("fh_nr"); // nicht bearbeitbar, ergänzt die Datenbank
    expect(db.werte.get("'anzahl'")![2]).toBe(1);
  });

  it("beendet ohne Änderung ohne Version", async () => {
    db.entwuerfe = [zeile(ID, false)];
    await expect(schliesseAb(k, sitzung, auftrag)).resolves.toEqual({ versionNr: null, geaendert: 0, zustand: "unbearbeitet" });
    expect(gesendet).toEqual([]);
    expect(db.werte.get("wf_session_beenden")).toEqual([7, "a", true, false]);
  });

  it("kennzeichnet das Ende durch den Job als abgelaufen", async () => {
    await schliesseAb(k, sitzung, { ...auftrag, herkunft: "timeout" });
    expect(db.werte.get("wf_session_beenden")).toEqual([7, "system:job", true, true]);
  });

  it("sendet für eine Freigabe ohne Änderung ein unverändertes Feature", async () => {
    db.version = [[{ ...V, publikationsfaehig: true, anzahl_geaendert: 0 }]];
    await expect(schliesseAb(k, sitzung, { ...auftrag, publikationsfaehig: true })).resolves.toMatchObject({ geaendert: 0 });
    expect(gesendet[0]).toContain(ID2);
    expect(db.werte.get("'anzahl'")![2]).toBe(1);
  });

  it("bricht bei ungültiger Geometrie vor dem Senden ab und nennt gesperrte Features nicht", async () => {
    db.ungueltig = [{ id: ID, sichtbar: true, grund: "Self-intersection", laenge: 6, breite: 50 }, { id: ID2, sichtbar: false, grund: null, laenge: null, breite: null }];
    const f = await schliesseAb(k, sitzung, { ...auftrag, publikationsfaehig: true }).catch((e) => e);
    expect(f).toMatchObject({ status: 422, details: { anzahl: 2, features: [{ feature: ID, grund: "Selbstüberschneidung", position: [6, 50] }] } });
    expect(gesendet).toEqual([]);
    expect(db.befehle).toEqual(["SET abschluss = $2", "SET abschluss = NULL"]);
  });

  it("erkennt nach verlorener Antwort die gespeicherte Version", async () => {
    db.entwuerfe = [zeile(ID, true)];
    db.version = [[V]];
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
    await expect(schliesseAb(k, sitzung, auftrag)).resolves.toMatchObject({ versionNr: 5 });
  });

  it("gibt den Abschluss bei offenem Ausgang nicht frei, bei klarem Fehler schon", async () => {
    db.entwuerfe = [zeile(ID, true)];
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 504 })));
    await expect(schliesseAb(k, sitzung, auftrag)).rejects.toMatchObject({ code: "AUSGANG_OFFEN" });
    expect(db.befehle).not.toContain("SET abschluss = NULL");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 500 })));
    await expect(schliesseAb(k, sitzung, auftrag)).rejects.toMatchObject({ code: "GEOSERVER" });
    expect(db.befehle.at(-1)).toBe("SET abschluss = NULL");
  });

  it("sendet nichts, was der Ingress nicht annimmt", async () => {
    const ring = Array.from({ length: 5000 }, (_, i) => [6 + i / 7e6, 50 + i / 7e6]);
    const gross = { ...zeile(ID, true), geojson: JSON.stringify({ type: "MultiPolygon", coordinates: [[[...ring, ring[0]]]] }) };
    db.entwuerfe = Array(12).fill(gross);
    await expect(schliesseAb(k, sitzung, auftrag)).rejects.toMatchObject({ status: 413, code: "ZU_GROSS", details: { geaendert: 12 } });
    expect(gesendet).toEqual([]);
  });

  it("meldet Änderungen, die den Server nicht erreicht haben", async () => {
    await expect(schliesseAb(k, sitzung, { ...auftrag, letzteSeq: 4 })).rejects.toMatchObject({ status: 409, code: "ENTWURF_FEHLT" });
  });
});

describe("pruefeErklaerung", () => {
  it("nimmt die gültige Fassung aus Profil oder Anfrage, sonst nichts", () => {
    expect(pruefeErklaerung(ERKLAERUNG_FASSUNG, undefined)).toEqual({ fassung: ERKLAERUNG_FASSUNG, herkunft: "profil" });
    expect(pruefeErklaerung("2020-01", ERKLAERUNG_FASSUNG)).toEqual({ fassung: ERKLAERUNG_FASSUNG, herkunft: "sitzung" });
    for (const anfrage of [undefined, null, true, "on", "2020-01"]) {
      expect(fehlerVon(() => pruefeErklaerung(undefined, anfrage))).toMatchObject({ status: 422, code: "ERKLAERUNG_FEHLT" });
    }
  });
});
