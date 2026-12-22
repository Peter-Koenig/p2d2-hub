// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Kleine Helfer der Prüfungen, ohne Karte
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
