// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Bezeichnungen der Zustände einer Arbeitseinheit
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
