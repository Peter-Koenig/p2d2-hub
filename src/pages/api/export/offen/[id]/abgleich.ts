// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/export/offen/:id/abgleich?changeset= – Objekte im hochgeladenen Changeset suchen
import { gleicheAb } from "@p2d2/core/export";
import { json } from "../../../../../lib/editor/route";
import { offeneExportRoute, osmZugang } from "../../../../../lib/export";

export const GET = offeneExportRoute(async (ctx, k, _akteur, id) => json(200, await gleicheAb(k, osmZugang, id, ctx.url.searchParams.get("changeset"))));
