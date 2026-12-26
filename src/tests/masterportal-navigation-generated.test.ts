// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Erzeugte Module des Add-ons p2d2Selector: aktuell, eigenständig, gleiches Verhalten wie die Quelle.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { MODULE, buildModule } from "../../scripts/generate-masterportal-navigation.mjs";
import * as quelle from "../../packages/core/src/navigation";
import * as erzeugt from "../../supplement/masterportal/addons/p2d2Selector/js/navigation.js";

const ROOT = join(__dirname, "../..");

describe.each(MODULE.map((m) => [basename(m.ziel), m] as const))("js/%s (erzeugt)", (_, { quelle: datei, ziel }) => {
  const generated = readFileSync(ziel, "utf8");

  it("entspricht der Quelle in packages/core", () => {
    expect(generated === buildModule(datei), "veraltet, neu erzeugen: npm run generate:masterportal-navigation").toBe(true);
  });

  it("ist als erzeugt gekennzeichnet und importiert nichts", () => {
    expect(generated).toContain("ERZEUGT, nicht ändern");
    expect(generated).not.toMatch(/^\s*import\b|\bimport\(|\brequire\(/m);
  });
});

describe("js/navigation.js (erzeugt)", () => {
  it("exportiert dieselben Funktionen und Werte", () => {
    expect(Object.keys(erzeugt).sort()).toEqual(Object.keys(quelle).sort());
  });

  it("liefert dieselben Ergebnisse", () => {
    const zeile = (gebiet_id: number, eltern_id: number | null, klassen: unknown[]) => ({
      thema: "friedhoefe",
      gebiet_id,
      eltern_id,
      ebene: "Friedhof",
      bezeichnung: `Gebiet ${gebiet_id}`,
      ist_kommune: eltern_id === null,
      anzahl: 10,
      klassen: JSON.stringify(klassen),
    });
    const grab = { feature_type: "grab", label: "Grab", mehrzahl: "Gräber", anzahl: 9000, weiter: true, einheit_id: null, rest: [] };
    const flur = { feature_type: "grabflur", label: "Grabflur", mehrzahl: "Grabflure", anzahl: 87, weiter: false, einheit_id: 2, rest: [] };
    const lauf = (m: typeof quelle) => {
      const kommune = m.parseGebiet(zeile(512, null, [grab]));
      const friedhof = m.parseGebiet(zeile(9, 512, [grab, flur]));
      const oben = { gebiet: kommune, klasse: null };
      const folge = m.klickfolge(oben, friedhof);
      return {
        cql: m.bestandCql("friedhoefe", "de-L'x"),
        leer: m.containerZeile("friedhoefe", { id: 3, name: "Leer" }, []),
        kommune: m.kommuneZeile("friedhoefe", "Bonn", []),
        folge,
        texte: folge?.schritte.map(m.schrittText),
        ziele: folge?.schritte.map((s) => m.schrittZiel(friedhof, s)),
        titel: m.stufenText({ gebiet: friedhof, klasse: "grab" }),
        karte: m.kartenText(oben, friedhof),
      };
    };
    expect(lauf(erzeugt as unknown as typeof quelle)).toEqual(lauf(quelle));
  });

  it("der Generator lehnt eine Quelle mit Importen ab", () => {
    expect(() => buildModule(join(ROOT, "packages/core/src/navigation/index.ts"))).toThrow("darf nichts importieren");
  });
});
