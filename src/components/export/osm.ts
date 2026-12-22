// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Verweis auf ein Objekt in OpenStreetMap
import { element } from "../editor/dom";

export const osmLink = (typ: string, id: string | number) =>
  element("a", { href: `https://www.openstreetmap.org/${typ}/${id}`, target: "_blank", rel: "noopener noreferrer", class: "ed-link" }, `${typ}/${id}`);
