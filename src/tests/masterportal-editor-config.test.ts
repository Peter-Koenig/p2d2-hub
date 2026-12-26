// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Konfiguration des Masterportal-Add-ons p2d2FeatureEditor (editorConfig.js)
import { describe, it, expect } from "vitest";
import { servedJson } from "./fixtures/masterportal-served";
import { validateConfig } from "../../supplement/masterportal/addons/p2d2FeatureEditor/js/editorConfig.js";

// Ausgeliefert wie vom nginx des Portals (Platzhalter ersetzt, fixtures/masterportal-served.ts).
const CFG_FILE = servedJson("p2d2-editor-config.json");
const LAYER_ID = "p2d2-geo-containers";

describe("validateConfig", () => {
  it("die Stage-Konfiguration ist gültig und enthält den Auswahl-Layer", () => {
    const layers: Record<string, any> = validateConfig(CFG_FILE);
    expect(Object.keys(layers)).toEqual([LAYER_ID]);
    expect(layers[LAYER_ID].editor.windowFeatures).toBe(
      "width=1200,height=800,resizable=yes,scrollbars=yes,location=yes",
    );
  });

  it("windowFeatures mit noopener oder noreferrer wird abgelehnt (Editor braucht window.opener)", () => {
    for (const bad of [
      "width=1200,height=800,noopener",
      "noreferrer,width=1200",
      "width=1200, NoOpener",
      "width=1200,NOREFERRER=yes",
    ]) {
      const c = JSON.parse(JSON.stringify(CFG_FILE));
      c.layers[LAYER_ID].editor.windowFeatures = bad;
      expect(() => validateConfig(c), bad).toThrow(/noopener|noreferrer/);
    }
  });

  it("fehlende oder leere Pflichtschlüssel werfen", () => {
    const mutations: ((c: any) => void)[] = [
      (c) => delete c.layers,
      (c) => (c.layers = {}),
      (c) => delete c.layers[LAYER_ID].wfsBase,
      (c) => (c.layers[LAYER_ID].wfsBase = "https://x/ows?a=1"),
      (c) => delete c.layers[LAYER_ID].typeName,
      (c) => delete c.layers[LAYER_ID].gebieteTypeName,
      (c) => delete c.layers[LAYER_ID].proxyPath,
      (c) => delete c.layers[LAYER_ID].editor.windowFeatures,
      (c) => delete c.layers[LAYER_ID].texts,
      (c) => delete c.layers[LAYER_ID].texts.popupBlocked,
      (c) => delete c.layers[LAYER_ID].texts.openEditor,
      (c) => (c.layers[LAYER_ID].texts.close = " "),
    ];
    mutations.forEach((m, i) => {
      const c = JSON.parse(JSON.stringify(CFG_FILE));
      m(c);
      expect(() => validateConfig(c), `Mutation ${i}`).toThrow();
    });
  });
});
