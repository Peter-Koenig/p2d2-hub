// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Hülle der Routen für Freigaben und Sperrvermerke
import type { APIContext, APIRoute } from "astro";
import { ApiFehler, type Kontext } from "@p2d2/core/sitzungen";
import { route } from "./editor/route";
import { leseVeroeffentlichung } from "./editor/zugriff";

type Vorgang = (ctx: APIContext, k: Kontext, kommune: string, klasse: string, r: ReturnType<typeof leseVeroeffentlichung>) => Promise<Response>;

const huelle = (darf: (r: ReturnType<typeof leseVeroeffentlichung>) => boolean, vorgang: Vorgang): APIRoute =>
  route(async (ctx, k) => {
    const kommune = ctx.params.kommune ?? "";
    const r = leseVeroeffentlichung(ctx, kommune);
    if (!darf(r)) throw new ApiFehler(403, "KEIN_RECHT", "Dafür fehlt das Recht.");
    return vorgang(ctx, k, kommune, ctx.params.klasse ?? "", r);
  });

export const freigabeRoute = (vorgang: Vorgang) => huelle((r) => r.darfKommune || r.darfOsm, vorgang);
export const sperrRoute = (vorgang: Vorgang) => huelle((r) => r.darfSperren, vorgang);
