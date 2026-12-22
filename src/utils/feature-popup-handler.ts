// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Klick auf die Hauptkarte: Gebiete, Auswahldialog, Editor-Fenster
//
// Ein Klick auf ein Gebiet führt zur nächsten Ebene oder in den Editor; bei
// mehreren Möglichkeiten fragt ein Dialog (Logik in @p2d2/core/navigation).
// Container aus `geo-containers` (Themen ohne Gebiete) öffnen wie bisher den
// Feature-Editor, wenn sie Kind-Features haben.
// Inhalte des Dialogs entstehen nur über textContent.

import type { Map as OLMap, MapBrowserEvent } from "ol";
import type { FeatureLike } from "ol/Feature";
import type { Extent } from "ol/extent";
import { transformExtent } from "ol/proj";
import {
  aktuelleStufe,
  editorAdresse,
  klickfolge,
  schrittText,
} from "@p2d2/core/navigation";
import type { Gebiet, Klickfolge, Schritt } from "@p2d2/core/navigation";
import { wfsAuthClient } from "./wfs-auth";
import { mapState } from "./map-state";
import { registerEditorWindow } from "./cross-window-events";
import { gebietVon } from "./wfs-layer-manager";
import type { WFSLayerManager } from "./wfs-layer-manager";

/** Eigenschaften eines Containers aus geo-containers. */
interface CemeteryFeatureProperties {
  name: string;
  admin_name?: string | null;
  container_type: string;
  wp_name: string;
  osm_admin_level: number;
}

const FENSTER = "width=1200,height=800,resizable=yes,scrollbars=yes,location=yes";
const TITEL_ID = "feature-popup-titel";
/** Dauer von fadeOut in feature-popup.css */
const AUSBLENDEN_MS = 150;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  ...inhalt: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  node.append(...inhalt);
  return node;
}

export class FeaturePopupHandler {
  private readonly map: OLMap;
  private readonly manager: WFSLayerManager;
  private readonly dialog: HTMLDialogElement;

