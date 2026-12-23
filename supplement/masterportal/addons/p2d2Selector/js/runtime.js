// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Laufzeit-Abhängigkeiten des Add-ons p2d2Selector im Masterportal
//
// Einzige Datei des Add-ons mit Zugriff auf Masterportal, Karte und
// OpenLayers. ol ist im Masterportal nur transitiv vorhanden (über
// masterportalapi) und per Vite-dedupe eine Instanz (wie im Add-on p2d2Crs).
// Pfade sind relativ zur Portal-Seite, wie portalConf und layerConf in config.js.

import GeoJSON from "ol/format/GeoJSON.js";
import {transform, transformExtent} from "ol/proj.js";
import {createDebug, debugEnabled} from "./debug.js";
import {readFitMode} from "./fit.js";
import {abmeldeAufruf, cookieWert} from "./konto.js";

const format = new GeoJSON();

/**
 * Debug-Schalter aus der Portal-URL.
 * @returns {boolean} true bei ?p2d2debug=1.
 */
function readDebugFlag () {
    try {
        return debugEnabled(window.location.search);
    }
    catch {
        return false;
    }
}

/**
 * Modus des Ausschnitts aus der Portal-URL (p2d2Fit), einmal beim Start.
 * @returns {string} Modus (js/fit.js).
 */
function readFitModeFlag () {
    try {
        return readFitMode(window.location.search);
    }
    catch {
        return readFitMode("");
    }
}

export default {
    url: "./resources/p2d2-selection.json",
    stageUrl: "./resources/p2d2-editor-config.json",
    layerId: "p2d2-geo-containers",
    // Wie die Kommunen-Animation des Standalone (src/components/MapCanvas.astro).
    focusDurationMs: 300,
    fetch: (url, options) => window.fetch(url, options),
    // Client, dessen Rollen die Menüs bestimmen (addon_25_iam.sh, ADDON_IAM_CLIENT_ID)
    rollenClient: "p2d2",
    // Config ist eine globale Konstante aus config.js, keine Eigenschaft von window
    anmeldeEndpunkt: () => typeof Config === "undefined" ? null : Config.login?.oidcAuthorizationEndpoint ?? null,
    /**
     * Meldet überall ab. Das Portal widerruft nur seine eigenen Tokens. War eine Seite der Anwendung in der
     * rechten Leiste offen, lebt die Sitzung bei Keycloak weiter, und die nächste Anmeldung fragt nicht nach dem Konto.
     */
    abmelden: async (portalAbmelden) => {
        // Vor dem Abmelden lesen: Das Portal löscht seine Cookies
        const aufruf = typeof Config === "undefined" ? null : abmeldeAufruf(Config.login, cookieWert(document.cookie, "id_token"));

        try {
            await portalAbmelden();
        }
        catch (fehler) {
            // Der Widerruf scheitert z. B. an einem abgelaufenen Token; die Sitzung endet trotzdem unten
            console.warn("[p2d2Selector] Widerruf beim Abmelden:", fehler);
        }
        // Löscht das Cookie der Anwendung; ihrer Weiterleitung zu Keycloak folgt erst das Portal selbst
        await window.fetch("/api/auth/logout", {redirect: "manual"}).catch(() => null);
        if (!aufruf) {
            window.location.reload();
            return;
        }
        // Als Formular, damit das Token weder in der Adresse noch in Server-Protokollen steht
        const formular = document.createElement("form");

        formular.method = "post";
        formular.action = aufruf.adresse;
        Object.entries(aufruf.felder).forEach(([name, value]) => {
            formular.append(Object.assign(document.createElement("input"), {type: "hidden", name, value}));
        });
        document.body.append(formular);
        formular.submit();
    },
    /** Fenster in der Mitte des Portals; ein zweiter Aufruf holt dasselbe Fenster nach vorn. */
    oeffneFenster: (url, name) => {
        const breite = Math.min(900, window.screen.availWidth),
            hoehe = Math.min(760, window.screen.availHeight);

        window.open(url, name, `width=${breite},height=${hoehe},resizable=yes,scrollbars=yes,` +
            `left=${window.screenX + (window.outerWidth - breite) / 2},top=${window.screenY + (window.outerHeight - hoehe) / 2}`)?.focus();
    },
    getMap: () => window.mapCollection?.getMap("2D") ?? null,
    transform,
    transformExtent,
    fitMode: readFitModeFlag(),
    readFeatures: (json, featureProjection) => format.readFeatures(json, {dataProjection: "EPSG:4326", featureProjection}),
    debug: createDebug({enabled: readDebugFlag(), log: (...args) => console.debug(...args)})
};
