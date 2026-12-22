// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Gebiete im Auswahl-Layer (Add-on p2d2Selector)
//
// Reines ES-Modul zwischen der gemeinsamen Navigationslogik (js/navigation.js,
// erzeugt) und Store, Panel und p2d2FeatureEditor: Requests, Darstellung der
// Features, Krümelpfad und Klicks.
//
// Rolle und Beschriftung stehen als Eigenschaften an den Features; gezeichnet
// werden sie nach den Regeln des Styles p2d2_friedhof (style_v3.json).
//
// Tests: src/tests/masterportal-selector-gebiete.test.ts

import {
    EINSTIEG_FELDER, aktuelleStufe, ebeneCql, ebenenHinweis, editorAdresse, editorFenster, einstiegCql,
    gebietAmZeiger, kartenText, klickfolge, parseGebiet, rolle, schritteHier, schrittText, stufenText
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
 * @param {Object[]} pfad Navigationspfad.
 * @param {Object} stage Stage-Werte.
 * @returns {string} URL.
 */
export function ebeneUrl (pfad, stage) {
    const {gebiet} = aktuelleStufe(pfad);

    return buildLayerUrl({...stage, typeName: stage.gebieteTypeName, cql: ebeneCql(gebiet.thema, gebiet.gebietId)});
}

/**
 * Bereitet die Features einer Ebene vor: Rolle und Beschriftung setzen, das
 * angezeigte Gebiet zuerst (unten), dann nach Anzahl (Vorrang der Beschriftung).
 * @param {Object[]} pfad Navigationspfad.
 * @param {Object[]} features OL-Features aus dem Layer der Gebiete.
 * @returns {{features: Object[], hinweis: string, extent: (number[]|null)}} Features, Hinweis und Extent des angezeigten Gebiets.
 * @throws {TypeError} Bei ungültigen Eigenschaften (parseGebiet).
 */
export function bereiteEbeneVor (pfad, features) {
    const eintraege = features.map(feature => {
            const gebiet = parseGebiet(feature.getProperties());

            return {feature, gebiet, rolle: rolle(pfad, gebiet)};
        }),
        angezeigt = eintraege.find(e => e.rolle === "aktuell");

    eintraege.sort((a, b) => (b.rolle === "aktuell") - (a.rolle === "aktuell") || b.gebiet.anzahl - a.gebiet.anzahl);
    for (const e of eintraege) {
        e.feature.setProperties({[ROLLE]: e.rolle, [TEXT]: kartenText(pfad, e.gebiet)}, true);
    }
    return {
        features: eintraege.map(e => e.feature),
        hinweis: ebenenHinweis(pfad, eintraege.filter(e => e !== angezeigt).map(e => e.gebiet)),
        extent: angezeigt?.feature.getGeometry()?.getExtent() ?? null
    };
}

/**
 * Schritt mit Text und Editor-Adresse für Panel und Dialog.
 * @param {Object} gebiet Gebiet.
 * @param {Object} schritt Schritt.
 * @returns {Object} Schritt mit text, bei "bearbeiten" auch url und fenster.
 */
function anzeige (gebiet, schritt) {
    return {
        ...schritt,
        text: schrittText(schritt),
        ...schritt.art === "bearbeiten" ? {url: editorAdresse(gebiet.thema, schritt), fenster: editorFenster(schritt)} : {}
    };
}

/**
 * Stufen des Krümelpfads.
 * @param {Object[]|null} pfad Navigationspfad.
 * @returns {{text: string, aktuell: boolean}[]} Stufen.
 */
export function pfadStufen (pfad) {
    return (pfad ?? []).map((stufe, index) => ({text: stufenText(stufe), aktuell: index === pfad.length - 1}));
}

/**
 * Arbeitseinheiten des angezeigten Gebiets selbst (z. B. eine Restfläche).
 * @param {Object[]|null} pfad Navigationspfad.
 * @returns {Object[]} Schritte mit text, url und fenster.
 */
export function pfadEinheiten (pfad) {
    return pfad ? schritteHier(pfad).map(s => anzeige(aktuelleStufe(pfad).gebiet, s)) : [];
}

/**
 * Wertet einen Klick auf den Layer der Gebiete aus.
 * @param {Object[]|null} pfad Navigationspfad.
 * @param {{flaechen: {eigenschaften: Object, groesse: number}[], beschriftungen: Object[]}} treffer
 *   Eigenschaften der Features, deren Fläche den Klickpunkt enthält, und der
 *   Features, die dort gezeichnet sind (Rand, Beschriftung).
 * @returns {Object|null} Folge mit gebiet, titel, text, schritte und direkt; null ohne Folge.
 */
export function gebietKlick (pfad, {flaechen, beschriftungen}) {
    if (!pfad) {
        return null;
    }
    const id = gebietAmZeiger(
            pfad,
            flaechen.map(f => ({gebietId: f.eigenschaften.gebiet_id, groesse: f.groesse})),
            beschriftungen.map(e => e.gebiet_id)
        ),
        eigenschaften = [...flaechen.map(f => f.eigenschaften), ...beschriftungen].find(e => e.gebiet_id === id),
        folge = id === null ? null : klickfolge(pfad, parseGebiet(eigenschaften));

    return folge && {
        gebiet: folge.gebiet,
        titel: folge.gebiet.bezeichnung,
        text: folge.text,
        schritte: folge.schritte.map(s => anzeige(folge.gebiet, s)),
        direkt: folge.direkt && anzeige(folge.gebiet, folge.direkt)
    };
}
