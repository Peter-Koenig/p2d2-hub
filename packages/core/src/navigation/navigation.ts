// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Kartennavigation über Gebiete und Arbeitseinheiten.
//
// Reine Logik ohne DOM, OpenLayers und Netz, gemeinsam für Standalone und
// Masterportal. Grundlage ist der WFS-Layer `gebiete` (Sicht v_gebiete). Je
// Klasse steht dort fest, ob Gebiete darunter folgen (`weiter`), welche
// Arbeitseinheit das Gebiet ist (`einheit_id`) und welche Restflächen es hat.
// Schwellwerte kennt dieses Modul nicht.
//
// Das Add-on p2d2Selector nutzt eine daraus erzeugte Kopie
// (npm run generate:masterportal-navigation). Diese Datei darf deshalb nichts
// importieren.

/** Objekte eines geteilten Gebiets, die in keinem Gebiet darunter liegen. */
export interface Restflaeche {
  einheitId: number;
  bezeichnung: string;
  anzahl: number;
}

/** Eine Klasse in einem Gebiet. */
export interface GebietKlasse {
  featureType: string;
  label: string;
  anzahl: number;
  /** Objekte verteilen sich auf Gebiete darunter. */
  weiter: boolean;
  /** Gesetzt, wenn das Gebiet selbst eine Arbeitseinheit ist. */
  einheitId: number | null;
  rest: Restflaeche[];
}

/** Ein Gebiet eines Themas (eine Zeile aus v_gebiete, ohne Geometrie). */
export interface Gebiet {
  thema: string;
  gebietId: number;
  elternId: number | null;
  ebene: string;
  bezeichnung: string;
  istKommune: boolean;
  anzahl: number;
  klassen: GebietKlasse[];
}

/** Ein möglicher Schritt nach dem Klick auf ein Gebiet. */
export type Schritt =
  | {
      art: "bearbeiten";
      featureType: string;
      einheitId: number;
      bezeichnung: string;
      anzahl: number;
    }
  | { art: "weiter"; featureType: string; bezeichnung: string; anzahl: number };

/** Stufe im Navigationspfad: Gebiet und die Klasse, die ab hier zählt (null = alle). */
export interface Pfadstufe {
  gebiet: Gebiet;
  klasse: string | null;
}

/** Weg von der Kommune bis zum angezeigten Gebiet, nie leer. */
export type Navigationspfad = readonly Pfadstufe[];

/** Darstellung eines Gebiets in der Karte. */
export type Rolle = "aktuell" | "gebiet" | "leer";

/** Folge eines Klicks auf ein Gebiet. */
export interface Klickfolge {
  gebiet: Gebiet;
  schritte: Schritt[];
  /** Genau ein Schritt, der ohne Rückfrage ausgeführt wird. */
  direkt: Schritt | null;
  /** Text des Dialogs über den Schritten. */
  text: string;
}

/**
 * Mehrzahl der Klassen. Das WFS liefert nur die Einzahl (`label`); eine Klasse
 * ohne Eintrag erscheint damit.
 */
const MEHRZAHL: Readonly<Record<string, string>> = {
  grab: "Gräber",
  grabflur: "Grabflure",
};

const FRAGE = "Was möchten Sie tun?";
const LEER = "Hier gibt es nichts zu bearbeiten.";
const ZAHL = new Intl.NumberFormat("de-DE");

// --- Parsen und Prüfen -----------------------------------------------------

function fehler(feld: string, erwartet: string): never {
  throw new TypeError(`Gebiet: ${feld} muss ${erwartet} sein`);
}

function objekt(wert: unknown, feld: string): Record<string, unknown> {
  if (typeof wert !== "object" || wert === null || Array.isArray(wert)) {
    fehler(feld, "ein Objekt");
  }
  return wert as Record<string, unknown>;
}

function liste(wert: unknown, feld: string): unknown[] {
  return Array.isArray(wert) ? wert : fehler(feld, "eine Liste");
}

function text(wert: unknown, feld: string): string {
  return typeof wert === "string" && wert.trim() !== ""
    ? wert
    : fehler(feld, "ein nichtleerer Text");
}

