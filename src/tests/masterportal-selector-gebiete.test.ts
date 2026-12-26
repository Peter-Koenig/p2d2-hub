// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Gebiete im Masterportal ohne Masterportal: Aktionen und Getter von p2d2Selector,
// Klickablauf von p2d2FeatureEditor, echte ol/source/Vector, nachgebildetes WFS.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import VectorSource from "ol/source/Vector.js";
import GeoJSON from "ol/format/GeoJSON.js";
import { get as getProjection } from "ol/proj.js";
import { servedJson } from "./fixtures/masterportal-served";
import { createActions } from "../../supplement/masterportal/addons/p2d2Selector/store/actionsP2d2Selector.js";
import getters from "../../supplement/masterportal/addons/p2d2Selector/store/gettersP2d2Selector.js";
import mutations from "../../supplement/masterportal/addons/p2d2Selector/store/mutationsP2d2Selector.js";
import baseState from "../../supplement/masterportal/addons/p2d2Selector/store/stateP2d2Selector.js";
import { readStage } from "../../supplement/masterportal/addons/p2d2Selector/js/wfsRequest.js";
import { ROLLE, TEXT } from "../../supplement/masterportal/addons/p2d2Selector/js/gebiete.js";
import { collectHits, createGebietFlow } from "../../supplement/masterportal/addons/p2d2FeatureEditor/js/gebietFlow.js";
import { showChoiceDialog } from "../../supplement/masterportal/addons/p2d2FeatureEditor/js/editorDialog.js";

const LAYER_ID = "p2d2-geo-containers";
const RES = resolve(__dirname, "../../supplement/masterportal/portal/resources");
const CONFIG = servedJson("p2d2-editor-config.json");
const SELECTION = JSON.parse(readFileSync(resolve(RES, "p2d2-selection.json"), "utf8"));
const layerConfig = CONFIG.layers[LAYER_ID];
const GRAD = 111319.49;

const quadrat = (x: number, y: number, seite: number) => ({
  type: "Polygon",
  coordinates: [[[x, y], [x + seite, y], [x + seite, y + seite], [x, y + seite], [x, y]]],
});
const klasse = (feature_type: string, mehrzahl: string, anzahl: number, einheit_id: number | null) => ({
  feature_type, label: "Objekt", mehrzahl, anzahl, weiter: einheit_id === null, einheit_id, zustand: null, rest: [],
});
const zeile = (gebiet_id: number, eltern_id: number | null, ebene: string, bezeichnung: string, klassen: any[]) => ({
  type: "Feature",
  id: `gebiete.${gebiet_id}`,
  geometry: null,
  properties: {
    thema: "friedhoefe", wp_name: "de-Köln", gebiet_id, eltern_id, ebene, bezeichnung,
    ist_kommune: eltern_id === null, anzahl: klassen.reduce((n, k) => n + k.anzahl, 0), klassen: JSON.stringify(klassen),
  },
});
const BESTAND = [
  zeile(512, null, "Kommune", "Köln", [klasse("grab", "Gräber", 40, null), klasse("grabflur", "Grabflure", 3, null)]),
  zeile(9, 512, "Friedhof", "Nordfriedhof", [klasse("grab", "Gräber", 40, null), klasse("grabflur", "Grabflure", 3, 2)]),
];
const container = (id: number, name: string, geometry: unknown) => ({ type: "Feature", id: `geo-containers.${id}`, geometry, properties: { id, name, admin_name: null } });
const CONTAINER = [container(10, "Leerfriedhof", quadrat(5, 5, 2)), container(9, "Neuer Nordfriedhof", quadrat(1, 1, 3))];

