// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { KLASSEN, featureKlasseSchema, findeKlasse, klassenObjekte, klassenSql } from "@p2d2/core/klassen";

describe("Klassenbeschreibungen", () => {
  it.each(KLASSEN.map((k) => [k.featureType, k] as const))("%s ist gültig", (_name, klasse) => {
    expect(() => featureKlasseSchema.parse(klasse)).not.toThrow();
  });

  it("sind eindeutig nach featureType und Tabelle", () => {
    expect(new Set(KLASSEN.map((k) => k.featureType)).size).toBe(KLASSEN.length);
    expect(new Set(KLASSEN.map((k) => k.name)).size).toBe(KLASSEN.length);
  });

  it("Grabflure und Gräber sind getrennte Kategorien mit eigener Kachel", () => {
    expect([findeKlasse("grabflur")!.thema, findeKlasse("grab")!.thema]).toEqual(["grabflure", "friedhoefe"]);
    for (const { thema } of KLASSEN) expect(existsSync(join(__dirname, `../content/kategorien/${thema}.md`)), thema).toBe(true);
  });

  it("leiten Tabellen, Schlüsselspalte und Layer ab", () => {
    expect(klassenObjekte(findeKlasse("grab")!)).toEqual({
      tabelle: "p2d2_graeber",
      versionen: "p2d2_graeber_versionen",
      entwurf: "p2d2_graeber_entwurf",
      fkSpalte: "grab_id",
      layer: { aktuell: "graeber", versionen: "graeber_versionen", entwurf: "graeber_entwurf" },
    });
  });

  const basis = findeKlasse("grabflur")!;
  const attribut = basis.attribute[0];
  it.each([
    ["internes Attribut bearbeitbar", { ...attribut, klasse: "intern", osmTag: undefined }],
    ["OSM-Tag an Verwaltungsattribut", { ...attribut, klasse: "verwaltung" }],
    ["Auswahl ohne Werte", { ...attribut, typ: "auswahl" }],
    ["Spaltenname mit Sonderzeichen", { ...attribut, name: "a; drop" }],
  ])("lehnt ab: %s", (_name, falsch) => {
    expect(featureKlasseSchema.safeParse({ ...basis, attribute: [falsch] }).success).toBe(false);
  });

  it("lehnt doppelte Attributnamen und unbekannte Felder ab", () => {
    expect(featureKlasseSchema.safeParse({ ...basis, attribute: [attribut, attribut] }).success).toBe(false);
    expect(featureKlasseSchema.safeParse({ ...basis, unbekannt: 1 }).success).toBe(false);
  });
});

describe("klassenSql", () => {
  it("maskiert Hochkommas", () => {
    const sql = klassenSql([{ ...findeKlasse("grabflur")!, label: "Flur 'A'" }]);
    expect(sql).toContain("'Flur ''A'''");
  });

  it("schreibt NULL für Klassen ohne OSM-Abbildung", () => {
    const { osm: _osm, ...ohne } = findeKlasse("grabflur")!;
    expect(klassenSql([ohne])).toMatch(/,\n {3}NULL\)\nON CONFLICT/);
  });
});
