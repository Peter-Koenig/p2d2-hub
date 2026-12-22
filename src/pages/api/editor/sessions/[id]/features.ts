// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/editor/sessions/:id/features – alle Features der Sitzung als GeoJSON:
// Entwurf, sonst Basisversion. Volle Genauigkeit, anders als über WFS; und die
// Basisversion kann ungeprüft und damit nicht öffentlich sein.
import { pruefeOffen, standAlsGeojson } from "@p2d2/core/sitzungen";
import { json, sitzungsRoute } from "../../../../../lib/editor/route";

export const GET = sitzungsRoute("openSession", async (_ctx, k, s) => {
  pruefeOffen(s);
  return json(200, await standAlsGeojson(k, s, false));
});
