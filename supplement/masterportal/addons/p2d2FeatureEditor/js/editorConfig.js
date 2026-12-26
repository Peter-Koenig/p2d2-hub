// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Prüfung der Add-on-Konfiguration p2d2FeatureEditor
//
// Reines ES-Modul. Die Konfiguration liegt je Stage unter
// portal/resources/p2d2-editor-config.json und ist nach Layer-ID aus
// services-p2d2.json gegliedert. Es gibt keine stillen Standardwerte:
// fehlt ein Pflichtschlüssel oder hat er den falschen Typ, wird geworfen.

/**
 * Wirft einen TypeError mit Pfadangabe.
 * @param {string} path Pfad des Schlüssels, z. B. "layers.x.editor.windowFeatures".
 * @param {string} expected Beschreibung des erwarteten Werts.
 * @returns {never} Wirft immer.
 */
function fail (path, expected) {
    throw new TypeError(`p2d2-editor-config: ${path} muss ${expected} sein`);
}

/**
 * @param {unknown} v Wert.
 * @returns {boolean} true für ein einfaches Objekt (kein Array, nicht null).
 */
function isObject (v) {
    return typeof v === "object" && v !== null && !Array.isArray(v);
}

/**
 * @param {Object} obj Objekt.
 * @param {string} key Schlüssel.
 * @param {string} path Pfad für die Fehlermeldung.
 * @returns {Object} Das Unterobjekt.
 */
function requireObject (obj, key, path) {
    if (!isObject(obj[key])) {
        fail(`${path}.${key}`, "ein Objekt");
    }
    return obj[key];
}

/**
 * @param {Object} obj Objekt.
 * @param {string} key Schlüssel.
 * @param {string} path Pfad für die Fehlermeldung.
 * @returns {string} Nichtleerer String.
 */
function requireString (obj, key, path) {
    const v = obj[key];

    if (typeof v !== "string" || v.trim() === "") {
        fail(`${path}.${key}`, "ein nichtleerer String");
    }
    return v;
}

/**
 * Prüft die Konfiguration eines Layers.
 * @param {Object} c Layer-Konfiguration.
 * @param {string} path Pfad für Fehlermeldungen.
 * @returns {void}
 */
function validateLayer (c, path) {
    const wfsBase = requireString(c, "wfsBase", path);

    if (wfsBase.includes("?")) {
        fail(`${path}.wfsBase`, "eine URL ohne Query");
    }
    for (const key of ["typeName", "gebieteTypeName", "proxyPath"]) {
        requireString(c, key, path);
    }

    const editor = requireObject(c, "editor", path);

    // Der Editor braucht window.opener für seine Cross-Window-Events
    // (src/utils/cross-window-events.ts: isMainWindow ist !window.opener).
    // noopener/noreferrer würden den opener kappen.
    if (/noopener|noreferrer/i.test(requireString(editor, "windowFeatures", `${path}.editor`))) {
        fail(`${path}.editor.windowFeatures`, "ohne noopener und noreferrer");
    }

    const texts = requireObject(c, "texts", path);

    for (const key of ["popupBlocked", "openEditor", "close"]) {
        requireString(texts, key, `${path}.texts`);
    }
}

/**
 * Prüft die gesamte Add-on-Konfiguration.
 * @param {Object} config Inhalt von p2d2-editor-config.json.
 * @returns {Object<string, Object>} Layer-Konfigurationen nach Layer-ID.
 * @throws {TypeError} Bei fehlenden oder falsch typisierten Pflichtschlüsseln.
 */
export function validateConfig (config) {
    if (!isObject(config)) {
        fail("(Wurzel)", "ein Objekt");
    }
    const layers = requireObject(config, "layers", "(Wurzel)"),
        ids = Object.keys(layers);

    if (ids.length === 0) {
        fail("layers", "mindestens einen Layer enthalten");
    }
    for (const id of ids) {
        if (!isObject(layers[id])) {
            fail(`layers.${id}`, "ein Objekt");
        }
        validateLayer(layers[id], `layers.${id}`);
    }
    return layers;
}
