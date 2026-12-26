// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import {
  importprofilSchema,
  leseGeojson,
  leseGml,
  ordneZu,
  passendeGeometrie,
  pruefeProfil,
  pruefeWert,
} from "../../packages/core/src/import";
import { findeKlasse } from "../../packages/core/src/klassen";

const klasse = findeKlasse("fahrradstaender")!;
const profil = importprofilSchema.parse({
  quelle: { name: "test-anlagen", format: "gml", objekt: "Anlage", achsen: "nord_ost" },
  crs: "EPSG:4326",
  felder: { stellplaetze: "ANZAHL", bauart: "TYP", ueberdacht: "DACH" },
  werte: { ueberdacht: { J: "yes", N: "no" } },
  schluessel: "NR",
});
const gml = (inhalt: string) =>
  `<c:Sammlung xmlns:c="urn:x" xmlns:gml="http://www.opengis.net/gml/3.2">${inhalt}</c:Sammlung>`;
const anlage = (felder: string, geometrie = '<gml:Point><gml:pos>50.94 6.95</gml:pos></gml:Point>') =>
  `<gml:featureMember><c:Anlage>${felder}<c:LAGE>${geometrie}</c:LAGE></c:Anlage></gml:featureMember>`;
const lese = (geometrie: string, achsen: "ost_nord" | "nord_ost" = "ost_nord") =>
  leseGml(gml(anlage("<c:NR>1</c:NR>", geometrie)), { ...profil.quelle, achsen })[0]!;

describe("GML lesen", () => {
  it("liest Felder ohne Namensraum und tauscht die Achsen laut Profil", () => {
    const [o] = leseGml(gml(anlage("<c:NR> 7 </c:NR><c:TYP>stands</c:TYP><c:DACH/>")), profil.quelle);
    expect(o).toEqual({
      nr: 1,
      felder: { NR: "7", TYP: "stands", DACH: null },
      geometrie: { type: "Point", coordinates: [6.95, 50.94] },
    });
  });

  it("liest Polygone mit Löchern und lässt eine dritte Koordinate weg", () => {
    const o = lese(
      `<gml:Polygon srsDimension="3"><gml:exterior><gml:LinearRing><gml:posList>0 0 9 4 0 9 4 4 9 0 0 9</gml:posList></gml:LinearRing></gml:exterior>
       <gml:interior><gml:LinearRing><gml:posList>1 1 9 2 1 9 2 2 9 1 1 9</gml:posList></gml:LinearRing></gml:interior></gml:Polygon>`,
    );
    expect(o.geometrie).toEqual({
      type: "Polygon",
      coordinates: [[[0, 0], [4, 0], [4, 4], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 1]]],
    });
  });

  it("liest MultiSurface und GML 2 mit coordinates", () => {
    const ring = "<gml:LinearRing><gml:coordinates>0,0 4,0 4,4 0,0</gml:coordinates></gml:LinearRing>";
    expect(lese(`<gml:MultiPolygon><gml:polygonMember><gml:Polygon><gml:outerBoundaryIs>${ring}</gml:outerBoundaryIs></gml:Polygon></gml:polygonMember></gml:MultiPolygon>`).geometrie)
      .toEqual({ type: "MultiPolygon", coordinates: [[[[0, 0], [4, 0], [4, 4], [0, 0]]]] });
    expect(lese(`<gml:MultiSurface><gml:surfaceMember><gml:Polygon><gml:exterior>${ring}</gml:exterior></gml:Polygon></gml:surfaceMember></gml:MultiSurface>`).geometrie?.type)
      .toBe("MultiPolygon");
  });

  it("meldet nicht unterstützte Geometrien je Objekt, statt abzubrechen", () => {
    const o = lese("<gml:Curve><gml:segments/></gml:Curve>");
    expect(o.geometrie).toBeNull();
    expect(o.geometrieFehler).toMatch(/Curve/);
    expect(lese("<gml:Point><gml:pos>50.9 x</gml:pos></gml:Point>").geometrieFehler).toBe("Koordinaten nicht lesbar");
  });

  it("bricht bei kaputtem XML ab", () => {
    expect(() => leseGml("<a><b></a>", profil.quelle)).toThrow(/GML nicht lesbar/);
  });
});

