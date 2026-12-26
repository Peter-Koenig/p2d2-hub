// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Welche Meldungen Quellenangaben sind, und wie ihr Dialog sich schließt

const ANZEIGE_MS = 1000,
    BLENDE_MS = 600;

/**
 * Meldungen aus showLayerAttributions (app-store/actionsLayerConfig.js) erkennt man nur an
 * onceInSession ohne initial. Meldungen aus config.js setzen initial, Fehler setzen beides nicht.
 * @param {Object} meldung Meldung des Portals.
 * @returns {boolean} true für eine Quellenangabe.
 */
function istQuelle (meldung) {
    return meldung?.onceInSession === true && meldung.initial === undefined;
}

/**
 * @param {{type: string, payload: *}} aktion Vuex-Action.
 * @returns {boolean} true, wenn die Action eine Quellenangabe meldet.
 */
export function istQuellenangabe ({type, payload}) {
    return type === "Alerting/addSingleAlert" && istQuelle(payload);
}

/**
 * @param {{content: Object[]}[]} gruppen Meldungen im Dialog, nach Kategorie (Getter Alerting/sortedAlerts).
 * @returns {boolean} true, wenn der Dialog nur Quellenangaben zeigt.
 */
export function nurQuellen (gruppen) {
    const meldungen = gruppen.flatMap(gruppe => gruppe.content);

    return meldungen.length > 0 && meldungen.every(istQuelle);
}

/**
 * Blendet den Dialog nach kurzer Zeit aus und schließt ihn. Ein Klick hinein oder der
 * Tastaturfokus hält ihn offen, ein Klick daneben schließt ihn sofort.
 * @param {HTMLElement} dialog Element #alertModal.
 * @param {Object} optionen Optionen.
 * @param {string} optionen.hinweis Text am unteren Rand.
 * @param {Function} optionen.darfSchliessen false, wenn inzwischen eine andere Meldung im Dialog steht.
 * @param {boolean} [optionen.sofort=false] Ohne Überblendung schließen.
 * @returns {void}
 */
export function blendeAus (dialog, {hinweis, darfSchliessen, sofort = false}) {
    const inhalt = dialog.querySelector(".modal-content"),
        zeile = document.createElement("div");
    let uhr = null;

    /**
     * Hält den Dialog offen, auch wenn er schon verblasst.
     * @returns {void}
     */
    function halte () {
        clearTimeout(uhr);
        dialog.style.transition = "";
        dialog.style.opacity = "";
        zeile.remove();
        dialog.removeEventListener("pointerdown", klick);
        dialog.removeEventListener("focusin", halte);
    }

    /**
     * Schließt über den Knopf des Portals, damit es sich die Meldungen merkt.
     * @returns {void}
     */
    function schliesse () {
        if (!darfSchliessen()) {
            halte();
            return;
        }
        dialog.querySelector(".modal-header .btn-close").click();
    }

    /**
     * @param {PointerEvent} ereignis Klick auf Dialog oder Hintergrund.
     * @returns {void}
     */
    function klick (ereignis) {
        if (inhalt.contains(ereignis.target)) {
            halte();
        }
        else {
            clearTimeout(uhr);
            schliesse();
        }
    }

    zeile.className = "text-center text-muted small pb-2";
    zeile.textContent = hinweis;
    inhalt.append(zeile);
    dialog.addEventListener("pointerdown", klick);
    dialog.addEventListener("focusin", halte);

    uhr = setTimeout(() => {
        if (sofort || !darfSchliessen()) {
            schliesse();
            return;
        }
        dialog.style.transition = `opacity ${BLENDE_MS}ms`;
        dialog.style.opacity = "0";
        uhr = setTimeout(schliesse, BLENDE_MS);
    }, ANZEIGE_MS);
}
