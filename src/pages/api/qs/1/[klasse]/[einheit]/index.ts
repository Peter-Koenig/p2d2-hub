// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/qs/1/:klasse/:einheit – Version in der ersten Prüfung neben dem freigegebenen Stand
import { ladeAnsicht } from "@p2d2/core/qs";
import { json, qsRoute } from "../../../../../../lib/editor/route";

export const GET = qsRoute(async (_, k, aufrufer, klasse, einheit) => json(200, await ladeAnsicht(k, aufrufer, klasse, einheit)));
