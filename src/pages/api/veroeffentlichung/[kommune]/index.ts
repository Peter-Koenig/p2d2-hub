// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// GET /api/veroeffentlichung/:kommune – Freigaben aller Klassen
import { ladeFreigaben } from "@p2d2/core/veroeffentlichung";
import { json } from "../../../../lib/editor/route";
import { freigabeRoute } from "../../../../lib/veroeffentlichung";

export const GET = freigabeRoute(async (_ctx, k, kommune, _klasse, r) => json(200, { freigaben: await ladeFreigaben(k, kommune, r) }));
