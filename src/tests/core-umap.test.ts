// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { UmapKarte, ebenenname, istUmapLink, kartenkennung, ortsname } from "@p2d2/core/umap";
import { ankuendigungstext, type AnkuendigungsEinheit } from "../lib/editor/ankuendigung";

const GEHEIM = "7:Ab_c-9xYz";
const inhalt = { name: "Köln · Friedhof Deutz · Grabflure", beschreibung: "Probe", geojson: '{"type":"FeatureCollection","features":[]}' };

describe("Bearbeitungslink", () => {
  it.each([
    ["https://umap.example.org/de/map/anonymous-edit/7:Ab", true],
    ["https://umap.example.org/map/anonymous-edit/7:Ab", true],
    ["https://umap.example.org/de/map/karte_7", false],
    ["aus", false],
    ["", false],
    [undefined, false],
  ])("%s", (link, gueltig) => expect(istUmapLink(link)).toBe(gueltig));

  it("nennt dieselbe Karte wie die öffentliche Adresse", () => {
    expect(kartenkennung("https://umap.example.org/de/map/anonymous-edit/7:Ab")).toBe("https://umap.example.org/7");
    expect(kartenkennung("https://umap.example.org/de/map/p2d2_2-koeln_7")).toBe("https://umap.example.org/7");
    expect(kartenkennung("https://umap.example.org/de/map/karte_8")).not.toBe("https://umap.example.org/7");
  });
});

