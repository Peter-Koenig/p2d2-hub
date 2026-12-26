// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Darstellung der Gebiete in der Hauptkarte und bei der Wahl im Editor
//
// Dieselben Farben stehen im Masterportal unter p2d2_friedhof in
// supplement/masterportal/portal/resources/style_v3.json.
import { Fill, Stroke, Style, Text } from "ol/style";
import type { Rolle } from "@p2d2/core/navigation";

const RAND = new Stroke({ color: "#FF6900", width: 2 });

const FLAECHEN: Record<Rolle, { stroke: Stroke; fill: Fill }> = {
  aktuell: {
    stroke: new Stroke({ color: "#9A3412", width: 3 }),
    fill: new Fill({ color: "rgba(255, 105, 0, 0.03)" }),
  },
  // Gleicher Rand; Gebiete mit Objekten sind kräftiger gefüllt und zeigen deren Anzahl
  gebiet: { stroke: RAND, fill: new Fill({ color: "rgba(255, 105, 0, 0.25)" }) },
  leer: { stroke: RAND, fill: new Fill({ color: "rgba(255, 105, 0, 0.1)" }) },
};

const BETONT = {
  stroke: new Stroke({ color: "#9A3412", width: 4 }),
  fill: new Fill({ color: "rgba(255, 105, 0, 0.3)" }),
};

/** Stil eines Gebiets; das angezeigte Gebiet liegt unter seinen Kindern und bleibt ohne Text. */
export function gebietStil(rolle: Rolle, text: string, betont = false): Style {
  return new Style({
    ...(betont ? BETONT : FLAECHEN[rolle]),
    zIndex: { aktuell: 0, leer: 1, gebiet: 2 }[rolle],
    text:
      rolle === "aktuell"
        ? undefined
        : new Text({
            text,
            font: `${rolle === "gebiet" ? "600 12px" : "11px"} Inter, system-ui, sans-serif`,
            fill: new Fill({ color: rolle === "gebiet" ? "#111827" : "#4B5563" }),
            stroke: new Stroke({ color: "rgba(255, 255, 255, 0.9)", width: 3 }),
            overflow: true,
          }),
  });
}
