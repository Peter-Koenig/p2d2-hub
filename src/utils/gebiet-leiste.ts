// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Leiste über der Hauptkarte: Kommune, Hinweis und Arbeitseinheiten der
// Kommune selbst (z. B. Objekte ohne Teilgebiet)
import { schritteHier, schrittText, stufenText } from "@p2d2/core/navigation";
import type { Gebiet, Schritt, Stufe } from "@p2d2/core/navigation";
import type { WFSLayerManager } from "./wfs-layer-manager";

/**
 * Verbindet das Element `ziel` (MapCanvas.astro) mit der Ansicht der Karte.
 * `fuehreAus` öffnet eine Arbeitseinheit der Kommune.
 */
export function verbindeGebietLeiste(
  ziel: HTMLElement,
  manager: WFSLayerManager,
  fuehreAus: (gebiet: Gebiet, schritt: Schritt) => void,
): void {
  const kopf = document.createElement("div");
  const hinweis = document.createElement("p");
  hinweis.setAttribute("role", "status");
  ziel.append(kopf, hinweis);

  let gezeigt: Stufe | null = null;
  manager.beobachte(({ status, stufe, hinweis: text }) => {
    ziel.hidden = !stufe && text === "";
    ziel.setAttribute("aria-busy", String(status === "laden"));
    if (hinweis.textContent !== text) hinweis.textContent = text;
    if (stufe === gezeigt) return;

    gezeigt = stufe;
    kopf.replaceChildren();
    if (!stufe) return;
    const name = document.createElement("strong");
    name.textContent = stufenText(stufe);
    kopf.append(
      name,
      ...schritteHier(stufe).map((schritt) => {
        const knopf = document.createElement("button");
        knopf.type = "button";
        knopf.className = "popup-schritt";
        knopf.textContent = schrittText(schritt);
        knopf.addEventListener("click", () => fuehreAus(stufe.gebiet, schritt));
        return knopf;
      }),
    );
  });
}
