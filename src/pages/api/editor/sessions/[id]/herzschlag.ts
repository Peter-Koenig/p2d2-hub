// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/editor/sessions/:id/herzschlag – Sitzung offen halten
import { lebenszeichen } from "@p2d2/core/sitzungen";
import { json, sitzungAlsJson, sitzungsRoute } from "../../../../../lib/editor/route";

export const POST = sitzungsRoute("openSession", async (_ctx, k, s) => json(200, sitzungAlsJson(await lebenszeichen(k, s))));
