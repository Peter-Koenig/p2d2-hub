// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/qs/2/ankuendigung – Ankündigung erfassen und Frist starten, Body: Qs2Ankuendigung
import { kuendigeAn } from "@p2d2/core/qs";
import { json, leseJson, route } from "../../../../lib/editor/route";
import { leseQs2Aufrufer } from "../../../../lib/editor/zugriff";

export const POST = route(async (ctx, k) => json(200, await kuendigeAn(k, leseQs2Aufrufer(ctx), await leseJson(ctx.request))));
