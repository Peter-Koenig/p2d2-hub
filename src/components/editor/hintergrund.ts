// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Hintergrundkarten des Editors
//
// Ein Dienst wird nur angeboten, wenn sein Gebiet die Arbeitseinheit berührt.
// Kann er die Projektion der Kommune nicht liefern, rechnet OpenLayers um.
import TileLayer from "ol/layer/Tile";
import OSM from "ol/source/OSM";
import TileWMS from "ol/source/TileWMS";
import { intersects, type Extent } from "ol/extent";
import { MAP_CONFIG } from "@/config/map-config";

export interface Hintergrund {
  id: string;
  label: string;
  layer: TileLayer;
  /** Wer danach zeichnet, leitet die Lage aus OSM ab. */
  istOsm: boolean;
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
  /** Nur bei diesem Thema anbieten */
  thema?: string;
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
    thema: "friedhoefe",
  },
];

/** Verfügbare Hintergründe, bevorzugte zuerst; der erste ist sichtbar. */
export function hintergruende(ausdehnung4326: Extent, projektion: string, thema: string): Hintergrund[] {
  const wms = DIENSTE.filter((d) => intersects(d.gebiet, ausdehnung4326) && (d.thema ?? thema) === thema).map((d) => ({
    id: d.id,
    label: d.label,
    istOsm: false,
    layer: new TileLayer({
      zIndex: MAP_CONFIG.Z_INDEX.BASE,
      source: new TileWMS({
        url: d.url,
        // Ohne TILED: basemap.de und der Friedhofsplan lehnen freie Ausschnitte damit ab
        params: { LAYERS: d.layer, FORMAT: "image/png", TRANSPARENT: true },
        projection: d.projektionen.includes(projektion) ? projektion : "EPSG:3857",
        crossOrigin: "anonymous",
        attributions: d.quelle,
      }),
    }),
  }));
  const osm = { id: "osm", label: "OpenStreetMap", istOsm: true, layer: new TileLayer({ zIndex: MAP_CONFIG.Z_INDEX.BASE, source: new OSM() }) };
  const alle = [...wms, osm];
  alle.forEach((h, i) => h.layer.setVisible(i === 0));
  return alle;
}
