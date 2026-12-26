// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Gemeinsames der Seiten beider Prüfungen: Rechte, Filter, Gerüstdaten
import type { APIContext } from "astro";
import { KLASSEN, findeKlasse } from "@p2d2/core/klassen";
import type { PruefDaten } from "../components/qs/ansicht";
import { hasPermission } from "../config/roles";
import { getAllKommunen } from "../utils/kommune-utils";
import { getUserSession } from "./auth/session";
import { leseQs2Aufrufer } from "./editor/zugriff";

/** Welche Listen eine Person sieht */
export function qsRechte(ctx: Pick<APIContext, "locals">): { qs1: boolean; qs2: boolean } {
  const a = leseQs2Aufrufer(ctx);
  return {
    qs1: hasPermission(getUserSession(ctx.locals).roles, "decideQs1"),
    qs2: a.darfAnkuendigen || a.darfMelden || a.entscheidetFuer.length > 0,
  };
}

/** Gültige Filter der Adresse und die Bezeichnungen der Kommunen */
export async function leseFilter({ searchParams }: URL) {
  const kommunen = (await getAllKommunen()).map((k) => ({ wpName: k.wpName.normalize("NFC"), titel: k.title }));
  return {
    kommunen,
    kommune: kommunen.find((k) => k.wpName === searchParams.get("kommune")?.normalize("NFC"))?.wpName,
    klasse: KLASSEN.find((k) => k.featureType === searchParams.get("klasse"))?.featureType,
    ort: (wpName: string) => kommunen.find((k) => k.wpName === wpName.normalize("NFC"))?.titel ?? wpName,
  };
}

/** Gerüst der Prüfansicht: 401 ohne Anmeldung, 404 bei unbekannter Klasse */
export async function ladePruefDaten({ params, locals }: Pick<APIContext, "params" | "locals">): Promise<{ status: 200 | 401 | 404; daten: PruefDaten | null }> {
  const { featureType = "", einheitId = "" } = params;
  const klasse = /^\d{1,9}$/.test(einheitId) ? findeKlasse(featureType) : undefined;
  if (!klasse) return { status: 404, daten: null };
  if (!getUserSession(locals).isAuthenticated) return { status: 401, daten: null };
  const kommunen = (await getAllKommunen()).map((k) => [k.wpName.normalize("NFC"), { titel: k.title, projektion: k.map?.projection ?? "EPSG:3857" }]);
  return { status: 200, daten: { klasse, einheitId: Number(einheitId), kommunen: Object.fromEntries(kommunen) } };
}
