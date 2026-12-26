<!--
SPDX-FileCopyrightText: 2026 p2d2 Contributors
SPDX-License-Identifier: EUPL-1.2
p2d2: Seite der Anwendung in der rechten Leiste. Portal und Anwendung haben
dieselbe Origin; die Anwendung erkennt den Rahmen und lässt Kopf- und Fußzeile weg
(src/layouts/BaseLayout.astro).
-->
<script>
import {mapActions, mapGetters} from "vuex";

const LEISTE = "mp-menu-secondaryMenu";

export default {
    name: "P2d2Bereich",
    data () {
        return {laedt: true, zieht: false, breiteVorher: null};
    },
    computed: {
        ...mapGetters("Modules/P2d2Bereich", ["eintrag", "aufruf"])
    },
    watch: {
        aufruf () {
            this.laedt = true;
        }
    },
    mounted () {
        const leiste = document.getElementById(LEISTE);

        // Ein Drittel der Breite, mindestens lesbar; auf dem Handy füllt die Leiste ohnehin alles.
        if (leiste && window.matchMedia("(min-width: 768px)").matches) {
            this.breiteVorher = leiste.style.width;
            leiste.style.width = "max(33vw, 22rem)";
        }
        // Über dem Rahmen kommen Mausbewegungen nicht im Portal an, die Leiste ließe sich sonst nicht verbreitern.
        for (const [ereignis, wert] of [["mousedown", true], ["touchstart", true], ["mouseup", false], ["touchend", false]]) {
            document.addEventListener(ereignis, this[wert ? "sperre" : "loese"], true);
        }
        window.addEventListener("message", this.empfange);
    },
    unmounted () {
        const leiste = document.getElementById(LEISTE);

        if (leiste && this.breiteVorher !== null) {
            leiste.style.width = this.breiteVorher;
        }
        for (const [ereignis, wert] of [["mousedown", true], ["touchstart", true], ["mouseup", false], ["touchend", false]]) {
            document.removeEventListener(ereignis, this[wert ? "sperre" : "loese"], true);
        }
        window.removeEventListener("message", this.empfange);
        this.verlasse();
    },
    methods: {
        ...mapActions("Modules/P2d2Bereich", ["benenne", "verlasse", "zeigeKategorie"]),

        sperre () {
            this.zieht = true;
        },

        loese () {
            this.zieht = false;
        },

        /**
         * Zeigt eine in der Leiste angeklickte Kategorie in der Karte des Portals.
         * @param {MessageEvent} event Nachricht; nur die Seite in der Leiste zählt (src/utils/fenster.ts).
         * @returns {void}
         */
        empfange ({origin, source, data}) {
            if (origin === window.location.origin && source === this.$refs.rahmen?.contentWindow && data?.typ === "p2d2-auswahl") {
                this.zeigeKategorie({kommuneSlug: data.kommuneSlug, kategorieSlug: data.kategorieSlug});
            }
        },

        /**
         * Übernimmt nach einem Wechsel innerhalb der Leiste den Titel der neuen Seite.
         * Bei der Anmeldung (andere Origin) ist das Dokument nicht lesbar.
         * @param {Event} event load-Ereignis des Rahmens.
         * @returns {void}
         */
        geladen (event) {
            const dokument = event.target.contentDocument,
                titel = dokument?.querySelector("h1")?.textContent.trim();

            this.laedt = false;
            if (titel) {
                this.benenne(dokument.location.pathname === this.eintrag.pfad ? this.eintrag.name : titel);
            }
        }
    }
};
</script>

<template>
    <div
        id="p2d2-bereich"
        class="d-flex flex-column"
    >
        <p
            v-if="laedt"
            class="mb-2"
            role="status"
        >
            {{ $t("additional:modules.p2d2Bereich.laedt") }}
        </p>
        <iframe
            v-if="eintrag"
            ref="rahmen"
            :key="aufruf"
            :src="eintrag.adresse"
            :title="eintrag.name"
            :class="{'p2d2-zieht': zieht}"
            @load="geladen"
        />
    </div>
</template>

<style scoped>
#p2d2-bereich {
    flex: 1 1 auto;
    min-height: 20rem;
}

iframe {
    flex: 1 1 auto;
    width: 100%;
    border: 0;
}

.p2d2-zieht {
    pointer-events: none;
}
</style>
