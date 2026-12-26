// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// PUT und DELETE /api/sperrvermerke/:kommune/:klasse/:feature – setzen (Body: SperrvermerkEingabe) und aufheben
import { loescheSperrvermerk, setzeSperrvermerk } from "@p2d2/core/veroeffentlichung";
import { json, leseJson } from "../../../../../lib/editor/route";
import { sperrRoute } from "../../../../../lib/veroeffentlichung";

export const PUT = sperrRoute(async (ctx, k, kommune, klasse, { akteur }) =>
  json(200, await setzeSperrvermerk(k, kommune, klasse, ctx.params.feature ?? "", akteur, await leseJson(ctx.request))),
);

export const DELETE = sperrRoute(async (ctx, k, kommune, klasse, { akteur }) => {
  await loescheSperrvermerk(k, kommune, klasse, ctx.params.feature ?? "", akteur);
  return json(200, {});
});
