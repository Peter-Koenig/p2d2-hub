// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — liest GML (Simple Features, GML 2 und 3) und GeoJSON. Das
// Ergebnis hat immer die Koordinatenfolge Ost, Nord; umgerechnet wird nicht.
import { DOMParser, type Element, type Node } from "@xmldom/xmldom";
import type { Geometry, Position } from "geojson";
import type { Importprofil } from "./profil";

export interface Quellobjekt {
  /** Position in der Lieferung, ab 1 */
  nr: number;
  felder: Record<string, string | null>;
  geometrie: Geometry | null;
  /** Warum die Geometrie nicht gelesen werden konnte */
  geometrieFehler?: string;
}

class GeometrieFehler extends Error {}

const kinder = (e: Node): Element[] =>
  Array.from(e.childNodes).filter((n): n is Element => n.nodeType === 1);
const ersterText = (e: Element): string | null => {
  const text = (e.textContent ?? "").trim();
  return text === "" ? null : text;
};

const GML_GEOMETRIEN = new Set([
  "Point", "LineString", "Curve", "Polygon", "Surface",
  "MultiPoint", "MultiLineString", "MultiCurve", "MultiPolygon", "MultiSurface", "MultiGeometry",
]);

function positionen(e: Element, nordOst: boolean, dimension = 2): Position[] {
  const dim = Number(e.getAttribute("srsDimension") ?? dimension);
  const zahlen =
    e.localName === "coordinates"
      ? (e.textContent ?? "").trim().split(/\s+/).flatMap((p) => p.split(",").slice(0, 2)).map(Number)
      : (e.textContent ?? "").trim().split(/\s+/).map(Number);
  const schritt = e.localName === "coordinates" ? 2 : dim;
  if (zahlen.length === 0 || zahlen.length % schritt !== 0 || zahlen.some((z) => !Number.isFinite(z))) {
    throw new GeometrieFehler("Koordinaten nicht lesbar");
  }
  const punkte: Position[] = [];
  for (let i = 0; i < zahlen.length; i += schritt) {
    const [a, b] = [zahlen[i]!, zahlen[i + 1]!];
    punkte.push(nordOst ? [b, a] : [a, b]);
  }
  return punkte;
}

/** Punkte eines Point, LineString oder LinearRing: pos, posList oder coordinates */
function punktfolge(e: Element, nordOst: boolean, dimension: number): Position[] {
  const dim = Number(e.getAttribute("srsDimension") ?? dimension);
  const punkte = kinder(e)
    .filter((k) => ["pos", "posList", "coordinates"].includes(k.localName ?? ""))
    .flatMap((k) => positionen(k, nordOst, dim));
  if (punkte.length === 0) throw new GeometrieFehler("Koordinaten fehlen");
  return punkte;
}

function gmlGeometrie(e: Element, nordOst: boolean, dimension = 2): Geometry {
  const dim = Number(e.getAttribute("srsDimension") ?? dimension);
  const mitglieder = () =>
    kinder(e).filter((k) => /Members?$/.test(k.localName ?? "")).flatMap(kinder).map((k) => gmlGeometrie(k, nordOst, dim));
  switch (e.localName) {
    case "Point":
      return { type: "Point", coordinates: punktfolge(e, nordOst, dim)[0]! };
    case "LineString":
      return { type: "LineString", coordinates: punktfolge(e, nordOst, dim) };
    case "Polygon": {
      const ringe = (art: string[]) =>
        kinder(e)
          .filter((k) => art.includes(k.localName ?? ""))
          .flatMap(kinder)
          .map((ring) => {
            if (ring.localName !== "LinearRing") throw new GeometrieFehler(`Ring vom Typ ${ring.localName}`);
            return punktfolge(ring, nordOst, dim);
          });
      const aussen = ringe(["exterior", "outerBoundaryIs"]);
      if (aussen.length !== 1) throw new GeometrieFehler("Polygon ohne äußeren Ring");
      return { type: "Polygon", coordinates: [...aussen, ...ringe(["interior", "innerBoundaryIs"])] };
    }
    case "MultiLineString":
    case "MultiCurve":
      return {
        type: "MultiLineString",
        coordinates: mitglieder().map((g) => {
          if (g.type !== "LineString") throw new GeometrieFehler(`${g.type} in ${e.localName}`);
          return g.coordinates;
        }),
      };
    case "MultiPolygon":
    case "MultiSurface":
      return {
        type: "MultiPolygon",
        coordinates: mitglieder().map((g) => {
          if (g.type !== "Polygon") throw new GeometrieFehler(`${g.type} in ${e.localName}`);
          return g.coordinates;
        }),
      };
    default:
      throw new GeometrieFehler(`Geometrietyp ${e.localName} wird nicht unterstützt`);
  }
}

export function leseGml(text: string, quelle: Importprofil["quelle"]): Quellobjekt[] {
  const dokument = new DOMParser({
    onError: (stufe, meldung) => {
      if (stufe !== "warning") throw new Error(`GML nicht lesbar: ${meldung}`);
    },
  }).parseFromString(text, "application/xml");
  const nordOst = quelle.achsen === "nord_ost";
  const objekte = Array.from(dokument.getElementsByTagNameNS("*", quelle.objekt!));
  return objekte.map((objekt, i) => {
    const ergebnis: Quellobjekt = { nr: i + 1, felder: {}, geometrie: null };
    for (const feld of kinder(objekt)) {
      const inhalt = kinder(feld);
      const geometrie = inhalt.find((k) => GML_GEOMETRIEN.has(k.localName ?? ""));
      if (geometrie && feld.localName !== "boundedBy") {
        try {
          ergebnis.geometrie = gmlGeometrie(geometrie, nordOst);
        } catch (e) {
          if (!(e instanceof GeometrieFehler)) throw e;
          ergebnis.geometrieFehler = e.message;
        }
      } else if (inhalt.length === 0) {
        ergebnis.felder[feld.localName ?? feld.nodeName] = ersterText(feld);
      }
    }
    return ergebnis;
  });
}

function vertauscht(wert: unknown): unknown {
  if (!Array.isArray(wert)) return wert;
  return typeof wert[0] === "number" ? [wert[1], wert[0]] : wert.map(vertauscht);
}

export function leseGeojson(text: string, quelle: Importprofil["quelle"]): Quellobjekt[] {
  const sammlung = JSON.parse(text) as {
    type?: string;
    features?: { geometry?: Geometry | null; properties?: Record<string, unknown> | null }[];
  };
  if (sammlung.type !== "FeatureCollection" || !Array.isArray(sammlung.features)) {
    throw new Error("GeoJSON nicht lesbar: FeatureCollection erwartet");
  }
  return sammlung.features.map((f, i) => {
    let geometrie = f.geometry ?? null;
    if (geometrie && quelle.achsen === "nord_ost" && "coordinates" in geometrie) {
      geometrie = { ...geometrie, coordinates: vertauscht(geometrie.coordinates) } as Geometry;
    }
    return {
      nr: i + 1,
      felder: Object.fromEntries(
        Object.entries(f.properties ?? {}).map(([name, wert]) => {
          if (wert === null || wert === undefined) return [name, null];
          const textwert = (typeof wert === "object" ? JSON.stringify(wert) : String(wert)).trim();
          return [name, textwert === "" ? null : textwert];
        }),
      ),
      geometrie,
    };
  });
}

export function leseQuelle(text: string, quelle: Importprofil["quelle"]): Quellobjekt[] {
  return quelle.format === "gml" ? leseGml(text, quelle) : leseGeojson(text, quelle);
}
