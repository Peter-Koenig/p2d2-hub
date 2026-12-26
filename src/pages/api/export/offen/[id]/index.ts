// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/export/offen/:id – offener Export mit seinen Objekten
import { ladeOffenenExport } from "@p2d2/core/export";
import { json } from "../../../../../lib/editor/route";
import { offeneExportRoute } from "../../../../../lib/export";

export const GET = offeneExportRoute(async (_ctx, k, _akteur, id) => json(200, await ladeOffenenExport(k, id)));
