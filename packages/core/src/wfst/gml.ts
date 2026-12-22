// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — GeoJSON-Geometrie als GML 3.2 für WFS-T.
//
// GeoJSON führt die Länge zuerst, `urn:ogc:def:crs:EPSG::4326` die Breite.
// Zahlen gehen in der kürzesten Schreibweise hinaus, die denselben
// Gleitkommawert ergibt: Es wird nicht gerundet.

type Position = readonly number[];

export type Geometrie =
  | { type: "Point"; coordinates: Position }
  | { type: "LineString"; coordinates: Position[] }
  | { type: "MultiLineString"; coordinates: Position[][] }
  | { type: "Polygon"; coordinates: Position[][] }
  | { type: "MultiPolygon"; coordinates: Position[][][] };

const CRS = 'srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2"';

const pos = ([laenge, breite]: Position) => `${breite} ${laenge}`;
const posList = (p: Position[]) => `<gml:posList>${p.map(pos).join(" ")}</gml:posList>`;
const ring = (p: Position[]) => `<gml:LinearRing>${posList(p)}</gml:LinearRing>`;
const linie = (p: Position[], attr = "") => `<gml:LineString${attr}>${posList(p)}</gml:LineString>`;
const flaeche = ([aussen, ...innen]: Position[][], attr = "") =>
  `<gml:Polygon${attr}><gml:exterior>${ring(aussen)}</gml:exterior>` +
  `${innen.map((r) => `<gml:interior>${ring(r)}</gml:interior>`).join("")}</gml:Polygon>`;

export function geometrieZuGml(g: Geometrie): string {
  switch (g.type) {
    case "Point":
      return `<gml:Point ${CRS}><gml:pos>${pos(g.coordinates)}</gml:pos></gml:Point>`;
    case "LineString":
      return linie(g.coordinates, ` ${CRS}`);
    case "Polygon":
      return flaeche(g.coordinates, ` ${CRS}`);
    case "MultiLineString":
      return `<gml:MultiCurve ${CRS}>${g.coordinates.map((l) => `<gml:curveMember>${linie(l)}</gml:curveMember>`).join("")}</gml:MultiCurve>`;
    case "MultiPolygon":
      return `<gml:MultiSurface ${CRS}>${g.coordinates.map((p) => `<gml:surfaceMember>${flaeche(p)}</gml:surfaceMember>`).join("")}</gml:MultiSurface>`;
  }
}
