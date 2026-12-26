// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { describe, expect, it, vi } from "vitest";
import type { Point, Polygon } from "geojson";
import {
  Arbeitsstand,
  ohneRundung,
  Sicherung,
  SitzungsClient,
  SitzungsFehler,
  SpeicherJournal,
  type EditorFeature,
  type Sicherungsstatus,
} from "../../packages/core/src/editor";

const punkt = (x: number, y = 50): Point => ({ type: "Point", coordinates: [x, y] });
const feature = (id: string, seq: number | null = null): EditorFeature => ({
  id, geometry: punkt(6), properties: { bauart: null, plaetze: 4 }, seq, osmAbgeleitet: false,
});
const stand = (...ids: string[]) => new Arbeitsstand(ids.map((id) => feature(id)), 0);

describe("Arbeitsstand", () => {
  it("nummeriert Änderungen fortlaufend und erkennt gleiche Stände", () => {
    const s = new Arbeitsstand([feature("a"), feature("b", 7)], 7);
    expect(s.aendere("a", { geometry: punkt(7) })?.seq).toBe(8);
    expect(s.aendere("a", { geometry: punkt(7) })).toBeNull();
    expect(s.aendere("a", { properties: { plaetze: 4 } })).toBeNull();
    expect(s.aendere("x", { geometry: punkt(7) })).toBeNull();
    expect([s.geaendert, s.offen, s.letzteSeq]).toEqual([2, 1, 8]);
  });

  it("macht rückgängig und wiederholt, jeweils mit neuer Nummer", () => {
    const s = stand("a");
    s.aendere("a", { geometry: punkt(7) });
    expect(s.rueckgaengig()).toMatchObject({ geometry: punkt(6), seq: 2 });
    expect(s.wiederholen()).toMatchObject({ geometry: punkt(7), seq: 3 });
    s.rueckgaengig();
    s.aendere("a", { geometry: punkt(8) });
    expect([s.kannVor, s.kannZurueck, s.wiederholen()]).toEqual([false, true, null]);
  });

  it("zählt Rückgängiges nicht als geändert, sichert es aber", () => {
    const s = stand("a", "b");
    s.aendere("a", { geometry: punkt(7) });
    expect(s.geaendert).toBe(1);
    s.rueckgaengig();
    expect([s.geaendert, s.offen]).toEqual([0, 1]);
    s.wiederholen();
    expect(s.geaendert).toBe(1);
    // Fortgesetzte Sitzung: Der Server kennt den Vergleich
    expect(new Arbeitsstand([{ ...feature("a", 2), geaendert: false }, { ...feature("b", 3), geaendert: true }], 3).geaendert).toBe(1);
  });

  it("lässt ein während des Sicherns geändertes Feature offen", () => {
    const s = stand("a", "b");
    s.aendere("a", { geometry: punkt(7) });
    s.aendere("b", { geometry: punkt(7) });
    const gesendet = s.zuSichern();
    s.aendere("a", { geometry: punkt(8) });
    s.bestaetige(gesendet);
    expect(s.zuSichern().map((f) => [f.id, f.seq])).toEqual([["a", 3]]);
  });

  it("übernimmt aus dem Journal nur neuere Stände bekannter Features", () => {
    const s = new Arbeitsstand([feature("a", 5), feature("b")], 5);
    expect(s.stelleWiederHer([feature("a", 5), feature("b", 9), feature("fremd", 9)])).toBe(1);
    expect(s.aendere("a", { geometry: punkt(1) })?.seq).toBe(10);
    expect(s.zuSichern().map((f) => f.id)).toEqual(["b", "a"]);
  });
});

describe("ohneRundung", () => {
  it("behält unveränderte Stützpunkte genau, übernimmt verschobene und neue", () => {
    const alt: Polygon = { type: "Polygon", coordinates: [[[6.123456789012, 50.1], [6.2, 50.1], [6.2, 50.2], [6.123456789012, 50.1]]] };
    const neu: Polygon = {
      type: "Polygon",
      coordinates: [[[6.1234567890121, 50.1000000000004], [6.15, 50.09], [6.2000001, 50.1], [6.2, 50.2000000000001], [6.1234567890121, 50.1000000000004]]],
    };
    expect(ohneRundung(alt, neu).coordinates).toEqual([[[6.123456789012, 50.1], [6.15, 50.09], [6.2000001, 50.1], [6.2, 50.2], [6.123456789012, 50.1]]]);
  });
});

