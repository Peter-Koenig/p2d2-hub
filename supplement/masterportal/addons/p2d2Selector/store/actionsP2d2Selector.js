// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Aktionen des Add-ons p2d2Selector
//
// createActions bekommt die Laufzeit-Abhängigkeiten (js/runtime.js), damit die
// Aktionen ohne Masterportal testbar sind. Ablauf von applySelection und
// focusKommune: README, Abschnitt „p2d2Selector“.

import {selectionSignature, toggleSelection, validateSelection, findKategorie, findKommune} from "../js/selection.js";
import {bereiteEbeneVor, ebeneUrl, einstiegUrl} from "../js/gebiete.js";
import {layerFehlt, parseGebiet, pfadAb, pfadVor, pfadZurueck} from "../js/navigation.js";
import {readStage, selectionRequest} from "../js/wfsRequest.js";
import {zoomTarget, zoomToResolution} from "../js/zoom.js";
import {DEFAULT_FIT_MODE, EDGE_PADDING, fitTarget, menuPadding, shiftCenter} from "../js/fit.js";
import {createLayerControl} from "../js/layerControl.js";
import {animationDuration} from "../js/motion.js";

const LOG = "[p2d2Selector]",
    HTML_ESCAPES = {"&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"};

/**
 * Maskiert Text für den HTML-Inhalt einer Meldung (Alerting rendert content per v-html).
 * @param {string} text Text.
 * @returns {string} Maskierter Text.
 */
