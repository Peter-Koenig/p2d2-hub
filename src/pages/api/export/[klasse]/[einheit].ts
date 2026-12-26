// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/export/:klasse/:einheit – JOSM-Datei erzeugen, Body: { versionNr }
import { erzeugeExport } from "@p2d2/core/export";
import { json, leseJson } from "../../../../lib/editor/route";
import { exportRoute, osmZugang } from "../../../../lib/export";

export const POST = exportRoute(async (ctx, k, akteur) => {
  const einheit = Number(/^\d{1,9}$/.test(ctx.params.einheit ?? "") ? ctx.params.einheit : 0);
  return json(201, await erzeugeExport(k, osmZugang, akteur, ctx.params.klasse ?? "", einheit, await leseJson(ctx.request)));
});