type Antwort = { status?: number; features?: unknown[] };
const welt = (wfs: (typeName: string, cql: string) => Antwort | Promise<Antwort>, focusedSlug = "koeln") => {
  const state: any = {
    ...baseState,
    selection: SELECTION,
    stage: (readStage(CONFIG, LAYER_ID) as any).stage,
    // Zoom auf die Kommune prüfen die Tests zu applySelection
    focusedSlug,
  };
  const abfragen: string[] = [];
  const source = new VectorSource();
  const layer = { get: () => LAYER_ID, getSource: () => source, setDeclutter: vi.fn() };
  const view = { getResolutions: () => [2000, 1000, 500, 100], getAnimating: () => false, animate: vi.fn() };
  const actions: any = createActions({
    url: "", stageUrl: "", layerId: LAYER_ID,
    getMap: () => ({ getAllLayers: () => [layer], getView: () => view, getSize: () => [1000, 800] }) as any,
    fetch: async (url: string) => {
      const inner = new URL(new URLSearchParams(url.slice(url.indexOf("?"))).get("url")!);
      const typeName = inner.searchParams.get("typeName")!;
      const cql = inner.searchParams.get("CQL_FILTER")!;
      abfragen.push(`${typeName}: ${cql}`);
      const { status = 200, features = [] } = await wfs(typeName, cql);
      return { ok: status === 200, status, json: async () => ({ type: "FeatureCollection", features }) };
    },
    readFeatures: (json: any, p: any) =>
      new GeoJSON().readFeatures(json, { dataProjection: "EPSG:4326", featureProjection: p }),
    focusDurationMs: 300,
  } as any);
  const alerts: any[] = [];
  const fokus: string[] = [];
  const context: any = {
    state,
    rootGetters: { "Maps/mode": "2D", "Modules/Login/loggedIn": false } as Record<string, unknown>,
    commit: (type: string, payload: unknown) => (mutations as any)[type](state, payload),
    dispatch: (type: string, payload: any) => {
      if (type === "Alerting/addSingleAlert") alerts.push(payload);
      else if (type === "Modules/P2d2Crs/setLocalCrs") fokus.push(payload);
      else actions[type.replace("Modules/P2d2Selector/", "")](context, payload);
    },
  };
  const get = (name: string) => (getters as any)[name](state, {}, {}, context.rootGetters);
  const lade = async () => {
    await new Promise((r) => setTimeout(r, 0));
    source.loadFeatures([-1e8, -1e8, 1e8, 1e8], 10, getProjection("EPSG:3857")!);
    await new Promise((r) => setTimeout(r, 0));
  };
  const waehle = async (kategorieSlug: string) => {
    context.dispatch("select", state.kommuneSlug ? { kategorieSlug } : { kommuneSlug: focusedSlug });
    if (state.kategorieSlug !== kategorieSlug) context.dispatch("select", { kategorieSlug });
    await lade();
  };

  const fenster: unknown[][] = [];
  const dialoge: any[] = [];
  let blockiert = false;
  const flow = createGebietFlow({
    openWindow: (...args: unknown[]) => (fenster.push(args), blockiert ? null : {}),
    zoomTo: (gebiet: any) => context.dispatch("zoomeAuf", gebiet),
    showChoice: (args: any) => dialoge.push(args),
  } as any);
  const klick = async (x: number, y: number, drawn: any[] = []) => {
    const coordinate = [x * GRAD, y * GRAD];
    const hits = collectHits({ coordinate, surface: source.getFeaturesAtCoordinate(coordinate), drawn });
    flow.handle(get("gebietKlick")(hits), layerConfig);
    await lade();
  };
  return { state, source, layer, view, abfragen, alerts, fokus, context, get, lade, waehle, klick, fenster, dialoge, blockiere: () => (blockiert = true) };
};
const gebiete = (typeName: string, cql: string): Antwort => {
  if (typeName === "geo-containers") return { features: CONTAINER };
  return { features: cql === "thema='friedhoefe' AND wp_name='de-Köln' AND anzahl>0" ? BESTAND : [] };
};

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