  constructor(map: OLMap, manager: WFSLayerManager) {
    this.map = map;
    this.manager = manager;
    this.dialog = element("dialog", "feature-popup-modal");
    this.dialog.setAttribute("aria-labelledby", TITEL_ID);
    // Ein Klick auf den Hintergrund trifft das dialog-Element selbst.
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog) this.closePopup();
    });
    document.body.append(this.dialog);
  }

  public initializeClickHandler(): void {
    this.map.on("click", (event) => {
      const feature = this.treffer(event);
      const gebiet = feature && gebietVon(feature);
      if (gebiet) {
        this.klickAufGebiet(gebiet);
      } else if (feature) {
        void this.handleCemeteryClick(feature);
      }
    });
    this.map.on("pointermove", (event) => {
      if (!event.dragging) {
        const feature = this.treffer(event);
        const viewport = this.map.getViewport();
        viewport.style.cursor = feature ? "pointer" : "";
        // Name auch dort, wo für die Beschriftung kein Platz ist
        viewport.title = (feature && gebietVon(feature)?.bezeichnung) ?? "";
      }
    });
  }

  /** Gebiet oder Container am Zeiger. */
  private treffer(event: MapBrowserEvent): FeatureLike | null {
    const { pfad } = this.manager.getAnsicht();
    if (pfad) {
      const { gebietId } = aktuelleStufe(pfad).gebiet;
      return this.manager.gebietBei(event.coordinate, event.pixel, gebietId);
    }
    return (
      this.map
        .getFeaturesAtPixel(event.pixel)
        .find((f) => typeof f.get("container_type") === "string") ?? null
    );
  }

  // --- Gebiete ---

  private klickAufGebiet(gebiet: Gebiet): void {
    const { pfad } = this.manager.getAnsicht();
    const folge = pfad && klickfolge(pfad, gebiet);
    if (folge?.direkt) {
      this.fuehreAus(gebiet, folge.direkt);
    } else if (folge) {
      this.zeigeAuswahl(folge);
    }
  }

  /** Führt einen Schritt aus: nächste Ebene oder Editor. */
  public fuehreAus(gebiet: Gebiet, schritt: Schritt): void {
    if (schritt.art === "weiter") {
      void this.manager.weiter(gebiet, schritt.featureType);
      return;
    }
    this.oeffneEditor(
      editorAdresse(gebiet.thema, schritt),
      `editor-${schritt.featureType}-${schritt.einheitId}`,
    );
  }

  private zeigeAuswahl({ gebiet, schritte, hinweis }: Klickfolge): void {
    this.zeigeDialog(
      gebiet.bezeichnung,
      element("p", "popup-text", hinweis ?? "Was möchten Sie tun?"),
      ...schritte.map((schritt) =>
        this.schrittKnopf(schrittText(schritt), () => this.fuehreAus(gebiet, schritt)),
      ),
    );
  }

  // --- Container ohne Gebiete ---

  private async handleCemeteryClick(feature: FeatureLike): Promise<void> {
    const props = feature.getProperties() as CemeteryFeatureProperties;
    const extent = feature.getGeometry()?.getExtent();
    if (!extent) return;

    try {
      if (await this.hatKinder(props)) {
        this.oeffneEditor(
          this.buildEditorUrl(props, extent),
          `feature-editor-${encodeURIComponent(props.name)}`,
        );
      } else {
        this.showInfoPopup(props);
      }
    } catch (error) {
      console.error("[FeaturePopup] Kind-Features nicht ladbar:", error);
      this.showInfoPopup(props);
    }
    this.map.getView().fit(extent, { padding: [30, 30, 30, 30], duration: 300, maxZoom: 18 });
  }

  /** Ob es zu einem Container Kind-Features gibt (z. B. Grabflure eines Friedhofs). */
  private async hatKinder(cemeteryProps: CemeteryFeatureProperties): Promise<boolean> {
    const prefix = cemeteryProps.admin_name?.trim() || cemeteryProps.name;
    const namePattern = `${prefix}-%`;
    const containerType = cemeteryProps.container_type;
    const cqlFilter = `osm_admin_level=10 AND wp_name='${cemeteryProps.wp_name}' AND container_type='${containerType}' AND (name LIKE '${namePattern}')`;

    const response = await wfsAuthClient.fetchWFS(
      wfsAuthClient.buildWFSURL("geo-containers", { CQL_FILTER: cqlFilter }),
    );
    const json = await response.json();
    return Array.isArray(json.features) && json.features.length > 0;
  }

  private showInfoPopup(props: CemeteryFeatureProperties): void {
    const angaben = [
      ["Typ", props.container_type],
      ["Wikipedia", props.wp_name],
      ["Admin Level", String(props.osm_admin_level)],
    ].map(([name, wert]) => element("p", "", element("strong", "", `${name}:`), ` ${wert}`));

    this.zeigeDialog(
      props.name,
      element("div", "popup-info", ...angaben),
      element("div", "popup-error", element("p", "", "Keine Details verfügbar.")),
    );
  }

  /** Adresse des bisherigen Feature-Editors; Extent in EPSG:4326. */
  private buildEditorUrl(props: CemeteryFeatureProperties, extent: Extent): string {
    const viewProjection = this.map.getView().getProjection();
    const params = new URLSearchParams({
      wp_name: props.wp_name,
      container_type: props.container_type,
      name: props.name,
      extent: transformExtent(extent, viewProjection, "EPSG:4326").join(","),
      osm_admin_level: String(props.osm_admin_level),
      projection: mapState.getState().localCRS || "EPSG:3857",
    });
    return `/feature-editor/${encodeURIComponent(props.name)}?${params}`;
  }

  // --- Fenster und Dialog ---

  private oeffneEditor(url: string, name: string): void {
    const editorWindow = window.open(url, name, FENSTER);
    if (editorWindow) {
      registerEditorWindow(editorWindow);
      return;
    }
    // Neuer Versuch mit eigener Nutzergeste.
    this.zeigeDialog(
      "Editor-Fenster blockiert",
      element("p", "popup-text", "Bitte Pop-ups für diese Seite erlauben oder das Fenster hier öffnen."),
      this.schrittKnopf("Editor öffnen", () => this.oeffneEditor(url, name)),
    );
  }

  private schrittKnopf(text: string, ausfuehren: () => void): HTMLButtonElement {
    const knopf = element("button", "popup-schritt", text);
    knopf.type = "button";
    knopf.addEventListener("click", () => {
      this.dialog.close();
      ausfuehren();
    });
    return knopf;
  }

  /** Zeigt den modalen Dialog; Escape, „Schließen“ und ein Klick daneben schließen ihn. */
  private zeigeDialog(titel: string, ...inhalt: Node[]): void {
    const ueberschrift = element("h3", "popup-title", titel);
    ueberschrift.id = TITEL_ID;
    const schliessen = element("button", "popup-schliessen", "Schließen");
    schliessen.type = "button";
    schliessen.addEventListener("click", () => this.closePopup());

    this.dialog.replaceChildren(
      element(
        "div",
        "popup-container",
        element("div", "popup-header", ueberschrift),
        element("div", "popup-body", ...inhalt, schliessen),
      ),
    );
    if (!this.dialog.open) this.dialog.showModal();
  }

  /** Schließt den Dialog nach dem Ausblenden. */
  public closePopup(): void {
    if (!this.dialog.open) return;
    this.dialog.setAttribute("closing", "");
    setTimeout(() => {
      this.dialog.close();
      this.dialog.removeAttribute("closing");
    }, AUSBLENDEN_MS);
  }
}

export default FeaturePopupHandler;
