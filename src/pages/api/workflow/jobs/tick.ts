// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/workflow/jobs/tick – regelmäßiger Lauf, jede Minute von außen
// ausgelöst. Anmeldung mit `Authorization: Bearer <P2D2_JOB_TOKEN>`; auch ohne
// Body ist `Content-Type: application/json` nötig. Danach gleicht der Lauf die
// Ebenen der uMap ab, wenn P2D2_UMAP_LINK gesetzt ist.
import { createHash, timingSafeEqual } from "node:crypto";
import { P2D2_JOB_TOKEN, P2D2_UMAP_LINK } from "astro:env/server";
import { ApiFehler, fehlerAusDb, jobLauf, type Kontext } from "@p2d2/core/sitzungen";
import { gleicheUmapAb, istUmapLink, type UmapErgebnis } from "@p2d2/core/umap";
import { getOrigin } from "../../../../lib/auth/origin-helper";
import { json, protokolliere, route } from "../../../../lib/editor/route";

const hash = (text: string) => createHash("sha256").update(text).digest();

export const POST = route(async ({ request }, k) => {
  if (!P2D2_JOB_TOKEN) {
    throw new ApiFehler(503, "NICHT_EINGERICHTET", "Der Job ist hier nicht eingerichtet.", {}, "P2D2_JOB_TOKEN fehlt");
  }
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  if (!timingSafeEqual(hash(token), hash(P2D2_JOB_TOKEN))) {
    throw new ApiFehler(401, "NICHT_ANGEMELDET", "Token fehlt oder ist falsch.");
  }
  const ergebnis = await jobLauf(k, (sitzung, e) => protokolliere(`Job, Sitzung ${sitzung}`, e));
  return json(200, { ...ergebnis, umap: await umap(k) });
});

/** Eine Störung der uMap steht im Log, der Lauf selbst gilt trotzdem als gelungen. */
async function umap(k: Kontext): Promise<UmapErgebnis | null> {
  if (!istUmapLink(P2D2_UMAP_LINK)) return null;
  try {
    const ergebnis = await gleicheUmapAb(k, { link: P2D2_UMAP_LINK, kennung: `p2d2 (+${getOrigin()})` });
    for (const f of ergebnis.fehler) console.error(`[umap] ${f}`);
    return ergebnis;
  } catch (e) {
    protokolliere("uMap", fehlerAusDb(e));
    return null;
  }
}