describe("Gebiete: Kommune, Friedhof, Editor", () => {
  it("zeigt die Friedhöfe, fragt am Friedhof nach und öffnet den Editor", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");

    expect(w.abfragen).toEqual([
      "gebiete: thema='friedhoefe' AND wp_name='de-Köln' AND anzahl>0",
      "geo-containers: wp_name='de-Köln' AND container_type='cemetery' AND osm_admin_level=8",
    ]);
    expect(w.source.getFeatures().map((f) => [f.get(ROLLE), f.get(TEXT)]).sort()).toEqual([
      ["gebiet", "Nordfriedhof\n40 Gräber\n3 Grabflure"],
      ["leer", "Leerfriedhof"],
    ]);
    expect(w.state).toMatchObject({ layerStatus: "ready", featureCount: 2, gebietHinweis: "Friedhof in der Karte wählen" });
    expect(w.layer.setDeclutter).toHaveBeenCalledWith(true);
    // Auf die Kommune hat schon applySelection gezoomt.
    expect(w.view.animate).not.toHaveBeenCalled();

    await w.klick(2, 2);
    expect(w.fenster).toEqual([]);
    expect(w.dialoge[0]).toMatchObject({ title: "Nordfriedhof", text: "Was möchten Sie tun?", close: "Schließen" });
    expect(w.dialoge[0].choices.map((c: any) => c.text)).toEqual([
      "Grabflure bearbeiten (3)",
      "Gräber: Teilgebiet wählen (40)",
    ]);

    w.dialoge[0].choices[0].run();
    expect(w.fenster).toEqual([["/editor/friedhoefe/grabflur/2", "editor-grabflur-2", layerConfig.editor.windowFeatures]]);
    expect(w.view.animate).toHaveBeenCalledTimes(1);

    // Teilgebiete wählt man im Editor-Fenster: Die Portal-Karte zoomt nur und zeigt weiter die Friedhöfe.
    w.dialoge[0].choices[1].run();
    await w.lade();
    expect(w.fenster[1]).toEqual(["/editor/friedhoefe/gebiet/9?klasse=grab", "editor-gebiet-friedhoefe-9", layerConfig.editor.windowFeatures]);
    expect(w.view.animate).toHaveBeenCalledTimes(2);
    expect(w.get("gebietTitel")).toBe("Köln");
    expect(w.abfragen).toHaveLength(2);
    expect(w.source.getFeatures()).toHaveLength(2);
  });

  it("nimmt am Klickpunkt die Fläche, nicht die Beschriftung eines Nachbarn", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    const leer = w.source.getFeatures().filter((f) => f.get("gebiet_id") === 10);
    await w.klick(2, 2, leer);
    await w.klick(9, 9, leer);
    await w.klick(9, 9);
    expect(w.dialoge.map((d) => [d.title, d.text])).toEqual([
      ["Nordfriedhof", "Was möchten Sie tun?"],
      ["Leerfriedhof", "Hier gibt es nichts zu bearbeiten."],
    ]);
  });

  it("bietet ein blockiertes Fenster im Dialog erneut an", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    await w.klick(2, 2);
    w.blockiere();
    w.dialoge[0].choices[0].run();
    expect(w.dialoge[1]).toMatchObject({ title: "Nordfriedhof", text: layerConfig.texts.popupBlocked });
    w.dialoge[1].choices[0].run();
    expect(w.fenster.map(([url]) => url)).toEqual(["/editor/friedhoefe/grabflur/2", "/editor/friedhoefe/grabflur/2"]);
  });

  it("Link auf eine Kategorie: wählt sie, hebt sie nie auf und führt zurück zur Kommune", async () => {
    const w = welt(gebiete);
    const zeige = async (ziel: object) => {
      w.context.dispatch("zeige", ziel);
      await w.lade();
    };
    await zeige({ kommuneSlug: "koeln", kategorieSlug: "gibt-es-nicht" });
    expect(w.abfragen).toEqual([]);

    const ziel = { kommuneSlug: "koeln", kategorieSlug: "friedhoefe" };
    await zeige(ziel);
    expect(w.state).toMatchObject({ ...ziel, layerStatus: "ready", featureCount: 2 });
    expect(w.fokus).toEqual([]);
    await zeige(ziel);
    expect(w.state).toMatchObject(ziel);
    expect(w.get("gebietTitel")).toBe("Köln");
    // Derselbe Weg wie bei der Wahl der Kommune
    expect(w.fokus).toEqual(["EPSG:25832"]);
    expect(w.abfragen).toHaveLength(2);
  });

  it("trägt die Anmeldung im Portal in jeden Weg zum Editor", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    const wege = async () => {
      w.dialoge.length = 0;
      w.fenster.length = 0;
      await w.klick(2, 2);
      w.dialoge[0].choices.forEach((c: any) => c.run());
      return w.fenster.map(([url]) => url);
    };
    const direkt = ["/editor/friedhoefe/grabflur/2", "/editor/friedhoefe/gebiet/9?klasse=grab"];
    expect(await wege()).toEqual(direkt);
    w.context.rootGetters["Modules/Login/loggedIn"] = true;
    expect(await wege()).toEqual(direkt.map((url) => `/api/auth/login?returnTo=${encodeURIComponent(url)}`));

    // Einheit der ganzen Kommune: Link im Panel
    w.state.stufe = { gebiet: { ...w.state.stufe.gebiet, klassen: [{ ...w.state.stufe.gebiet.klassen[1], weiter: false, einheitId: 7 }] }, klasse: null };
    expect(w.get("gebietEinheiten").map((e: any) => e.url)).toEqual(["/api/auth/login?returnTo=%2Feditor%2Ffriedhoefe%2Fgrabflur%2F7"]);
  });

  it("setzt Rolle und Beschriftung nach einem Projektionswechsel neu, ohne erneut zu zoomen", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    w.source.refresh();
    await w.lade();
    expect(w.source.getFeatures().every((f) => typeof f.get(ROLLE) === "string")).toBe(true);
    expect(w.view.animate).not.toHaveBeenCalled();
  });
});

