// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Prüfung eines Entwurfs gegen die Klassenbeschreibung.
//
// Ein Entwurf ist immer der vollständige Stand eines Features: Geometrie und
// alle im Modus bearbeitbaren Attribute. Ein fehlendes Attribut wird
// abgelehnt, sonst ginge sein Wert beim Speichern verloren.
import type { AttributBeschreibung, FeatureKlasse, Modus } from "../klassen/types";
import type { Geometrie } from "../wfst/gml";
import { ApiFehler } from "./fehler";
import { pruefeGeometrie } from "./geometrie";

export type AttributWert = string | number | null;

export interface EntwurfFeature {
  id: string;
  seq: number;
  osmAbgeleitet: boolean;
  geometrie: Geometrie;
  attribute: Record<string, AttributWert>;
}

export interface Feldfehler {
  feature: string | null;
  feld: string;
  grund: string;
}

/** Grenzen der Spalte, die die Klassenbeschreibung nicht kennt. */
export interface Spaltengrenze {
  maxLaenge?: number;
  ganzzahl?: boolean;
}

export interface FeatureRegeln {
  /** Attribute mit Sperrvermerk; im offenen Modus weder sichtbar noch bearbeitbar. */
  gesperrt: readonly string[];
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const INT4 = 2_147_483_647;
const MAX_TEXT = 2000;
const MAX_FELDFEHLER = 100;
/** In XML 1.0 nicht darstellbar, dazu einzelne Surrogate. */
const NICHT_IN_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

export function bearbeitbareAttribute(klasse: FeatureKlasse, modus: Modus): AttributBeschreibung[] {
  return klasse.attribute.filter((a) => a.bearbeitbar[modus]);
}

/** Text ohne Rand; leer wird NULL. GeoServer entfernt den Rand ohnehin. */
export function pruefeText(wert: unknown, maxLaenge = MAX_TEXT): { wert: string | null } | { grund: string } {
  if (wert === null || wert === undefined) return { wert: null };
  if (typeof wert !== "string") return { grund: "Text erwartet" };
  const text = wert.trim();
  if (NICHT_IN_XML.test(text)) return { grund: "enthält unzulässige Steuerzeichen" };
  if ([...text].length > maxLaenge) return { grund: `höchstens ${maxLaenge} Zeichen` };
  return { wert: text === "" ? null : text };
}

function istDatum(wert: string): boolean {
  const [, jahr] = wert.match(/^(\d{4})-\d{2}-\d{2}$/) ?? [];
  // Davor gilt der julianische Kalender, Java und PostgreSQL rechnen verschieden
  if (!jahr || Number(jahr) < 1583) return false;
  const datum = new Date(`${wert}T00:00:00Z`);
  return !Number.isNaN(datum.getTime()) && datum.toISOString().startsWith(wert);
}

export function pruefeAttributwert(
  a: AttributBeschreibung,
  wert: unknown,
  grenze: Spaltengrenze = {},
): { wert: AttributWert } | { grund: string } {
  if (wert === null) return { wert: null };
  if (a.typ === "zahl") {
    if (typeof wert !== "number" || !Number.isFinite(wert)) return { grund: "Zahl erwartet" };
    if (grenze.ganzzahl && !(Number.isInteger(wert) && Math.abs(wert) <= INT4)) return { grund: "ganze Zahl erwartet" };
    return { wert };
  }
  const text = pruefeText(wert, grenze.maxLaenge);
  if ("grund" in text || text.wert === null) return text;
  if (a.typ === "datum" && !istDatum(text.wert)) return { grund: "Datum im Format JJJJ-MM-TT erwartet (ab 1583)" };
  if (a.typ === "auswahl" && !a.auswahl!.includes(text.wert)) return { grund: `nicht in der Auswahl: ${a.auswahl!.join(", ")}` };
  return text;
}

function istObjekt(wert: unknown): wert is Record<string, unknown> {
  return typeof wert === "object" && wert !== null && !Array.isArray(wert);
}

/** Feature-Kennungen einer Anfrage, bevor die Inhalte geprüft werden. */
export function entwurfKennungen(body: unknown, maxAnzahl: number): string[] {
  const features = istObjekt(body) ? body.features : undefined;
  if (!Array.isArray(features) || features.length === 0) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "features muss mindestens ein Feature enthalten.");
  }
  if (features.length > maxAnzahl) {
    throw new ApiFehler(413, "ZU_GROSS", `Höchstens ${maxAnzahl} Features je Aufruf.`);
  }
  const kennungen = features.map((f) => (istObjekt(f) && typeof f.id === "string" && UUID.test(f.id) ? f.id : null));
  if (kennungen.includes(null) || new Set(kennungen).size !== kennungen.length) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "Jedes Feature braucht eine eindeutige id (UUID in Kleinschreibung).");
  }
  return kennungen as string[];
}

