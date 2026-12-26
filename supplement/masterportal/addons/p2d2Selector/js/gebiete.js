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

import {anmeldeAdresse} from "./menue.js";
import {
    BESTAND_FELDER, bestandCql, containerZeile, ebenenHinweis, gebietAmZeiger, kartenText, klickfolge,
    kommuneZeile, parseGebiet, rolle, schritteHier, schrittText, schrittZiel, stufenText
} from "./navigation.js";
import {buildLayerUrl} from "./wfsRequest.js";

/** Eigenschaften, nach denen style_v3.json zeichnet. */
export const ROLLE = "p2d2_rolle";
export const TEXT = "p2d2_text";

/**
 * Request für die Gebiete mit Objekten, ohne Geometrie.
 * @param {{kommune: Object, kategorie: Object, stage: Object}} args Auswahl und Stage-Werte.
 * @returns {string} URL.
 */
export function bestandUrl ({kommune, kategorie, stage}) {
    return buildLayerUrl({
        ...stage,
        typeName: stage.gebieteTypeName,
        cql: bestandCql(kategorie.slug, kommune.wpName),
        propertyName: BESTAND_FELDER
    });
}

/**
 * Kommune einer Auswahl mit ihren Arbeitseinheiten.
 * @param {{kommune: Object, kategorie: Object}} auswahl Auswahl.
 * @param {Object[]} bestand Zeilen aus dem Layer der Gebiete.
 * @returns {Object} Angezeigtes Gebiet (Stufe).
 * @throws {TypeError} Bei ungültigen Eigenschaften (parseGebiet).
 */
export function kommuneStufe ({kommune, kategorie}, bestand) {
    return {gebiet: parseGebiet(kommuneZeile(kategorie.slug, kommune.title, bestand)), klasse: null};
}

/**
 * Bereitet die Container vor: Angaben aus dem Bestand, Rolle und Beschriftung.
 * Gebiete mit vielen Objekten zuerst (Vorrang der Beschriftung).
 * @param {Object} stufe Kommune (kommuneStufe).
 * @param {Object[]} features OL-Features aus geo-containers.
 * @param {Object[]} bestand Zeilen aus dem Layer der Gebiete.
 * @returns {{features: Object[], hinweis: string}} Features und Hinweis.
 * @throws {TypeError} Bei ungültigen Eigenschaften (parseGebiet).
 */
export function bereiteEbeneVor (stufe, features, bestand) {
    const eintraege = features.map(feature => {
        const zeile = containerZeile(stufe.gebiet.thema, feature.getProperties(), bestand),
            gebiet = parseGebiet(zeile);

        feature.setProperties({...zeile, [ROLLE]: rolle(stufe, gebiet), [TEXT]: kartenText(stufe, gebiet)}, true);
        return {feature, gebiet};
    });

    eintraege.sort((a, b) => b.gebiet.anzahl - a.gebiet.anzahl);
    return {features: eintraege.map(e => e.feature), hinweis: ebenenHinweis(stufe, eintraege.map(e => e.gebiet))};
}

/**
 * Schritt mit Text und Editor-Adresse für Panel und Dialog. Der Editor gehört zur
 * Anwendung und hat eine eigene Sitzung: Wer im Portal angemeldet ist, muss dort
 * erst ankommen, sonst gilt der Beitrag als anonym oder als der eines früheren Kontos.
 * @param {Object} gebiet Gebiet.
 * @param {Object} schritt Schritt.
 * @param {boolean} angemeldet Anmeldung im Portal.
 * @returns {Object} Schritt mit text, url und fenster.
 */
function anzeige (gebiet, schritt, angemeldet) {
    const {url, fenster} = schrittZiel(gebiet, schritt);

    return {...schritt, text: schrittText(schritt), url: angemeldet ? anmeldeAdresse(url) : url, fenster};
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
 * @param {boolean} angemeldet Anmeldung im Portal.
 * @returns {Object[]} Schritte mit text, url und fenster.
 */
export function stufenEinheiten (stufe, angemeldet) {
    return stufe ? schritteHier(stufe).map(s => anzeige(stufe.gebiet, s, angemeldet)) : [];
}

/**
 * Wertet einen Klick auf den Layer der Gebiete aus.
 * @param {Object|null} stufe Angezeigtes Gebiet.
 * @param {{flaechen: {eigenschaften: Object, groesse: number}[], beschriftungen: Object[]}} treffer
 *   Eigenschaften der Features, deren Fläche den Klickpunkt enthält, und der
 *   Features, die dort gezeichnet sind (Rand, Beschriftung).
 * @param {boolean} angemeldet Anmeldung im Portal.
 * @returns {Object|null} Folge mit gebiet, titel, text, schritte und direkt; null ohne Folge.
 */
export function gebietKlick (stufe, {flaechen, beschriftungen}, angemeldet) {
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
        schritte: folge.schritte.map(s => anzeige(folge.gebiet, s, angemeldet)),
        direkt: folge.direkt && anzeige(folge.gebiet, folge.direkt, angemeldet)
    };
}
