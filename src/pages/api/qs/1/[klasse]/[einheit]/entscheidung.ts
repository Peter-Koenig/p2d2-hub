// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/qs/1/:klasse/:einheit/entscheidung – Body: QsEntscheidung
import { entscheide } from "@p2d2/core/qs";
import { json, leseJson, qsRoute } from "../../../../../../lib/editor/route";

export const POST = qsRoute(async ({ request }, k, aufrufer, klasse, einheit) =>
  json(200, await entscheide(k, aufrufer, klasse, einheit, await leseJson(request, 512 * 1024))),
);
