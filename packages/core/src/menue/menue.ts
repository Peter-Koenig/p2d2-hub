// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Bereiche nach der Anmeldung: Menüs „Verwaltung“ und „OSM“, Konto
//
// Eine Quelle für die Kopfzeile der Anwendung und das Masterportal. Das Add-on
// p2d2Selector erhält eine erzeugte Fassung (scripts/generate-masterportal-navigation.mjs),
// deshalb importiert diese Datei nichts.
//
// Das Menü ist kein Schutz: Rechte prüfen die Seiten und Endpunkte selbst.

export interface MenuePunkt {
  name: string;
  pfad: string;
}

export interface Menue {
  /** Rolle, die das Menü sichtbar macht. */
  schluessel: "verwaltung" | "osm";
  name: string;
  punkte: MenuePunkt[];
}

const ERSTE_PRUEFUNG = { name: "Erste Prüfung", pfad: "/qs/1", rolle: "qs1_reviewer" };

/** `rolle` verlangt zusätzlich zur Gruppe des Menüs ein weiteres Recht; im Portal ist das Menü selbst die Übersicht. */
const MENUES: readonly (Omit<Menue, "punkte"> & { punkte: readonly (MenuePunkt & { rolle?: string; nichtImPortal?: true })[] })[] = [
  {
    schluessel: "verwaltung",
    name: "Verwaltung",
    punkte: [
      { name: "Übersicht", pfad: "/verwaltung", nichtImPortal: true },
      { name: "Arbeitseinheiten", pfad: "/verwaltung/arbeitseinheiten" },
      { name: "Veröffentlichung", pfad: "/verwaltung/veroeffentlichung" },
      ERSTE_PRUEFUNG,
      { name: "Einwände", pfad: "/qs/2" },
    ],
  },
  {
    schluessel: "osm",
    name: "OSM",
    punkte: [
      { name: "Übersicht", pfad: "/osm", nichtImPortal: true },
      ERSTE_PRUEFUNG,
      { name: "Zweite Prüfung", pfad: "/qs/2" },
      { name: "Export", pfad: "/export", rolle: "export_admin" },
    ],
  },
];

/** Menüs einer angemeldeten Person; ohne eine der beiden Gruppen keines. */
export function menuesFuer(rollen: readonly string[], ort: "anwendung" | "portal" = "anwendung"): Menue[] {
  return MENUES.filter((m) => rollen.includes(m.schluessel)).map(({ schluessel, name, punkte }) => ({
    schluessel,
    name,
    punkte: punkte
      .filter((p) => (!p.rolle || rollen.includes(p.rolle)) && !(p.nichtImPortal && ort === "portal"))
      .map((p) => ({ name: p.name, pfad: p.pfad })),
  }));
}

/** Seite der Anwendung über die Anmeldung; wer bei Keycloak angemeldet ist, landet ohne Rückfrage dort. */
export function anmeldeAdresse(pfad: string): string {
  return `/api/auth/login?returnTo=${encodeURIComponent(pfad)}`;
}

/** Kontoseite von Keycloak zum Aussteller oder zu einem Endpunkt des Realms, sonst `null`. */
export function kontoAdresse(adresse: string | null | undefined): string | null {
  const realm = /^https?:\/\/[^\s?#]+?\/realms\/[^/\s?#]+(?=[/?#]|$)/.exec(adresse ?? "");
  return realm && `${realm[0]}/account/`;
}
