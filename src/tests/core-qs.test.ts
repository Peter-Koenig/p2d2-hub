// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import { pruefeAnmeldung, pruefeEntscheidung, pruefeQs1Recht } from "@p2d2/core/qs";
import { PRUEFPUNKTE, type ApiFehler, type Aufrufer } from "@p2d2/core/sitzungen";

const mitOsm = { osm: { elementtyp: "area" as const, tags: {} } };
const alle = Object.fromEntries(PRUEFPUNKTE.map((p) => [p, true]));
const fehler = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as ApiFehler).code;
  }
  return "kein Fehler";
};

describe("pruefeEntscheidung", () => {
  it("verlangt je Klasse die passenden Prüfpunkte und übernimmt nur diese", () => {
    const { osm_uebernahme: _, ...ohneOsm } = alle;
    expect(fehler(() => pruefeEntscheidung(mitOsm, { versionNr: 1, ergebnis: "bestanden", checkliste: ohneOsm }))).toBe("PRUEFLISTE_UNVOLLSTAENDIG");
    expect(pruefeEntscheidung({}, { versionNr: 1, ergebnis: "bestanden", checkliste: { ...alle, sonst: true } }).checkliste).toEqual(ohneOsm);
  });

  it("nimmt Mängel nur mit bekanntem Punkt und Beschreibung an", () => {
    const mit = (m: unknown) => () => pruefeEntscheidung({}, { versionNr: 1, ergebnis: "maengel", maengel: [m] });
    expect(mit({ feature: null, punkt: "attribute", beschreibung: " Name fehlt " })().maengel).toEqual([{ feature: null, punkt: "attribute", beschreibung: "Name fehlt" }]);
    for (const m of [null, {}, { punkt: "osm_uebernahme", beschreibung: "x" }, { punkt: "attribute", beschreibung: "" }, { punkt: "attribute", beschreibung: "x", feature: "1' OR 1=1" }]) {
      expect(fehler(mit(m)), JSON.stringify(m)).toBe("MAENGEL_FEHLEN");
    }
    expect(fehler(mit({ punkt: "attribute", beschreibung: "x".repeat(501) }))).toBe("KOMMENTAR_UNGUELTIG");
  });

  it("weist unvollständige Anfragen ab", () => {
    for (const body of [null, {}, { versionNr: 0, ergebnis: "bestanden" }, { versionNr: "1", ergebnis: "bestanden" }, { versionNr: 1, ergebnis: "toString" }]) {
      expect(fehler(() => pruefeEntscheidung({}, body)), JSON.stringify(body)).toBe("ANFRAGE_UNGUELTIG");
    }
  });
});

describe("Rechte der QS-1", () => {
  const person = (berechtigt: boolean): Aufrufer => ({ tokenHash: null, person: { akteur: "iss#1", berechtigt, wpNamen: [] } });
  it("unterscheidet Anmeldung und Prüfrecht", () => {
    expect(fehler(() => pruefeAnmeldung({ tokenHash: "x", person: null }))).toBe("NICHT_ANGEMELDET");
    expect(pruefeAnmeldung(person(false))).toBe("iss#1");
    expect(fehler(() => pruefeQs1Recht(person(false)))).toBe("KEIN_RECHT");
    expect(pruefeQs1Recht(person(true))).toBe("iss#1");
  });
});
