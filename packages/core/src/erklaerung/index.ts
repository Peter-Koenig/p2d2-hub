// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Erklärung zur Lizenz der eigenen Änderungen, vor jeder Sitzung
//
// Sie wird bei der Wahl des Ausgangsstands bestätigt; mit Konto ist das Häkchen
// schon gesetzt. Steht sie im Profil (Keycloak-Attribut p2d2.beitragserklaerung),
// kommt sie mit der Anmeldung und die Frage entfällt. Die Sitzung hält Fassung
// und Herkunft fest.
//
// Ändert sich der Text, braucht er eine neue Fassung: hier und im Skript
// keycloak-beitragserklaerung.sh (Repository civitas_einrichtung). Bestätigungen
// der alten Fassung gelten dann nicht mehr.
import { ApiFehler } from "../sitzungen/fehler";

export const ERKLAERUNG_FASSUNG = "2026-12";

export const ERKLAERUNG_LINKS = {
  osm: "https://www.openstreetmap.org/copyright",
  odbl: "https://opendatacommons.org/licenses/odbl/1-0/",
} as const;

export interface Erklaerung {
  fassung: string;
  herkunft: "sitzung" | "profil";
}

/** Gültige Erklärung aus Profil oder Anfrage; fehlt sie, darf keine Sitzung beginnen. */
export function pruefeErklaerung(profil: string | undefined, anfrage: unknown): Erklaerung {
  if (profil === ERKLAERUNG_FASSUNG) return { fassung: ERKLAERUNG_FASSUNG, herkunft: "profil" };
  if (anfrage === ERKLAERUNG_FASSUNG) return { fassung: ERKLAERUNG_FASSUNG, herkunft: "sitzung" };
  throw new ApiFehler(422, "ERKLAERUNG_FEHLT", "Bitte stimmen Sie vor der Bearbeitung der Veröffentlichung Ihrer Änderungen unter der ODbL zu. Fehlt die Auswahl dafür, laden Sie die Seite neu.", {
    fassung: ERKLAERUNG_FASSUNG,
  });
}
