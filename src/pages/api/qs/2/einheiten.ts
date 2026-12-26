// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/qs/2/einheiten?kommune=&klasse= – Einheiten in der zweiten Prüfung
import { ladeQs2Einheiten } from "@p2d2/core/qs";
import { json, route } from "../../../../lib/editor/route";
import { leseQs2Aufrufer } from "../../../../lib/editor/zugriff";

export const GET = route(async (ctx, k) => {
  const { searchParams } = ctx.url;
  const filter = { kommune: searchParams.get("kommune") || null, klasse: searchParams.get("klasse") || null };
  return json(200, { einheiten: await ladeQs2Einheiten(k, leseQs2Aufrufer(ctx), filter) });
});
