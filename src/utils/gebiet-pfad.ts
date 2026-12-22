// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Krümelpfad der Gebiete über der Hauptkarte
//
// Zeigt den Weg von der Kommune zum angezeigten Gebiet, Arbeitseinheiten, die
// das Gebiet selbst hat (z. B. eine Restfläche), und einen Hinweis zum Stand.
import { aktuelleStufe, schritteHier, schrittText, stufenText } from "@p2d2/core/navigation";
import type { Gebiet, Navigationspfad, Schritt } from "@p2d2/core/navigation";
import type { WFSLayerManager } from "./wfs-layer-manager";

function knopf(text: string, className: string, klick: () => void): HTMLButtonElement {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = text;
  node.addEventListener("click", klick);
  return node;
}

/**
 * Verbindet das Element `ziel` (MapCanvas.astro) mit der Ansicht der Karte.
 * `fuehreAus` öffnet eine Arbeitseinheit des angezeigten Gebiets.
 */
export function verbindeGebietPfad(
  ziel: HTMLElement,
  manager: WFSLayerManager,
  fuehreAus: (gebiet: Gebiet, schritt: Schritt) => void,
): void {
  const nav = document.createElement("nav");
  nav.setAttribute("aria-label", "Gebiete");
  const hinweis = document.createElement("p");
  hinweis.setAttribute("role", "status");
  ziel.append(nav, hinweis);

  const stufen = (pfad: Navigationspfad): HTMLElement => {
    const liste = document.createElement("ol");
    pfad.forEach((stufe, index) => {
      const eintrag = document.createElement("li");
      if (index < pfad.length - 1) {
        eintrag.append(knopf(stufenText(stufe), "", () => void manager.zurueck(index)));
      } else {
        const text = document.createElement("span");
        text.setAttribute("aria-current", "location");
        // Ziel des Fokus, wenn der gewählte Knopf mit der Ebene verschwindet
        text.tabIndex = -1;
        text.textContent = stufenText(stufe);
        eintrag.append(text);
      }
      liste.append(eintrag);
    });
    return liste;
  };

  let gezeigt: Navigationspfad | null = null;
  manager.beobachte(({ status, pfad, hinweis: text }) => {
    ziel.hidden = !pfad && text === "";
    ziel.setAttribute("aria-busy", String(status === "laden"));
    if (hinweis.textContent !== text) hinweis.textContent = text;
    if (pfad === gezeigt) return;

    const hatteFokus = nav.contains(document.activeElement);
    gezeigt = pfad;
    nav.replaceChildren();
    if (!pfad) return;
    const { gebiet } = aktuelleStufe(pfad);
    nav.append(
      stufen(pfad),
      ...schritteHier(pfad).map((schritt) =>
        knopf(schrittText(schritt), "popup-schritt", () => fuehreAus(gebiet, schritt)),
      ),
    );
    if (hatteFokus) nav.querySelector<HTMLElement>("[aria-current]")?.focus();
  });
}
