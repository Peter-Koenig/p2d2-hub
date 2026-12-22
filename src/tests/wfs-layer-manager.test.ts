// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Ablauf der Hauptkarte mit nachgebildetem WFS: Einstieg, Ebenen, Rückfall auf geo-containers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import View from "ol/View";
import type { Map as OLMap } from "ol";
import type { FeatureLike } from "ol/Feature";

vi.mock("../utils/wfs-auth", () => ({
  wfsAuthClient: {
    buildWFSURL: (typeName: string, params: Record<string, string>) =>
      `${typeName}?${new URLSearchParams(params)}`,
    resolveReadURL: (url: string) => url,
  },
}));
vi.mock("../utils/cross-window-events", () => ({ dispatchCrossWindowEvent: vi.fn() }));

import { mapState } from "../utils/map-state";
import { WFSLayerManager, gebietVon } from "../utils/wfs-layer-manager";
import type { KommuneData } from "../utils/kommune-utils";

const quadrat = (x: number, y: number, seite: number) => ({
  type: "Polygon",
  coordinates: [[[x, y], [x + seite, y], [x + seite, y + seite], [x, y + seite], [x, y]]],
});
const zeile = (thema: string, gebiet_id: number, eltern_id: number | null, geometry: unknown) => ({
  type: "Feature",
  geometry,
  properties: {
    thema,
    gebiet_id,
    eltern_id,
    ebene: "Stadtbezirk",
    bezeichnung: `Gebiet ${gebiet_id}`,
    ist_kommune: eltern_id === null,
    anzahl: 5,
    klassen: JSON.stringify([
      { feature_type: thema, label: "Objekt", mehrzahl: "Objekte", anzahl: 5, weiter: eltern_id === null, einheit_id: eltern_id && 70 + gebiet_id, zustand: null, rest: [] },
    ]),
  },
});
const container = { type: "Feature", geometry: quadrat(6, 50, 1), properties: { name: "Bezirk", container_type: "administrative" } };

const koeln = { slug: "koeln", wpName: "de-Köln", osmAdminLevels: [6, 9, 10] } as KommuneData;
const antwort = (features: unknown[], status = 200) =>
  new Response(JSON.stringify({ type: "FeatureCollection", features }), { status });

let beschriftung: FeatureLike[] = [];
let abfragen: string[] = [];
let wfs: (typeName: string, cql: string) => Response | Promise<Response>;

function karte(): OLMap {
  let view = new View({ projection: "EPSG:3857", center: [0, 0], zoom: 2 });
  return {
    addLayer: () => {},
    on: () => {},
    getView: () => view,
    setView: (neu: View) => (view = neu),
    getSize: () => [1200, 430],
    getFeaturesAtPixel: () => beschriftung,
  } as unknown as OLMap;
}

/** Manager melden sich nie ab; ohne Abmeldung fragte jeder frühere mit. */
const abmelden: (() => void)[] = [];
const abonniere = mapState.subscribe.bind(mapState);
mapState.subscribe = (listener) => {
  const ende = abonniere(listener);
  abmelden.push(ende);
  return ende;
};

const ruhe = () => new Promise((fertig) => setTimeout(fertig, 0));

beforeEach(() => {
  beschriftung = [];
  abfragen = [];
  vi.stubGlobal("requestAnimationFrame", () => 0);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("document", {
    getElementById: () => ({
      dataset: { categoryMap: JSON.stringify({ baume: { containerType: "administrative" } }) },
    }),
  });
  vi.stubGlobal("fetch", async (url: string, { signal }: { signal: AbortSignal }) => {
    const [typeName, query] = url.split("?");
    const cql = new URLSearchParams(query).get("CQL_FILTER") ?? "";
    abfragen.push(`${typeName}: ${cql}`);
    const response = await wfs(typeName, cql);
    signal.throwIfAborted();
    return response;
  });
});

afterEach(() => {
  abmelden.splice(0).forEach((ende) => ende());
  mapState.setSelectedKommune(null);
  mapState.setSelectedCategory(null);
  vi.unstubAllGlobals();
});

