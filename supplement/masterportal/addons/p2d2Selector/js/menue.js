// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
/* eslint-disable */
// ERZEUGT, nicht ändern. Quelle: packages/core/src/menue/menue.ts
// Neu erzeugen: npm run generate:masterportal-navigation

const ERSTE_PRUEFUNG = { name: "Erste Prüfung", pfad: "/qs/1", rolle: "qs1_reviewer" };
/** `rolle` verlangt zusätzlich zur Gruppe des Menüs ein weiteres Recht; im Portal ist das Menü selbst die Übersicht. */
const MENUES = [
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
export function menuesFuer(rollen, ort = "anwendung") {
    return MENUES.filter((m) => rollen.includes(m.schluessel)).map(({ schluessel, name, punkte }) => ({
        schluessel,
        name,
        punkte: punkte
            .filter((p) => (!p.rolle || rollen.includes(p.rolle)) && !(p.nichtImPortal && ort === "portal"))
            .map((p) => ({ name: p.name, pfad: p.pfad })),
    }));
}
/** Seite der Anwendung über die Anmeldung; wer bei Keycloak angemeldet ist, landet ohne Rückfrage dort. */
export function anmeldeAdresse(pfad) {
    return `/api/auth/login?returnTo=${encodeURIComponent(pfad)}`;
}
/** Kontoseite von Keycloak zum Aussteller oder zu einem Endpunkt des Realms, sonst `null`. */
export function kontoAdresse(adresse) {
    const realm = /^https?:\/\/[^\s?#]+?\/realms\/[^/\s?#]+(?=[/?#]|$)/.exec(adresse ?? "");
    return realm && `${realm[0]}/account/`;
}
