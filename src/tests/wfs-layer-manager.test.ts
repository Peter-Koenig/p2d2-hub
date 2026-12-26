// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Ablauf der Hauptkarte mit nachgebildetem WFS: Container jeder Kommune, dazu die Angaben zu Objekten.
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
const zeile = (thema: string, gebiet_id: number, eltern_id: number | null) => ({
  type: "Feature",
  geometry: null,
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
const container = (id: number, geometry: unknown = quadrat(id, 50, 1)) => ({ type: "Feature", geometry, properties: { id, name: `Bezirk ${id}`, container_type: "administrative" } });

const koeln = { slug: "koeln", title: "Köln", wpName: "de-Köln", osmAdminLevels: [6, 9, 10] } as KommuneData;
// Ohne Titel, wie in einer früher gespeicherten Auswahl
const bonn = { slug: "bonn", wpName: "de-Bonn", osmAdminLevels: [6, 9, 10] } as KommuneData;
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
      dataset: { categoryMap: JSON.stringify(Object.fromEntries(["baume", "fahrradstaender", "friedhoefe"].map((k) => [k, { containerType: "administrative" }]))) },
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

/** Manager mit Zugriff auf die gezeichneten Features. */
function manager() {
  const map = karte();
  let source!: { getFeatures(): FeatureLike[] };
  map.addLayer = (layer) => {
    source = (layer as unknown as { getSource(): typeof source }).getSource();
  };
  const m = new WFSLayerManager(map);
  return Object.assign(m, { gezeichnet: () => source.getFeatures() });
}

describe("WFSLayerManager", () => {
  it("zeigt in jeder Kommune alle Container, mit und ohne Objekte", async () => {
    wfs = (typ, cql) => {
      if (typ === "geo-containers") return antwort([container(2), container(3)]);
      return antwort(cql.includes("de-Köln") ? [zeile("fahrradstaender", 1, null), zeile("fahrradstaender", 2, 1)] : []);
    };
    const m = manager();
    const bild = () => m.gezeichnet().map((f) => gebietVon(f)!).map((g) => [g.gebietId, g.bezeichnung, g.anzahl]);
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();
    expect(abfragen).toEqual([
      "geo-containers: wp_name='de-Köln' AND container_type='administrative' AND osm_admin_level=9",
      "gebiete: thema='fahrradstaender' AND wp_name='de-Köln' AND anzahl>0",
    ]);
    expect(bild()).toEqual([[2, "Gebiet 2", 5], [3, "Bezirk 3", 0]]);
    expect(m.getAnsicht()).toMatchObject({ status: "bereit", hinweis: "Stadtbezirk in der Karte wählen", stufe: { gebiet: { gebietId: 1 }, klasse: null } });

    mapState.setSelectedKommune(bonn);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();
    expect(abfragen.slice(-2).map((a) => a.replace("de-Bonn", "de-Köln"))).toEqual(abfragen.slice(0, 2));
    expect(bild()).toEqual([[2, "Bezirk 2", 0], [3, "Bezirk 3", 0]]);
    expect(m.getAnsicht()).toMatchObject({ status: "bereit", hinweis: "Hier gibt es nichts zu bearbeiten.", stufe: { gebiet: { bezeichnung: "Bonn" } } });
  });

  it("weist auf eine leere Auswahl und auf Fehler beider Abfragen hin", async () => {
    wfs = () => antwort([]);
    const m = manager();
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("baume");
    await ruhe();
    expect(m.getAnsicht()).toMatchObject({ status: "bereit", hinweis: "Für diese Auswahl gibt es noch keine Gebiete." });

    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const [kategorie, kaputt] of [["fahrradstaender", "gebiete"], ["friedhoefe", "geo-containers"]]) {
      wfs = (typ) => (typ === kaputt ? antwort([], 500) : antwort([]));
      mapState.setSelectedCategory(kategorie);
      await ruhe();
      expect(m.getAnsicht(), kaputt).toMatchObject({ status: "fehler", stufe: null });
    }
    vi.restoreAllMocks();
  });

  it("verwirft die Antwort einer überholten Auswahl", async () => {
    let spaet!: (response: Response) => void;
    wfs = (typ, cql) => {
      if (cql.includes("'friedhoefe'")) return new Promise((fertig) => (spaet = fertig));
      return antwort(typ === "gebiete" ? [] : [container(2)]);
    };
    const m = manager();
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("friedhoefe");
    mapState.setSelectedCategory("baume");
    await ruhe();
    spaet(antwort([zeile("friedhoefe", 1, null)]));
    await ruhe();
    expect(m.getAnsicht()).toMatchObject({ status: "bereit", stufe: { gebiet: { thema: "baume" } } });
  });

  it("wählt am Zeiger die Fläche, nicht die Beschriftung eines Nachbarn", async () => {
    wfs = (typ) => antwort(typ === "gebiete" ? [] : [container(2, quadrat(0, 0, 4)), container(3, quadrat(4, 0, 4)), container(4, quadrat(1, 1, 1))]);
    const m = manager();
    mapState.setSelectedKommune(koeln);
    mapState.setSelectedCategory("fahrradstaender");
    await ruhe();

    const grad = 111319.49;
    const bei = (x: number, y: number) => {
      const feature = m.gebietBei([x * grad, y * grad], [0, 0]);
      return feature && gebietVon(feature)?.gebietId;
    };
    // Beschriftung von Gebiet 3 ragt über alles
    beschriftung = m.gezeichnet().filter((f) => gebietVon(f)?.gebietId === 3);
    expect(bei(3, 3)).toBe(2);
    expect(bei(1.5, 1.5)).toBe(4);
    expect(bei(9, 9)).toBe(3);
    beschriftung = [];
    expect(bei(9, 9)).toBeNull();
  });
});
