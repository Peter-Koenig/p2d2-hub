// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Add-on p2d2Quellen: Dialog mit Quellenangaben hält sich kurz und stört andere Meldungen nicht
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blendeAus, istQuellenangabe, nurQuellen } from "../../supplement/masterportal/addons/p2d2Quellen/js/quellen.js";

const lies = (p: string) => readFileSync(p, "utf8");
const QUELLE = { content: "© OpenStreetMap", category: "info", title: "OpenStreetMap", onceInSession: true };
const FEHLER = { content: "Layer nicht geladen", category: "error", multipleAlert: true };
const AUS_CONFIG = { ...QUELLE, initial: true };

describe("p2d2Quellen: Erkennung", () => {
  it("nimmt nur Meldungen aus showLayerAttributions", () => {
    const typ = "Alerting/addSingleAlert";
    expect(istQuellenangabe({ type: typ, payload: QUELLE })).toBe(true);
    for (const payload of [FEHLER, AUS_CONFIG, "Text", undefined]) expect(istQuellenangabe({ type: typ, payload })).toBe(false);
    expect(istQuellenangabe({ type: "Alerting/cleanup", payload: QUELLE })).toBe(false);
  });

  it("schließt nicht, sobald eine andere Meldung dabei ist", () => {
    expect(nurQuellen([{ content: [QUELLE, QUELLE] }])).toBe(true);
    expect(nurQuellen([{ content: [FEHLER] }, { content: [QUELLE] }])).toBe(false);
    expect(nurQuellen([])).toBe(false);
  });
});

describe("p2d2Quellen: Ausblenden", () => {
  /** Nur was blendeAus vom Dialog des Portals braucht; das echte Element prüft der Browsertest. */
  const dialog = () => {
    const hoerer = new Map<string, (e: unknown) => void>();
    const zeilen: { textContent?: string }[] = [];
    const drin = {}, inhalt = { contains: (e: unknown) => e === drin, append: (z: object) => void zeilen.push(z) };
    const zu = vi.fn();
    const el = {
      style: {} as Record<string, string>,
      querySelector: (s: string) => (s === ".modal-content" ? inhalt : { click: zu }),
      addEventListener: (n: string, f: (e: unknown) => void) => void hoerer.set(n, f),
      removeEventListener: (n: string) => void hoerer.delete(n),
    };
    vi.stubGlobal("document", { createElement: () => ({ textContent: "", remove() { zeilen.splice(zeilen.indexOf(this), 1); } }) });
    return { el: el as unknown as HTMLElement, style: el.style, zeilen, zu, drin, sende: (n: string, target: unknown = {}) => hoerer.get(n)?.({ target }) };
  };
  const optionen = { hinweis: "Click to keep open", darfSchliessen: () => true };
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it("zeigt den Hinweis, verblasst nach einer Sekunde und schließt über den Knopf des Portals", () => {
    const d = dialog();
    blendeAus(d.el, optionen);
    expect(d.zeilen.map((z) => z.textContent)).toEqual(["Click to keep open"]);
    vi.advanceTimersByTime(999);
    expect(d.style.opacity).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect([d.style.opacity, d.zu.mock.calls.length]).toEqual(["0", 0]);
    vi.advanceTimersByTime(600);
    expect(d.zu).toHaveBeenCalledOnce();
  });

  it("bleibt nach einem Klick hinein oder mit Tastaturfokus offen, auch während des Verblassens", () => {
    for (const [ereignis, nach] of [["pointerdown", 500], ["pointerdown", 1300], ["focusin", 500]] as const) {
      const d = dialog();
      blendeAus(d.el, optionen);
      vi.advanceTimersByTime(nach);
      d.sende(ereignis, d.drin);
      vi.advanceTimersByTime(60_000);
      expect([d.zu.mock.calls.length, d.style.opacity, d.zeilen.length], `${ereignis} nach ${nach}`).toEqual([0, "", 0]);
    }
  });

  it("schließt bei einem Klick daneben sofort und nur einmal", () => {
    const d = dialog();
    blendeAus(d.el, optionen);
    d.sende("pointerdown");
    vi.advanceTimersByTime(60_000);
    expect(d.zu).toHaveBeenCalledOnce();
  });

  it("lässt den Dialog stehen, wenn inzwischen ein Fehler darin steht", () => {
    const d = dialog();
    let nur = true;
    blendeAus(d.el, { ...optionen, darfSchliessen: () => nur });
    nur = false;
    vi.advanceTimersByTime(60_000);
    expect(d.zu).not.toHaveBeenCalled();
    expect(d.zeilen).toEqual([]);
  });

  it("schließt ohne Überblendung, wenn Bewegung unerwünscht ist", () => {
    const d = dialog();
    blendeAus(d.el, { ...optionen, sofort: true });
    vi.advanceTimersByTime(1000);
    expect([d.zu.mock.calls.length, d.style.transition]).toEqual([1, undefined]);
  });
});

it("p2d2Quellen ist als javascript registriert", () => {
  expect(JSON.parse(lies("supplement/masterportal/addons/addonsConf.json")).p2d2Quellen).toEqual({ type: "javascript" });
  expect(lies("supplement/masterportal/portal/config.js.template")).toMatch(/addons:.*"p2d2Quellen"/);
});
