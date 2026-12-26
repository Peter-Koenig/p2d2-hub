// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Kernlogik der Kartennavigation. Die Eigenschaften entsprechen Zeilen aus v_gebiete (Stage fv).
import { describe, expect, it } from "vitest";
import {
  auswahlFuer,
  bestandCql,
  containerZeile,
  ebenenHinweis,
  editorAdresse,
  editorFenster,
  gebietAmZeiger,
  kartenText,
  klickfolge,
  kommuneZeile,
  parseGebiet,
  rolle,
  schritteHier,
  schrittText,
  schrittZiel,
  stufenText,
} from "../../packages/core/src/navigation";
import type { Gebiet, Stufe } from "../../packages/core/src/navigation";

type Klasse = Record<string, unknown>;
const klasse = (feature_type: string, mehrzahl: string, anzahl: number, rest: Klasse = {}): Klasse => ({
  feature_type,
  label: "Objekt",
  mehrzahl,
  anzahl,
  weiter: false,
  einheit_id: null,
  zustand: null,
  rest: [],
  ...rest,
});
const zeile = (gebiet_id: number, eltern_id: number | null, bezeichnung: string, klassen: Klasse[], mehr = {}) => ({
  id: `friedhoefe.${gebiet_id}`,
  thema: "friedhoefe",
  kommune_id: 1,
  wp_name: "de-Köln",
  gebiet_id,
  eltern_id,
  position: 1,
  ebene: "Friedhof",
  bezeichnung,
  ist_kommune: false,
  anzahl: klassen.reduce((summe, k) => summe + (k.anzahl as number), 0),
  klassen: JSON.stringify(klassen),
  ...mehr,
});

const koeln = parseGebiet(
  zeile(512, null, "Köln", [klasse("grab", "Gräber", 47122, { weiter: true }), klasse("grabflur", "Grabflure", 356, { weiter: true })], {
    ist_kommune: true,
    ebene: "Kommune",
  }),
);
const nordfriedhof = parseGebiet(
  zeile(9, 512, "Nordfriedhof", [
    klasse("grab", "Gräber", 8740, { weiter: true }),
    klasse("grabflur", "Grabflure", 87, { einheit_id: 2, zustand: "unbearbeitet" }),
  ]),
);
const flur = parseGebiet(
  zeile(3596, 9, "Nordfriedhof-006D", [klasse("grab", "Gräber", 32, { einheit_id: 167 })], { ebene: "Grabflur" }),
);
const leer = parseGebiet(zeile(533, 512, "Chorweiler", []));
const mitRest = parseGebiet(
  zeile(20, 512, "Südfriedhof", [
    klasse("grab", "Gräber", 900, {
      weiter: true,
      rest: [{ einheit_id: 77, bezeichnung: "Südfriedhof (Rest)", anzahl: 12, zustand: "unbearbeitet" }],
    }),
  ]),
);

