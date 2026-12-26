// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/export/offen/:id/verwerfen – nichts wurde hochgeladen, die Einheit ist wieder frei
import { verwirfExport } from "@p2d2/core/export";
import { json } from "../../../../../lib/editor/route";
import { offeneExportRoute } from "../../../../../lib/export";

export const POST = offeneExportRoute(async (_ctx, k, akteur, id) => {
  await verwirfExport(k, akteur, id);
  return json(200, {});
});
