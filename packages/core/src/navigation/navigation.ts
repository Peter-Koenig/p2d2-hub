// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Kartennavigation über Gebiete und Arbeitseinheiten.
//
// Reine Logik ohne DOM, OpenLayers und Netz, gemeinsam für Standalone und
// Masterportal. Die Hauptkarte zeigt für jede Kommune und Kategorie dasselbe: die
// Container ihrer Ebene aus dem WFS-Layer `geo-containers`. Wo es Objekte gibt,
// ergänzt sie der Layer `gebiete` (Sicht v_gebiete): Je Klasse steht dort fest, ob
// Gebiete darunter folgen (`weiter`), welche Arbeitseinheit das Gebiet ist
// (`einheit_id`) und welche Restflächen es hat. Schwellwerte kennt dieses Modul nicht.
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
  /** Bezeichnung der Objekte in der Mehrzahl, aus der Klassenbeschreibung */
  mehrzahl: string;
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

/** Angezeigtes Gebiet und die Klasse, die dort zählt (null = alle). */
export interface Stufe {
  gebiet: Gebiet;
  klasse: string | null;
}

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
      mehrzahl: text(k.mehrzahl, `${feld}.mehrzahl`),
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

/** Felder der Abfrage {@link bestandCql}; die Geometrie liefern die Container. */
export const BESTAND_FELDER =
  "thema,gebiet_id,eltern_id,ebene,bezeichnung,ist_kommune,anzahl,klassen";

function cqlText(wert: string, feld: string): string {
  return `'${text(wert, feld).replace(/'/g, "''")}'`;
}

/** CQL für die Gebiete eines Themas, in denen es Objekte gibt, und die Kommune selbst. */
export function bestandCql(thema: string, wpName: string): string {
  return `thema=${cqlText(thema, "thema")} AND wp_name=${cqlText(wpName, "wp_name")} AND anzahl>0`;
}

// --- Container und Bestand -------------------------------------------------

/** Eine Zeile wie aus v_gebiete, ungeprüft (siehe {@link parseGebiet}). */
export type Zeile = Record<string, unknown>;

const ohneObjekte = (thema: string, gebietId: unknown, bezeichnung: unknown, istKommune: boolean): Zeile => ({
  thema,
  gebiet_id: gebietId,
  eltern_id: null,
  ebene: istKommune ? "Kommune" : "Gebiet",
  bezeichnung,
  ist_kommune: istKommune,
  anzahl: 0,
  klassen: "[]",
});

/** Zeile der Kommune: aus dem Bestand, sonst ohne Objekte. */
export function kommuneZeile(thema: string, name: string, bestand: readonly Zeile[]): Zeile {
  return bestand.find((z) => z.ist_kommune === true) ?? ohneObjekte(thema, 0, name, true);
}

/**
 * Zeile eines Containers: aus dem Bestand, sonst ohne Objekte. `gebiet_id` ist die
 * `id` des Containers; heißen kann er wie in v_gebiete (admin_name vor name).
 */
export function containerZeile(thema: string, container: Zeile, bestand: readonly Zeile[]): Zeile {
  return (
    bestand.find((z) => z.gebiet_id === container.id) ??
    ohneObjekte(thema, container.id, container.admin_name || container.name || `Gebiet ${container.id}`, false)
  );
}

// --- Auswahl ---------------------------------------------------------------

