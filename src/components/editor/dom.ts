// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Kleine Helfer für Elemente und Dialoge
export const hole = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

export function element<K extends keyof HTMLElementTagNameMap>(name: K, attribute: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(name);
  for (const [n, w] of Object.entries(attribute)) e.setAttribute(n, w);
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Dialog zeigen und auf den gewählten Knopf (`value`) warten; Esc ergibt "". */
export function frage(id: string): Promise<string> {
  const dialog = hole<HTMLDialogElement>(id);
  dialog.returnValue = "";
  if (!dialog.open) dialog.showModal();
  return new Promise((ok) => dialog.addEventListener("close", () => ok(dialog.returnValue), { once: true }));
}