describe("Sicherung", () => {
  const bearbeitbar = ["bauart", "plaetze"];
  const antwort = { gespeichert: 1, veraltet: [], letzteSeq: 1, ablauf: "2026-12-22T04:00:00Z", zustand: "active" };
  function aufbau(s: Arbeitsstand, client: Partial<Record<"sichere" | "herzschlag" | "zustand" | "sichereBeimVerlassen", unknown>>) {
    const timer: { fn: () => void; ms: number }[] = [];
    const meldungen: Sicherungsstatus[] = [];
    const sicherung = new Sicherung({
      client: { sichere: vi.fn(async () => antwort), herzschlag: vi.fn(async () => antwort), zustand: vi.fn(async () => antwort), sichereBeimVerlassen: vi.fn(() => 0), ...client } as never,
      stand: s, sitzung: 1, bearbeitbar, portion: 2, melde: (m) => meldungen.push(m),
      zeitgeber: { setTimeout: (fn, ms) => timer.push({ fn, ms }), clearTimeout: () => {} },
    });
    return { sicherung, timer, letzte: () => meldungen.at(-1)! };
  }

  it("sendet in Portionen, danach nur noch ein Lebenszeichen", async () => {
    const s = stand("a", "b", "c");
    for (const id of ["a", "b", "c"]) s.aendere(id, { geometry: punkt(7) });
    const sichere = vi.fn(async () => antwort);
    const herzschlag = vi.fn(async () => antwort);
    const { sicherung, letzte } = aufbau(s, { sichere, herzschlag });
    await sicherung.jetzt();
    expect(sichere.mock.calls.map((c) => (c as unknown as [number, unknown[]])[1].length)).toEqual([2, 1]);
    expect(herzschlag).not.toHaveBeenCalled();
    expect(letzte()).toMatchObject({ art: "gesichert", offen: 0, ablauf: new Date(antwort.ablauf) });
    await sicherung.jetzt();
    expect(herzschlag).toHaveBeenCalledOnce();
  });

  it("verlängert ohne Eingaben nicht und bemerkt das Ende", async () => {
    const herzschlag = vi.fn(async () => antwort);
    let zustand = "active";
    const { sicherung, timer, letzte } = aufbau(stand("a"), { herzschlag, zustand: async () => ({ ...antwort, zustand }) });
    const lauf = async () => {
      timer.at(-1)!.fn();
      await new Promise((r) => setTimeout(r));
    };
    sicherung.starte();
    await lauf();
    expect(herzschlag).not.toHaveBeenCalled();
    sicherung.eingabe();
    await lauf();
    expect(herzschlag).toHaveBeenCalledOnce();
    await lauf();
    expect(herzschlag).toHaveBeenCalledOnce();
    zustand = "expired";
    await lauf();
    expect(letzte().art).toBe("beendet");
  });

  it("wartet nach Störungen länger und behält die Änderungen", async () => {
    const s = stand("a");
    s.aendere("a", { geometry: punkt(7) });
    let kaputt = true;
    const { sicherung, timer, letzte } = aufbau(s, {
      sichere: async () => {
        if (kaputt) throw new SitzungsFehler(503, "BELEGT", "belegt");
        return antwort;
      },
    });
    sicherung.starte();
    await expect(sicherung.jetzt()).rejects.toMatchObject({ code: "BELEGT" });
    await expect(sicherung.jetzt()).rejects.toThrow();
    expect(timer.map((t) => t.ms)).toEqual([60_000, 5_000, 10_000]);
    expect(letzte()).toMatchObject({ art: "gestoert", offen: 1 });
    kaputt = false;
    await sicherung.jetzt();
    expect(letzte().art).toBe("gesichert");
    expect(timer.at(-1)!.ms).toBe(60_000);
  });

  it("stellt abgelehnte Features zurück, bis sie geändert werden, und sendet die übrigen", async () => {
    const s = stand("a", "b");
    s.aendere("a", { properties: { bauart: "falsch", plaetze: 4 } });
    s.aendere("b", { geometry: punkt(7) });
    const gesendet: string[][] = [];
    const { sicherung, letzte } = aufbau(s, {
      sichere: async (_: number, features: EditorFeature[]) => {
        gesendet.push(features.map((f) => f.id));
        if (features.some((f) => f.properties.bauart === "falsch")) {
          throw new SitzungsFehler(422, "ENTWURF_UNGUELTIG", "unzulässig", { felder: [{ feature: "a", feld: "bauart", grund: "nicht in der Auswahl" }] });
        }
        return antwort;
      },
    });
    await expect(sicherung.jetzt()).rejects.toThrow("bauart: nicht in der Auswahl");
    expect(gesendet).toEqual([["a", "b"], ["b"]]);
    expect([...letzte().abgelehnt.keys()]).toEqual(["a"]);
    s.aendere("a", { properties: { bauart: "rack", plaetze: 4 } });
    await sicherung.jetzt();
    expect(gesendet.at(-1)).toEqual(["a"]);
    expect(letzte()).toMatchObject({ art: "gesichert", offen: 0 });
  });

  it("hält an, wenn die Sitzung beendet ist", async () => {
    const s = stand("a");
    s.aendere("a", { geometry: punkt(7) });
    const sichere = vi.fn(async () => Promise.reject(new SitzungsFehler(410, "SITZUNG_BEENDET", "vorbei")));
    const { sicherung, letzte } = aufbau(s, { sichere });
    await expect(sicherung.jetzt()).rejects.toMatchObject({ art: "beendet" });
    await expect(sicherung.jetzt()).rejects.toThrow();
    expect(sichere).toHaveBeenCalledOnce();
    expect(letzte()).toMatchObject({ art: "beendet", offen: 1 });
  });
});

