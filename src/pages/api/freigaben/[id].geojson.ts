// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/freigaben/:id.geojson – Nutzlast eines Feed-Eintrags
import { ladeFreigabe } from "@p2d2/core/feed";
import { route } from "../../../lib/editor/route";
import { mitEtag } from "../../../lib/feed";

export const GET = route(async ({ request, params }, k) =>
  mitEtag(request, await ladeFreigabe(k, Number(/^\d{1,15}$/.test(params.id ?? "") ? params.id : 0)), "application/geo+json"),
);