describe("parseGebiet", () => {
  it("liest eine Zeile aus v_gebiete", () => {
    expect(nordfriedhof).toEqual({
      thema: "friedhoefe",
      gebietId: 9,
      elternId: 512,
      ebene: "Friedhof",
      bezeichnung: "Nordfriedhof",
      istKommune: false,
      anzahl: 8827,
      klassen: [
        { featureType: "grab", mehrzahl: "Gräber", anzahl: 8740, weiter: true, einheitId: null, rest: [] },
        { featureType: "grabflur", mehrzahl: "Grabflure", anzahl: 87, weiter: false, einheitId: 2, rest: [] },
      ],
    });
    expect(koeln).toMatchObject({ elternId: null, istKommune: true });
    expect(leer.klassen).toEqual([]);
  });

  it.each([
    ["keine Eigenschaften", null, "Eigenschaften"],
    ["gebiet_id fehlt", { ...zeile(9, 1, "x", []), gebiet_id: undefined }, "gebiet_id"],
    ["gebiet_id als Text", { ...zeile(9, 1, "x", []), gebiet_id: "9" }, "gebiet_id"],
    ["ist_kommune als Text", { ...zeile(9, 1, "x", []), ist_kommune: "false" }, "ist_kommune"],
    ["bezeichnung leer", { ...zeile(9, 1, "x", []), bezeichnung: " " }, "bezeichnung"],
    ["klassen kein JSON", { ...zeile(9, 1, "x", []), klassen: "[{" }, "klassen"],
    ["klassen kein Array", { ...zeile(9, 1, "x", []), klassen: "{}" }, "klassen"],
    ["weiter fehlt", zeile(9, 1, "x", [klasse("grab", "Gräber", 1, { weiter: undefined })]), "klassen[0].weiter"],
    ["einheit_id gebrochen", zeile(9, 1, "x", [klasse("grab", "Gräber", 1, { einheit_id: 1.5 })]), "klassen[0].einheit_id"],
    ["rest fehlt", zeile(9, 1, "x", [klasse("grab", "Gräber", 1, { rest: undefined })]), "klassen[0].rest"],
    ["rest ohne Einheit", zeile(9, 1, "x", [klasse("grab", "Gräber", 1, { rest: [{ bezeichnung: "R", anzahl: 1 }] })]), "klassen[0].rest[0].einheit_id"],
  ])("weist zurück und nennt das Feld: %s", (_fall, eingabe, feld) => {
    expect(() => parseGebiet(eingabe)).toThrow(TypeError);
    expect(() => parseGebiet(eingabe)).toThrow(`Gebiet: ${feld} muss`);
  });
});

describe("Abfrage des Bestands", () => {
  it("fragt die Gebiete mit Objekten, maskiert Hochkommata und weist leere Werte zurück", () => {
    expect(bestandCql("friedhoefe", "de-Köln")).toBe("thema='friedhoefe' AND wp_name='de-Köln' AND anzahl>0");
    expect(bestandCql("x' OR 1=1 --", "de-L'Haÿ")).toBe("thema='x'' OR 1=1 --' AND wp_name='de-L''Haÿ' AND anzahl>0");
    expect(() => bestandCql("", "de-Köln")).toThrow(TypeError);
  });
});

describe("Container und Bestand", () => {
  const bestand = [
    zeile(9, 512, "Nordfriedhof", [klasse("grab", "Gräber", 8740, { weiter: true })]),
    zeile(512, null, "Köln", [klasse("grab", "Gräber", 47122, { weiter: true })], { ist_kommune: true, ebene: "Kommune" }),
  ];

  it("nimmt die Zeile des Bestands, sonst eine ohne Objekte", () => {
    expect(containerZeile("friedhoefe", { id: 9, name: "Alter Nordfriedhof" }, bestand)).toBe(bestand[0]);
    expect(parseGebiet(containerZeile("friedhoefe", { id: 10, name: "Friedhof Lövenich", admin_name: "Lövenich" }, bestand))).toMatchObject({
      gebietId: 10, bezeichnung: "Lövenich", anzahl: 0, klassen: [], istKommune: false,
    });
    const namen = [{ id: 11, name: "Friedhof A", admin_name: null }, { id: 12, name: "", admin_name: "" }];
    expect(namen.map((c) => parseGebiet(containerZeile("friedhoefe", c, [])).bezeichnung)).toEqual(["Friedhof A", "Gebiet 12"]);
  });

  it("behandelt eine Kommune ohne Bestand wie jede andere", () => {
    expect(kommuneZeile("friedhoefe", "Köln", bestand)).toBe(bestand[1]);
    const bonn = parseGebiet(kommuneZeile("friedhoefe", "Bonn", []));
    expect(bonn).toMatchObject({ bezeichnung: "Bonn", istKommune: true, anzahl: 0, klassen: [] });
    const friedhof = parseGebiet(containerZeile("friedhoefe", { id: 1, name: "Alter Friedhof" }, []));
    const stufe = { gebiet: bonn, klasse: null };
    expect([rolle(stufe, friedhof), kartenText(stufe, friedhof), klickfolge(stufe, friedhof)?.text]).toEqual([
      "leer", "Alter Friedhof", "Hier gibt es nichts zu bearbeiten.",
    ]);
  });
});