describe("SitzungsClient", () => {
  it("sendet nur bearbeitbare Attribute und übersetzt Fehler", async () => {
    const hole = vi.fn(async () => new Response(JSON.stringify({ error: "EINHEIT_BELEGT", message: "belegt", ablauf: "x" }), { status: 409 }));
    const client = new SitzungsClient("/api/editor", hole as never);
    const f = { ...feature("a", 3), properties: { bauart: null, intern: "x" } };
    await expect(client.sichere(5, [f], ["bauart", "gesperrt"])).rejects.toMatchObject({ code: "EINHEIT_BELEGT", art: "abgelehnt", details: { ablauf: "x" } });
    const [url, init] = hole.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/editor/sessions/5/entwurf");
    expect(JSON.parse(init.body as string).features[0]).toEqual({ id: "a", seq: 3, osmAbgeleitet: false, geometry: punkt(6), properties: { bauart: null } });
  });

  it("bleibt beim Verlassen unter der Grenze des Browsers", () => {
    const hole = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    const client = new SitzungsClient("/api/editor", hole as never);
    const viele = Array.from({ length: 1000 }, (_, i) => feature(`id-${i}`, i + 1));
    const n = client.sichereBeimVerlassen(5, viele, ["bauart", "plaetze"]);
    expect(n).toBeGreaterThan(100);
    expect(n).toBeLessThan(1000);
    expect((hole.mock.calls[0]![1].body as string).length).toBeLessThan(64 * 1024);
    expect(hole.mock.calls[0]![1].keepalive).toBe(true);
  });

  it("meldet Netzfehler als vorübergehend", async () => {
    const client = new SitzungsClient("", (async () => Promise.reject(new TypeError("x"))) as never);
    await expect(client.herzschlag(1)).rejects.toMatchObject({ status: 0, art: "spaeter" });
  });
});

describe("Journal im Speicher", () => {
  it("liefert je Sitzung die neueren Stände", async () => {
    const j = new SpeicherJournal();
    await j.schreibe(1, [feature("a", 1), feature("b", 2)]);
    await j.schreibe(1, [feature("a", 3)]);
    await j.schreibe(2, [feature("c", 9)]);
    expect((await j.lies(1, 2)).map((f) => f.id)).toEqual(["a"]);
    await j.loesche(1);
    expect(await j.lies(1, 0)).toEqual([]);
  });
});
