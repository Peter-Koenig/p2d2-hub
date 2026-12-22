// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/export/offen/:id/bestaetigung – Body: ExportBestaetigung; löscht Übernommenes aus p2d2
import { bestaetigeExport } from "@p2d2/core/export";
import { json, leseJson } from "../../../../../lib/editor/route";
import { offeneExportRoute } from "../../../../../lib/export";

export const POST = offeneExportRoute(async (ctx, k, akteur, id) => json(200, await bestaetigeExport(k, akteur, id, await leseJson(ctx.request))));