describe("auswahlFuer", () => {
  it("bietet Arbeitseinheiten vor dem Weg nach unten an", () => {
    expect(auswahlFuer(nordfriedhof)).toEqual([
      { art: "bearbeiten", featureType: "grabflur", einheitId: 2, bezeichnung: "Grabflure", anzahl: 87 },
      { art: "weiter", featureType: "grab", bezeichnung: "Gräber", anzahl: 8740 },
    ]);
    expect(auswahlFuer(nordfriedhof).map(schrittText)).toEqual([
      "Grabflure bearbeiten (87)",
      "Gräber: Teilgebiet wählen (8.740)",
    ]);
  });

  it("zählt nur die gemerkte Klasse", () => {
    expect(auswahlFuer(nordfriedhof, "grab").map((s) => s.art)).toEqual(["weiter"]);
    expect(auswahlFuer(nordfriedhof, "baum")).toEqual([]);
  });

  it("führt eine Restfläche als eigenen Eintrag", () => {
    expect(auswahlFuer(mitRest)).toEqual([
      { art: "weiter", featureType: "grab", bezeichnung: "Gräber", anzahl: 900 },
      { art: "bearbeiten", featureType: "grab", einheitId: 77, bezeichnung: "Übrige Gräber", anzahl: 12 },
    ]);
  });

  it("nimmt für Klassen ohne Mehrzahl die Bezeichnung aus dem WFS", () => {
    const g = parseGebiet(zeile(1, 2, "x", [klasse("fahrradstaender", "Fahrradständer", 5, { einheit_id: 695 })]));
    expect(schrittText(auswahlFuer(g)[0])).toBe("Fahrradständer bearbeiten (5)");
  });
});

const ab = (gebiet: Gebiet, klasse: string | null = null): Stufe => ({ gebiet, klasse });

describe("schrittZiel", () => {
  it("führt zur Arbeitseinheit oder zur Wahl des Teilgebiets", () => {
    const [grabflure, graeber] = auswahlFuer(nordfriedhof);
    expect(schrittZiel(nordfriedhof, grabflure)).toEqual({ url: "/editor/friedhoefe/grabflur/2", fenster: "editor-grabflur-2" });
    expect(schrittZiel(nordfriedhof, graeber)).toEqual({ url: "/editor/friedhoefe/gebiet/9?klasse=grab", fenster: "editor-gebiet-friedhoefe-9" });
  });
});

describe("angezeigtes Gebiet", () => {
  it("nennt die Klasse nur, wenn das Gebiet mehrere hat", () => {
    expect(stufenText(ab(koeln))).toBe("Köln");
    expect(stufenText(ab(nordfriedhof, "grab"))).toBe("Nordfriedhof · Gräber");
    expect(stufenText({ gebiet: flur, klasse: "grab" })).toBe("Nordfriedhof-006D");
  });

  it("bietet am angezeigten Gebiet nur dessen Arbeitseinheiten an", () => {
    expect(schritteHier(ab(nordfriedhof, "grab"))).toEqual([]);
    expect(schritteHier(ab(mitRest, "grab")).map(schrittText)).toEqual([
      "Übrige Gräber bearbeiten (12)",
    ]);
  });
});

