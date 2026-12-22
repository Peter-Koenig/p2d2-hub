// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Bezeichnungen der Zustände und Prüfpunkte einer Arbeitseinheit
import type { Pruefpunkt } from "@p2d2/core/qs";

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

export const PRUEFPUNKT_TEXT: Record<Pruefpunkt, { kurz: string; frage: string }> = {
  kein_spam: { kurz: "Sinnlos oder Werbung", frage: "Keine sinnlosen, beleidigenden oder werblichen Änderungen?" },
  zuordnung: { kurz: "Falsch zugeordnet", frage: "Liegen alle Objekte in der Arbeitseinheit und passen dorthin?" },
  osm_uebernahme: { kurz: "OSM-Objekt ersetzt", frage: "Werden vorhandene OSM-Objekte nicht ohne Begründung ersetzt?" },
  vollstaendig: { kurz: "Unvollständig oder überlappend", frage: "Sind die geänderten Objekte vollständig und überlappen sie sich nicht?" },
  attribute: { kurz: "Angaben nicht plausibel", frage: "Sind die Werte plausibel, ohne unzulässige Inhalte in Freitextfeldern?" },
};
