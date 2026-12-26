// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Hülle der Export-Routen: Recht `exportOsm` und lesender Zugang zu OSM
import type { APIContext, APIRoute } from "astro";
import { OSM_API_URL, OVERPASS_URL } from "astro:env/server";
import type { OsmZugang } from "@p2d2/core/export";
import { ApiFehler, type Kontext } from "@p2d2/core/sitzungen";
import { route } from "./editor/route";
import { leseAufrufer } from "./editor/zugriff";

export const osmZugang: OsmZugang = { overpass: OVERPASS_URL, api: OSM_API_URL };

export function exportRoute(vorgang: (ctx: APIContext, k: Kontext, akteur: string) => Promise<Response>): APIRoute {
  return route(async (ctx, k) => {
    const { person } = await leseAufrufer(ctx, "exportOsm");
    if (!person) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
    if (!person.berechtigt) throw new ApiFehler(403, "KEIN_RECHT", "Dafür fehlt das Recht.");
    return vorgang(ctx, k, person.akteur);
  });
}

/** Route auf einem Export: Pfad mit `[id]`. */
export const offeneExportRoute = (vorgang: (ctx: APIContext, k: Kontext, akteur: string, id: number) => Promise<Response>): APIRoute =>
  exportRoute((ctx, k, akteur) => vorgang(ctx, k, akteur, Number(/^\d{1,15}$/.test(ctx.params.id ?? "") ? ctx.params.id : 0)));
