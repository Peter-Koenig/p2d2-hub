// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Kleine Helfer der Prüfungen und des Exports, ohne Karte
import { SitzungsFehler } from "@p2d2/core/editor";
import { element } from "../editor/dom";

export const absatz = (text: string, klasse = "") => element("p", klasse ? { class: klasse } : {}, text);

export function knopf(text: string, beiKlick: () => void, attribute: Record<string, string> = {}): HTMLButtonElement {
  const k = element("button", { type: "button", ...attribute }, text);
  k.addEventListener("click", beiKlick);
  return k;
}

export function fehlertext(e: unknown): string {
  if (!(e instanceof SitzungsFehler)) return e instanceof Error ? e.message : String(e);
  if (e.code === "NICHT_ANGEMELDET") return "Ihre Anmeldung ist abgelaufen. Bitte melden Sie sich in einem neuen Tab an und versuchen Sie es erneut.";
  return e.message;
}

/** Sperrt die Knöpfe, solange der Vorgang läuft, und gibt den Fokus zurück. */
export async function sperre<T>(knoepfe: Iterable<HTMLButtonElement>, vorgang: () => Promise<T>): Promise<T> {
  const frei = [...knoepfe].filter((k) => !k.disabled);
  const fokus = document.activeElement as HTMLElement | null;
  for (const k of frei) k.disabled = true;
  try {
    return await vorgang();
  } finally {
    for (const k of frei) k.disabled = false;
    if (document.activeElement === document.body) fokus?.focus();
  }
}

export async function kopiere(knopf: HTMLButtonElement, feld: HTMLInputElement | HTMLTextAreaElement): Promise<void> {
  const text = knopf.textContent;
  try {
    await navigator.clipboard.writeText(feld.value);
    knopf.textContent = "Kopiert";
    setTimeout(() => (knopf.textContent = text), 2000);
  } catch {
    // Ohne Zugriff auf die Zwischenablage: Text markieren
    feld.select();
  }
}

/** Knöpfe mit `data-kopieren`: kopieren das Feld daneben. */
export function verbindeKopieren(): void {
  for (const k of document.querySelectorAll<HTMLButtonElement>("[data-kopieren]")) k.addEventListener("click", () => void kopiere(k, k.parentElement!.querySelector("input")!));
}

/** Zeichnet lange Listen abschnittsweise; mehr kommt auf Knopfdruck. */
export function stueckweise<T>(liste: HTMLElement, eintraege: readonly T[], zeile: (t: T) => HTMLElement, schritt = 50): void {
  let n = 0;
  const ende = element("li");
  const zeige = (): HTMLElement[] => {
    const neu = eintraege.slice(n, n + schritt).map(zeile);
    n += neu.length;
    const rest = eintraege.length - n;
    ende.before(...neu);
    ende.hidden = rest === 0;
    mehr.textContent = `${zahl(Math.min(rest, schritt))} weitere anzeigen (noch ${zahl(rest)})`;
    return neu;
  };
  const mehr = knopf("", () => {
    const [erste] = zeige();
    erste.tabIndex = -1;
    erste.focus();
  }, { class: "ed-link" });
  ende.append(mehr);
  liste.replaceChildren(ende);
  zeige();
}

export const zahl = (x: number, stellen = 0) => x.toLocaleString("de-DE", { maximumFractionDigits: stellen });