describe("Treffer neben den Flächen", () => {
  it("ordnet die gezeichneten Gebiete nach dem Abstand zum Klick", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    const alle = w.source.getFeatures();
    const abstand = (id: number, [x, y]: number[]) => {
      const p = alle.find((f) => f.get("gebiet_id") === id)!.getGeometry()!.getClosestPoint([x, y]);
      return Math.hypot(p[0] - x, p[1] - y);
    };
    const coordinate = [-5 * GRAD, -5 * GRAD];
    for (const drawn of [alle, [...alle].reverse()]) {
      const abstaende = collectHits({ coordinate, surface: [], drawn }).beschriftungen.map((e: any) => abstand(e.gebiet_id, coordinate));
      expect(abstaende.length).toBeGreaterThan(1);
      expect(abstaende).toEqual([...abstaende].sort((a, b) => a - b));
    }
  });
});

describe("Gebiete ohne Objekte und Fehler", () => {
  it("zeigt eine Kommune ohne Objekte genauso, nur ohne Anzahl", async () => {
    const bild = (w: ReturnType<typeof welt>) => w.source.getFeatures().map((f) => [f.get("gebiet_id"), f.get(ROLLE), f.get(TEXT)]).sort();
    const bonn = welt(gebiete, "bonn");
    await bonn.waehle("friedhoefe");
    expect(bonn.abfragen[1]).toBe("geo-containers: wp_name='de-Bonn' AND container_type='cemetery' AND osm_admin_level=8");
    expect(bild(bonn)).toEqual([[10, "leer", "Leerfriedhof"], [9, "leer", "Neuer Nordfriedhof"]]);
    expect(bonn.state).toMatchObject({ layerStatus: "ready", stufe: { gebiet: { bezeichnung: "Bonn", anzahl: 0 } } });
    await bonn.klick(2, 2);
    expect(bonn.dialoge[0]).toMatchObject({ title: "Neuer Nordfriedhof", text: "Hier gibt es nichts zu bearbeiten.", choices: [] });

    const koeln = welt(gebiete);
    await koeln.waehle("friedhoefe");
    expect(bild(koeln).map(([id]) => id)).toEqual(bild(bonn).map(([id]) => id));
  });

  it("meldet einen Serverfehler", async () => {
    const w = welt(() => ({ status: 500 }));
    await w.waehle("friedhoefe");
    expect(w.abfragen).toHaveLength(1);
    expect(w.state).toMatchObject({ layerStatus: "error", layerError: "HTTP 500", appliedSignature: null });
    expect(w.alerts).toHaveLength(1);
  });

  it("verwirft eine überholte Abfrage und leert das Gebiet bei neuer Auswahl", async () => {
    let spaet!: (a: Antwort) => void;
    const w = welt((t, c) => (c.startsWith("thema='friedhoefe'") ? new Promise<Antwort>((r) => (spaet = r)) : gebiete(t, c)));
    await w.waehle("friedhoefe");
    expect(w.state.stufe).toBeNull();
    await w.waehle("baume");
    spaet({ features: BESTAND });
    await w.lade();
    expect(w.state.stufe).toMatchObject({ gebiet: { thema: "baume" } });
    expect(w.source.getFeatures().every((f) => f.get("thema") === "baume")).toBe(true);
  });
});

