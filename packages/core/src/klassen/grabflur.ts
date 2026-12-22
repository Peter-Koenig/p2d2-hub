// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import type { FeatureKlasse } from "./types";

const nurLesen = { offen: false, geschuetzt: false };

export const grabflur: FeatureKlasse = {
  featureType: "grabflur",
  thema: "friedhoefe",
  version: 2,
  name: "grabflure",
  label: "Grabflur",
  labelMehrzahl: "Grabflure",
  titel: "flur_nr",
  geometrie: "MultiPolygon",
  einheit: { art: "container", schwellwert: 300, maxAbstandM: 100 },
  modi: ["offen", "geschuetzt"],
  werkzeuge: {
    verschieben: true,
    drehen: true,
    stuetzpunkte: true,
    fangen: true,
    anlegen: false,
    loeschen: false,
  },
  pruefung: { minFlaecheM2: 1 },
  attribute: [
    {
      name: "flur_nr",
      label: "Flur",
      typ: "text",
      klasse: "osm",
      osmTag: "ref",
      bearbeitbar: { offen: true, geschuetzt: true },
    },
    { name: "fh_nr", label: "Friedhofsnummer", typ: "text", klasse: "verwaltung", bearbeitbar: nurLesen },
    { name: "fh_name", label: "Friedhof", typ: "text", klasse: "verwaltung", bearbeitbar: { offen: false, geschuetzt: true } },
    { name: "id_intern", label: "Interne Nummer", typ: "zahl", klasse: "intern", bearbeitbar: nurLesen },
  ],
  osm: { elementtyp: "area", tags: { cemetery: "sector" } },
  stil: { sld: "p2d2_grabflure" },
};
