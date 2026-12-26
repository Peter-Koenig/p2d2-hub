// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Masterportal-Add-on p2d2Bereich (Typ "tool"): Seiten der Anwendung in der rechten Leiste
//
// Steht nicht im Menü des Portals. Geöffnet wird es über die Action
// Modules/P2d2Bereich/oeffne, zurzeit nur aus p2d2Selector (P2d2Konto.vue).

import P2d2Bereich from "./components/P2d2Bereich.vue";
import store from "./store/indexP2d2Bereich.js";
import de from "./locales/de/additional.json";
import en from "./locales/en/additional.json";

export default {
    component: P2d2Bereich,
    store,
    locales: {de, en}
};
