// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Vuex-Modul des Add-ons p2d2Bereich (Modules/P2d2Bereich)
//
// Kein hasMouseMapInteractions: Die Karte bleibt neben der Leiste bedienbar.

const SEITE = "secondaryMenu";

export default {
    namespaced: true,
    state: {
        type: "p2d2Bereich",
        name: "additional:modules.p2d2Bereich.name",
        icon: "bi-layout-sidebar-inset-reverse",
        /** Geöffnete Seite: {menue, name, pfad, adresse}; adresse führt über die Anmeldung. */
        eintrag: null,
        /** Zählt jeden Aufruf, damit derselbe Menüpunkt die Seite neu lädt. */
        aufruf: 0,
        /** War die Leiste vor dem Öffnen ausgeklappt? */
        warAusgeklappt: false
    },
    getters: {
        type: state => state.type,
        name: state => state.name,
        icon: state => state.icon,
        eintrag: state => state.eintrag,
        aufruf: state => state.aufruf
    },
    mutations: {
        setEintrag (state, eintrag) {
            state.eintrag = eintrag;
            state.aufruf++;
        },
        setWarAusgeklappt (state, wert) {
            state.warAusgeklappt = wert;
        }
    },
    actions: {
        /**
         * Zeigt eine Seite der Anwendung in der rechten Leiste.
         * @param {Object} context Vuex-Kontext.
         * @param {{menue: string, name: string, pfad: string, adresse: string}} eintrag Menüpunkt.
         * @returns {void}
         */
        oeffne ({commit, dispatch, rootGetters}, eintrag) {
            if (rootGetters["Menu/currentComponent"](SEITE).type !== "p2d2Bereich") {
                commit("setWarAusgeklappt", rootGetters["Menu/secondaryExpanded"]);
            }
            commit("setEintrag", eintrag);
            dispatch("Menu/changeCurrentComponent", {
                type: "p2d2Bereich",
                side: SEITE,
                // path ist fest: Das Menü bildet daraus den Vue-Schlüssel, ein neuer Titel lädt die Seite sonst neu.
                props: {name: eintrag.name, path: ["p2d2Bereich"], closeOppositeMenu: rootGetters.isMobile}
            }, {root: true});
            commit("Menu/setExpandedBySide", {expanded: true, side: SEITE}, {root: true});
        },

        /**
         * Zeigt den Titel der Seite, auf die in der Leiste gewechselt wurde.
         * @param {Object} context Vuex-Kontext.
         * @param {string} name Titel.
         * @returns {void}
         */
        benenne ({commit, rootGetters}, name) {
            if (rootGetters["Menu/currentComponent"](SEITE).type === "p2d2Bereich") {
                commit("Menu/setCurrentComponentPropsName", {side: SEITE, name}, {root: true});
            }
        },

        /**
         * Zeigt Kommune und Kategorie wie nach der Wahl der Kacheln; auf dem Handy gibt das Menü die Karte frei.
         * @param {Object} context Vuex-Kontext.
         * @param {{kommuneSlug: string, kategorieSlug: string}} auswahl Auswahl.
         * @returns {void}
         */
        zeigeKategorie ({commit, dispatch, rootGetters}, auswahl) {
            dispatch("Modules/P2d2Selector/zeige", auswahl, {root: true});
            if (rootGetters.isMobile) {
                for (const side of [SEITE, "mainMenu"]) {
                    commit("Menu/setExpandedBySide", {expanded: false, side}, {root: true});
                }
            }
        },

        /**
         * Stellt nach dem Schließen den Stand vor dem Öffnen her: Die Leiste klappt zu, wenn sie zu war;
         * auf dem Handy erscheint wieder das Hauptmenü, aus dem die Seite geöffnet wurde.
         * @param {Object} context Vuex-Kontext.
         * @returns {void}
         */
        verlasse ({commit, rootGetters, state}) {
            if (state.warAusgeklappt || rootGetters["Menu/currentComponent"](SEITE).type !== "root") {
                return;
            }
            commit("Menu/setExpandedBySide", {expanded: false, side: SEITE}, {root: true});
            if (rootGetters.isMobile) {
                commit("Menu/setExpandedBySide", {expanded: true, side: "mainMenu"}, {root: true});
            }
        }
    }
};
