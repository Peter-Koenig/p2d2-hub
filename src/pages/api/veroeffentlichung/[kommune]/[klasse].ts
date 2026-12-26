// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// PUT /api/veroeffentlichung/:kommune/:klasse – Freigabe der Kommune oder Zustimmung der OSM-Gruppe, Body: FreigabeAenderung
import { aendereFreigabe } from "@p2d2/core/veroeffentlichung";
import { json, leseJson } from "../../../../lib/editor/route";
import { freigabeRoute } from "../../../../lib/veroeffentlichung";

export const PUT = freigabeRoute(async (ctx, k, kommune, klasse, r) => json(200, await aendereFreigabe(k, kommune, klasse, r, await leseJson(ctx.request))));
