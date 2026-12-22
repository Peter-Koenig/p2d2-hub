// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Klick auf ein Gebiet (Arbeitseinheiten und Teilgebiete)
//
// Reines ES-Modul ohne DOM, OpenLayers und Vue. Welche Schritte ein Gebiet
// hat, entscheidet p2d2Selector (Getter gebietKlick, gemeinsame Logik mit dem
// Standalone); hier werden Treffer gesammelt und Schritte ausgeführt.
//
// Ablauftest: src/tests/masterportal-gebiet-flow.test.ts

/**
 * Treffer am Klickpunkt, getrennt nach Fläche und Zeichnung: Beschriftungen
 * ragen über Nachbargebiete, deshalb zählt die Fläche zuerst und unter den
 * Beschriftungen die des nächstgelegenen Gebiets.
 * @param {{coordinate: number[], surface: Object[], drawn: Object[]}} hits Klickpunkt, OL-Features, deren Fläche ihn enthält, und dort gezeichnete.
 * @returns {{flaechen: {eigenschaften: Object, groesse: number}[], beschriftungen: Object[]}} Eingabe für gebietKlick.
 */
export function collectHits ({coordinate, surface, drawn}) {
    const isGebiet = feature => Number.isInteger(feature.get("gebiet_id")),
        distance = feature => {
            const [x, y] = feature.getGeometry().getClosestPoint(coordinate);

            return Math.hypot(x - coordinate[0], y - coordinate[1]);
        };

    return {
        flaechen: surface.filter(isGebiet).map(feature => {
            const [minX, minY, maxX, maxY] = feature.getGeometry().getExtent();

            return {eigenschaften: feature.getProperties(), groesse: (maxX - minX) * (maxY - minY)};
        }),
        beschriftungen: drawn.filter(isGebiet)
            .sort((a, b) => distance(a) - distance(b))
            .map(feature => feature.getProperties())
    };
}

/**
 * Erzeugt den Ablauf nach einem Klick auf ein Gebiet.
 * @param {Object} deps Abhängigkeiten.
 * @param {function(string, string, string): (Object|null)} deps.openWindow window.open-Ersatz.
 * @param {function({gebiet: Object, klasse: string}): void} deps.showChildren Zeigt die Gebiete der nächsten Ebene.
 * @param {function(Object): void} deps.zoomTo Zoomt die Karte auf ein Gebiet.
 * @param {function({title: string, text: string, choices: {text: string, run: function(): void}[], close: string}): void} deps.showChoice Auswahldialog.
 * @returns {{handle: function(Object, Object): void}} Ablauf.
 */
export function createGebietFlow ({openWindow, showChildren, zoomTo, showChoice}) {
    /**
     * @param {Object} result Ergebnis von gebietKlick.
     * @param {Object} step Gewählter Schritt.
     * @param {Object} layerConfig Geprüfte Layer-Konfiguration (validateConfig).
     * @returns {void}
     */
    function run (result, step, layerConfig) {
        const {texts} = layerConfig.info;

        if (step.art === "weiter") {
            showChildren({gebiet: result.gebiet, klasse: step.featureType});
            return;
        }
        // Zuerst das Fenster: Nur als direkte Folge des Klicks lässt der Browser es zu.
        const opened = openWindow(step.url, step.fenster, layerConfig.editor.windowFeatures);

        zoomTo(result.gebiet);
        if (!opened) {
            showChoice({
                title: result.titel,
                text: texts.popupBlocked,
                choices: [{text: texts.openEditor, run: () => run(result, step, layerConfig)}],
                close: texts.close
            });
        }
    }

    return {
        /**
         * Führt den einzigen Schritt direkt aus oder fragt nach. Läuft synchron,
         * damit das Fenster als Folge des Klicks gilt.
         * @param {Object|null} result Ergebnis von gebietKlick; null: nichts zu tun.
         * @param {Object} layerConfig Geprüfte Layer-Konfiguration.
         * @returns {void}
         */
        handle (result, layerConfig) {
            if (result?.direkt) {
                run(result, result.direkt, layerConfig);
            }
            else if (result) {
                showChoice({
                    title: result.titel,
                    text: result.text,
                    choices: result.schritte.map(step => ({text: step.text, run: () => run(result, step, layerConfig)})),
                    close: layerConfig.info.texts.close
                });
            }
        }
    };
}
