// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — QS-1 und QS-2: Datenformate zwischen API und Oberfläche.
//
//   GET  /api/qs/1/aufgaben?kommune=&klasse=       → { aufgaben: QsAufgabe[] }
//   GET  /api/qs/1/{klasse}/{einheit}              → QsAnsicht
//   POST /api/qs/1/{klasse}/{einheit}/entscheidung  QsEntscheidung → { zustand }
//   POST /api/qs/1/{klasse}/{einheit}/meldung       { versionNr, grund? } → { gesperrt }
//
// Fehler wie bei der Sitzungs-API: { error, message, … }. Eigene Codes:
// 403 EIGENER_BEITRAG, 422 PRUEFLISTE_UNVOLLSTAENDIG (fehlend: Pruefpunkt[]),
// 422 MAENGEL_FEHLEN, 409 ZUSTAND_UNZULAESSIG (inzwischen anders entschieden).
import type { AttributWert } from "../sitzungen/entwurf";
import type { PRUEFPUNKTE } from "../sitzungen/abschluss";
import type { Geometrie } from "../wfst/gml";

export type Pruefpunkt = (typeof PRUEFPUNKTE)[number];

/** `sperre_aufgehoben` und `vandalismus` gelten auch für gesperrte Einheiten. */
export const QS_ERGEBNISSE = ["bestanden", "maengel", "vandalismus", "sperre_aufgehoben"] as const;
export type QsErgebnis = (typeof QS_ERGEBNISSE)[number];

/**
 * Eigener Beitrag: ansehen ja, entscheiden nein (Vier-Augen-Prinzip). „browser“ heißt:
 * ohne Anmeldung in diesem Browser bearbeitet, das Konto ist also unbekannt.
 */
export type EigenerBeitrag = "konto" | "browser" | null;

export interface QsAufgabe {
  featureType: string;
  klasse: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  zustand: "qs1_ausstehend" | "gesperrt";
  versionNr: number;
  /** ISO 8601 */
  eingereicht: string;
  /** Gegenüber der Basisversion; die Prüfansicht vergleicht mit dem freigegebenen Stand */
  geaendert: number;
  anzahl: number;
  meldungen: number;
  eigene: EigenerBeitrag;
  /** Vom selben Pseudonym wurde schon ein Beitrag als Vandalismus verworfen */
  vorbelastet: boolean;
  /** Eine frühere Version wurde mit Mängeln abgelehnt */
  nachpruefung: boolean;
}

export interface QsStand {
  geometrie: Geometrie;
  attribute: Record<string, AttributWert>;
}

export interface QsHinweis {
  art: "ausserhalb" | "ueberlappung" | "befund";
  text: string;
}

/** Feature, das vom Vergleichsstand abweicht. */
export interface QsFeature {
  id: string;
  /** Wert des Titel-Attributs der Klasse, z. B. die Grabnummer */
  titel: string | null;
  neu: QsStand;
  alt: QsStand;
  geaendert: { geometrie: boolean; attribute: string[] };
  /** Geodätisch gerechnet; `null` bei unveränderter Geometrie, Flächen auch bei Punkten */
  masse: { flaecheAltM2: number | null; flaecheNeuM2: number | null; verschiebungM: number | null };
  /** Lage aus OpenStreetMap übernommen */
  lageAusOsm: boolean;
  hinweise: QsHinweis[];
}

export interface QsMangel {
  /** `null`: betrifft die ganze Arbeitseinheit */
  feature: string | null;
  /** `null` bei Einwänden aus der QS-2 */
  punkt: Pruefpunkt | null;
  beschreibung: string;
}

/** Version in der Prüfung neben dem letzten freigegebenen Stand. */
export interface QsVergleich {
  featureType: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  versionNr: number;
  /** Letzte freigegebene Version, 0 ist der Import */
  vergleichVersionNr: number;
  eingereicht: string;
  kommentar: string | null;
  anzahl: number;
  /** Features, die noch genau auf einem anderen liegen (virtueller Stapel) */
  imStapel: number;
  /** EPSG:4326; `null` bei Objekten ohne Gebiet */
  grenze: Geometrie | null;
  /** West, Süd, Ost, Nord in EPSG:4326 */
  ausdehnung: [number, number, number, number];
  geaendert: QsFeature[];
  /** Übrige Features als Hintergrund, gleiche Geometrien zusammengefasst */
  unveraendert: { geometrie: Geometrie; anzahl: number }[];
}

