// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Masterportal-Add-on p2d2Quellen (Typ "javascript"): Quellenangaben der Layer nur kurz zeigen
//
// Das Portal zeigt layerAttribution beim Einschalten eines Layers in einem Dialog und merkt
// sich das nur bis zum Neuladen. An- und Abmelden laden neu, der Dialog käme jedes Mal.
// Hier erscheint er einmal je Browser und Text und schließt sich von selbst.
// Dauerhaft stehen die Quellen in der Fußzeile (portalFooter in portal-config-p2d2.json).

import store from "@appstore/index.js";
import {blendeAus, istQuellenangabe, nurQuellen} from "./js/quellen.js";
import de from "./locales/de/additional.json";
import en from "./locales/en/additional.json";

store.subscribeAction(aktion => {
    if (istQuellenangabe(aktion)) {
        // Das Portal legt den Text dann im localStorage ab und zeigt ihn erst nach einer Änderung wieder
        aktion.payload.once = true;
    }
});

store.watch((zustand, getters) => getters["Alerting/showTheModal"], offen => {
    if (!offen) {
        return;
    }
    // Erst nach dem Zeichnen gibt es den Dialog, und erst dann soll die Zeit laufen
    window.requestAnimationFrame(() => window.setTimeout(() => {
        const dialog = document.getElementById("alertModal"),
            darfSchliessen = () => nurQuellen(store.getters["Alerting/sortedAlerts"]("initial"));

        if (dialog && darfSchliessen()) {
            blendeAus(dialog, {
                hinweis: i18next.t("additional:modules.p2d2Quellen.hinweis"),
                darfSchliessen,
                sofort: window.matchMedia("(prefers-reduced-motion: reduce)").matches
            });
        }
    }));
}, {flush: "post"});

export default {
    locales: {de, en}
};
