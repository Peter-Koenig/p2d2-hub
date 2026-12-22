// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it } from "vitest";
import { eigenesZiel } from "../lib/auth/return-to";

const ORIGIN = "https://p2d2.example";

describe("eigenesZiel", () => {
  it("behält Seiten der Anwendung mit Parametern", () => {
    expect(eigenesZiel("/editor/friedhoefe/grab/14?a=1#x", ORIGIN)).toBe("/editor/friedhoefe/grab/14?a=1#x");
    expect(eigenesZiel(`${ORIGIN}/verwaltung`, ORIGIN)).toBe("/verwaltung");
    expect(eigenesZiel(null, ORIGIN)).toBe("/");
  });

  it.each([
    "https://fremd.example/", "//fremd.example", "/\\fremd.example", "\\\\fremd.example", "/.//fremd.example", "/a/..//fremd.example",
    "/\t/fremd.example", "javascript:alert(1)", "https://p2d2.example.fremd.example", "https://p2d2.example@fremd.example", "http://[",
  ])("führt nie auf eine fremde Seite: %j", (ziel) => {
    const ergebnis = eigenesZiel(ziel, ORIGIN);
    expect(new URL(ergebnis, ORIGIN).origin).toBe(ORIGIN);
    expect(ergebnis).toMatch(/^\/(?!\/)/);
  });
});
