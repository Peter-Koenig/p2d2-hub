// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Wege zwischen Portal-Leiste, Listen und eigenen Fenstern
import { editorFenster } from "@p2d2/core/navigation";

/** Merkmale der Fenster für Editor und Prüfansicht, wie im Portal (p2d2-editor-config.json). */
export const FENSTER = "width=1200,height=800,resizable=yes,scrollbars=yes,location=yes";

const OBJEKT = /^\/(?:editor\/[^/]+|qs\/([12]))\/([^/]+)\/(\d+)$/;

/** Fenstername zu einer Seite mit eigener Karte (Editor, Prüfansicht), sonst `null`. */
export function objektFenster(pfad: string): string | null {
  const treffer = OBJEKT.exec(pfad);
  if (!treffer) return null;
  const [, stufe, klasse, id] = treffer;
  const name = editorFenster({ featureType: decodeURIComponent(klasse), einheitId: Number(id) });
  return stufe ? `qs${stufe}-${name}` : name;
}

/**
 * Leiste des Portals: Seiten mit eigener Karte öffnen in einem Fenster, danach ist die Liste wieder aktuell.
 * Links auf eine Kategorie zeigt die Karte des Portals (Add-on p2d2Bereich) statt der Startseite.
 */
export function verbindeLeiste(): void {
  let eingaben = false;
  document.addEventListener("input", () => (eingaben = true));
  document.addEventListener("click", (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const link = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
    if (!link || link.origin !== location.origin) return;
    const { kommune, kategorie } = link.dataset;
    if (kommune && kategorie) {
      e.preventDefault();
      window.parent.postMessage({ typ: "p2d2-auswahl", kommuneSlug: kommune, kategorieSlug: kategorie }, location.origin);
      return;
    }
    // Ein Feed ist keine Seite: Die Liste soll in der Leiste stehen bleiben
    if (link.pathname.startsWith("/feeds/")) link.target = "_blank";
    const name = objektFenster(link.pathname);
    if (!name) return;
    // Über das Portal geöffnet, damit das Portal und nicht dieser Rahmen als Herkunft gilt
    const fenster = window.parent.open(link.href, name, FENSTER);
    if (!fenster) {
      // Pop-ups gesperrt: Ein neuer Tab ist trotzdem erlaubt
      link.target = "_blank";
      link.rel = "opener";
      return;
    }
    e.preventDefault();
    fenster.focus();
    const uhr = setInterval(() => {
      if (!fenster.closed) return;
      clearInterval(uhr);
      if (!eingaben) location.reload();
    }, 500);
  });
}

/** Schließt das eigene Fenster; einen Tab, den kein Skript geöffnet hat, führt es zu `ersatz`. */
export function verlasse(ersatz: string): void {
  window.close();
  // Manche Browser schließen nur Fenster, die ein Skript geöffnet hat
  setTimeout(() => location.assign(ersatz), 300);
}

/** Eigenes Fenster: Der Rückweg schließt es, dahinter wartet die Karte oder die Liste. */
export function verbindeFenster(): void {
  for (const link of document.querySelectorAll<HTMLAnchorElement>("a[data-zurueck]")) {
    link.textContent = "Fenster schließen";
    link.addEventListener("click", (e) => {
      e.preventDefault();
      verlasse(link.href);
    });
  }
  document.querySelector("a.ed-marke")?.removeAttribute("href");
}
