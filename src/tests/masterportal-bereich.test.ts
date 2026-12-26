// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Add-on p2d2Bereich: Seiten der Anwendung in der rechten Leiste, Fenster für Editor und Prüfansicht
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import modul from "../../supplement/masterportal/addons/p2d2Bereich/store/indexP2d2Bereich.js";
import { FENSTER, objektFenster } from "../utils/fenster";

const WURZEL = join(__dirname, "../..");
const lies = (p: string) => readFileSync(join(WURZEL, p), "utf8");
const PUNKT = { name: "Kategorien (intern)", pfad: "/verwaltung/kategorien", adresse: "/api/auth/login?returnTo=%2Fverwaltung%2Fkategorien" };

/** Nachbildung des Portal-Menüs, soweit das Add-on es benutzt. */
function portal({ offen = false, typ = "root", handy = false } = {}) {
  const menue = { typ, name: "", offen: { mainMenu: !handy || typ === "root", secondaryMenu: offen } as Record<string, boolean> };
  const state = { ...modul.state };
  const aufrufe: [string, any][] = [];
  const commit = (name: string, wert: any) => {
    if (name === "Menu/setExpandedBySide") menue.offen[wert.side] = wert.expanded;
    else if (name === "Menu/setCurrentComponentPropsName") menue.name = wert.name;
    else (modul.mutations as any)[name](state, wert);
  };
  const dispatch = (name: string, wert: any) => {
    aufrufe.push([name, wert]);
    if (name !== "Menu/changeCurrentComponent") return;
    menue.typ = wert.type;
    menue.name = wert.props.name;
    if (wert.props.closeOppositeMenu) menue.offen.mainMenu = false;
  };
  const rootGetters = {
    isMobile: handy,
    "Menu/currentComponent": () => ({ type: menue.typ }),
    get "Menu/secondaryExpanded"() { return menue.offen.secondaryMenu; },
  };
  const tu = (action: string, wert?: any) => (modul.actions as any)[action]({ commit, dispatch, state, rootGetters }, wert);
  return { menue, state, aufrufe, tu };
}

describe("p2d2Bereich: Leiste", () => {
  it("öffnet die Seite in der rechten Leiste mit festem Schlüssel", () => {
    const p = portal();
    p.tu("oeffne", PUNKT);
    expect(p.aufrufe).toEqual([["Menu/changeCurrentComponent", { type: "p2d2Bereich", side: "secondaryMenu", props: { name: PUNKT.name, path: ["p2d2Bereich"], closeOppositeMenu: false } }]]);
    expect(p.menue.offen).toEqual({ mainMenu: true, secondaryMenu: true });
    expect(p.state.eintrag).toEqual(PUNKT);
  });

  it("lädt beim zweiten Klick auf denselben Punkt neu", () => {
    const p = portal();
    p.tu("oeffne", PUNKT);
    p.tu("oeffne", PUNKT);
    expect(p.state.aufruf).toBe(2);
  });

  it("stellt nach dem Schließen den vorherigen Stand her", () => {
    for (const offen of [false, true]) {
      const p = portal({ offen });
      p.tu("oeffne", PUNKT);
      p.tu("oeffne", { ...PUNKT, name: "Erste Prüfung" });
      p.menue.typ = "root";
      p.tu("verlasse");
      expect(p.menue.offen.secondaryMenu).toBe(offen);
    }
  });

  it("lässt die Leiste offen, wenn ein anderes Werkzeug folgt", () => {
    const p = portal();
    p.tu("oeffne", PUNKT);
    p.menue.typ = "print";
    p.tu("verlasse");
    expect(p.menue.offen.secondaryMenu).toBe(true);
  });

  it("wechselt auf dem Handy vom Hauptmenü zur Seite und zurück", () => {
    const p = portal({ handy: true });
    p.tu("oeffne", PUNKT);
    expect(p.menue.offen).toEqual({ mainMenu: false, secondaryMenu: true });
    p.menue.typ = "root";
    p.tu("verlasse");
    expect(p.menue.offen).toEqual({ mainMenu: true, secondaryMenu: false });
  });

  it("ändert den Titel nur, solange die Seite zu sehen ist", () => {
    const p = portal();
    p.tu("oeffne", PUNKT);
    p.tu("benenne", "Offener Export");
    expect(p.menue.name).toBe("Offener Export");
    p.menue.typ = "print";
    p.tu("benenne", "zu spät");
    expect(p.menue.name).toBe("Offener Export");
  });

  it("reicht einen Kategorie-Link an die Auswahl weiter und gibt auf dem Handy die Karte frei", () => {
    const ziel = { kommuneSlug: "koeln", kategorieSlug: "grabflure" };
    for (const handy of [false, true]) {
      const p = portal({ handy });
      p.tu("oeffne", PUNKT);
      p.tu("zeigeKategorie", ziel);
      expect(p.aufrufe.at(-1)).toEqual(["Modules/P2d2Selector/zeige", ziel]);
      expect(p.menue.offen).toEqual(handy ? { mainMenu: false, secondaryMenu: false } : { mainMenu: true, secondaryMenu: true });
    }
  });

  it("ist vor p2d2Selector registriert und nimmt der Karte keine Klicks", () => {
    expect(JSON.parse(lies("supplement/masterportal/addons/addonsConf.json")).p2d2Bereich).toEqual({ type: "tool" });
    expect(lies("supplement/masterportal/portal/config.js.template")).toMatch(/addons:.*"p2d2Bereich", "p2d2Selector"/);
    expect(modul.state).not.toHaveProperty("hasMouseMapInteractions");
    expect(modul.getters).not.toHaveProperty("hasMouseMapInteractions");
  });
});

