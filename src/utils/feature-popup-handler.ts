// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Klick auf die Hauptkarte: Gebiete, Auswahldialog, Editor-Fenster
//
// Ein Klick auf ein Gebiet zoomt darauf und öffnet das Editor-Fenster, dort wird
// bei Bedarf das Teilgebiet gewählt. Bei mehreren Möglichkeiten fragt ein Dialog
// (Logik in @p2d2/core/navigation).
// Inhalte des Dialogs entstehen nur über textContent.

import type { Map as OLMap, MapBrowserEvent } from "ol";
import { klickfolge, schrittText, schrittZiel } from "@p2d2/core/navigation";
import type { Gebiet, Klickfolge, Schritt } from "@p2d2/core/navigation";
import { registerEditorWindow } from "./cross-window-events";
import { FENSTER } from "./fenster";
import { gebietVon } from "./wfs-layer-manager";
import type { WFSLayerManager } from "./wfs-layer-manager";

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
      const gebiet = this.treffer(event);
      if (gebiet) this.klickAufGebiet(gebiet);
    });
    this.map.on("pointermove", (event) => {
      if (!event.dragging) {
        const gebiet = this.treffer(event);
        const viewport = this.map.getViewport();
        viewport.style.cursor = gebiet ? "pointer" : "";
        // Name auch dort, wo für die Beschriftung kein Platz ist
        viewport.title = gebiet?.bezeichnung ?? "";
      }
    });
  }

  private treffer(event: MapBrowserEvent): Gebiet | null {
    const feature = this.manager.gebietBei(event.coordinate, event.pixel);
    return feature && gebietVon(feature);
  }

  private klickAufGebiet(gebiet: Gebiet): void {
    const { stufe } = this.manager.getAnsicht();
    const folge = stufe && klickfolge(stufe, gebiet);
    if (folge?.direkt) {
      this.fuehreAus(gebiet, folge.direkt);
    } else if (folge) {
      this.zeigeAuswahl(folge);
    }
  }

  /** Öffnet den Editor zu einem Schritt und zoomt auf das Gebiet. */
  public fuehreAus(gebiet: Gebiet, schritt: Schritt): void {
    const { url, fenster } = schrittZiel(gebiet, schritt);
    // Zuerst das Fenster: Nur als direkte Folge des Klicks lässt der Browser es zu
    this.oeffneEditor(url, fenster);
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
