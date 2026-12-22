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
import { showChoiceDialog, showInfoDialog } from "../../supplement/masterportal/addons/p2d2FeatureEditor/js/editorDialog.js";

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
const zeile = (gebiet_id: number, eltern_id: number | null, ebene: string, bezeichnung: string, klassen: any[], geometry: unknown) => ({
  type: "Feature",
  id: `gebiete.${gebiet_id}`,
  geometry,
  properties: {
    thema: "friedhoefe", wp_name: "de-Köln", gebiet_id, eltern_id, ebene, bezeichnung,
    ist_kommune: eltern_id === null, anzahl: klassen.reduce((n, k) => n + k.anzahl, 0), klassen: JSON.stringify(klassen),
  },
});
const KOELN = [klasse("grab", "Gräber", 40, null), klasse("grabflur", "Grabflure", 3, null)];
const NORD = zeile(9, 512, "Friedhof", "Nordfriedhof", [klasse("grab", "Gräber", 40, null), klasse("grabflur", "Grabflure", 3, 2)], quadrat(1, 1, 3));
const EBENEN: Record<string, unknown[]> = {
  "gebiet_id=512": [
    NORD,
    zeile(512, null, "Kommune", "Köln", KOELN, quadrat(0, 0, 10)),
    zeile(10, 512, "Friedhof", "Leerfriedhof", [], quadrat(5, 5, 2)),
  ],
  "gebiet_id=9": [NORD, zeile(3596, 9, "Grabflur", "Nordfriedhof-006D", [klasse("grab", "Gräber", 32, 167)], quadrat(1, 1, 1))],
};

type Antwort = { status?: number; features?: unknown[] };
const welt = (wfs: (typeName: string, cql: string) => Antwort | Promise<Antwort>, stageKeys = {}) => {
  const state: any = {
    ...baseState,
    selection: SELECTION,
    stage: { ...(readStage(CONFIG, LAYER_ID) as any).stage, ...stageKeys },
    // Zoom auf die Kommune prüfen die Tests zu applySelection
    focusedSlug: "koeln",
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
  const context: any = {
    state,
    rootGetters: { "Maps/mode": "2D" },
    commit: (type: string, payload: unknown) => (mutations as any)[type](state, payload),
    dispatch: (type: string, payload: any) => {
      if (type === "Alerting/addSingleAlert") alerts.push(payload);
      else actions[type.replace("Modules/P2d2Selector/", "")](context, payload);
    },
  };
  const get = (name: string) => (getters as any)[name](state);
  const lade = async () => {
    await new Promise((r) => setTimeout(r, 0));
    source.loadFeatures([-1e8, -1e8, 1e8, 1e8], 10, getProjection("EPSG:3857")!);
    await new Promise((r) => setTimeout(r, 0));
  };
  const waehle = async (kategorieSlug: string) => {
    context.dispatch("select", state.kommuneSlug ? { kategorieSlug } : { kommuneSlug: "koeln" });
    if (state.kategorieSlug !== kategorieSlug) context.dispatch("select", { kategorieSlug });
    await lade();
  };

  const fenster: unknown[][] = [];
  const dialoge: any[] = [];
  let blockiert = false;
  const flow = createGebietFlow({
    openWindow: (...args: unknown[]) => (fenster.push(args), blockiert ? null : {}),
    showChildren: (schritt: any) => context.dispatch("weiter", schritt),
    zoomTo: (gebiet: any) => context.dispatch("zoomeAuf", gebiet),
    showChoice: (args: any) => dialoge.push(args),
  } as any);
  const klick = async (x: number, y: number, drawn: any[] = []) => {
    const coordinate = [x * GRAD, y * GRAD];
    const hits = collectHits({ coordinate, surface: source.getFeaturesAtCoordinate(coordinate), drawn });
    flow.handle(get("gebietKlick")(hits), layerConfig);
    await lade();
  };
  return { state, source, layer, view, abfragen, alerts, context, get, lade, waehle, klick, fenster, dialoge, blockiere: () => (blockiert = true) };
};
const gebiete = (typeName: string, cql: string): Antwort => {
  if (typeName !== "gebiete") return { features: [{ type: "Feature", geometry: quadrat(0, 0, 1), properties: { name: "Container" } }] };
  if (!cql.startsWith("thema='friedhoefe'")) return {};
  if (cql.includes("ist_kommune=true")) return { features: [zeile(512, null, "Kommune", "Köln", KOELN, null)] };
  return { features: EBENEN[Object.keys(EBENEN).find((k) => cql.includes(k))!] };
};

let errorSpy: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => errorSpy.mockRestore());

