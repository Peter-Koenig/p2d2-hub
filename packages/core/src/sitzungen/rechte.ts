// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Wer darf eine Sitzung öffnen und weiterführen?
//
// Offener Modus: Wer das zufällige Token im Cookie hat, ist Inhaber;
// gespeichert ist nur dessen Hash. Geschützter Modus: angemeldete Person mit
// Recht und Mitgliedschaft in der Kommune der Arbeitseinheit.
import type { Modus } from "../klassen/types";
import { ApiFehler } from "./fehler";

export interface Aufrufer {
  /** `null`, wenn niemand angemeldet ist. */
  person: { akteur: string; berechtigt: boolean; wpNamen: readonly string[] } | null;
  /** Hash des Tokens aus dem Cookie, `null` ohne Cookie. */
  tokenHash: string | null;
}

export async function sha256Hex(text: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Kennung einer angemeldeten Person in Protokoll und Versionen, ohne E-Mail. */
export const akteurPerson = (issuer: string, sub: string) => `${issuer.replace(/\/+$/, "")}#${sub}`;
/** Pseudonym im offenen Modus. */
export const akteurAnonym = (tokenHash: string) => `anon#${tokenHash.slice(0, 12)}`;

const gleich = (a: string, b: string) => a.normalize("NFC") === b.normalize("NFC");

/** Voraussetzung im geschützten Modus; `wpName` ist die Kommune der Einheit. */
export function pruefeVerwaltung({ person }: Aufrufer, wpName: string): string {
  if (!person) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
  if (!person.berechtigt) throw new ApiFehler(403, "KEIN_RECHT", "Für den geschützten Modus fehlt das Recht.");
  if (!person.wpNamen.some((n) => gleich(n, wpName))) {
    throw new ApiFehler(403, "FREMDE_KOMMUNE", "Die Arbeitseinheit gehört zu einer anderen Kommune.");
  }
  return person.akteur;
}

export interface Inhaberschaft {
  modus: Modus;
  akteur: string;
  inhaberHash: string;
  wpName: string;
}

export function istInhaber(s: Inhaberschaft, aufrufer: Aufrufer): boolean {
  return s.modus === "offen" ? aufrufer.tokenHash === s.inhaberHash : aufrufer.person?.akteur === s.akteur;
}

/**
 * Jeder Zugriff auf eine Sitzung; im geschützten Modus muss das Recht
 * fortbestehen. Abgelaufene Anmeldung (401) ist von fremder Sitzung (403)
 * unterscheidbar, damit der Editor zur Anmeldung führen kann.
 */
export function pruefeInhaber(s: Inhaberschaft, aufrufer: Aufrufer): void {
  if (s.modus === "geschuetzt" && !aufrufer.person) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
  if (!istInhaber(s, aufrufer)) throw new ApiFehler(403, "FREMDE_SITZUNG", "Die Sitzung gehört einer anderen Person.");
  if (s.modus === "geschuetzt") pruefeVerwaltung(aufrufer, s.wpName);
}
