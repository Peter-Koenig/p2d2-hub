// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/qs/1/aufgaben?kommune=&klasse= – Einheiten, die auf die erste Prüfung warten
import { ladeAufgaben } from "@p2d2/core/qs";
import { json, route } from "../../../../lib/editor/route";
import { leseAufrufer } from "../../../../lib/editor/zugriff";

export const GET = route(async (ctx, k) => {
  const { searchParams } = ctx.url;
  const filter = { kommune: searchParams.get("kommune") || null, klasse: searchParams.get("klasse") || null };
  return json(200, { aufgaben: await ladeAufgaben(k, await leseAufrufer(ctx, "decideQs1"), filter) });
});
