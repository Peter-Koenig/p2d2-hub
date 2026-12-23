// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Masterportal-Add-on p2d2Selector (Typ "tool"): Auswahl von Kommune und Kategorie
//
// Werkzeug im mainMenu mit zwei Kachelmatrizen wie auf der Standalone-Startseite.
// Eine Auswahl zoomt auf die Kommune (lokales CRS) und lädt die Container der
// Kombination in den Layer p2d2-geo-containers (README, Abschnitt „p2d2Selector“).

import appStore from "@appstore/index.js";
import P2d2Selector from "./components/P2d2Selector.vue";
import runtime from "./js/runtime.js";
import store from "./store/indexP2d2Selector.js";
import de from "./locales/de/additional.json";
import en from "./locales/en/additional.json";

// Der Knopf im Login-Werkzeug des Portals meldet nur das Portal ab. Er bekommt denselben Weg wie P2d2Konto.vue.
document.addEventListener("click", ereignis => {
    if (ereignis.target.closest?.("#logout-button")) {
        ereignis.stopImmediatePropagation();
        runtime.abmelden(() => appStore.dispatch("Modules/Login/logout"));
    }
}, true);

export default {
    component: P2d2Selector,
    store,
    locales: {de, en}
};