describe("Gebiete: Kommune bis Arbeitseinheit", () => {
  it("zeigt Kommune und Gliederung, fragt am Friedhof nach, führt zu den Teilgebieten und in den Editor", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");

    expect(w.abfragen).toEqual([
      "gebiete: thema='friedhoefe' AND wp_name='de-Köln' AND ist_kommune=true",
      "gebiete: thema='friedhoefe' AND (gebiet_id=512 OR eltern_id=512)",
    ]);
    expect(w.source.getFeatures().map((f) => [f.get(ROLLE), f.get(TEXT)]).sort()).toEqual([
      ["aktuell", "Köln\n40 Gräber\n3 Grabflure"],
      ["gebiet", "Nordfriedhof\n40 Gräber\n3 Grabflure"],
      ["leer", "Leerfriedhof"],
    ]);
    expect(w.state).toMatchObject({ layerStatus: "ready", featureCount: 3, gebietHinweis: "Friedhof in der Karte wählen" });
    expect(w.layer.setDeclutter).toHaveBeenCalledWith(true);
    // Auf die Kommune hat schon applySelection gezoomt.
    expect(w.view.animate).not.toHaveBeenCalled();

    await w.klick(2, 2);
    expect(w.fenster).toEqual([]);
    expect(w.dialoge[0]).toMatchObject({ title: "Nordfriedhof", text: "Was möchten Sie tun?", close: "Schließen" });
    expect(w.dialoge[0].choices.map((c: any) => c.text)).toEqual([
      "Grabflure bearbeiten (3)",
      "Gräber: weiter zu den Teilgebieten (40)",
    ]);

    w.dialoge[0].choices[0].run();
    expect(w.fenster).toEqual([["/editor/friedhoefe/grabflur/2", "editor-grabflur-2", layerConfig.editor.windowFeatures]]);
    // Die Hauptkarte folgt auf den Friedhof, ohne die Ebene zu wechseln.
    expect(w.view.animate).toHaveBeenCalledTimes(1);
    expect(w.get("gebietStufen")).toEqual([{ text: "Köln", aktuell: true }]);

    w.dialoge[0].choices[1].run();
    await w.lade();
    expect(w.get("gebietStufen")).toEqual([
      { text: "Köln", aktuell: false },
      { text: "Nordfriedhof · Gräber", aktuell: true },
    ]);
    expect(w.view.animate).toHaveBeenCalledTimes(2);

    await w.klick(1.5, 1.5);
    expect(w.view.animate).toHaveBeenCalledTimes(3);
    expect(w.fenster[1]).toEqual(["/editor/friedhoefe/grab/167", "editor-grab-167", layerConfig.editor.windowFeatures]);
    expect(w.dialoge).toHaveLength(1);

    w.context.dispatch("zurueck", 0);
    await w.lade();
    expect(w.get("gebietStufen")).toEqual([{ text: "Köln", aktuell: true }]);
    expect(w.source.getFeatures()).toHaveLength(3);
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
    expect(w.dialoge[1]).toMatchObject({ title: "Nordfriedhof", text: layerConfig.info.texts.popupBlocked });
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
    expect(w.state).toMatchObject({ ...ziel, layerStatus: "ready", featureCount: 3 });
    await w.klick(2, 2);
    w.dialoge[0].choices[1].run();
    await w.lade();
    expect(w.get("gebietStufen")).toHaveLength(2);
    await zeige(ziel);
    expect(w.state).toMatchObject(ziel);
    expect(w.get("gebietStufen")).toEqual([{ text: "Köln", aktuell: true }]);
  });

  it("setzt Rolle und Beschriftung nach einem Projektionswechsel neu, ohne erneut zu zoomen", async () => {
    const w = welt(gebiete);
    await w.waehle("friedhoefe");
    w.context.dispatch("weiter", { gebiet: w.get("gebietKlick")(collectHits({ coordinate: [2 * GRAD, 2 * GRAD], surface: w.source.getFeaturesAtCoordinate([2 * GRAD, 2 * GRAD]), drawn: [] })).gebiet, klasse: "grab" });
    await w.lade();
    w.source.refresh();
    await w.lade();
    expect(w.source.getFeatures().every((f) => typeof f.get(ROLLE) === "string")).toBe(true);
    expect(w.view.animate).toHaveBeenCalledTimes(1);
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

describe("Gebiete: Rückfall und Fehler", () => {
  const container = "geo-containers: wp_name='de-Köln' AND container_type='administrative' AND osm_admin_level=9";

  it.each([
    ["Thema ohne Einträge", gebiete],
    ["Stage ohne den Layer", (t: string, c: string) => (t === "gebiete" ? { status: 400 } : gebiete(t, c))],
  ])("%s: bisherige Anzeige", async (_fall, wfs) => {
    const w = welt(wfs);
    await w.waehle("baume");
    expect(w.abfragen[1]).toBe(container);
    expect(w.state).toMatchObject({ pfad: null, layerStatus: "ready" });
    expect(w.alerts).toEqual([]);
    expect(w.get("gebietKlick")({ flaechen: [], beschriftungen: [] })).toBeNull();
  });

  it("ohne gebieteTypeName keine Abfrage der Gebiete", async () => {
    const w = welt(gebiete, { gebieteTypeName: undefined });
    await w.waehle("baume");
    expect(w.abfragen).toEqual([container]);
  });

  it("meldet einen Serverfehler, statt still zurückzufallen", async () => {
    const w = welt(() => ({ status: 500 }));
    await w.waehle("friedhoefe");
    expect(w.abfragen).toHaveLength(1);
    expect(w.state).toMatchObject({ layerStatus: "error", layerError: "HTTP 500", appliedSignature: null });
    expect(w.alerts).toHaveLength(1);
  });

  it("verwirft eine überholte Einstiegsabfrage und leert den Pfad bei neuer Auswahl", async () => {
    let spaet!: (a: Antwort) => void;
    const w = welt((t, c) => (c.startsWith("thema='friedhoefe'") ? new Promise<Antwort>((r) => (spaet = r)) : gebiete(t, c)));
    await w.waehle("friedhoefe");
    await w.waehle("baume");
    spaet({ features: [zeile(512, null, "Kommune", "Köln", KOELN, null)] });
    await w.lade();
    expect(w.state.pfad).toBeNull();
    expect(w.source.getFeatures().map((f) => f.get("name"))).toEqual(["Container"]);

    const v = welt(gebiete);
    await v.waehle("friedhoefe");
    expect(v.state.pfad).toHaveLength(1);
    await v.waehle("baume");
    expect(v.state.pfad).toBeNull();
  });
});

describe("Konfiguration", () => {
  it("readStage: gebieteTypeName ist freiwillig, aber nicht leer", () => {
    const mit = (wert: unknown) => ({ layers: { [LAYER_ID]: { ...layerConfig, gebieteTypeName: wert } } });
    const { gebieteTypeName: _weg, ...ohne } = layerConfig;
    expect(readStage(CONFIG, LAYER_ID)).toMatchObject({ ok: true, stage: { gebieteTypeName: "gebiete" } });
    expect((readStage({ layers: { [LAYER_ID]: ohne } }, LAYER_ID) as any).stage).not.toHaveProperty("gebieteTypeName");
    expect(readStage(mit(" "), LAYER_ID)).toMatchObject({ ok: false });
  });

  it("style_v3.json: je Rolle eine Regel vor dem Rückfall, Text nur an Gebieten", () => {
    const styles = JSON.parse(readFileSync(resolve(RES, "style_v3.json"), "utf8"));
    const { rules } = styles.find((s: any) => s.styleId === "p2d2_friedhof");
    expect(rules.map((r: any) => r.conditions?.properties)).toEqual([
      { [ROLLE]: "aktuell" },
      { [ROLLE]: "gebiet" },
      { [ROLLE]: "leer" },
      undefined,
    ]);
    expect(rules.map((r: any) => r.style.labelField)).toEqual([undefined, TEXT, TEXT, undefined]);
    const legende = rules.slice(0, 3).map((r: any) => r.style.legendValue);
    expect(new Set(legende).size).toBe(3);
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

  it("Info: Felder, Text und Editor-Knopf wie bisher; ersetzt einen offenen Dialog", () => {
    const doc = dokument();
    const openWindow = vi.fn(() => ({}));
    const zeige = (reason: string) =>
      showInfoDialog({
        doc, props: { name: "Bezirk", wp_name: "de-Köln" }, layerConfig, openWindow,
        result: { reason, editorUrl: "/x", windowName: "n", windowFeatures: "f" },
      } as any) as any as Knoten;
    zeige("no-children");
    const dialog = zeige("popup-blocked");
    expect(doc.body.kinder).toEqual([dialog]);
    const texte = (tag: string) => dialog.alle().filter((k) => k.tag === tag).map((k) => k.textContent);
    expect(texte("h3")).toEqual(["Bezirk"]);
    expect(texte("dd")).toEqual(["–", "de-Köln", "–"]);
    expect(texte("p")).toEqual([layerConfig.info.texts.popupBlocked]);
    expect(texte("button")).toEqual(["Editor öffnen", "Schließen"]);
    dialog.alle().find((k) => k.textContent === "Editor öffnen")!.feuere("click");
    expect(openWindow).toHaveBeenCalledWith("/x", "n", "f");
    expect(doc.body.kinder).toEqual([]);
  });
});
