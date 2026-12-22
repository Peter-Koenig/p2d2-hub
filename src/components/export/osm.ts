// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Verweis auf ein Objekt in OpenStreetMap, Changeset-Tags zum Kopieren
import { element } from "../editor/dom";
import { knopf, kopiere } from "../qs/helfer";

export const osmLink = (typ: string, id: string | number) =>
  element("a", { href: `https://www.openstreetmap.org/${typ}/${id}`, target: "_blank", rel: "noopener noreferrer", class: "ed-link" }, `${typ}/${id}`);

export function tagFeld(tags: Record<string, string>): HTMLElement[] {
  const text = element("textarea", { readonly: "", rows: String(Object.keys(tags).length), wrap: "off", "aria-label": "Tags für das Changeset" });
  text.value = Object.entries(tags).map(([k, w]) => `${k}=${w}`).join("\n");
  const feld = element("div", { class: "ed-feld" });
  feld.append(text);
  const kopieren = knopf("Tags kopieren", () => void kopiere(kopieren, text));
  const reihe = element("div", { class: "ed-knoepfe" });
  reihe.append(kopieren);
  return [element("h3", {}, "Tags für das Changeset"), feld, reihe];
}
