// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/qs/2/:klasse/:einheit/einwand/:id – Body: { bestaetigt }
import { entscheideEinwand } from "@p2d2/core/qs";
import { einheitRoute, json, leseJson } from "../../../../../../../lib/editor/route";
import { leseQs2Aufrufer } from "../../../../../../../lib/editor/zugriff";

export const POST = einheitRoute(async (ctx, k, klasse, einheit) => {
  const id = Number(/^\d{1,15}$/.test(ctx.params.id ?? "") ? ctx.params.id : 0);
  return json(200, await entscheideEinwand(k, leseQs2Aufrufer(ctx), klasse, einheit, id, await leseJson(ctx.request)));
});