describe("Karte", () => {
  let server: Server, basis: string, ebenen: string[], share: number, mitCookie: boolean, antwort: unknown;
  let rufe: { pfad: string; kopf: IncomingMessage["headers"]; text: string }[];

  beforeEach(async () => {
    [ebenen, share, mitCookie, antwort, rufe] = [["alt"], 1, true, { id: "x" }, []];
    server = createServer((q, r) => {
      let text = "";
      q.on("data", (d) => (text += d)).on("end", () => {
        rufe.push({ pfad: q.url!, kopf: q.headers, text });
        if (q.url === `/de/map/anonymous-edit/${GEHEIM}`) return r.writeHead(302, { Location: "/de/map/karte_7", ...(mitCookie && { "Set-Cookie": "anonymous_owner|7=wert; Path=/" }) }).end();
        if (q.url!.includes("anonymous-edit")) return r.writeHead(403).end();
        r.setHeader("Content-Type", "application/json");
        r.end(JSON.stringify(q.url === "/de/map/7/geojson/" ? { properties: { datalayers: ebenen.map((id) => ({ id })), permissions: { share_status: share } } } : antwort));
      });
    });
    await new Promise<void>((f) => server.listen(0, "127.0.0.1", f));
    basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterEach(() => new Promise((f) => server.close(f)));
  const oeffne = (geheim = GEHEIM) => UmapKarte.oeffne({ link: `${basis}/de/map/anonymous-edit/${geheim}`, kennung: "p2d2-test" });

  it("legt Neues an, ersetzt Vorhandenes und weist sich aus", async () => {
    const karte = await oeffne();
    expect(karte.adresse).toBe(`${basis}/de/map/karte_7`);
    await karte.speichere("neu", inhalt);
    await karte.speichere("neu", inhalt);
    await karte.speichere("alt", inhalt);
    expect(rufe.slice(2).map((r) => r.pfad)).toEqual(["create/neu", "update/neu", "update/alt"].map((p) => `/de/map/7/datalayer/${p}/`));
    const { kopf, text } = rufe[2];
    expect(kopf["user-agent"]).toBe("p2d2-test");
    expect(kopf.cookie).toBe(`anonymous_owner|7=wert; csrftoken=${kopf["x-csrftoken"]}`);
    expect(text).toContain(inhalt.name);
  });

  it("leert eine Ebene, bevor sie sie löscht, und lässt fehlende in Ruhe", async () => {
    const karte = await oeffne();
    await karte.loesche("alt");
    await karte.loesche("alt");
    await karte.loesche("fremd");
    expect(rufe.slice(2).map((r) => r.pfad)).toEqual(["/de/map/7/datalayer/update/alt/", "/de/map/7/datalayer/delete/alt/"]);
    expect(rufe[2].text).toContain('"features":[]');
  });

  it("erkennt Entwürfe", async () => {
    share = 0;
    expect((await oeffne()).oeffentlich).toBe(false);
  });

  it("meldet Fehler ohne den Link", async () => {
    await expect(oeffne("7:falsch")).rejects.toThrow(/^Die uMap kennt den Bearbeitungslink nicht\.$/);
    mitCookie = false;
    await expect(oeffne()).rejects.toThrow("gehört einem Konto");
    mitCookie = true;
    const karte = await oeffne();
    antwort = { login_required: "/login" };
    await expect(karte.speichere("neu", inhalt)).rejects.toThrow("nicht angenommen");
    await new Promise((f) => server.close(f));
    const fehler = await oeffne().catch((e) => e);
    expect(fehler.message).toBe("Die uMap ist nicht erreichbar.");
    expect(JSON.stringify([fehler.cause, fehler.stack])).not.toContain(GEHEIM);
    server = createServer();
    await new Promise<void>((f) => server.listen(0, "127.0.0.1", f));
  });
});

describe("Namen", () => {
  it.each([
    [{ bezeichnung: "Deutz", ebene: "Friedhof", adminLevel: null }, "Friedhof Deutz"],
    [{ bezeichnung: "Nordfriedhof", ebene: "Friedhof", adminLevel: null }, "Nordfriedhof"],
    [{ bezeichnung: "Deutz", ebene: "Stadtteil", adminLevel: 10 }, "Stadtteil Deutz (admin_level 10)"],
    [{ bezeichnung: "Köln", ebene: null, adminLevel: null }, "Köln"],
  ])("%j", (angaben, name) => expect(ortsname(angaben)).toBe(name));

  it("kennzeichnet Demodaten", () => {
    const angaben = { kommune: "Köln", bezeichnung: "Deutz", ebene: "Friedhof", adminLevel: null, klasse: "Grabflure" };
    expect(ebenenname({ ...angaben, demodaten: false })).toBe("Köln · Friedhof Deutz · Grabflure");
    expect(ebenenname({ ...angaben, demodaten: true })).toBe("Demodaten · Köln · Friedhof Deutz · Grabflure");
  });
});

describe("Ankündigung", () => {
  const deutz: AnkuendigungsEinheit = { kommune: "Köln", klasse: "Grabflure", ort: "Friedhof Deutz", anzahl: 155, umap: "https://umap.example.org/de/map/k_7?datalayers=a", datenlizenz: null, tags: "cemetery=sector, ref=*" };

  it("nennt Umfang, Ebene, Tags, Frist und die fehlende Lizenz", () => {
    const text = ankuendigungstext([deutz], new Date("2027-01-09T12:00:00Z"));
    expect(text).toContain("- Friedhof Deutz: 155 Objekte, https://umap.example.org/de/map/k_7?datalayers=a");
    expect(text).toContain("Vorgesehene Tags: cemetery=sector, ref=*\nLizenz der Daten: (bitte ergänzen)");
    expect(text).toContain("bis zum 09.01.2027");
  });

  it("unterscheidet mehrere Klassen und kommt ohne uMap aus", () => {
    const text = ankuendigungstext([deutz, { ...deutz, klasse: "Fahnenmasten", ort: "Stadt Köln", anzahl: 1, umap: null, datenlizenz: "CC0-1.0", tags: "man_made=flagpole" }], new Date("2027-01-09T12:00:00Z"));
    expect(text).toContain("- Stadt Köln, Fahnenmasten: 1 Objekt\n");
    expect(text).toContain("Grabflure: cemetery=sector, ref=*; Fahnenmasten: man_made=flagpole");
  });
});