/** Klassen, die zählen: alle oder nur die gemerkte. */
function gezaehlt(gebiet: Gebiet, klasse: string | null): GebietKlasse[] {
  return gebiet.klassen.filter((k) => klasse === null || k.featureType === klasse);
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
    const bezeichnung = k.mehrzahl;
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
    ? `${schritt.bezeichnung}: Teilgebiet wählen (${anzahl})`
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

/** Adresse der Seite, auf der ein Teilgebiet gewählt wird. */
export function gebietAdresse(thema: string, gebietId: number, klasse: string): string {
  return `/editor/${encodeURIComponent(thema)}/gebiet/${gebietId}?klasse=${encodeURIComponent(klasse)}`;
}

/** Adresse und Fenstername zu einem Schritt: Wahl des Teilgebiets oder Editor. */
export function schrittZiel(gebiet: Gebiet, schritt: Schritt): { url: string; fenster: string } {
  return schritt.art === "weiter"
    ? {
        url: gebietAdresse(gebiet.thema, gebiet.gebietId, schritt.featureType),
        fenster: `editor-gebiet-${encodeURIComponent(gebiet.thema)}-${gebiet.gebietId}`,
      }
    : { url: editorAdresse(gebiet.thema, schritt), fenster: editorFenster(schritt) };
}

// --- Angezeigtes Gebiet ------------------------------------------------------

/**
 * Überschrift des angezeigten Gebiets. Die Klasse steht nur dabei, wenn das
 * Gebiet mehrere hat, z. B. „Nordfriedhof · Gräber“.
 */
export function stufenText({ gebiet, klasse }: Stufe): string {
  const k = gebiet.klassen.find((eintrag) => eintrag.featureType === klasse);
  return k && gebiet.klassen.length > 1
    ? `${gebiet.bezeichnung} · ${k.mehrzahl}`
    : gebiet.bezeichnung;
}

/** Arbeitseinheiten des angezeigten Gebiets selbst, ohne den Weg nach unten. */
export function schritteHier({ gebiet, klasse }: Stufe): Schritt[] {
  return auswahlFuer(gebiet, klasse).filter((s) => s.art === "bearbeiten");
}

// --- Karte -----------------------------------------------------------------

/** Rolle eines Gebiets in der angezeigten Ebene. */
export function rolle(stufe: Stufe, gebiet: Gebiet): Rolle {
  if (gebiet.gebietId === stufe.gebiet.gebietId) {
    return "aktuell";
  }
  return auswahlFuer(gebiet, stufe.klasse).length > 0 ? "gebiet" : "leer";
}

/**
 * Beschriftung eines Gebiets in der Karte: Name und Anzahl. Zählen mehrere
 * Klassen, steht jede in einer eigenen Zeile.
 */
export function kartenText({ klasse }: Stufe, gebiet: Gebiet): string {
  const klassen = gezaehlt(gebiet, klasse).filter((k) => k.anzahl > 0);
  const zeilen =
    klassen.length === 1
      ? [ZAHL.format(klassen[0].anzahl)]
      : klassen.map((k) => `${ZAHL.format(k.anzahl)} ${k.mehrzahl}`);
  return [gebiet.bezeichnung, ...zeilen].join("\n");
}

/** Hinweis neben der Überschrift: was in der Karte gewählt werden kann. */
export function ebenenHinweis(stufe: Stufe, kinder: readonly Gebiet[]): string {
  const wahl = kinder.find((g) => auswahlFuer(g, stufe.klasse).length > 0);
  if (wahl) {
    return `${wahl.ebene} in der Karte wählen`;
  }
  if (schritteHier(stufe).length > 0) {
    return "";
  }
  return kinder.length > 0 ? LEER : "Für diese Auswahl gibt es noch keine Gebiete.";
}

/**
 * `gebiet_id` unter dem Zeiger. Zuerst zählt die Fläche, bei Überlappung die
 * kleinste: Beschriftungen ragen über Nachbargebiete und dürfen deren Klick
 * nicht abfangen. Danach zählen Beschriftung und Rand, das nächstgelegene Gebiet
 * zuerst, und zuletzt das angezeigte Gebiet selbst.
 * @param beschriftungen aufsteigend nach dem Abstand der Fläche zum Zeiger
 */
export function gebietAmZeiger(
  stufe: Stufe,
  flaechen: readonly { gebietId: number; groesse: number }[],
  beschriftungen: readonly number[],
): number | null {
  const angezeigt = stufe.gebiet.gebietId;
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
export function klickfolge(stufe: Stufe, gebiet: Gebiet): Klickfolge | null {
  const hier = schritteHier(stufe);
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
