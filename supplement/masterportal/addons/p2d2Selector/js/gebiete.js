// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Gebiete im Auswahl-Layer (Add-on p2d2Selector)
//
// Reines ES-Modul zwischen der gemeinsamen Navigationslogik (js/navigation.js,
// erzeugt) und Store, Panel und p2d2FeatureEditor: Requests, Darstellung der
// Features und Klicks.
//
// Rolle und Beschriftung stehen als Eigenschaften an den Features; gezeichnet
// werden sie nach den Regeln des Styles p2d2_friedhof (style_v3.json).
//
// Tests: src/tests/masterportal-selector-gebiete.test.ts

import {
    EINSTIEG_FELDER, ebeneCql, ebenenHinweis, einstiegCql, gebietAmZeiger, kartenText, klickfolge,
    parseGebiet, rolle, schritteHier, schrittText, schrittZiel, stufenText
} from "./navigation.js";
import {buildLayerUrl} from "./wfsRequest.js";

/** Eigenschaften, nach denen style_v3.json zeichnet. */
export const ROLLE = "p2d2_rolle";
export const TEXT = "p2d2_text";

/**
 * Request für die Kommune eines Themas, ohne Geometrie.
 * @param {{kommune: Object, kategorie: Object, stage: Object}} args Auswahl und Stage-Werte.
 * @returns {string} URL.
 */
export function einstiegUrl ({kommune, kategorie, stage}) {
    return buildLayerUrl({
        ...stage,
        typeName: stage.gebieteTypeName,
        cql: einstiegCql(kategorie.slug, kommune.wpName),
        propertyName: EINSTIEG_FELDER
    });
}

/**
 * Request für das angezeigte Gebiet mit seinen Kindern.
 * @param {{gebiet: Object}} stufe Angezeigtes Gebiet.
 * @param {Object} stage Stage-Werte.
 * @returns {string} URL.
 */
export function ebeneUrl ({gebiet}, stage) {
    return buildLayerUrl({...stage, typeName: stage.gebieteTypeName, cql: ebeneCql(gebiet.thema, gebiet.gebietId)});
}

/**
 * Bereitet die Features einer Ebene vor: Rolle und Beschriftung setzen, das
 * angezeigte Gebiet zuerst (unten), dann nach Anzahl (Vorrang der Beschriftung).
 * @param {Object} stufe Angezeigtes Gebiet.
 * @param {Object[]} features OL-Features aus dem Layer der Gebiete.
 * @returns {{features: Object[], hinweis: string}} Features und Hinweis.
 * @throws {TypeError} Bei ungültigen Eigenschaften (parseGebiet).
 */
export function bereiteEbeneVor (stufe, features) {
    const eintraege = features.map(feature => {
        const gebiet = parseGebiet(feature.getProperties());

        return {feature, gebiet, rolle: rolle(stufe, gebiet)};
    });

    eintraege.sort((a, b) => (b.rolle === "aktuell") - (a.rolle === "aktuell") || b.gebiet.anzahl - a.gebiet.anzahl);
    for (const e of eintraege) {
        e.feature.setProperties({[ROLLE]: e.rolle, [TEXT]: kartenText(stufe, e.gebiet)}, true);
    }
    return {
        features: eintraege.map(e => e.feature),
        hinweis: ebenenHinweis(stufe, eintraege.filter(e => e.rolle !== "aktuell").map(e => e.gebiet))
    };
}

/**
 * Schritt mit Text und Editor-Adresse für Panel und Dialog.
 * @param {Object} gebiet Gebiet.
 * @param {Object} schritt Schritt.
 * @returns {Object} Schritt mit text, url und fenster.
 */
function anzeige (gebiet, schritt) {
    return {...schritt, text: schrittText(schritt), ...schrittZiel(gebiet, schritt)};
}

/**
 * Überschrift des angezeigten Gebiets.
 * @param {Object|null} stufe Angezeigtes Gebiet.
 * @returns {string} Text; leer ohne Gebiet.
 */
export function stufenTitel (stufe) {
    return stufe ? stufenText(stufe) : "";
}

/**
 * Arbeitseinheiten des angezeigten Gebiets selbst (z. B. eine Restfläche).
 * @param {Object|null} stufe Angezeigtes Gebiet.
 * @returns {Object[]} Schritte mit text, url und fenster.
 */
export function stufenEinheiten (stufe) {
    return stufe ? schritteHier(stufe).map(s => anzeige(stufe.gebiet, s)) : [];
}

/**
 * Wertet einen Klick auf den Layer der Gebiete aus.
 * @param {Object|null} stufe Angezeigtes Gebiet.
 * @param {{flaechen: {eigenschaften: Object, groesse: number}[], beschriftungen: Object[]}} treffer
 *   Eigenschaften der Features, deren Fläche den Klickpunkt enthält, und der
 *   Features, die dort gezeichnet sind (Rand, Beschriftung).
 * @returns {Object|null} Folge mit gebiet, titel, text, schritte und direkt; null ohne Folge.
 */
export function gebietKlick (stufe, {flaechen, beschriftungen}) {
    if (!stufe) {
        return null;
    }
    const id = gebietAmZeiger(
            stufe,
            flaechen.map(f => ({gebietId: f.eigenschaften.gebiet_id, groesse: f.groesse})),
            beschriftungen.map(e => e.gebiet_id)
        ),
        eigenschaften = [...flaechen.map(f => f.eigenschaften), ...beschriftungen].find(e => e.gebiet_id === id),
        folge = id === null ? null : klickfolge(stufe, parseGebiet(eigenschaften));

    return folge && {
        gebiet: folge.gebiet,
        titel: folge.gebiet.bezeichnung,
        text: folge.text,
        schritte: folge.schritte.map(s => anzeige(folge.gebiet, s)),
        direkt: folge.direkt && anzeige(folge.gebiet, folge.direkt)
    };
}
