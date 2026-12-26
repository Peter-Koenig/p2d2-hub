// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Prüfung eingehender GeoJSON-Geometrien (EPSG:4326).
//
// Geprüft wird nur, was die Datenbank sonst gar nicht annimmt. Fachlich
// ungültige Flächen (Selbstüberschneidung) dürfen Entwurf bleiben und fallen
// erst beim publikationsfähigen Abschluss auf.
import type { FeatureKlasse } from "../klassen/types";
import type { Geometrie } from "../wfst/gml";

/** Begrenzt ein einzelnes Feature auf weniger als eine WFS-T-Portion. */
const MAX_PUNKTE = 10_000;

/** Schachtelung der Koordinaten und Mindestlänge der Punktfolgen. */
const AUFBAU = {
  Point: { tiefe: 0, min: 1, ring: false },
  LineString: { tiefe: 1, min: 2, ring: false },
  MultiLineString: { tiefe: 2, min: 2, ring: false },
  Polygon: { tiefe: 2, min: 4, ring: true },
  MultiPolygon: { tiefe: 3, min: 4, ring: true },
} as const;

export type GeometriePruefung = { geometrie: Geometrie } | { fehler: string };

export function pruefeGeometrie(eingabe: unknown, soll: FeatureKlasse["geometrie"]): GeometriePruefung {
  const { type, coordinates } = (eingabe ?? {}) as { type?: unknown; coordinates?: unknown };
  // Einfache Geometrien werden zur Mehrfachgeometrie der Klasse
  const huelle = type !== soll && `Multi${String(type)}` === soll;
  if (type !== soll && !huelle) return { fehler: `Geometrie vom Typ ${soll} erwartet` };
  const koordinaten = huelle ? [coordinates] : coordinates;

  const { tiefe, min, ring } = AUFBAU[soll];
  let punkte = 0;
  const position = (p: unknown): string | undefined => {
    if (!Array.isArray(p) || p.length !== 2 || !p.every(Number.isFinite)) return "Koordinaten müssen Paare aus Länge und Breite sein";
    if (Math.abs(p[0]) > 180 || Math.abs(p[1]) > 90) return "Koordinaten liegen außerhalb von EPSG:4326";
    return ++punkte > MAX_PUNKTE ? `mehr als ${MAX_PUNKTE} Punkte` : undefined;
  };
  const pruefe = (wert: unknown, ebene: number): string | undefined => {
    if (ebene === 0) return position(wert);
    if (!Array.isArray(wert) || wert.length === 0) return "Koordinaten fehlen";
    if (ebene === 1) {
      if (wert.length < min) return `eine Punktfolge hat weniger als ${min} Punkte`;
      const [a, z] = [wert[0], wert[wert.length - 1]];
      if (ring && (a?.[0] !== z?.[0] || a?.[1] !== z?.[1])) return "ein Ring ist nicht geschlossen";
    }
    for (const teil of wert) {
      const fehler = pruefe(teil, ebene - 1);
      if (fehler) return fehler;
    }
    return undefined;
  };
  const fehler = pruefe(koordinaten, tiefe);
  return fehler ? { fehler } : { geometrie: { type: soll, coordinates: koordinaten } as Geometrie };
}

/** Meldungen von `ST_IsValidDetail` für die Anzeige. */
const GRUENDE: Record<string, string> = {
  "Self-intersection": "Selbstüberschneidung",
  "Ring Self-intersection": "Ein Ring berührt oder schneidet sich selbst",
  "Too few points in geometry component": "Zu wenige verschiedene Punkte",
  "Hole lies outside shell": "Ein Loch liegt außerhalb der Fläche",
  "Holes are nested": "Löcher liegen ineinander",
  "Nested shells": "Teilflächen liegen ineinander",
  "Interior is disconnected": "Das Innere der Fläche ist nicht zusammenhängend",
  "Duplicate Rings": "Ein Ring kommt doppelt vor",
};

export const geometrieGrund = (grund: string | null) => GRUENDE[grund ?? ""] ?? "Geometrie ungültig";