describe("Fenster für Seiten mit eigener Karte", () => {
  it("nennt je Einheit ein Fenster, für den Editor dasselbe wie die Karte", () => {
    expect(objektFenster("/editor/friedhoefe/grab/319")).toBe("editor-grab-319");
    expect(objektFenster("/qs/1/grab/319")).toBe("qs1-editor-grab-319");
    expect(objektFenster("/qs/2/grab/319")).toBe("qs2-editor-grab-319");
  });

  it("lässt Listen und Formulare in der Leiste", () => {
    for (const p of ["/verwaltung/kategorien", "/verwaltung/veroeffentlichung", "/qs/1", "/qs/2", "/export", "/export/12", "/feeds/de-Köln/grab.atom", "/qs/3/grab/1"]) expect(objektFenster(p), p).toBeNull();
  });

  it("öffnet so groß wie der Editor aus dem Portal", () => {
    const { layers } = JSON.parse(lies("supplement/masterportal/portal/resources/p2d2-editor-config.json"));
    expect(layers["p2d2-geo-containers"].editor.windowFeatures).toBe(FENSTER);
  });
});

describe("Ansicht im Portal", () => {
  const layout = lies("src/layouts/BaseLayout.astro");

  it("erkennt den Rahmen an der Anfrage und lässt Kopf- und Fußzeile weg", () => {
    expect(layout).toContain('Astro.request.headers.get("sec-fetch-dest") === "iframe"');
    expect(layout).toMatch(/\{!imPortal && \(\s*<slot name="header">/);
    expect(layout).toContain("{showFooter && !imPortal && <Footer />}");
  });

  it("gestaltet nur die Portalansicht um", () => {
    const regeln = lies("src/styles/portal.css").replace(/\/\*[\s\S]*?\*\//g, "").replace(/@font-face\s*\{[^}]*\}/g, "").trim();
    expect(regeln.startsWith('html[data-ansicht="portal"] {')).toBe(true);
    expect(regeln.match(/^\S.*\{/gm)).toHaveLength(1);
  });

  it("kennzeichnet in Editor und Prüfansicht jeden Rückweg", () => {
    for (const datei of ["src/pages/editor/[thema]/[featureType]/[einheitId].astro", "src/components/qs/Pruefansicht.astro"]) {
      for (const [link] of lies(datei).matchAll(/<a href=(?:"\/"|\{`\/qs\/\$\{stufe\}`\}|\{liste \?)[^\n]*?>/g)) expect(link, datei).toMatch(/data-zurueck|ed-marke/);
    }
  });
});
