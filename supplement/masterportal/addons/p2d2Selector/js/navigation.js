// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
/* eslint-disable */
// ERZEUGT, nicht ändern. Quelle: packages/core/src/navigation/navigation.ts
// Neu erzeugen: npm run generate:masterportal-navigation

const FRAGE = "Was möchten Sie tun?";
const LEER = "Hier gibt es nichts zu bearbeiten.";
const ZAHL = new Intl.NumberFormat("de-DE");
// --- Parsen und Prüfen -----------------------------------------------------
function fehler(feld, erwartet) {
    throw new TypeError(`Gebiet: ${feld} muss ${erwartet} sein`);
}
function objekt(wert, feld) {
    if (typeof wert !== "object" || wert === null || Array.isArray(wert)) {
        fehler(feld, "ein Objekt");
    }
    return wert;
}
function liste(wert, feld) {
    return Array.isArray(wert) ? wert : fehler(feld, "eine Liste");
}
function text(wert, feld) {
    return typeof wert === "string" && wert.trim() !== ""
        ? wert
        : fehler(feld, "ein nichtleerer Text");
}
function ganzzahl(wert, feld) {
    return typeof wert === "number" && Number.isInteger(wert) && wert >= 0
        ? wert
        : fehler(feld, "eine ganze Zahl ab 0");
}
function ganzzahlOderNull(wert, feld) {
    return wert === null || wert === undefined ? null : ganzzahl(wert, feld);
}
function wahrheitswert(wert, feld) {
    return typeof wert === "boolean" ? wert : fehler(feld, "true oder false");
}
/** Liest `klassen` (JSON als Text). */
function parseKlassen(wert) {
    let roh;
    try {
        roh = JSON.parse(text(wert, "klassen"));
    }
    catch {
        fehler("klassen", "gültiges JSON");
    }
    return liste(roh, "klassen").map((eintrag, i) => {
        const feld = `klassen[${i}]`;
        const k = objekt(eintrag, feld);
        return {
            featureType: text(k.feature_type, `${feld}.feature_type`),
            mehrzahl: text(k.mehrzahl, `${feld}.mehrzahl`),
            anzahl: ganzzahl(k.anzahl, `${feld}.anzahl`),
            weiter: wahrheitswert(k.weiter, `${feld}.weiter`),
            einheitId: ganzzahlOderNull(k.einheit_id, `${feld}.einheit_id`),
            rest: liste(k.rest, `${feld}.rest`).map((restEintrag, j) => {
                const restFeld = `${feld}.rest[${j}]`;
                const r = objekt(restEintrag, restFeld);
                return {
                    einheitId: ganzzahl(r.einheit_id, `${restFeld}.einheit_id`),
                    bezeichnung: text(r.bezeichnung, `${restFeld}.bezeichnung`),
                    anzahl: ganzzahl(r.anzahl, `${restFeld}.anzahl`),
                };
            }),
        };
    });
}
/**
 * Prüft die Eigenschaften eines Features aus dem Layer `gebiete`.
 * @throws {TypeError} mit dem Namen des Felds, wenn eine Angabe fehlt oder falsch ist.
 */
export function parseGebiet(eigenschaften) {
    const e = objekt(eigenschaften, "Eigenschaften");
    return {
        thema: text(e.thema, "thema"),
        gebietId: ganzzahl(e.gebiet_id, "gebiet_id"),
        elternId: ganzzahlOderNull(e.eltern_id, "eltern_id"),
        ebene: text(e.ebene, "ebene"),
        bezeichnung: text(e.bezeichnung, "bezeichnung"),
        istKommune: wahrheitswert(e.ist_kommune, "ist_kommune"),
        anzahl: ganzzahl(e.anzahl, "anzahl"),
        klassen: parseKlassen(e.klassen),
    };
}
// --- Abfragen --------------------------------------------------------------
/** Felder der Abfrage {@link bestandCql}; die Geometrie liefern die Container. */
export const BESTAND_FELDER = "thema,gebiet_id,eltern_id,ebene,bezeichnung,ist_kommune,anzahl,klassen";
function cqlText(wert, feld) {
    return `'${text(wert, feld).replace(/'/g, "''")}'`;
}
/** CQL für die Gebiete eines Themas, in denen es Objekte gibt, und die Kommune selbst. */
export function bestandCql(thema, wpName) {
    return `thema=${cqlText(thema, "thema")} AND wp_name=${cqlText(wpName, "wp_name")} AND anzahl>0`;
}
const ohneObjekte = (thema, gebietId, bezeichnung, istKommune) => ({
    thema,
    gebiet_id: gebietId,
    eltern_id: null,
    ebene: istKommune ? "Kommune" : "Gebiet",
    bezeichnung,
    ist_kommune: istKommune,
    anzahl: 0,
    klassen: "[]",
});
/** Zeile der Kommune: aus dem Bestand, sonst ohne Objekte. */
export function kommuneZeile(thema, name, bestand) {
    return bestand.find((z) => z.ist_kommune === true) ?? ohneObjekte(thema, 0, name, true);
}
/**
 * Zeile eines Containers: aus dem Bestand, sonst ohne Objekte. `gebiet_id` ist die
 * `id` des Containers; heißen kann er wie in v_gebiete (admin_name vor name).
 */
