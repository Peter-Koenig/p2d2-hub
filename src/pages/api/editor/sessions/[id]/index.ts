// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET    /api/editor/sessions/:id – Zustand der Sitzung
// DELETE /api/editor/sessions/:id – Abbruch ohne Version; vorhandene Entwürfe
//                                   nur mit ?verwerfen=true, sonst 409
import { brichAb, pruefeOffen } from "@p2d2/core/sitzungen";
import { json, sitzungAlsJson, sitzungsRoute } from "../../../../../lib/editor/route";

export const GET = sitzungsRoute("openSession", async (_ctx, _k, s) => json(200, sitzungAlsJson(s)));

export const DELETE = sitzungsRoute("closeSession", async ({ url }, k, s) => {
  pruefeOffen(s);
  await brichAb(k, s, url.searchParams.get("verwerfen") === "true");
  return new Response(null, { status: 204 });
});
