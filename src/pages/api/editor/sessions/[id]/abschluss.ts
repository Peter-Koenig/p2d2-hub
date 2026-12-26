// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/editor/sessions/:id/abschluss – Version bilden und Sitzung beenden
//
// Body: { publikationsfaehig, pruefliste?, kommentar?, letzteSeq? }. Ohne
// Änderung und ohne Freigabe entsteht keine Version (versionNr: null).
import { ApiFehler, pruefeAuftrag, schliesseAb } from "@p2d2/core/sitzungen";
import { hasPermission } from "../../../../../config/roles";
import { json, leseJson, sitzungsRoute } from "../../../../../lib/editor/route";

export const POST = sitzungsRoute("closeSession", async ({ request, locals }, k, s) => {
  const auftrag = pruefeAuftrag(s, await leseJson(request));
  if (auftrag.publikationsfaehig && s.modus === "geschuetzt" && !hasPermission(locals.user.roles, "markPublishable")) {
    throw new ApiFehler(403, "KEIN_RECHT", "Für die Freigabe fehlt das Recht.");
  }
  return json(200, await schliesseAb(k, s, auftrag));
});
