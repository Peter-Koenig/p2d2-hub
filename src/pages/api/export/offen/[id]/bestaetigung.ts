// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/export/offen/:id/bestaetigung – Body: ExportBestaetigung; löscht Übernommenes aus p2d2
import { bestaetigeExport } from "@p2d2/core/export";
import { json, leseJson } from "../../../../../lib/editor/route";
import { offeneExportRoute, osmZugang } from "../../../../../lib/export";

/** Ein Changeset fasst 10.000 Elemente, je Objekt rund 130 Bytes */
const MAX_BYTES = 2 * 1024 * 1024;

export const POST = offeneExportRoute(async (ctx, k, akteur, id) => json(200, await bestaetigeExport(k, osmZugang, akteur, id, await leseJson(ctx.request, MAX_BYTES))));
