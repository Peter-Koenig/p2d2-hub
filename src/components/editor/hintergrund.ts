// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Hintergrundkarten des Editors
//
// Unten liegt immer eine Karte, zu Beginn OpenStreetMap. Luftbild und
// Friedhofsplan liegen auf Wunsch darüber, jede Ebene mit eigener Deckkraft.
// Ein Dienst wird nur angeboten, wenn sein Gebiet die Arbeitseinheit berührt.
// Kann er die Projektion der Kommune nicht liefern, rechnet OpenLayers um.
import TileLayer from "ol/layer/Tile";
import OSM from "ol/source/OSM";
import TileWMS from "ol/source/TileWMS";
import { intersects, type Extent } from "ol/extent";
import { MAP_CONFIG } from "@/config/map-config";
import { element } from "./dom";

export interface Hintergrund {
  id: string;
  label: string;
  layer: TileLayer;
  /** Liegt über der Karte, statt sie zu ersetzen. */
  ueberlagert: boolean;
}

interface WmsDienst {
  id: string;
  label: string;
  url: string;
  layer: string;
  projektionen: string[];
  /** Länge/Breite: West, Süd, Ost, Nord */
  gebiet: Extent;
  quelle: string;
  /** Deckkraft beim Einschalten; nur für Ebenen über der Karte */
  deckkraft?: number;
  /** Nur bei diesen Themen anbieten */
  themen?: string[];
}

const DIENSTE: WmsDienst[] = [
  {
    id: "luftbild-koeln",
    label: "Luftbild 2024",
    url: "https://geoportal.stadt-koeln.de/wss/service/luftbilder_2024_wms/guest",
    layer: "luftbilder_24",
    projektionen: ["EPSG:25832", "EPSG:3857"],
    gebiet: [6.77, 50.83, 7.17, 51.09],
    quelle: "Luftbild: Stadt Köln",
    deckkraft: 1,
  },
  {
    id: "basemap-de",
    label: "basemap.de",
    url: "https://sgx.geodatenzentrum.de/wms_basemapde",
    layer: "de_basemapde_web_raster_farbe",
    projektionen: ["EPSG:25832", "EPSG:25833", "EPSG:3857"],
    gebiet: [5.86, 47.27, 15.05, 55.06],
    quelle: "© basemap.de / BKG",
  },
  {
    id: "friedhofsplan-koeln",
    label: "Friedhofsplan",
    url: `${import.meta.env.PUBLIC_MAPSERVER_URL || "https://ows.data-dna.eu"}/service`,
    layer: "p2d2_cemeteries_details",
    projektionen: ["EPSG:25832", "EPSG:3857"],
    gebiet: [6.82, 50.78, 7.47, 51.28],
    quelle: "Friedhofsplan: Stadt Köln",
    deckkraft: 0.7,
    themen: ["friedhoefe", "grabflure"],
  },
];

/** Verfügbare Karten und Ebenen, OpenStreetMap zuerst; nur diese Karte ist zu Beginn sichtbar. */
export function hintergruende(ausdehnung4326: Extent, projektion: string, thema: string): Hintergrund[] {
  const osm = { id: "osm", label: "OpenStreetMap", ueberlagert: false, layer: new TileLayer({ zIndex: MAP_CONFIG.Z_INDEX.BASE, source: new OSM() }) };
  const dienste = DIENSTE.filter((d) => intersects(d.gebiet, ausdehnung4326) && (d.themen?.includes(thema) ?? true));
  return [
    osm,
    ...dienste.map((d, i) => ({
      id: d.id,
      label: d.label,
      ueberlagert: d.deckkraft !== undefined,
      layer: new TileLayer({
        visible: false,
        opacity: d.deckkraft ?? 1,
        zIndex: MAP_CONFIG.Z_INDEX.BASE + (d.deckkraft === undefined ? 0 : i + 1),
        source: new TileWMS({
          url: d.url,
          // Ohne TILED: basemap.de und der Friedhofsplan lehnen freie Ausschnitte damit ab
          params: { LAYERS: d.layer, FORMAT: "image/png", TRANSPARENT: true },
          projection: d.projektionen.includes(projektion) ? projektion : "EPSG:3857",
          crossOrigin: "anonymous",
          attributions: d.quelle,
        }),
      }),
    })),
  ];
}

/** Bedienelemente: Wahl der Karte und je Ebene ein Haken mit Deckkraft. */
export function hintergrundWahl(alle: readonly Hintergrund[]): HTMLElement[] {
  const karten = alle.filter((h) => !h.ueberlagert);
  const elemente: HTMLElement[] = [];
  if (karten.length > 1) {
    const wahl = element("select", { name: "hintergrund" });
    wahl.append(...karten.map((h) => element("option", { value: h.id }, h.label)));
    wahl.addEventListener("change", () => karten.forEach((h) => h.layer.setVisible(h.id === wahl.value)));
    const feld = element("label", { class: "ed-feld" });
    feld.append(element("span", {}, "Hintergrund"), wahl);
    elemente.push(feld);
  }
  for (const h of alle.filter((x) => x.ueberlagert)) {
    const an = element("input", { type: "checkbox", name: h.id });
    const deckkraft = element("input", {
      type: "range", min: "10", max: "100", value: String(h.layer.getOpacity() * 100), "aria-label": `Deckkraft: ${h.label}`, title: "Deckkraft",
    });
    deckkraft.hidden = true;
    an.addEventListener("change", () => {
      h.layer.setVisible(an.checked);
      deckkraft.hidden = !an.checked;
    });
    deckkraft.addEventListener("input", () => h.layer.setOpacity(Number(deckkraft.value) / 100));
    const haken = element("label", { class: "ed-haken" });
    haken.append(an, h.label);
    const zeile = element("div", { class: "ed-ebene" });
    zeile.append(haken, deckkraft);
    elemente.push(zeile);
  }
  return elemente;
}
