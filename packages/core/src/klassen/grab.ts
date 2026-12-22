// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import type { FeatureKlasse } from "./types";

const nurLesen = { offen: false, geschuetzt: false };
const alle = { offen: true, geschuetzt: true };
const verwaltung = { offen: false, geschuetzt: true };

export const grab: FeatureKlasse = {
  featureType: "grab",
  thema: "friedhoefe",
  version: 2,
  name: "graeber",
  label: "Grab",
  labelMehrzahl: "Gräber",
  titel: "grabnummer",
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
  pruefung: { minFlaecheM2: 0.1 },
  attribute: [
    { name: "grabnummer", label: "Grabnummer", typ: "text", klasse: "osm", osmTag: "ref", bearbeitbar: alle },
    { name: "vorname", label: "Vorname", typ: "text", klasse: "osm", osmTag: "name", bearbeitbar: alle },
    { name: "nachname", label: "Nachname", typ: "text", klasse: "osm", osmTag: "name", bearbeitbar: alle },
    { name: "geburtsdatum", label: "Geburtsdatum", typ: "datum", klasse: "osm", bearbeitbar: alle },
    { name: "sterbedatum", label: "Sterbedatum", typ: "datum", klasse: "osm", bearbeitbar: alle },
    { name: "fried_nr", label: "Friedhofsnummer", typ: "text", klasse: "verwaltung", bearbeitbar: nurLesen },
    { name: "fried_name", label: "Friedhof", typ: "text", klasse: "verwaltung", bearbeitbar: nurLesen },
    { name: "grabflur", label: "Grabflur", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "grabart", label: "Grabart", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "grabart_key", label: "Grabart (Schlüssel)", typ: "text", klasse: "verwaltung", bearbeitbar: nurLesen },
    { name: "anzahl_grabstellen", label: "Grabstellen", typ: "zahl", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "sperrung", label: "Sperrung", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "grabstaette_status", label: "Status der Grabstätte", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "bestattungsart", label: "Bestattungsart", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "probleme", label: "Probleme", typ: "text", klasse: "verwaltung", bearbeitbar: verwaltung },
    { name: "id_intern", label: "Interne Nummer", typ: "zahl", klasse: "intern", bearbeitbar: nurLesen },
    { name: "gkey", label: "Grabschlüssel", typ: "text", klasse: "intern", bearbeitbar: nurLesen },
    { name: "satzschluessel", label: "Satzschlüssel", typ: "text", klasse: "intern", bearbeitbar: nurLesen },
  ],
  osm: { elementtyp: "area", tags: { cemetery: "grave" } },
  stil: { sld: "p2d2_graeber" },
};
