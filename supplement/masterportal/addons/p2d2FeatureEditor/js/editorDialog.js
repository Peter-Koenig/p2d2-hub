// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Auswahldialog des Add-ons p2d2FeatureEditor
//
// Inhalte werden ausschließlich mit createElement und textContent gesetzt.

const DIALOG_ID = "p2d2-feature-editor-dialog",
    TITLE_ID = `${DIALOG_ID}-title`;

/**
 * Erzeugt ein Element mit Text.
 * @param {Document} doc Dokument.
 * @param {string} tag Tag-Name.
 * @param {string} [text] Textinhalt.
 * @returns {HTMLElement} Element.
 */
function el (doc, tag, text) {
    const node = doc.createElement(tag);

    if (text !== undefined) {
        node.textContent = text;
    }
    return node;
}

/**
 * Erzeugt einen Dialog mit Überschrift; ein vorhandener wird ersetzt.
 * @param {Document} doc Dokument.
 * @param {string} title Überschrift.
 * @returns {{dialog: HTMLDialogElement, body: HTMLElement}} Dialog und Inhalt.
 */
function createDialog (doc, title) {
    const dialog = el(doc, "dialog"),
        body = el(doc, "div"),
        heading = el(doc, "h3", title);

    doc.getElementById(DIALOG_ID)?.remove();
    dialog.id = DIALOG_ID;
    heading.id = TITLE_ID;
    dialog.setAttribute("aria-labelledby", TITLE_ID);
    Object.assign(dialog.style, {padding: "0", border: "1px solid #ccc", borderRadius: "6px", maxWidth: "min(28rem, 90vw)"});
    Object.assign(body.style, {padding: "1rem 1.25rem"});
    body.appendChild(heading);
    dialog.appendChild(body);
    return {dialog, body};
}

/**
 * Zeigt einen Dialog. Klick auf den Hintergrund und Escape schließen ihn.
 * @param {Document} doc Dokument.
 * @param {HTMLDialogElement} dialog Dialog.
 * @returns {HTMLDialogElement} Der geöffnete Dialog.
 */
function openDialog (doc, dialog) {
    // Ein Klick auf den Hintergrund trifft das dialog-Element selbst (padding 0).
    dialog.addEventListener("click", event => {
        if (event.target === dialog) {
            dialog.close();
        }
    });
    dialog.addEventListener("close", () => dialog.remove());
    doc.body.appendChild(dialog);
    dialog.showModal();
    return dialog;
}

/**
 * Schaltfläche für einen Dialog.
 * @param {Document} doc Dokument.
 * @param {string} text Beschriftung.
 * @param {string} className Klassen.
 * @param {function(): void} onClick Klick.
 * @returns {HTMLButtonElement} Schaltfläche.
 */
function button (doc, text, className, onClick) {
    const node = el(doc, "button", text);

    node.type = "button";
    node.className = className;
    node.addEventListener("click", onClick);
    return node;
}

/**
 * Zeigt eine Auswahl von Schritten. Eine Wahl schließt den Dialog.
 * @param {Object} args Eingaben.
 * @param {Document} args.doc Dokument.
 * @param {string} args.title Überschrift.
 * @param {string} args.text Text über den Schaltflächen.
 * @param {{text: string, run: function(): void}[]} args.choices Schritte.
 * @param {string} args.close Beschriftung zum Schließen.
 * @returns {HTMLDialogElement} Der geöffnete Dialog.
 */
export function showChoiceDialog ({doc, title, text, choices, close}) {
    const {dialog, body} = createDialog(doc, title),
        actions = el(doc, "div");

    Object.assign(actions.style, {display: "grid", gap: "0.5rem"});
    body.appendChild(el(doc, "p", text));
    for (const choice of choices) {
        actions.appendChild(button(doc, choice.text, "btn btn-primary", () => {
            dialog.close();
            choice.run();
        }));
    }
    actions.appendChild(button(doc, close, "btn btn-secondary", () => dialog.close()));
    body.appendChild(actions);
    return openDialog(doc, dialog);
}
