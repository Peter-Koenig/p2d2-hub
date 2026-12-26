// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/umap/:kommune/:klasse.geojson – öffentlich, für uMap und andere Karten
import { kandidatenGeojson } from "@p2d2/core/qs";
import { route } from "../../../../lib/editor/route";

export const GET = route(async ({ params }, k) =>
  new Response(await kandidatenGeojson(k, params.kommune ?? "", params.klasse ?? ""), {
    headers: { "Content-Type": "application/geo+json", "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" },
  }),
);