export function containerZeile(thema, container, bestand) {
    return (bestand.find((z) => z.gebiet_id === container.id) ??
        ohneObjekte(thema, container.id, container.admin_name || container.name || `Gebiet ${container.id}`, false));
}
// --- Auswahl ---------------------------------------------------------------
/** Klassen, die zählen: alle oder nur die gemerkte. */
function gezaehlt(gebiet, klasse) {
    return gebiet.klassen.filter((k) => klasse === null || k.featureType === klasse);
}
/**
 * Mögliche Schritte in einem Gebiet: ganze Arbeitseinheiten, nächste Ebene,
 * Restflächen. Leer, wenn es dort nichts zu bearbeiten gibt.
 */
export function auswahlFuer(gebiet, klasse = null) {
    const einheiten = [];
    const weiter = [];
    const reste = [];
    for (const k of gezaehlt(gebiet, klasse)) {
        const { featureType, anzahl } = k;
        const bezeichnung = k.mehrzahl;
        if (k.einheitId !== null) {
            einheiten.push({ art: "bearbeiten", featureType, einheitId: k.einheitId, bezeichnung, anzahl });
        }
        if (k.weiter) {
            weiter.push({ art: "weiter", featureType, bezeichnung, anzahl });
        }
        for (const r of k.rest) {
            reste.push({
                art: "bearbeiten",
                featureType,
                einheitId: r.einheitId,
                bezeichnung: `Übrige ${bezeichnung}`,
                anzahl: r.anzahl,
            });
        }
    }
    return [...einheiten, ...weiter, ...reste];
}
/** Beschriftung eines Schritts im Auswahldialog. */
export function schrittText(schritt) {
    const anzahl = ZAHL.format(schritt.anzahl);
    return schritt.art === "weiter"
        ? `${schritt.bezeichnung}: Teilgebiet wählen (${anzahl})`
        : `${schritt.bezeichnung} bearbeiten (${anzahl})`;
}
/** Adresse des Editors für eine Arbeitseinheit. */
export function editorAdresse(thema, einheit) {
    const teile = [thema, einheit.featureType, String(einheit.einheitId)];
    return `/editor/${teile.map(encodeURIComponent).join("/")}`;
}
/** Name des Editorfensters: je Arbeitseinheit eines. */
export function editorFenster(einheit) {
    return `editor-${encodeURIComponent(einheit.featureType)}-${einheit.einheitId}`;
}
/** Adresse der Seite, auf der ein Teilgebiet gewählt wird. */
export function gebietAdresse(thema, gebietId, klasse) {
    return `/editor/${encodeURIComponent(thema)}/gebiet/${gebietId}?klasse=${encodeURIComponent(klasse)}`;
}
/** Adresse und Fenstername zu einem Schritt: Wahl des Teilgebiets oder Editor. */
export function schrittZiel(gebiet, schritt) {
    return schritt.art === "weiter"
        ? {
            url: gebietAdresse(gebiet.thema, gebiet.gebietId, schritt.featureType),
            fenster: `editor-gebiet-${encodeURIComponent(gebiet.thema)}-${gebiet.gebietId}`,
        }
        : { url: editorAdresse(gebiet.thema, schritt), fenster: editorFenster(schritt) };
}
// --- Angezeigtes Gebiet ------------------------------------------------------
/**
 * Überschrift des angezeigten Gebiets. Die Klasse steht nur dabei, wenn das
 * Gebiet mehrere hat, z. B. „Nordfriedhof · Gräber“.
 */
