// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/qs/2/:klasse/:einheit/einwand – Body: { versionNr, feature, beschreibung }
import { meldeEinwand } from "@p2d2/core/qs";
import { einheitRoute, json, leseJson } from "../../../../../../../lib/editor/route";
import { leseQs2Aufrufer } from "../../../../../../../lib/editor/zugriff";

export const POST = einheitRoute(async (ctx, k, klasse, einheit) =>
  json(201, await meldeEinwand(k, leseQs2Aufrufer(ctx), klasse, einheit, await leseJson(ctx.request))),
);