export function escapeHtml (text) {
    return String(text).replace(/[&<>"']/g, c => HTML_ESCAPES[c]);
}

/**
 * Lädt eine JSON-Datei; HTTP-Fehler werden geworfen.
 * @param {Function} fetch Wie window.fetch.
 * @param {string} url Pfad.
 * @returns {Promise<unknown>} Geparster Inhalt.
 */
async function fetchJson (fetch, url) {
    const response = await fetch(url, {cache: "no-cache"});

    if (!response.ok) {
        throw new Error(`${url}: HTTP ${response.status}`);
    }
    return response.json();
}

/**
 * Erzeugt die Store-Aktionen.
 * @param {Object} runtime Laufzeit.
 * @param {string} runtime.url Pfad der Auswahl-Datei.
 * @param {string} [runtime.stageUrl] Pfad von p2d2-editor-config.json.
 * @param {string} [runtime.layerId] ID des Auswahl-Layers.
 * @param {Function} runtime.fetch Wie window.fetch.
 * @param {function(): (Object|null)} [runtime.getMap] 2D-Karte.
 * @param {Function} [runtime.transform] ol/proj transform.
 * @param {Function} [runtime.transformExtent] ol/proj transformExtent (für map.extent).
 * @param {string} [runtime.fitMode] Modus für map.extent (js/fit.js FIT_MODES), einmal beim Start gelesen.
 * @param {function(Object, *): Array} [runtime.readFeatures] GeoJSON lesen.
 * @param {number} [runtime.focusDurationMs] Dauer der Zoom-Animation.
 * @param {function(string, Object=): void} [runtime.debug] Debug-Ausgabe.
 * @returns {Object<string, Function>} Aktionen.
 */
export function createActions ({
    url, stageUrl, layerId, fetch, getMap = () => null, transform, transformExtent, readFeatures,
    focusDurationMs = 0, fitMode = DEFAULT_FIT_MODE, debug = () => undefined
}) {
    const layerControl = createLayerControl({fetch, readFeatures, debug});
    // Zähler gegen überholte Einstiegsabfragen (ladeEinstieg).
    let lauf = 0;

    /**
     * Fehler der Auswahl: Status im Panel, Meldung über Alerting, Konsole.
     * @param {Object} context Store-Kontext.
     * @param {string} message Meldung.
     * @returns {void}
     */
    function reportError ({state, commit, dispatch}, message) {
        const what = [findKommune(state.selection, state.kommuneSlug)?.title, findKategorie(state.selection, state.kategorieSlug)?.title]
            .filter(Boolean).join(" · ");

        commit("setLayerStatus", {status: "error", error: message});
        // Erneutes Anwenden derselben Auswahl soll wieder laden.
        commit("setAppliedSignature", null);
        dispatch("Alerting/addSingleAlert", {
            category: "error",
            title: "additional:modules.p2d2Selector.alertTitle",
            content: escapeHtml(what ? `${what}: ${message}` : message),
            mustBeConfirmed: false
        }, {root: true});
        console.error(LOG, message);
    }

    /**
     * Auswahl-Layer in der 2D-Karte.
     * @returns {Object|undefined} OL-Layer.
     */
    function selectionLayer () {
        return getMap()?.getAllLayers?.().find(l => l.get("id") === layerId);
    }

    /**
     * Vektorquelle des Auswahl-Layers in der 2D-Karte.
     * @returns {Object|null} Quelle oder null.
     */
    function layerSource () {
        return selectionLayer()?.getSource?.() ?? null;
    }

    /**
     * Statusmeldung des Loaders in den Store.
     * @param {Object} context Store-Kontext.
     * @param {{status: string, count?: number, error?: string}} event Meldung.
     * @returns {void}
     */
    function reportStatus (context, event) {
        if (event.status === "error") {
            reportError(context, event.error);
        }
        else {
            context.commit("setLayerStatus", event);
        }
    }

    /**
     * Zoomt auf ein Gebiet: feinste Stufe, bei der es neben dem Menü ganz sichtbar ist.
     * @param {number[]} extent Extent in der View-Projektion.
     * @param {Object} rootGetters Root-Getter.
     * @returns {void}
     */
    function focusExtent (extent, rootGetters) {
        const view = getMap()?.getView?.(),
            size = getMap()?.getSize?.();

        if (!view || !Array.isArray(size)) {
            return;
        }
        const padding = menuPadding(rootGetters, size[0]);

        // Ohne sichtbare Fläche neben dem Menü bleibt der Ausschnitt.
        if (size[0] <= padding[1] + padding[3] || size[1] <= padding[0] + padding[2]) {
            return;
        }
        const target = fitTarget({extent, size, padding, resolutions: view.getResolutions(), mode: "ceil"});

        if (view.getAnimating?.()) {
            view.cancelAnimations();
        }
        view.animate({center: target.center, resolution: target.resolution, duration: focusDurationMs});
    }

    /**
     * Zeigt das letzte Gebiet eines Pfads mit seinen Kindern. Rolle und
     * Beschriftung entstehen bei jedem Laden neu, auch nach einem
     * Projektionswechsel; gezoomt wird höchstens einmal.
     * @param {Object} context Store-Kontext.
     * @param {Object} source Vektorquelle.
     * @param {Object[]} pfad Navigationspfad (js/navigation.js).
     * @param {boolean} zoom Auf das Gebiet zoomen.
     * @returns {void}
     */
    function loadLevel (context, source, pfad, zoom) {
        const {state, commit, rootGetters} = context,
            url = ebeneUrl(pfad, state.stage);
        let zoomPending = zoom;

        lauf += 1;
        commit("setPfad", {pfad});
        selectionLayer()?.setDeclutter?.(true);
        debug("load", {url});
        layerControl.load(source, url, event => reportStatus(context, event), features => {
            const ebene = bereiteEbeneVor(pfad, features);

            commit("setPfad", {pfad, hinweis: ebene.hinweis});
            if (zoomPending && ebene.extent) {
                zoomPending = false;
                focusExtent(ebene.extent, rootGetters);
            }
            return ebene.features;
        });
    }

    /**
     * Sucht die Kommune des Themas unter den Gebieten und zeigt sie. Ohne
     * Einträge oder ohne den Layer auf dieser Stage: Anzeige wie bisher.
     * @param {Object} context Store-Kontext.
     * @param {Object} source Vektorquelle.
     * @param {string} url Einstiegsabfrage.
     * @param {function(): void} loadContainers Bisherige Anzeige.
     * @returns {Promise<void>} Fertig, sobald ein Loader gesetzt oder ein Fehler gemeldet ist.
     */
    async function ladeEinstieg (context, source, url, loadContainers) {
        const mine = ++lauf;

        layerControl.load(source, null, () => undefined);
        context.commit("setLayerStatus", {status: "loading"});
        try {
            const response = await fetch(url);

            if (!response.ok && !layerFehlt(response.status)) {
                throw new Error(`HTTP ${response.status}`);
            }
            const treffer = response.ok ? (await response.json())?.features : [];

            if (mine !== lauf) {
                return;
            }
            if (!Array.isArray(treffer)) {
                throw new Error("Antwort ist keine FeatureCollection");
            }
            if (treffer.length > 0) {
                loadLevel(context, source, pfadAb(parseGebiet(treffer[0].properties)), false);
            }
            else {
                loadContainers();
            }
        }
        catch (error) {
            if (mine === lauf) {
                reportError(context, error?.message ?? String(error));
            }
        }
    }

    /**
     * Wechselt im Pfad der Gebiete die Ebene.
     * @param {Object} context Store-Kontext.
     * @param {function(Object[]): Object[]} ziel Bisheriger Pfad → neuer Pfad.
     * @returns {void}
     */
    function wechsleEbene (context, ziel) {
        const source = layerSource();

        if (context.state.pfad && source) {
            loadLevel(context, source, ziel(context.state.pfad), true);
        }
    }

    /**
     * Merkt eine Auswahl und überträgt sie auf die Karte.
     * @param {Object} context Store-Kontext.
     * @param {{kommuneSlug: (string|null), kategorieSlug: (string|null)}} next Auswahl.
     * @returns {void}
     */
    function uebernimm ({state, commit, dispatch}, next) {
        commit("setSelected", next);
        dispatch("applySelection", {
            ...next,
            kommune: findKommune(state.selection, next.kommuneSlug),
            kategorie: findKategorie(state.selection, next.kategorieSlug)
        });
    }

    /**
     * Ziel der Fokussierung: mit map.extent und bekannter Kartengröße nach dem
     * Modus (js/fit.js), sonst Zoom-Regel (js/zoom.js). In beiden Fällen liegt
     * die Kommune in der Mitte der sichtbaren Fläche neben dem Menü.
     * @param {Object} kommune Eintrag aus p2d2-selection.json.
     * @param {string} code Projektion der View.
     * @param {number[]} resolutions Auflösungen der View.
     * @param {Object} rootGetters Root-Getter.
     * @returns {Object} Ziel mit center, resolution, stage und Angaben für das Debug-Ereignis.
     */
    function focusTarget (kommune, code, resolutions, rootGetters) {
        const size = getMap()?.getSize?.(),
            hasSize = Array.isArray(size) && size.length === 2 && size[0] > 0 && size[1] > 0,
            padding = hasSize ? menuPadding(rootGetters, size[0]) : [EDGE_PADDING, EDGE_PADDING, EDGE_PADDING, EDGE_PADDING];

        if (kommune.map.extent && hasSize && typeof transformExtent === "function") {
            const target = fitTarget({
                extent: transformExtent(kommune.map.extent, "EPSG:4326", code, 8),
                size, padding, resolutions, mode: fitMode
            });

            return {...target, source: "extent", padding, size};
        }
        const target = zoomTarget({center: transform(kommune.map.center, "EPSG:4326", code), zoom: kommune.map.zoom, resolutions});

        return {...target, center: shiftCenter(target.center, padding, target.resolution), mode: fitMode, source: "zoom", padding, size: hasSize ? size : null};
    }

    /**
     * Fokussiert eine Kommune: lokales CRS, Ziel, View-Austausch, Zoom, Startansicht.
     * Das Ziel wird vor dem Austausch in der Zielprojektion berechnet (die neue
     * View übernimmt die Auflösungstabelle der alten). Bei einem
     * Projektionswechsel baut swapView die View direkt dort, animate springt
     * (js/motion.js). Alles synchron (README „Ablauf applySelection“).
     * @param {Object} context Store-Kontext.
     * @param {Object} kommune Eintrag aus p2d2-selection.json.
     * @returns {{ok: true}|{ok: false, error: string}} Ergebnis.
     */
    function focusKommune ({commit, dispatch, rootGetters}, kommune) {
        const code = kommune.map.projection;

        if (rootGetters["Maps/mode"] !== "2D") {
            return {ok: false, error: "Kommunenwahl nur in der 2D-Karte"};
        }
        dispatch("Modules/P2d2Crs/setLocalCrs", code, {root: true});
        if (rootGetters["Modules/P2d2Crs/localCrs"] !== code) {
            return {ok: false, error: `lokales CRS ${code} nicht verfügbar`};
        }
        const before = getMap()?.getView?.(),
            codeBefore = before?.getProjection?.().getCode(),
            // setLocalCrs hat die Zone registriert; transform in code ist möglich.
            target = before ? focusTarget(kommune, code, before.getResolutions(), rootGetters) : null;

        dispatch("Modules/P2d2Crs/activateLocal", target ? {center: target.center, resolution: target.resolution} : undefined, {root: true});

        const view = getMap()?.getView?.(),
            viewCode = view?.getProjection().getCode();

        if (!target || viewCode !== code) {
            return {ok: false, error: `Kartenprojektion ${viewCode ?? "unbekannt"} statt ${code}`};
        }
        // Eine noch laufende Fokus-Animation (schneller zweiter Klick) liefe
        // sonst neben der neuen weiter und zöge die View nach einem Sprung
        // zurück zu ihrem Ziel.
        if (view.getAnimating?.()) {
            view.cancelAnimations();
        }
        const motion = animationDuration({
            projectionChanged: codeBefore !== viewCode,
            from: view.getCenter(),
            to: target.center,
            resolution: view.getResolution(),
            size: target.size,
            focusDurationMs
        });

        view.animate({center: target.center, resolution: target.resolution, duration: motion.duration}, completed => {
            // Abgebrochene Animationen (completed false) zeigen einen Zwischenstand.
            if (!completed) {
                return;
            }
            debug("view", {
                projection: view.getProjection().getCode(),
                resolution: view.getResolution(),
                center: view.getCenter(),
                // View-Property extent (öffentliche API ol/Object#get); ohne Extent null.
                extent: view.get?.("extent") ?? null
            });
        });
        // Startansicht (totalView) führt zur Kommune; gerundet wie der Vergleich in TotalView.vue.
        commit("Maps/setInitialCenter", target.center.map(Math.round), {root: true});
        commit("Maps/setInitialZoom", target.stage, {root: true});
        commit("setFocusedSlug", kommune.slug);
        debug("focus", {
            slug: kommune.slug,
            projection: code,
            mode: target.mode,
            source: target.source,
            zoom: kommune.map.zoom,
            zoomResolution: zoomToResolution(kommune.map.zoom),
            fitResolution: target.fitResolution ?? null,
            stage: target.stage,
            resolution: target.resolution,
            center: target.center,
            padding: target.padding,
            size: target.size,
            animated: motion.duration > 0,
            duration: motion.duration,
            reason: motion.reason
        });
        return {ok: true};
    }

    return {
        /**
         * Lädt und prüft die Auswahl-Datei. Fehler setzen loadStatus "error" und
         * lastError, sie werden nicht geworfen.
         * @param {Object} context Store-Kontext.
         * @returns {Promise<void>} Fertig, sobald der Status feststeht.
         */
        async loadSelection ({state, commit}) {
            if (state.loadStatus === "loading") {
                return;
            }
            commit("setLoadStatus", "loading");
            commit("setLastError", null);
            try {
                const json = await fetchJson(fetch, url),
                    result = validateSelection(json);

                if (!result.ok) {
                    throw new Error(`${url}: ungültig (${result.errors.slice(0, 3).join("; ")})`);
                }
                commit("setSelection", json);
                commit("setLoadStatus", "ready");
            }
            catch (error) {
                commit("setLastError", error?.message ?? String(error));
                commit("setLoadStatus", "error");
                console.error(LOG, "Auswahl nicht ladbar:", error);
            }
        },

        /**
         * Lädt die Stage-Werte des Auswahl-Layers (wfsBase, typeName, proxyPath)
         * aus p2d2-editor-config.json. Ohne gültige Werte: stageStatus "error".
         * @param {Object} context Store-Kontext.
         * @returns {Promise<void>} Fertig, sobald der Status feststeht.
         */
        async loadStage ({state, commit}) {
            if (state.stageStatus === "loading") {
                return;
            }
            commit("setStage", {stage: null, status: "loading", error: null});
            try {
                const result = readStage(await fetchJson(fetch, stageUrl), layerId);

                if (!result.ok) {
                    throw new Error(result.error);
                }
                commit("setStage", {stage: result.stage, status: "ready", error: null});
            }
            catch (error) {
                commit("setStage", {stage: null, status: "error", error: error?.message ?? String(error)});
                console.error(LOG, "Stage-Werte nicht ladbar:", error);
            }
        },

        /**
         * Wendet einen Kachelklick an. Nur bei geänderter Auswahl folgt applySelection.
         * @param {Object} context Store-Kontext.
         * @param {{kommuneSlug?: string, kategorieSlug?: string}} click Geklickte Slugs.
         * @returns {void}
         */
        select ({state, commit, dispatch}, click) {
            if (!state.selection) {
                return;
            }
            const next = toggleSelection(state, click, state.selection);

            if (next.kommuneSlug === state.kommuneSlug && next.kategorieSlug === state.kategorieSlug) {
                return;
            }
            uebernimm({state, commit, dispatch}, next);
        },

        /**
         * Zeigt eine Auswahl von außen, z. B. aus der rechten Leiste. Anders als
         * beim Kachelklick hebt dieselbe Auswahl nichts auf, sondern führt zurück
         * zur Kommune.
         * @param {Object} context Store-Kontext.
         * @param {{kommuneSlug: string, kategorieSlug: string}} ziel Auswahl.
         * @returns {void}
         */
        zeige ({state, commit, dispatch}, {kommuneSlug, kategorieSlug}) {
            if (!findKommune(state.selection, kommuneSlug) || !findKategorie(state.selection, kategorieSlug)) {
                return;
            }
            if (state.pfad && kommuneSlug === state.kommuneSlug && kategorieSlug === state.kategorieSlug) {
                dispatch("zurueck", 0);
                return;
            }
            uebernimm({state, commit, dispatch}, {kommuneSlug, kategorieSlug});
        },

        /**
         * Überträgt eine Auswahl auf Karte und Layer (synchron; nur die Suche
         * nach Gebieten vor dem ersten Laden ist asynchron, ladeEinstieg).
         * @param {Object} context Store-Kontext.
         * @param {{kommuneSlug: (string|null), kategorieSlug: (string|null), kommune: (Object|null), kategorie: (Object|null)}} next Auswahl.
         * @returns {void}
         */
        applySelection (context, next) {
            const {state, commit} = context,
                signature = selectionSignature(next);

            if (signature === state.appliedSignature) {
                return;
            }
            commit("setAppliedSignature", signature);
            debug("selection", {signature});
            lauf += 1;
            if (state.pfad) {
                commit("setPfad", {pfad: null});
            }

            if (!next.kommune) {
                commit("setFocusedSlug", null);
            }
            else if (next.kommune.slug !== state.focusedSlug) {
                const focus = focusKommune(context, next.kommune);

                if (!focus.ok) {
                    const source = layerSource();

                    if (source) {
                        layerControl.load(source, null, () => undefined);
                    }
                    reportError(context, focus.error);
                    return;
                }
            }

            const source = layerSource();

            if (!source) {
                reportError(context, `Layer ${layerId} nicht gefunden`);
                return;
            }
            if (!next.kommune || !next.kategorie) {
                layerControl.load(source, null, event => commit("setLayerStatus", event));
                return;
            }
            let request;

            try {
                if (!state.stage) {
                    throw new Error(state.stageError ?? "Stage-Werte (p2d2-editor-config.json) nicht geladen");
                }
                request = selectionRequest({kommune: next.kommune, kategorie: next.kategorie, stage: state.stage});
            }
            catch (error) {
                layerControl.load(source, null, () => undefined);
                reportError(context, error?.message ?? String(error));
                return;
            }
            const loadContainers = () => {
                debug("load", {signature, url: request.url, cql: request.cql});
                layerControl.load(source, request.url, event => reportStatus(context, event));
            };

            if (state.stage.gebieteTypeName) {
                ladeEinstieg(context, source, einstiegUrl({...next, stage: state.stage}), loadContainers);
            }
            else {
                loadContainers();
            }
        },

        /**
         * Zeigt die Kinder eines Gebiets; ab dort zählt nur noch die Klasse.
         * @param {Object} context Store-Kontext.
         * @param {{gebiet: Object, klasse: string}} schritt Gebiet und Klasse (featureType).
         * @returns {void}
         */
        weiter (context, {gebiet, klasse}) {
            wechsleEbene(context, pfad => pfadVor(pfad, gebiet, klasse));
        },

        /**
         * Zoomt auf ein gezeigtes Gebiet, ohne die Ebene zu wechseln.
         * @param {Object} context Store-Kontext.
         * @param {Object} gebiet Gebiet.
         * @returns {void}
         */
        zoomeAuf ({rootGetters}, gebiet) {
            const feature = layerSource()?.getFeatures().find(f => f.get("gebiet_id") === gebiet.gebietId);

            if (feature) {
                focusExtent(feature.getGeometry().getExtent(), rootGetters);
            }
        },

        /**
         * Geht im Krümelpfad zurück.
         * @param {Object} context Store-Kontext.
         * @param {number} index Stufe.
         * @returns {void}
         */
        zurueck (context, index) {
            wechsleEbene(context, pfad => pfadZurueck(pfad, index));
        }
    };
}