describe("WFSLayerManager", () => {
  it("zeigt Kommune und erste Gliederung mit einer Abfrage je Ebene", async () => {
    wfs = (_typ, cql) =>
      cql.includes("ist_kommune=true")
        ? antwort([zeile("fahrradstaender", 1, null, null)])
        : antwort([zeile("fahrradstaender", 1, null, quadrat(6, 50, 2)), zeile("fahrradstaender", 2, 1, quadrat(6, 50, 1))]);
    const manager = new WFSLayerManager(karte());
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();

    expect(abfragen).toEqual([
      "gebiete: thema='fahrradstaender' AND wp_name='de-Köln' AND ist_kommune=true",
      "gebiete: thema='fahrradstaender' AND (gebiet_id=1 OR eltern_id=1)",
    ]);
    expect(manager.getAnsicht()).toMatchObject({ status: "bereit", hinweis: "Stadtbezirk in der Karte wählen" });
    expect(manager.getAnsicht().stufe).toMatchObject({ gebiet: { gebietId: 1 }, klasse: null });
  });

  it.each([
    ["ohne Einträge", () => antwort([])],
    ["ohne den Layer", () => antwort([], 400)],
  ])("zeigt Themen %s wie bisher aus geo-containers", async (_fall, gebiete) => {
    wfs = (typ) => (typ === "gebiete" ? gebiete() : antwort([container]));
    const manager = new WFSLayerManager(karte());
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("baume");
    await ruhe();

    expect(abfragen[1]).toBe(
      "geo-containers: wp_name='de-Köln' AND container_type='administrative' AND osm_admin_level=9",
    );
    expect(manager.getAnsicht()).toEqual({ status: "bereit", stufe: null, hinweis: "" });
  });

  it("weist auf eine leere Auswahl und auf Fehler hin", async () => {
    wfs = () => antwort([]);
    const manager = new WFSLayerManager(karte());
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("baume");
    await ruhe();
    expect(manager.getAnsicht()).toMatchObject({ status: "bereit", hinweis: "Für diese Auswahl gibt es noch keine Gebiete." });

    vi.spyOn(console, "error").mockImplementation(() => {});
    wfs = () => antwort([], 500);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();
    expect(manager.getAnsicht()).toMatchObject({ status: "fehler", stufe: null });
    vi.restoreAllMocks();
  });

  it("verwirft die Antwort einer überholten Auswahl", async () => {
    let spaet!: (response: Response) => void;
    wfs = (typ, cql) => {
      if (cql.includes("'friedhoefe'")) return new Promise((fertig) => (spaet = fertig));
      return typ === "gebiete" ? antwort([]) : antwort([container]);
    };
    const manager = new WFSLayerManager(karte());
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("friedhoefe");
    mapState.setSelectedCategory("baume");
    await ruhe();
    spaet(antwort([zeile("friedhoefe", 1, null, null)]));
    await ruhe();
    expect(manager.getAnsicht()).toEqual({ status: "bereit", stufe: null, hinweis: "" });
  });

  it("wählt am Zeiger die Fläche, nicht die Beschriftung eines Nachbarn", async () => {
    wfs = (_typ, cql) =>
      cql.includes("ist_kommune=true")
        ? antwort([zeile("fahrradstaender", 1, null, null)])
        : antwort([
            zeile("fahrradstaender", 1, null, quadrat(0, 0, 10)),
            zeile("fahrradstaender", 2, 1, quadrat(0, 0, 4)),
            zeile("fahrradstaender", 3, 1, quadrat(4, 0, 4)),
            zeile("fahrradstaender", 4, 1, quadrat(1, 1, 1)),
          ]);
    const map = karte();
    let source!: { getFeatures(): FeatureLike[] };
    map.addLayer = (layer) => {
      source = (layer as unknown as { getSource(): typeof source }).getSource();
    };
    const manager = new WFSLayerManager(map);
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();

    const grad = 111319.49;
    const bei = (x: number, y: number) =>
      gebietVon(manager.gebietBei([x * grad, y * grad], [0, 0])!)?.gebietId;
    // Beschriftung von Gebiet 3 ragt über alles
    beschriftung = source.getFeatures().filter((f) => gebietVon(f)?.gebietId === 3);
    expect(bei(3, 3)).toBe(2);
    expect(bei(1.5, 1.5)).toBe(4);
    expect(bei(9, 9)).toBe(3);
    beschriftung = [];
    expect(bei(9, 9)).toBe(1);
  });
});