export interface QsAnsicht extends QsVergleich {
  zustand: "qs1_ausstehend" | "gesperrt";
  darfEntscheiden: boolean;
  /** Mit Prüfrecht, auch beim eigenen Beitrag */
  darfOeffnen: boolean;
  eigene: EigenerBeitrag;
  /** Beides nur mit Prüfrecht, sonst `false` und 0 */
  vorbelastet: boolean;
  meldungen: number;
  /** Die aufrufende Person hat diese Version schon gemeldet */
  gemeldet: boolean;
  /** Offene Mängel der vorigen Prüfung */
  maengel: QsMangel[];
  /** Für diese Klasse zu bestätigende Punkte */
  pruefpunkte: Pruefpunkt[];
}

export interface QsEntscheidung {
  versionNr: number;
  ergebnis: QsErgebnis;
  /** Pflicht bei `bestanden`: alle `pruefpunkte` */
  checkliste?: Partial<Record<Pruefpunkt, true>>;
  kommentar?: string | null;
  /** Pflicht bei `maengel`: vollständige Liste, sie ersetzt frühere Mängel */
  maengel?: QsMangel[];
}

// ---------------------------------------------------------------------- QS-2
//
//   GET  /api/qs/2/einheiten?kommune=&klasse=           → { einheiten: Qs2Einheit[] }
//   POST /api/qs/2/ankuendigung                          Qs2Ankuendigung → { endet }
//   GET  /api/qs/2/{klasse}/{einheit}                    → Qs2Ansicht
//   POST /api/qs/2/{klasse}/{einheit}/einwand            { versionNr, feature, beschreibung } → { id }
//   POST /api/qs/2/{klasse}/{einheit}/einwand/{id}       { bestaetigt } → { zustand }
//   GET  /api/umap/{kommune}/{klasse}.geojson            öffentlich: Versionen ab der bestandenen QS-1
//
// Beide Stufen, mit Prüfrecht der ersten:
//   POST /api/qs/{stufe}/{klasse}/{einheit}/oeffnen      { versionNr } → { zustand }

export interface Qs2Frist {
  beginnt: string;
  endet: string;
  /** Ankündigung im Forum der OSM-Gruppe, `null` bei Demodaten */
  url: string | null;
}

export interface Qs2Einheit {
  featureType: string;
  klasse: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  versionNr: number;
  eingereicht: string;
  geaendert: number;
  anzahl: number;
  /** Wird nicht angekündigt; die Frist ist frei wählbar */
  demodaten: boolean;
  /** `null`: noch nicht angekündigt */
  frist: Qs2Frist | null;
  einwaende: number;
  /** Mit Gliederungsebene, z. B. „Friedhof Deutz“ */
  ort: string;
  datenlizenz: string | null;
  /** Verweis auf die eigene Ebene in der uMap, `null` ohne uMap oder bis zum nächsten Lauf */
  umap: string | null;
}

export interface Qs2Einwand {
  id: number;
  feature: string | null;
  beschreibung: string;
  gemeldetAm: string;
}

export interface Qs2Ansicht extends QsVergleich {
  demodaten: boolean;
  frist: Qs2Frist | null;
  /** Offene Einwände; solange es welche gibt, endet die Frist nicht */
  einwaende: Qs2Einwand[];
  darfMelden: boolean;
  darfEntscheiden: boolean;
  /** Mit Prüfrecht der ersten Stufe */
  darfOeffnen: boolean;
}

export interface Qs2Ankuendigung {
  einheiten: { klasse: string; einheit: number; versionNr: number }[];
  /** Pflicht außer bei Demodaten, mit https:// */
  url?: string | null;
  /** Vorgabe und Mindestwert 14 Tage, nur bei Demodaten kürzer */
  minuten?: number;
}