describe("GeoJSON lesen", () => {
  it("macht aus allen Werten Text und behält null", () => {
    const text = JSON.stringify({
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: { a: 4, b: "", c: true, d: null }, geometry: { type: "Point", coordinates: [50.9, 6.9] } }],
    });
    expect(leseGeojson(text, { ...profil.quelle, format: "geojson" })).toEqual([
      { nr: 1, felder: { a: "4", b: null, c: "true", d: null }, geometrie: { type: "Point", coordinates: [6.9, 50.9] } },
    ]);
    expect(() => leseGeojson('{"type":"Feature"}', profil.quelle)).toThrow(/FeatureCollection/);
  });
});

describe("Felder zuordnen", () => {
  const objekt = (felder: Record<string, string | null>, nr = 1) => ({
    nr,
    felder: { NR: String(nr), ANZAHL: null, TYP: null, DACH: null, ...felder },
    geometrie: { type: "Point" as const, coordinates: [6.95, 50.94] },
  });

  it("übersetzt Werte und meldet unzulässige, ohne sie zu übernehmen", () => {
    const { zeilen, meldungen } = ordneZu(klasse, profil, [objekt({ ANZAHL: "10-20", TYP: "stands", DACH: "J" })]);
    expect(zeilen[0]).toMatchObject({ schluessel: "1", attribute: { bauart: "stands", ueberdacht: "yes" } });
    expect(zeilen[0]!.attribute).not.toHaveProperty("stellplaetze");
    expect(meldungen).toEqual([{ nr: 1, schluessel: "1", grund: "zahl", attribut: "stellplaetze", wert: "10-20" }]);
  });

  it("unterscheidet leere Werte von unzulässigen", () => {
    expect(ordneZu(klasse, profil, [objekt({ TYP: null })]).zeilen[0]!.attribute).toEqual({
      stellplaetze: null, bauart: null, ueberdacht: null,
    });
  });

  it("lehnt Objekte ohne passende Geometrie ab", () => {
    const linie = { ...objekt({}), geometrie: { type: "LineString" as const, coordinates: [[0, 0], [1, 1]] } };
    const { zeilen, meldungen } = ordneZu(klasse, profil, [linie, { ...objekt({}, 2), geometrie: null }]);
    expect(zeilen).toEqual([]);
    expect(meldungen.map((m) => m.grund)).toEqual(["geometrietyp", "geometrie_fehlt"]);
  });

  it("bricht ab, wenn ein Feld des Profils in der ganzen Lieferung fehlt", () => {
    const o = { nr: 1, felder: { NR: "1", TYP: "stands" }, geometrie: null };
    expect(() => ordneZu(klasse, profil, [o])).toThrow("Felder fehlen in der Lieferung: ANZAHL, DACH");
  });

  it("hebt Einzelgeometrien auf den Multi-Typ der Klasse", () => {
    const flaeche = { type: "Polygon" as const, coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] };
    expect(passendeGeometrie(flaeche, "MultiPolygon")).toEqual({ type: "MultiPolygon", coordinates: [flaeche.coordinates] });
    expect(passendeGeometrie(flaeche, "Point")).toBeNull();
  });

  it("prüft Datum und Zahl streng", () => {
    expect(pruefeWert({ typ: "datum" }, "2025-02-29")).toBe("datum");
    expect(pruefeWert({ typ: "datum" }, "2024-02-29")).toBeNull();
    expect(pruefeWert({ typ: "zahl" }, "1,5")).toBe("zahl");
    expect(pruefeWert({ typ: "zahl" }, "-1.5")).toBeNull();
  });
});

describe("Importprofil", () => {
  it("findet unbekannte Attribute und unzulässige Zielwerte", () => {
    const falsch = { ...profil, felder: { ...profil.felder, farbe: "F" }, werte: { ueberdacht: { J: "ja" } } };
    expect(pruefeProfil(klasse, falsch).sort()).toEqual([
      "Attribut farbe gibt es in fahrradstaender nicht",
      "Zielwert ja ist für ueberdacht nicht zulässig",
    ]);
    expect(pruefeProfil(klasse, profil)).toEqual([]);
  });

  it("verlangt bei GML den Elementnamen", () => {
    expect(importprofilSchema.safeParse({ ...profil, quelle: { name: "ab", format: "gml" } }).success).toBe(false);
  });
});
