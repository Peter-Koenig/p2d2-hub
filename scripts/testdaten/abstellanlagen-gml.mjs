// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Bildet aus einem Overpass-Export (OSM-XML, amenity=bicycle_parking) die
// Lieferung einer Kommune nach: GML mit eigenen Feldnamen und Werten, Flächen
// als Mittelpunkt. Nur für die Entwicklung; die Daten bleiben ODbL und werden
// nicht ins Repository übernommen.
//
//   npx tsx scripts/testdaten/abstellanlagen-gml.mjs <export.osm> > lieferung.gml
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";

// Der XML-Leser gehört zu packages/core
const { DOMParser } = createRequire(new URL("../../packages/core/package.json", import.meta.url))("@xmldom/xmldom");

const FELDER = { capacity: "ANZAHL", bicycle_parking: "TYP", covered: "DACH", fee: "KOSTEN", access: "NUTZUNG" };
const WERTE = { covered: { yes: "J", no: "N", partial: "T" }, fee: { yes: "J", no: "N" } };
const xml = (s) => s.replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z]);

const dokument = new DOMParser().parseFromString(await readFile(process.argv[2], "utf8"), "application/xml");
const zeilen = [];
for (const art of ["node", "way"]) {
  for (const e of Array.from(dokument.getElementsByTagName(art))) {
    const ort = art === "node" ? e : e.getElementsByTagName("center")[0];
    const felder = Array.from(e.getElementsByTagName("tag"))
      .map((t) => [t.getAttribute("k"), t.getAttribute("v")])
      .filter(([k]) => k in FELDER)
      .map(([k, v]) => `<${FELDER[k]}>${xml(WERTE[k]?.[v] ?? v)}</${FELDER[k]}>`);
    zeilen.push(
      `<gml:featureMember><Abstellanlage><ANLAGE_NR>${art === "node" ? "P" : "F"}${e.getAttribute("id")}</ANLAGE_NR>${felder.join("")}` +
        `<LAGE><gml:Point srsName="urn:ogc:def:crs:EPSG::4326"><gml:pos>${ort.getAttribute("lat")} ${ort.getAttribute("lon")}</gml:pos></gml:Point></LAGE>` +
        `</Abstellanlage></gml:featureMember>`,
    );
  }
}
process.stdout.write(
  `<?xml version="1.0" encoding="UTF-8"?>\n<!-- Testdaten, nachgebildet aus OpenStreetMap: © OpenStreetMap-Mitwirkende, ODbL 1.0 -->\n` +
    `<gml:FeatureCollection xmlns:gml="http://www.opengis.net/gml/3.2">\n${zeilen.join("\n")}\n</gml:FeatureCollection>\n`,
);
