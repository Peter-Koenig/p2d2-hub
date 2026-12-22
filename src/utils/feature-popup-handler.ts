// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Klick auf die Hauptkarte: Gebiete, Auswahldialog, Editor-Fenster
//
// Ein Klick auf ein Gebiet führt zur nächsten Ebene oder in den Editor; bei
// mehreren Möglichkeiten fragt ein Dialog (Logik in @p2d2/core/navigation).
// Container aus `geo-containers` (Themen ohne Gebiete) zeigen nur ihre Angaben.
// Inhalte des Dialogs entstehen nur über textContent.

import type { Map as OLMap, MapBrowserEvent } from "ol";
import type { FeatureLike } from "ol/Feature";
import {
  editorAdresse,
  editorFenster,
  klickfolge,
  schrittText,
} from "@p2d2/core/navigation";
import type { Gebiet, Klickfolge, Schritt } from "@p2d2/core/navigation";
import { registerEditorWindow } from "./cross-window-events";
import { FENSTER } from "./fenster";
import { gebietVon } from "./wfs-layer-manager";
import type { WFSLayerManager } from "./wfs-layer-manager";

/** Eigenschaften eines Containers aus geo-containers. */
interface ContainerEigenschaften {
  name: string;
  container_type: string;
  wp_name: string;
  osm_admin_level: number;
}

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
        this.klickAufContainer(feature);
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
    if (this.manager.getAnsicht().pfad) {
      return this.manager.gebietBei(event.coordinate, event.pixel);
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
    // Zuerst das Fenster: Nur als direkte Folge des Klicks lässt der Browser es zu
    this.oeffneEditor(editorAdresse(gebiet.thema, schritt), editorFenster(schritt));
    this.manager.zoomeAuf(gebiet);
  }

  private zeigeAuswahl({ gebiet, schritte, text }: Klickfolge): void {
    this.zeigeDialog(
      gebiet.bezeichnung,
      element("p", "popup-text", text),
      ...schritte.map((schritt) =>
        this.schrittKnopf(schrittText(schritt), () => this.fuehreAus(gebiet, schritt)),
      ),
    );
  }

  // --- Container ohne Gebiete ---

  private klickAufContainer(feature: FeatureLike): void {
    this.showInfoPopup(feature.getProperties() as ContainerEigenschaften);
    const extent = feature.getGeometry()?.getExtent();
    if (extent) this.map.getView().fit(extent, { padding: [30, 30, 30, 30], duration: 300, maxZoom: 18 });
  }

  private showInfoPopup(props: ContainerEigenschaften): void {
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
