// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/export/einheiten?kommune=&klasse= – Einheiten in exportbereit und offene Exporte
import { ladeExportEinheiten } from "@p2d2/core/export";
import { json } from "../../../lib/editor/route";
import { exportRoute } from "../../../lib/export";

export const GET = exportRoute(async ({ url: { searchParams } }, k) =>
  json(200, { einheiten: await ladeExportEinheiten(k, { kommune: searchParams.get("kommune") || null, klasse: searchParams.get("klasse") || null }) }),
);