function ganzzahl(wert: unknown, feld: string): number {
  return typeof wert === "number" && Number.isInteger(wert) && wert >= 0
    ? wert
    : fehler(feld, "eine ganze Zahl ab 0");
}

function ganzzahlOderNull(wert: unknown, feld: string): number | null {
  return wert === null || wert === undefined ? null : ganzzahl(wert, feld);
}

function wahrheitswert(wert: unknown, feld: string): boolean {
  return typeof wert === "boolean" ? wert : fehler(feld, "true oder false");
}

/** Liest `klassen` (JSON als Text). */
function parseKlassen(wert: unknown): GebietKlasse[] {
  let roh: unknown;
  try {
    roh = JSON.parse(text(wert, "klassen"));
  } catch {
    fehler("klassen", "gültiges JSON");
  }
  return liste(roh, "klassen").map((eintrag, i) => {
    const feld = `klassen[${i}]`;
    const k = objekt(eintrag, feld);
    return {
      featureType: text(k.feature_type, `${feld}.feature_type`),
      label: text(k.label, `${feld}.label`),
      anzahl: ganzzahl(k.anzahl, `${feld}.anzahl`),
      weiter: wahrheitswert(k.weiter, `${feld}.weiter`),
      einheitId: ganzzahlOderNull(k.einheit_id, `${feld}.einheit_id`),
      rest: liste(k.rest, `${feld}.rest`).map((restEintrag, j) => {
        const restFeld = `${feld}.rest[${j}]`;
        const r = objekt(restEintrag, restFeld);
        return {
          einheitId: ganzzahl(r.einheit_id, `${restFeld}.einheit_id`),
          bezeichnung: text(r.bezeichnung, `${restFeld}.bezeichnung`),
          anzahl: ganzzahl(r.anzahl, `${restFeld}.anzahl`),
        };
      }),
    };
  });
}

/**
 * Prüft die Eigenschaften eines Features aus dem Layer `gebiete`.
 * @throws {TypeError} mit dem Namen des Felds, wenn eine Angabe fehlt oder falsch ist.
 */
export function parseGebiet(eigenschaften: unknown): Gebiet {
  const e = objekt(eigenschaften, "Eigenschaften");
  return {
    thema: text(e.thema, "thema"),
    gebietId: ganzzahl(e.gebiet_id, "gebiet_id"),
    elternId: ganzzahlOderNull(e.eltern_id, "eltern_id"),
    ebene: text(e.ebene, "ebene"),
    bezeichnung: text(e.bezeichnung, "bezeichnung"),
    istKommune: wahrheitswert(e.ist_kommune, "ist_kommune"),
    anzahl: ganzzahl(e.anzahl, "anzahl"),
    klassen: parseKlassen(e.klassen),
  };
}

// --- Abfragen --------------------------------------------------------------

/** Felder der Einstiegsabfrage; die Geometrie folgt mit {@link ebeneCql}. */
export const EINSTIEG_FELDER =
  "thema,gebiet_id,eltern_id,ebene,bezeichnung,ist_kommune,anzahl,klassen";

function cqlText(wert: string, feld: string): string {
  return `'${text(wert, feld).replace(/'/g, "''")}'`;
}

/** CQL für die Kommune eines Themas; kein Treffer = Thema ohne Gebiete. */
export function einstiegCql(thema: string, wpName: string): string {
  return `thema=${cqlText(thema, "thema")} AND wp_name=${cqlText(wpName, "wp_name")} AND ist_kommune=true`;
}

/**
 * CQL für ein Gebiet mit seinen Kindern. Eine Abfrage je Ebene, damit sich die
 * Ansicht ohne weiteren Zustand neu laden lässt.
 */
export function ebeneCql(thema: string, gebietId: number): string {
  const id = ganzzahl(gebietId, "gebiet_id");
  return `thema=${cqlText(thema, "thema")} AND (gebiet_id=${id} OR eltern_id=${id})`;
}

/**
 * Stages ohne den Layer `gebiete` antworten mit 400 (GeoServer) oder 404. Dort
 * gilt wie für Themen ohne Einträge die Anzeige über `geo-containers`.
 */
export function layerFehlt(httpStatus: number): boolean {
  return httpStatus === 400 || httpStatus === 404;
}

// --- Auswahl ---------------------------------------------------------------

