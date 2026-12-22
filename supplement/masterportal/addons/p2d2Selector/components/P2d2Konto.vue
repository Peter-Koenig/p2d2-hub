<!--
SPDX-FileCopyrightText: 2026 p2d2 Contributors
SPDX-License-Identifier: EUPL-1.2
p2d2: Konto und die Bereiche „Verwaltung“ und „OSM“ oberhalb der Kommunenauswahl.
Anmelden und Abmelden übernimmt das Login-Modul des Portals (Modules/Login); die
Menüpunkte (js/menue.js, erzeugt) zeigen die Seiten der Anwendung in der rechten
Leiste neben der Karte (Add-on p2d2Bereich).
-->
<script>
import {mapActions, mapGetters} from "vuex";
import {rollenAusToken} from "../js/konto.js";
import {anmeldeAdresse, kontoAdresse, menuesFuer} from "../js/menue.js";
import runtime from "../js/runtime.js";

export default {
    name: "P2d2Konto",
    computed: {
        ...mapGetters("Modules/Login", ["loggedIn", "screenName", "email", "accessToken"]),
        ...mapGetters("Modules/P2d2Bereich", ["eintrag"]),
        ...mapGetters("Menu", ["currentComponent"]),

        /** @returns {{schluessel: string, name: string, punkte: {name: string, pfad: string}[]}[]} Menüs nach Rolle. */
        menues () {
            return this.loggedIn ? menuesFuer(rollenAusToken(this.accessToken, runtime.rollenClient), "portal") : [];
        },

        /** @returns {string|null} Kontoseite von Keycloak. */
        kontoUrl () {
            return kontoAdresse(runtime.anmeldeEndpunkt());
        },

        /** @returns {{menue: string, pfad: string}|null} Menüpunkt, dessen Seite gerade in der rechten Leiste steht. */
        offen () {
            return this.currentComponent("secondaryMenu")?.type === "p2d2Bereich" ? this.eintrag : null;
        }
    },
    methods: {
        ...mapActions("Modules/Login", ["logout"]),
        ...mapActions("Menu", ["changeCurrentComponent"]),
        ...mapActions("Modules/P2d2Bereich", ["oeffne"]),

        /**
         * Zeigt die Seite in der rechten Leiste.
         * @param {string} menue Schlüssel des Menüs; dieselbe Seite kann in beiden Menüs stehen.
         * @param {{name: string, pfad: string}} punkt Menüpunkt.
         * @returns {void}
         */
        zeige (menue, {name, pfad}) {
            this.oeffne({menue, name, pfad, adresse: anmeldeAdresse(pfad)});
        },

        /** Öffnet die Kontoseite im eigenen Fenster, wie das Portal seine Anmeldung. */
        verwalteKonto () {
            runtime.oeffneFenster(this.kontoUrl, "p2d2-konto");
        },

        /** Öffnet das Login-Werkzeug des Portals; es zeigt das Anmeldefenster. */
        anmelden () {
            this.changeCurrentComponent({type: "login", side: "mainMenu", props: {name: "common:modules.login.login"}});
        },

        /** Meldet ab und lädt neu, wie der Knopf im Login-Werkzeug des Portals. */
        abmelden () {
            this.logout();
            runtime.neuLaden();
        }
    }
};
</script>

<template>
    <section
        id="p2d2-konto"
        class="d-flex flex-column gap-2"
        :aria-label="$t('additional:modules.p2d2Selector.konto.titel')"
    >
        <div class="d-flex flex-wrap align-items-center gap-2">
            <template v-if="loggedIn">
                <span class="p2d2-konto-name">
                    <i
                        class="bi-person-circle"
                        aria-hidden="true"
                    />
                    {{ screenName || email }}
                </span>
                <button
                    v-if="kontoUrl"
                    type="button"
                    class="btn btn-secondary btn-sm"
                    @click="verwalteKonto"
                >
                    {{ $t("additional:modules.p2d2Selector.konto.verwalten") }}
                </button>
                <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    @click="abmelden"
                >
                    {{ $t("additional:modules.p2d2Selector.konto.abmelden") }}
                </button>
            </template>
            <template v-else>
                <span class="p2d2-konto-name">{{ $t("additional:modules.p2d2Selector.konto.abgemeldet") }}</span>
                <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    @click="anmelden"
                >
                    {{ $t("additional:modules.p2d2Selector.konto.anmelden") }}
                </button>
            </template>
        </div>

        <details
            v-for="menue in menues"
            :key="menue.schluessel"
            class="p2d2-menue"
        >
            <summary>{{ menue.name }}</summary>
            <ul>
                <li
                    v-for="punkt in menue.punkte"
                    :key="punkt.pfad"
                >
                    <button
                        type="button"
                        :aria-pressed="offen?.menue === menue.schluessel && offen.pfad === punkt.pfad"
                        @click="zeige(menue.schluessel, punkt)"
                    >
                        {{ punkt.name }}
                    </button>
                </li>
            </ul>
        </details>
    </section>
</template>

<style scoped>
.p2d2-konto-name {
    flex: 1 1 auto;
    overflow-wrap: anywhere;
}

.p2d2-menue {
    border: 1px solid #ced4da;
    border-radius: 0.5rem;
}

.p2d2-menue > summary {
    padding: 0.625rem 0.75rem;
    font-weight: 700;
    cursor: pointer;
}

.p2d2-menue > ul {
    margin: 0;
    padding: 0 0 0.375rem;
    list-style: none;
}

.p2d2-menue button {
    display: block;
    width: 100%;
    padding: 0.5rem 0.75rem 0.5rem 1.75rem;
    border: 0;
    background: none;
    color: inherit;
    text-align: left;
}

.p2d2-menue button:hover {
    text-decoration: underline;
}

/* Farbe der ausgewählten Einträge im Portal ($primary) */
.p2d2-menue button[aria-pressed="true"] {
    background: #d6e3ff;
    font-weight: 700;
}

.p2d2-menue > summary:focus-visible,
.p2d2-menue button:focus-visible {
    outline: 2px solid #0d6efd;
    outline-offset: -2px;
}
</style>
