// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/sperrvermerke/:kommune/:klasse – Sperrvermerke, die jüngsten zuerst
import { ladeSperrvermerke } from "@p2d2/core/veroeffentlichung";
import { json } from "../../../../../lib/editor/route";
import { sperrRoute } from "../../../../../lib/veroeffentlichung";

export const GET = sperrRoute(async (_ctx, k, kommune, klasse) => json(200, { sperrvermerke: await ladeSperrvermerke(k, kommune, klasse) }));
