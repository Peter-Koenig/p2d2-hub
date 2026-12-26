// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/qs/2/:klasse/:einheit – Version in der zweiten Prüfung neben dem freigegebenen Stand
import { ladeQs2Ansicht } from "@p2d2/core/qs";
import { einheitRoute, json } from "../../../../../../lib/editor/route";
import { leseQs2Aufrufer } from "../../../../../../lib/editor/zugriff";

export const GET = einheitRoute(async (ctx, k, klasse, einheit) => json(200, await ladeQs2Ansicht(k, leseQs2Aufrufer(ctx), klasse, einheit)));