/** Klassen, die zählen: alle oder nur die gemerkte. */
function gezaehlt(gebiet: Gebiet, klasse: string | null): GebietKlasse[] {
  return gebiet.klassen.filter((k) => klasse === null || k.featureType === klasse);
}

function mehrzahl(klasse: GebietKlasse): string {
  return MEHRZAHL[klasse.featureType] ?? klasse.label;
}

/**
 * Mögliche Schritte in einem Gebiet: ganze Arbeitseinheiten, nächste Ebene,
 * Restflächen. Leer, wenn es dort nichts zu bearbeiten gibt.
 */
export function auswahlFuer(gebiet: Gebiet, klasse: string | null = null): Schritt[] {
  const einheiten: Schritt[] = [];
  const weiter: Schritt[] = [];
  const reste: Schritt[] = [];
  for (const k of gezaehlt(gebiet, klasse)) {
    const { featureType, anzahl } = k;
    const bezeichnung = mehrzahl(k);
    if (k.einheitId !== null) {
      einheiten.push({ art: "bearbeiten", featureType, einheitId: k.einheitId, bezeichnung, anzahl });
    }
    if (k.weiter) {
      weiter.push({ art: "weiter", featureType, bezeichnung, anzahl });
    }
    for (const r of k.rest) {
      reste.push({
        art: "bearbeiten",
        featureType,
        einheitId: r.einheitId,
        bezeichnung: `Übrige ${bezeichnung}`,
        anzahl: r.anzahl,
      });
    }
  }
  return [...einheiten, ...weiter, ...reste];
}

/** Beschriftung eines Schritts im Auswahldialog. */
export function schrittText(schritt: Schritt): string {
  const anzahl = ZAHL.format(schritt.anzahl);
  return schritt.art === "weiter"
    ? `${schritt.bezeichnung}: weiter zu den Teilgebieten (${anzahl})`
    : `${schritt.bezeichnung} bearbeiten (${anzahl})`;
}

/** Adresse des Editors für eine Arbeitseinheit. */
export function editorAdresse(
  thema: string,
  einheit: { featureType: string; einheitId: number },
): string {
  const teile = [thema, einheit.featureType, String(einheit.einheitId)];
  return `/editor/${teile.map(encodeURIComponent).join("/")}`;
}

/** Name des Editorfensters: je Arbeitseinheit eines. */
export function editorFenster(einheit: { featureType: string; einheitId: number }): string {
  return `editor-${encodeURIComponent(einheit.featureType)}-${einheit.einheitId}`;
}

// --- Navigationspfad -------------------------------------------------------

/** Pfad am Einstieg: die Kommune, alle Klassen zählen. */
export function pfadAb(kommune: Gebiet): Navigationspfad {
  return [{ gebiet: kommune, klasse: null }];
}

/** Eine Ebene tiefer; ab dort zählt nur noch `klasse`. */
export function pfadVor(pfad: Navigationspfad, gebiet: Gebiet, klasse: string): Navigationspfad {
  return [...pfad, { gebiet, klasse }];
}

/** Zurück zur Stufe `index`; eine Stufe außerhalb lässt den Pfad unverändert. */
export function pfadZurueck(pfad: Navigationspfad, index: number): Navigationspfad {
  return index >= 0 && index < pfad.length ? pfad.slice(0, index + 1) : pfad;
}

/** Angezeigte Stufe. */
export function aktuelleStufe(pfad: Navigationspfad): Pfadstufe {
  return pfad[pfad.length - 1];
}

/**
 * Beschriftung einer Stufe im Krümelpfad. Die Klasse steht nur dabei, wenn das
 * Gebiet mehrere hat, z. B. „Nordfriedhof · Gräber“.
 */
export function stufenText({ gebiet, klasse }: Pfadstufe): string {
  const k = gebiet.klassen.find((eintrag) => eintrag.featureType === klasse);
  return k && gebiet.klassen.length > 1
    ? `${gebiet.bezeichnung} · ${mehrzahl(k)}`
    : gebiet.bezeichnung;
}

