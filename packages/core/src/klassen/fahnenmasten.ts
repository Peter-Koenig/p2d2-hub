// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import type { FeatureKlasse } from "./types";

const alle = { offen: true, geschuetzt: true };
const verwaltung = { offen: false, geschuetzt: true };

export const fahnenmasten: FeatureKlasse = {
  featureType: "fahnenmast",
  thema: "fahnenmaste",
  version: 1,
  name: "fahnenmasten",
  label: "Fahnenmast",
  labelMehrzahl: "Fahnenmasten",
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
    { name: "hoehe", label: "Höhe in Metern", typ: "zahl", klasse: "osm", osmTag: "height", bearbeitbar: alle },
    { name: "material", label: "Material", typ: "auswahl", auswahl: ["aluminium", "steel", "wood", "plastic"], klasse: "osm", osmTag: "material", bearbeitbar: alle },
    { name: "beleuchtet", label: "Beleuchtet", typ: "auswahl", auswahl: ["yes", "no"], klasse: "osm", osmTag: "lit", bearbeitbar: alle },
    { name: "inventarnr", label: "Inventarnummer", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
  ],
  osm: { elementtyp: "node", tags: { man_made: "flagpole" } },
  stil: { sld: "p2d2_fahnenmasten" },
};
