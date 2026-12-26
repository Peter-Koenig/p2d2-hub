// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Bezeichnungen der Zustände und Prüfpunkte einer Arbeitseinheit, Zeitangaben
import type { Pruefpunkt, Qs2Frist } from "@p2d2/core/qs";

export const ZUSTAND_TEXT: Record<string, string> = {
  unbearbeitet: "noch nicht bearbeitet",
  in_bearbeitung: "wird gerade bearbeitet",
  bearbeitet: "bearbeitet, noch nicht freigegeben",
  qs1_ausstehend: "wartet auf die erste Prüfung",
  qs1_abgelehnt: "erste Prüfung nicht bestanden",
  qs2_ausstehend: "wartet auf die zweite Prüfung",
  qs2_abgelehnt: "zweite Prüfung nicht bestanden",
  exportbereit: "geprüft, bereit zum Export",
  exportiert: "exportiert",
  gesperrt: "gesperrt",
};

/** Warum eine Arbeitseinheit gerade nicht zu bearbeiten ist */
export const sperrText = (zustand: string) =>
  zustand === "qs1_ausstehend"
    ? "Hier wartet ein Beitrag auf die erste Prüfung. Sobald darüber entschieden ist, geht das Bearbeiten wieder."
    : zustand === "gesperrt"
      ? "Der letzte Beitrag wurde mehrfach gemeldet. Bearbeiten geht wieder, sobald die Prüfung darüber entschieden hat."
      : "In diesem Zustand ist die Arbeitseinheit nicht zu bearbeiten.";

export const PRUEFPUNKT_TEXT: Record<Pruefpunkt, { kurz: string; frage: string }> = {
  kein_spam: { kurz: "Sinnlos oder Werbung", frage: "Keine sinnlosen, beleidigenden oder werblichen Änderungen?" },
  zuordnung: { kurz: "Falsch zugeordnet", frage: "Liegen alle Objekte in der Arbeitseinheit und passen dorthin?" },
  osm_uebernahme: { kurz: "OSM-Objekt ersetzt", frage: "Werden vorhandene OSM-Objekte nicht ohne Begründung ersetzt?" },
  vollstaendig: { kurz: "Unvollständig oder überlappend", frage: "Sind die geänderten Objekte vollständig und überlappen sie sich nicht?" },
  attribute: { kurz: "Angaben nicht plausibel", frage: "Sind die Werte plausibel, ohne unzulässige Inhalte in Freitextfeldern?" },
};

export const zeitpunkt = (iso: string) => new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });

const relativ = new Intl.RelativeTimeFormat("de");
/** „in 13 Tagen“, „vor 5 Stunden“ */
export function abstand(iso: string): string {
  const minuten = (Date.parse(iso) - Date.now()) / 60_000;
  if (Math.abs(minuten) < 60) return relativ.format(Math.ceil(minuten) || -1, "minute");
  return Math.abs(minuten) < 48 * 60 ? relativ.format(Math.trunc(minuten / 60), "hour") : relativ.format(Math.trunc(minuten / 1440), "day");
}

export const fristText = (frist: Qs2Frist | null) =>
  !frist ? "noch nicht angekündigt" : `${Date.parse(frist.endet) > Date.now() ? "endet" : "abgelaufen"} am ${zeitpunkt(frist.endet)} (${abstand(frist.endet)})`;

/** Kartendaten einer Kommune und Klasse, z. B. für eine Ebene in uMap */
export const kartendatenPfad = (kommune: string, featureType: string) => `/api/umap/${encodeURIComponent(kommune.normalize("NFC"))}/${featureType}.geojson`;