/** Arbeitseinheiten des angezeigten Gebiets selbst, ohne den Weg nach unten. */
export function schritteHier(pfad: Navigationspfad): Schritt[] {
  const { gebiet, klasse } = aktuelleStufe(pfad);
  return auswahlFuer(gebiet, klasse).filter((s) => s.art === "bearbeiten");
}

// --- Karte -----------------------------------------------------------------

/** Rolle eines Gebiets in der angezeigten Ebene. */
export function rolle(pfad: Navigationspfad, gebiet: Gebiet): Rolle {
  const stufe = aktuelleStufe(pfad);
  if (gebiet.gebietId === stufe.gebiet.gebietId) {
    return "aktuell";
  }
  return auswahlFuer(gebiet, stufe.klasse).length > 0 ? "gebiet" : "leer";
}

/**
 * Beschriftung eines Gebiets in der Karte: Name und Anzahl. Zählen mehrere
 * Klassen, steht jede in einer eigenen Zeile.
 */
export function kartenText(pfad: Navigationspfad, gebiet: Gebiet): string {
  const klassen = gezaehlt(gebiet, aktuelleStufe(pfad).klasse).filter((k) => k.anzahl > 0);
  const zeilen =
    klassen.length === 1
      ? [ZAHL.format(klassen[0].anzahl)]
      : klassen.map((k) => `${ZAHL.format(k.anzahl)} ${mehrzahl(k)}`);
  return [gebiet.bezeichnung, ...zeilen].join("\n");
}

/** Hinweis neben dem Krümelpfad: was in der Karte gewählt werden kann. */
export function ebenenHinweis(pfad: Navigationspfad, kinder: readonly Gebiet[]): string {
  const { klasse } = aktuelleStufe(pfad);
  if (kinder.some((g) => auswahlFuer(g, klasse).length > 0)) {
    return `${kinder[0].ebene} in der Karte wählen`;
  }
  return schritteHier(pfad).length > 0 ? "" : LEER;
}

/**
 * `gebiet_id` unter dem Zeiger. Zuerst zählt die Fläche, bei Überlappung die
 * kleinste: Beschriftungen ragen über Nachbargebiete und dürfen deren Klick
 * nicht abfangen. Danach zählen Beschriftung und Rand, das nächstgelegene Gebiet
 * zuerst, und zuletzt das angezeigte Gebiet selbst.
 * @param beschriftungen aufsteigend nach dem Abstand der Fläche zum Zeiger
 */
export function gebietAmZeiger(
  pfad: Navigationspfad,
  flaechen: readonly { gebietId: number; groesse: number }[],
  beschriftungen: readonly number[],
): number | null {
  const angezeigt = aktuelleStufe(pfad).gebiet.gebietId;
  const ids = [...flaechen]
    .sort((a, b) => a.groesse - b.groesse)
    .map((f) => f.gebietId)
    .concat(beschriftungen);
  return ids.find((id) => id !== angezeigt) ?? ids[0] ?? null;
}

/**
 * Folge eines Klicks. In einem Gebiet ohne Objekte bleiben die Arbeitseinheiten
 * des angezeigten Gebiets wählbar. Ein Klick auf dessen eigene Fläche fragt
 * nach, solange es Gebiete darunter gibt, und bleibt ohne Arbeitseinheit ohne
 * Folge (null).
 */
export function klickfolge(pfad: Navigationspfad, gebiet: Gebiet): Klickfolge | null {
  const stufe = aktuelleStufe(pfad);
  const hier = schritteHier(pfad);
  if (gebiet.gebietId === stufe.gebiet.gebietId) {
    if (hier.length === 0) {
      return null;
    }
    const geteilt = gezaehlt(gebiet, stufe.klasse).some((k) => k.weiter);
    return {
      gebiet,
      schritte: hier,
      direkt: hier.length === 1 && !geteilt ? hier[0] : null,
      text: FRAGE,
    };
  }
  const schritte = auswahlFuer(gebiet, stufe.klasse);
  if (schritte.length > 0) {
    return { gebiet, schritte, direkt: schritte.length === 1 ? schritte[0] : null, text: FRAGE };
  }
  return {
    gebiet,
    schritte: hier,
    direkt: null,
    text: hier.length > 0 ? `${LEER} Möglich ist in ${stufe.gebiet.bezeichnung}:` : LEER,
  };
}
