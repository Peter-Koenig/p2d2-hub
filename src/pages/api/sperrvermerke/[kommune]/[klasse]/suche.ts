// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/sperrvermerke/:kommune/:klasse/suche?text= – Objekte finden, höchstens 50
import { sucheObjekte } from "@p2d2/core/veroeffentlichung";
import { json } from "../../../../../lib/editor/route";
import { sperrRoute } from "../../../../../lib/veroeffentlichung";

export const GET = sperrRoute(async ({ url }, k, kommune, klasse) => json(200, { objekte: await sucheObjekte(k, kommune, klasse, url.searchParams.get("text")) }));
