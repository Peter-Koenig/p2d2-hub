// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — QS-1: Datenformate zwischen API und Oberfläche.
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
  /** Eigener Beitrag: ansehen ja, entscheiden nein (Vier-Augen-Prinzip) */
  eigene: boolean;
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
  punkt: Pruefpunkt;
  beschreibung: string;
}

export interface QsAnsicht {
  featureType: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  zustand: "qs1_ausstehend" | "gesperrt";
  versionNr: number;
  /** Letzte freigegebene Version, 0 ist der Import */
  vergleichVersionNr: number;
  eingereicht: string;
  kommentar: string | null;
  anzahl: number;
  /** Features, die noch genau auf einem anderen liegen (virtueller Stapel) */
  imStapel: number;
  darfEntscheiden: boolean;
  eigene: boolean;
  vorbelastet: boolean;
  meldungen: number;
  /** Die aufrufende Person hat diese Version schon gemeldet */
  gemeldet: boolean;
  /** EPSG:4326; `null` bei Objekten ohne Gebiet */
  grenze: Geometrie | null;
  /** West, Süd, Ost, Nord in EPSG:4326 */
  ausdehnung: [number, number, number, number];
  geaendert: QsFeature[];
  /** Übrige Features als Hintergrund, gleiche Geometrien zusammengefasst */
  unveraendert: { geometrie: Geometrie; anzahl: number }[];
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
