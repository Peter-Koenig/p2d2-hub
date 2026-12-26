// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Gemeinsame Hülle der Sitzungs-Routen: Kontext, JSON, Fehlerantworten
import type { APIContext, APIRoute } from "astro";
import { ApiFehler, WARTEZEIT_S, fehlerAusDb, ladeSitzung, pruefeInhaber, type Aufrufer, type Kontext, type Sitzung } from "@p2d2/core/sitzungen";
import { leseAufrufer } from "./zugriff";
import { leseKontext } from "./umgebung";

export function json(status: number, body: unknown, kopf: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...kopf },
  });
}

/** Technische Ursache nur ins Server-Log, ohne Abfrage und Parameter. */
export function protokolliere(stelle: string, e: ApiFehler): void {
  const u = e.cause as { code?: string; message?: string } | string | undefined;
  const ursache = typeof u === "string" ? u : [u?.code, u?.message].filter(Boolean).join(" ");
  console.error(`[sitzungen] ${stelle}: ${e.code}${ursache ? ` (${ursache})` : ""}`);
}

/**
 * Schreibende Aufrufe brauchen auch ohne Body einen JSON-Content-Type: Im
 * Produktions-Build weist die Herkunftsprüfung von Astro sie sonst mit 403 ab,
 * im Dev-Server nicht. Hinter dem Ingress hilft auch der Origin-Kopf nicht.
 */
function pruefeInhaltstyp({ method, headers }: Request): void {
  if (method === "GET" || /^application\/(geo\+)?json\b/i.test(headers.get("content-type") ?? "")) return;
  throw new ApiFehler(415, "ANFRAGE_UNGUELTIG", "Content-Type application/json erwartet.");
}

export function route(vorgang: (ctx: APIContext, k: Kontext) => Promise<Response>): APIRoute {
  return async (ctx) => {
    try {
      pruefeInhaltstyp(ctx.request);
      return await vorgang(ctx, leseKontext());
    } catch (e) {
      const fehler = fehlerAusDb(e);
      if (fehler.status >= 500) protokolliere(`${ctx.request.method} ${ctx.routePattern}`, fehler);
      return json(
        fehler.status,
        { error: fehler.code, message: fehler.message, ...fehler.details },
        fehler.status === 503 ? { "Retry-After": String(WARTEZEIT_S) } : {},
      );
    }
  };
}

/** Route auf einer Sitzung; nur für deren Inhaberin oder Inhaber. */
export function sitzungsRoute(recht: string, vorgang: (ctx: APIContext, k: Kontext, s: Sitzung) => Promise<Response>): APIRoute {
  return route(async (ctx, k) => {
    const id = Number(/^\d{1,15}$/.test(ctx.params.id ?? "") ? ctx.params.id : NaN);
    if (!id) throw new ApiFehler(404, "SITZUNG_UNBEKANNT", "Diese Sitzung gibt es nicht.");
    const s = await ladeSitzung(k, id);
    pruefeInhaber(s, await leseAufrufer(ctx, recht));
    return vorgang(ctx, k, s);
  });
}

/** Route auf einer Arbeitseinheit: Pfad mit `[klasse]/[einheit]`. */
export function einheitRoute(vorgang: (ctx: APIContext, k: Kontext, klasse: string, einheitId: number) => Promise<Response>): APIRoute {
  return route(async (ctx, k) => {
    const einheitId = Number(/^\d{1,9}$/.test(ctx.params.einheit ?? "") ? ctx.params.einheit : NaN);
    if (!einheitId) throw new ApiFehler(404, "EINHEIT_UNBEKANNT", "Diese Arbeitseinheit gibt es nicht.");
    return vorgang(ctx, k, ctx.params.klasse ?? "", einheitId);
  });
}

/** Route der ersten Prüfung auf einer Arbeitseinheit. */
export const qsRoute = (vorgang: (ctx: APIContext, k: Kontext, aufrufer: Aufrufer, klasse: string, einheitId: number) => Promise<Response>): APIRoute =>
  einheitRoute(async (ctx, k, klasse, einheitId) => vorgang(ctx, k, await leseAufrufer(ctx, "decideQs1"), klasse, einheitId));

export function sitzungAlsJson(s: Sitzung) {
  return {
    sessionId: s.id,
    klasse: s.klasse.featureType,
    einheit: s.einheitId,
    modus: s.modus,
    zustand: s.zustand,
    basisVersion: s.basisVersion,
    letzteSeq: s.letzteSeq,
    ablauf: s.ablauf,
  };
}

/** Liest einen JSON-Body bis zur angegebenen Größe. */
export async function leseJson(request: Request, maxBytes = 64 * 1024): Promise<unknown> {
  const teile: Uint8Array[] = [];
  let groesse = 0;
  for await (const teil of (request.body ?? []) as AsyncIterable<Uint8Array>) {
    groesse += teil.byteLength;
    if (groesse > maxBytes) throw new ApiFehler(413, "ZU_GROSS", "Die Anfrage ist zu groß.");
    teile.push(teil);
  }
  try {
    return JSON.parse(Buffer.concat(teile).toString("utf8"));
  } catch {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "Der Body ist kein gültiges JSON.");
  }
}
