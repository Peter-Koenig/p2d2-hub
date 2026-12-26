// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Masterportal-Add-on p2d2FeatureEditor (Typ "javascript")
//
// Klick auf ein Gebiet der Auswahl (p2d2Selector) öffnet die Arbeitseinheit oder
// die Wahl des Teilgebiets in einem eigenen Fenster und zoomt auf das Gebiet
// (gebietFlow.js). Fachwerte stehen in portal/resources/p2d2-editor-config.json.
//
// Ladezeitpunkt: Masterportal importiert Add-ons vor initializeMaps
// (src/App.vue, Watcher allConfigsLoaded). Die 2D-Karte wird deshalb über
// window.mapCollection abgewartet.

import store from "@appstore/index.js";
import {validateConfig} from "./js/editorConfig.js";
import {showChoiceDialog} from "./js/editorDialog.js";
import {collectHits, createGebietFlow} from "./js/gebietFlow.js";

const LOG = "[p2d2FeatureEditor]",
    // Relativ zur Portal-Seite, wie portalConf und layerConf in config.js.
    CONFIG_URL = "./resources/p2d2-editor-config.json",
    MAP_POLL_MS = 100,
    MAP_WAIT_MAX_MS = 30000,
    // Klick knapp neben ein kleines Gebiet, in px
    HIT_TOLERANCE = 4;

/**
 * Lädt und prüft die Add-on-Konfiguration.
 * @returns {Promise<Object<string, Object>>} Layer-Konfigurationen nach Layer-ID.
 */
async function loadConfig () {
    const response = await fetch(CONFIG_URL, {cache: "no-cache"});

    if (!response.ok) {
        throw new Error(`${CONFIG_URL}: HTTP ${response.status}`);
    }
    return validateConfig(await response.json());
}

/**
 * Wartet auf die 2D-Karte in window.mapCollection.
 * @returns {Promise<Object>} Die OL-Karte.
 */
function waitForMap () {
    const start = Date.now();

    return new Promise((resolve, reject) => {
        const poll = () => {
            const map = window.mapCollection?.getMap("2D");

            if (map) {
                resolve(map);
            }
            else if (Date.now() - start > MAP_WAIT_MAX_MS) {
                reject(new Error("2D-Karte nicht verfügbar"));
            }
            else {
                setTimeout(poll, MAP_POLL_MS);
            }
        };

        poll();
    });
}

/**
 * Nur im 2D-Modus und wenn kein Werkzeug mit eigenen Karteninteraktionen
 * (Messen, Zeichnen, Auswahl …) aktiv ist. Dieselbe Bedingung nutzt das GFI
 * (GetFeatureInfo.vue, Watcher clickCoordinate).
 * @returns {boolean} true, wenn ein Klick ausgewertet werden darf.
 */
function clicksAllowed () {
    return store.getters["Maps/mode"] === "2D" &&
        store.getters["Menu/currentMouseMapInteractionsComponent"] === "getFeatureInfo";
}

/**
 * Öffnet ein Fenster. Genau drei Argumente, keine weiteren Merkmale, kein
 * noopener/noreferrer: Der Editor braucht window.opener, um seine
 * Cross-Window-Events an das öffnende Fenster zu senden
 * (src/utils/cross-window-events.ts, isMainWindow ist !window.opener).
 * Auch der Button „Editor öffnen“ im Dialog nutzt diese Funktion.
 * @param {string} url URL.
 * @param {string} name Fenstername.
 * @param {string} features Fenstermerkmale (validateConfig lehnt noopener/noreferrer ab).
 * @returns {Window|null} Fenster oder null, wenn blockiert.
 */
function openWindow (url, name, features) {
    return window.open(url, name, features);
}

/**
 * Registriert den Klick-Listener auf der 2D-Karte.
 * @param {Object} map OL-Karte.
 * @param {Object<string, Object>} layers Layer-Konfigurationen nach Layer-ID.
 * @returns {void}
 */
function register (map, layers) {
    const gebietFlow = createGebietFlow({
            openWindow,
            zoomTo: gebiet => store.dispatch("Modules/P2d2Selector/zoomeAuf", gebiet),
            showChoice: args => showChoiceDialog({doc: document, ...args})
        }),
        configured = layer => Object.prototype.hasOwnProperty.call(layers, layer.get("id"));

    /**
     * Klick auf die Gebiete der Auswahl.
     * @param {Object} event OL-Klickereignis.
     * @returns {void}
     */
    function handleGebiet (event) {
        const layer = map.getAllLayers().find(l => l.getVisible() && configured(l)),
            source = layer?.getSource?.();

        if (!source) {
            return;
        }
        const hits = collectHits({
            coordinate: event.coordinate,
            surface: source.getFeaturesAtCoordinate(event.coordinate),
            drawn: map.getFeaturesAtPixel(event.pixel, {layerFilter: l => l === layer, hitTolerance: HIT_TOLERANCE})
        });

        gebietFlow.handle(store.getters["Modules/P2d2Selector/gebietKlick"](hits), layers[layer.get("id")]);
    }

    map.on("click", event => {
        if (!clicksAllowed() || !store.getters["Modules/P2d2Selector/stufe"]) {
            return;
        }
        try {
            handleGebiet(event);
        }
        catch (e) {
            console.error(LOG, "Klick auf ein Gebiet konnte nicht verarbeitet werden:", e);
        }
    });
    console.info(LOG, "aktiv für Layer:", Object.keys(layers).join(", "));
}

Promise.all([loadConfig(), waitForMap()])
    .then(([layers, map]) => register(map, layers))
    .catch(e => console.error(LOG, "nicht aktiv:", e));

// Der Add-on-Lader erwartet einen Default-Export (src/plugins/addons.js, loadAddon).
export default {};
