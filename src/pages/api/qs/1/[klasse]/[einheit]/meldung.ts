// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/qs/1/:klasse/:einheit/meldung – Spam melden, Body: { versionNr, grund? }
import { meldeSpam } from "@p2d2/core/qs";
import { json, leseJson, qsRoute } from "../../../../../../lib/editor/route";

export const POST = qsRoute(async ({ request }, k, aufrufer, klasse, einheit) =>
  json(200, await meldeSpam(k, aufrufer, klasse, einheit, await leseJson(request))),
);