/**
 * Prüft alle Features und wirft einen Fehler 422 mit der Liste der Felder.
 * `regeln` enthält nur Features der Sitzung, die im Modus sichtbar sind.
 */
export function pruefeEntwurf(
  klasse: FeatureKlasse,
  modus: Modus,
  body: unknown,
  regeln: ReadonlyMap<string, FeatureRegeln>,
  grenzen: Readonly<Record<string, Spaltengrenze>>,
): EntwurfFeature[] {
  const fehler: Feldfehler[] = [];
  const ergebnis: EntwurfFeature[] = [];
  const bearbeitbar = bearbeitbareAttribute(klasse, modus);
  for (const f of (body as { features: Record<string, unknown>[] }).features) {
    const id = f.id as string;
    const bisher = fehler.length;
    const melde = (feld: string, grund: string) => void fehler.push({ feature: id, feld, grund });
    const regel = regeln.get(id);
    if (!regel) {
      melde("id", "gehört nicht zur Sitzung");
      continue;
    }

    const seq = f.seq as number;
    if (!Number.isInteger(seq) || seq < 1 || seq > INT4) melde("seq", "positive ganze Zahl erwartet");
    const osmAbgeleitet = f.osmAbgeleitet ?? false;
    if (typeof osmAbgeleitet !== "boolean") melde("osmAbgeleitet", "true oder false erwartet");
    const geometrie = pruefeGeometrie(f.geometry, klasse.geometrie);
    if ("fehler" in geometrie) melde("geometry", geometrie.fehler);

    const eingabe = istObjekt(f.properties) ? f.properties : {};
    const erlaubt = new Map(bearbeitbar.filter((a) => !regel.gesperrt.includes(a.name)).map((a) => [a.name, a]));
    for (const name of Object.keys(eingabe)) {
      if (erlaubt.has(name)) continue;
      const bekannt = klasse.attribute.some((a) => a.name === name && a.klasse !== "intern");
      melde(name.slice(0, 60), bekannt ? "hier nicht bearbeitbar" : "unbekanntes Attribut");
    }
    const attribute: Record<string, AttributWert> = {};
    for (const [name, a] of erlaubt) {
      const p = Object.hasOwn(eingabe, name)
        ? pruefeAttributwert(a, eingabe[name], grenzen[name])
        : { grund: "fehlt (null für leer)" };
      if ("grund" in p) melde(name, p.grund);
      else attribute[name] = p.wert;
    }
    if (fehler.length === bisher && "geometrie" in geometrie && typeof osmAbgeleitet === "boolean") {
      ergebnis.push({ id, seq, osmAbgeleitet, geometrie: geometrie.geometrie, attribute });
    }
  }
  if (fehler.length > 0) {
    throw new ApiFehler(422, "ENTWURF_UNGUELTIG", "Der Entwurf enthält unzulässige Angaben.", {
      felder: fehler.slice(0, MAX_FELDFEHLER),
      anzahl: fehler.length,
    });
  }
  return ergebnis;
}
