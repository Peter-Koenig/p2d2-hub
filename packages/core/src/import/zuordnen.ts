// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — ordnet Felder einer Lieferung den Attributen einer Klasse zu.
// Unzulässige Werte werden gemeldet, nie umgedeutet. Das Attribut fehlt dann in
// der Zeile: Neue Objekte bleiben dort leer, bestehende behalten ihren Wert.
import type { Geometry } from "geojson";
import type { AttributBeschreibung, FeatureKlasse } from "../klassen/types";
import type { Quellobjekt } from "./lesen";
import type { Importprofil } from "./profil";

export interface Importzeile {
  nr: number;
  schluessel: string | null;
  geom: Geometry;
  attribute: Record<string, string | null>;
}

export interface Importmeldung {
  nr: number;
  schluessel: string | null;
  grund: "geometrie_fehlt" | "geometrietyp" | "zahl" | "datum" | "auswahl";
  attribut?: string;
  wert?: string;
}

function istDatum(wert: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wert)) return false;
  const datum = new Date(`${wert}T00:00:00Z`);
  return !Number.isNaN(datum.getTime()) && datum.toISOString().slice(0, 10) === wert;
}

/** `null`, wenn der Wert zulässig ist, sonst der Grund der Ablehnung */
export function pruefeWert(
  attribut: Pick<AttributBeschreibung, "typ" | "auswahl">,
  wert: string,
): "zahl" | "datum" | "auswahl" | null {
  switch (attribut.typ) {
    case "zahl":
      return /^-?\d+(\.\d+)?$/.test(wert) ? null : "zahl";
    case "datum":
      return istDatum(wert) ? null : "datum";
    case "auswahl":
      return attribut.auswahl?.includes(wert) ? null : "auswahl";
    default:
      return null;
  }
}

/** Einzelgeometrie bei Bedarf zur Multi-Geometrie der Klasse; sonst unverändert */
export function passendeGeometrie(geom: Geometry, soll: FeatureKlasse["geometrie"]): Geometry | null {
  if (geom.type === soll) return geom;
  if (soll === `Multi${geom.type}` && "coordinates" in geom) {
    return { type: soll, coordinates: [geom.coordinates] } as Geometry;
  }
  return null;
}

/** Fehler im Profil selbst, z. B. ein Attribut, das es in der Klasse nicht gibt */
export function pruefeProfil(klasse: FeatureKlasse, profil: Importprofil): string[] {
  const namen = new Map(klasse.attribute.map((a) => [a.name, a]));
  const fehler: string[] = [];
  for (const name of new Set([...Object.keys(profil.felder), ...Object.keys(profil.werte)])) {
    const attribut = namen.get(name);
    if (!attribut) fehler.push(`Attribut ${name} gibt es in ${klasse.featureType} nicht`);
    for (const wert of Object.values(profil.werte[name] ?? {})) {
      if (attribut && pruefeWert(attribut, wert) !== null) fehler.push(`Zielwert ${wert} ist für ${name} nicht zulässig`);
    }
  }
  return fehler;
}

export function ordneZu(
  klasse: FeatureKlasse,
  profil: Importprofil,
  objekte: Quellobjekt[],
): { zeilen: Importzeile[]; meldungen: Importmeldung[] } {
  const attribute = klasse.attribute.filter((a) => a.name in profil.felder);
  // Ein Feld, das kein Objekt hat, ist ein Fehler im Profil oder in der Datei
  const vorhanden = new Set(objekte.flatMap((o) => Object.keys(o.felder)));
  const fehlend = [...attribute.map((a) => profil.felder[a.name]!), profil.schluessel].filter((f) => !vorhanden.has(f));
  if (fehlend.length > 0) throw new Error(`Felder fehlen in der Lieferung: ${[...new Set(fehlend)].join(", ")}`);

  const zeilen: Importzeile[] = [];
  const meldungen: Importmeldung[] = [];
  for (const o of objekte) {
    const schluessel = o.felder[profil.schluessel] ?? null;
    if (o.geometrie === null) {
      meldungen.push({ nr: o.nr, schluessel, grund: "geometrie_fehlt", wert: o.geometrieFehler });
      continue;
    }
    const geom = passendeGeometrie(o.geometrie, klasse.geometrie);
    if (geom === null) {
      meldungen.push({ nr: o.nr, schluessel, grund: "geometrietyp", wert: o.geometrie.type });
      continue;
    }
    const zeile: Importzeile = { nr: o.nr, schluessel, geom, attribute: {} };
    for (const a of attribute) {
      const roh = o.felder[profil.felder[a.name]!] ?? null;
      const wert = roh === null ? null : (profil.werte[a.name]?.[roh] ?? roh);
      const grund = wert === null ? null : pruefeWert(a, wert);
      if (grund === null) zeile.attribute[a.name] = wert;
      else meldungen.push({ nr: o.nr, schluessel, grund, attribut: a.name, wert: roh! });
    }
    zeilen.push(zeile);
  }
  return { zeilen, meldungen };
}