export function stufenText({ gebiet, klasse }) {
    const k = gebiet.klassen.find((eintrag) => eintrag.featureType === klasse);
    return k && gebiet.klassen.length > 1
        ? `${gebiet.bezeichnung} · ${k.mehrzahl}`
        : gebiet.bezeichnung;
}
/** Arbeitseinheiten des angezeigten Gebiets selbst, ohne den Weg nach unten. */
export function schritteHier({ gebiet, klasse }) {
    return auswahlFuer(gebiet, klasse).filter((s) => s.art === "bearbeiten");
}
// --- Karte -----------------------------------------------------------------
/** Rolle eines Gebiets in der angezeigten Ebene. */
export function rolle(stufe, gebiet) {
    if (gebiet.gebietId === stufe.gebiet.gebietId) {
        return "aktuell";
    }
    return auswahlFuer(gebiet, stufe.klasse).length > 0 ? "gebiet" : "leer";
}
/**
 * Beschriftung eines Gebiets in der Karte: Name und Anzahl. Zählen mehrere
 * Klassen, steht jede in einer eigenen Zeile.
 */
export function kartenText({ klasse }, gebiet) {
    const klassen = gezaehlt(gebiet, klasse).filter((k) => k.anzahl > 0);
    const zeilen = klassen.length === 1
        ? [ZAHL.format(klassen[0].anzahl)]
        : klassen.map((k) => `${ZAHL.format(k.anzahl)} ${k.mehrzahl}`);
    return [gebiet.bezeichnung, ...zeilen].join("\n");
}
/** Hinweis neben der Überschrift: was in der Karte gewählt werden kann. */
export function ebenenHinweis(stufe, kinder) {
    const wahl = kinder.find((g) => auswahlFuer(g, stufe.klasse).length > 0);
    if (wahl) {
        return `${wahl.ebene} in der Karte wählen`;
    }
    if (schritteHier(stufe).length > 0) {
        return "";
    }
    return kinder.length > 0 ? LEER : "Für diese Auswahl gibt es noch keine Gebiete.";
}
/**
 * `gebiet_id` unter dem Zeiger. Zuerst zählt die Fläche, bei Überlappung die
 * kleinste: Beschriftungen ragen über Nachbargebiete und dürfen deren Klick
 * nicht abfangen. Danach zählen Beschriftung und Rand, das nächstgelegene Gebiet
 * zuerst, und zuletzt das angezeigte Gebiet selbst.
 * @param beschriftungen aufsteigend nach dem Abstand der Fläche zum Zeiger
 */
export function gebietAmZeiger(stufe, flaechen, beschriftungen) {
    const angezeigt = stufe.gebiet.gebietId;
    const ids = [...flaechen]
        .sort((a, b) => a.groesse - b.groesse)
        .map((f) => f.gebietId)
        .concat(beschriftungen);
    return ids.find((id) => id !== angezeigt) ?? ids[0] ?? null;
}
/**
 * Folge eines Klicks. In einem Gebiet ohne Objekte bleiben die Arbeitseinheiten
 * des angezeigten Gebiets wählbar. Ein Klick auf dessen eigene Fläche fragt
 * nach, solange es Gebiete darunter gibt, und bleibt ohne Arbeitseinheit ohne
 * Folge (null).
 */
export function klickfolge(stufe, gebiet) {
    const hier = schritteHier(stufe);
    if (gebiet.gebietId === stufe.gebiet.gebietId) {
        if (hier.length === 0) {
            return null;
        }
        const geteilt = gezaehlt(gebiet, stufe.klasse).some((k) => k.weiter);
        return {
            gebiet,
            schritte: hier,
            direkt: hier.length === 1 && !geteilt ? hier[0] : null,
            text: FRAGE,
        };
    }
    const schritte = auswahlFuer(gebiet, stufe.klasse);
    if (schritte.length > 0) {
        return { gebiet, schritte, direkt: schritte.length === 1 ? schritte[0] : null, text: FRAGE };
    }
    return {
        gebiet,
        schritte: hier,
        direkt: null,
        text: hier.length > 0 ? `${LEER} Möglich ist in ${stufe.gebiet.bezeichnung}:` : LEER,
    };
}