describe("Konfiguration", () => {
  it("style_v3.json: je Rolle eine Regel vor dem Rückfall, Text nur an Gebieten", () => {
    const styles = JSON.parse(readFileSync(resolve(RES, "style_v3.json"), "utf8"));
    const { rules } = styles.find((s: any) => s.styleId === "p2d2_friedhof");
    expect(rules.map((r: any) => r.conditions?.properties)).toEqual([
      { [ROLLE]: "gebiet" },
      { [ROLLE]: "leer" },
      undefined,
    ]);
    expect(rules.map((r: any) => r.style.labelField)).toEqual([TEXT, TEXT, undefined]);
    const legende = rules.slice(0, 2).map((r: any) => r.style.legendValue);
    expect(new Set(legende).size).toBe(2);
    // Gebiete ohne Objekte bleiben sichtbar: gleicher Rand
    expect(rules[1].style.polygonStrokeColor).toEqual(rules[0].style.polygonStrokeColor);
    expect(rules[1].style.polygonStrokeWidth).toBe(rules[0].style.polygonStrokeWidth);
  });
});

/** Kleinstes DOM für editorDialog.js. */
class Knoten {
  id = "";
  className = "";
  textContent = "";
  type = "";
  open = false;
  style = {};
  attribute: Record<string, string> = {};
  kinder: Knoten[] = [];
  eltern: Knoten | null = null;
  hoerer: Record<string, ((e: any) => void)[]> = {};
  constructor(readonly tag: string) {}
  setAttribute(name: string, wert: string) { this.attribute[name] = wert; }
  appendChild(kind: Knoten) { this.kinder.push(kind); kind.eltern = this; return kind; }
  addEventListener(typ: string, h: (e: any) => void) { (this.hoerer[typ] ??= []).push(h); }
  feuere(typ: string, target: Knoten = this) { this.hoerer[typ]?.forEach((h) => h({ target })); }
  remove() { if (this.eltern) this.eltern.kinder = this.eltern.kinder.filter((k) => k !== this); }
  showModal() { this.open = true; }
  close() { this.open = false; this.feuere("close"); }
  alle(): Knoten[] { return [this, ...this.kinder.flatMap((k) => k.alle())]; }
}
const dokument = () => {
  const body = new Knoten("body");
  return {
    body,
    createElement: (tag: string) => new Knoten(tag),
    getElementById: (id: string) => body.alle().find((k) => k.id === id) ?? null,
  };
};

describe("Dialoge", () => {
  it("Auswahl: benannt, nur Text, eine Wahl schließt und führt aus", () => {
    const doc = dokument();
    const run = vi.fn();
    const name = "<img src=x onerror=alert(1)>";
    const dialog = showChoiceDialog({ doc, title: name, text: "Was möchten Sie tun?", choices: [{ text: "A", run }], close: "Schließen" } as any) as any as Knoten;
    const titel = dialog.alle().find((k) => k.id === dialog.attribute["aria-labelledby"]);
    expect(titel?.textContent).toBe(name);
    const knoepfe = dialog.alle().filter((k) => k.tag === "button");
    expect(knoepfe.map((k) => k.textContent)).toEqual(["A", "Schließen"]);
    expect(dialog.open).toBe(true);
    knoepfe[0].feuere("click");
    expect(run).toHaveBeenCalledOnce();
    expect(doc.body.kinder).toEqual([]);
  });

  it("ersetzt einen offenen Dialog", () => {
    const doc = dokument();
    const zeige = (title: string) => showChoiceDialog({ doc, title, text: "", choices: [], close: "Schließen" } as any) as any as Knoten;
    zeige("A");
    const zweiter = zeige("B");
    expect(doc.body.kinder).toEqual([zweiter]);
  });
});
