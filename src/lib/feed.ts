// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Antworten des Feeds: öffentlich abrufbar, mit ETag
import { createHash } from "node:crypto";
import type { APIContext } from "astro";
import { ladeFeed } from "@p2d2/core/feed";
import type { Kontext } from "@p2d2/core/sitzungen";
import { getOrigin } from "./auth/origin-helper";

export function mitEtag(anfrage: Request, inhalt: string, typ: string): Response {
  const etag = `"${createHash("sha256").update(inhalt).digest("hex").slice(0, 32)}"`;
  const headers = { ETag: etag, "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" };
  // Zwischenspeicher dürfen das ETag als schwach (W/) weitergeben
  const bekannt = (anfrage.headers.get("if-none-match") ?? "").split(",").map((e) => e.trim().replace(/^W\//, ""));
  if (bekannt.includes(etag)) return new Response(null, { status: 304, headers });
  return new Response(inhalt, { headers: { ...headers, "Content-Type": typ } });
}

export async function feedAntwort({ request, params, url }: APIContext, k: Kontext, klasse: string | null): Promise<Response> {
  const n = url.searchParams.get("seite");
  const seite = n === null ? null : /^[1-9]\d{0,6}$/.test(n) ? Number(n) : Infinity;
  const feed = await ladeFeed(k, { kommune: params.kommune ?? "", klasse, seite, basis: getOrigin() });
  return mitEtag(request, feed, "application/atom+xml; charset=utf-8");
}
