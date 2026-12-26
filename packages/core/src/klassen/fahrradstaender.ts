// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import type { FeatureKlasse } from "./types";

const alle = { offen: true, geschuetzt: true };
const verwaltung = { offen: false, geschuetzt: true };

export const fahrradstaender: FeatureKlasse = {
  featureType: "fahrradstaender",
  thema: "fahrradstaender",
  version: 2,
  name: "fahrradstaender",
  label: "Fahrradständer",
  labelMehrzahl: "Fahrradständer",
  titel: "inventarnr",
  geometrie: "Point",
  einheit: { art: "container", schwellwert: 300, maxAbstandM: 100 },
  modi: ["offen", "geschuetzt"],
  werkzeuge: {
    verschieben: true,
    drehen: false,
    stuetzpunkte: false,
    fangen: true,
    anlegen: false,
    loeschen: false,
  },
  pruefung: {},
  attribute: [
    { name: "stellplaetze", label: "Stellplätze", typ: "zahl", klasse: "osm", osmTag: "capacity", bearbeitbar: alle },
    {
      name: "bauart",
      label: "Bauart",
      typ: "auswahl",
      // Werte laut OSM-Wiki, Key:bicycle_parking
      auswahl: [
        "stands", "wide_stands", "safe_loops", "wall_loops", "rack", "bollard", "lockers", "shed", "building",
        "two-tier", "floor", "lean_and_stick", "anchors", "wave", "handlebar_holder", "informal",
      ],
      klasse: "osm",
      osmTag: "bicycle_parking",
      bearbeitbar: alle,
    },
    { name: "ueberdacht", label: "Überdacht", typ: "auswahl", auswahl: ["yes", "no", "partial"], klasse: "osm", osmTag: "covered", bearbeitbar: alle },
    { name: "gebuehr", label: "Gebührenpflichtig", typ: "auswahl", auswahl: ["yes", "no"], klasse: "osm", osmTag: "fee", bearbeitbar: alle },
    { name: "zugang", label: "Zugang", typ: "auswahl", auswahl: ["yes", "private", "customers", "permit", "permissive"], klasse: "osm", osmTag: "access", bearbeitbar: alle },
    { name: "inventarnr", label: "Inventarnummer", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
  ],
  osm: { elementtyp: "node", tags: { amenity: "bicycle_parking" } },
  stil: { sld: "p2d2_fahrradstaender" },
};