describe("Karte", () => {
  const start = ab(koeln);
  const unten = ab(nordfriedhof, "grab");

  it("unterscheidet angezeigtes, belegtes und leeres Gebiet", () => {
    expect([koeln, nordfriedhof, leer].map((g) => rolle(start, g))).toEqual(["aktuell", "gebiet", "leer"]);
  });

  it("beschriftet mit Name und Anzahl der zählenden Klassen", () => {
    expect(kartenText(start, nordfriedhof)).toBe("Nordfriedhof\n8.740 Gräber\n87 Grabflure");
    expect(kartenText(unten, flur)).toBe("Nordfriedhof-006D\n32");
    expect(kartenText(start, leer)).toBe("Chorweiler");
  });

  it("sagt, was gewählt werden kann", () => {
    expect(ebenenHinweis(start, [leer, nordfriedhof])).toBe("Friedhof in der Karte wählen");
    expect(ebenenHinweis(start, [leer])).toBe("Hier gibt es nichts zu bearbeiten.");
    expect(ebenenHinweis(ab(mitRest, "grab"), [leer])).toBe("");
    expect(ebenenHinweis(start, [])).toBe("Für diese Auswahl gibt es noch keine Gebiete.");
  });
});

describe("klickfolge", () => {
  const start = ab(koeln);
  const unten = ab(nordfriedhof, "grab");

  it("führt genau einen Schritt direkt aus und fragt bei mehreren", () => {
    expect(klickfolge(unten, flur)?.direkt).toMatchObject({ art: "bearbeiten", einheitId: 167 });
    const folge = klickfolge(start, nordfriedhof);
    expect(folge?.direkt).toBeNull();
    expect(folge?.schritte).toHaveLength(2);
  });

  it("meldet ein leeres Gebiet", () => {
    expect(klickfolge(start, leer)).toEqual({
      gebiet: leer,
      schritte: [],
      direkt: null,
      text: "Hier gibt es nichts zu bearbeiten.",
    });
  });

  it("bietet im leeren Gebiet die Restfläche des angezeigten an", () => {
    const folge = klickfolge(ab(mitRest, "grab"), leer);
    expect(folge?.text).toBe("Hier gibt es nichts zu bearbeiten. Möglich ist in Südfriedhof:");
    expect(folge?.schritte.map(schrittText)).toEqual(["Übrige Gräber bearbeiten (12)"]);
    expect(folge?.direkt).toBeNull();
  });

  it("reagiert auf der Fläche des angezeigten Gebiets nur bei eigenen Arbeitseinheiten", () => {
    expect(klickfolge(start, koeln)).toBeNull();
    expect(klickfolge(ab(mitRest, "grab"), mitRest)).toMatchObject({
      direkt: null,
      text: "Was möchten Sie tun?",
    });
  });
});

describe("gebietAmZeiger", () => {
  const stufe = ab(koeln);
  const flaeche = (gebietId: number, groesse: number) => ({ gebietId, groesse });

  it("nimmt die kleinste Fläche, nicht die Beschriftung eines Nachbarn", () => {
    expect(gebietAmZeiger(stufe, [flaeche(512, 100), flaeche(9, 10), flaeche(20, 4)], [533])).toBe(20);
  });

  it("nimmt die Beschriftung vor dem angezeigten Gebiet", () => {
    expect(gebietAmZeiger(stufe, [flaeche(512, 100)], [512, 9])).toBe(9);
    expect(gebietAmZeiger(stufe, [flaeche(512, 100)], [])).toBe(512);
    expect(gebietAmZeiger(stufe, [], [])).toBeNull();
  });
});

describe("Editor", () => {
  it("bildet /editor/<thema>/<featureType>/<einheit_id> und maskiert die Teile", () => {
    expect(editorAdresse("friedhoefe", { featureType: "grab", einheitId: 167 })).toBe("/editor/friedhoefe/grab/167");
    expect(editorFenster({ featureType: "grab", einheitId: 167 })).toBe("editor-grab-167");
    expect(editorAdresse("a/b", { featureType: "c?d", einheitId: 1 })).toBe("/editor/a%2Fb/c%3Fd/1");
  });
});
