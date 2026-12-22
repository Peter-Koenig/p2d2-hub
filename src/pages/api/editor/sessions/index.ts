// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// POST /api/editor/sessions – Sitzung für eine Arbeitseinheit öffnen
//
// Body: { klasse, einheit, modus: "offen" | "geschuetzt", basisVersion?, altcha? }
// Offener Modus: Freigabe der Kommune, ALTCHA-Lösung, Inhaberschaft über ein
// Token im Cookie.
// Geschützter Modus: Anmeldung, Rolle und Mitgliedschaft in der Kommune.
import {
  ApiFehler,
  akteurAnonym,
  ladeEinheit,
  mitglieder,
  oeffneSitzung,
  pruefeVerwaltung,
  sha256Hex,
} from "@p2d2/core/sitzungen";
import { modusSchema } from "@p2d2/core/klassen";
import { json, leseJson, route, sitzungAlsJson } from "../../../../lib/editor/route";
import { leseAufrufer, pruefeAltcha, setzeToken } from "../../../../lib/editor/zugriff";

const istKennzahl = (wert: unknown, min: number): wert is number => Number.isInteger(wert) && (wert as number) >= min && (wert as number) < 2 ** 31;

export const POST = route(async (ctx, k) => {
  const body = ((await leseJson(ctx.request)) ?? {}) as Record<string, unknown>;
  const modus = modusSchema.safeParse(body.modus);
  const basisVersion = body.basisVersion ?? null;
  if (typeof body.klasse !== "string" || !istKennzahl(body.einheit, 1) || !modus.success || !(basisVersion === null || istKennzahl(basisVersion, 0))) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "klasse, einheit und modus (offen oder geschuetzt) sind erforderlich.");
  }

  const { klasse, wpName } = await ladeEinheit(k, body.klasse, body.einheit, modus.data);
  const aufrufer = await leseAufrufer(ctx, "openSession");
  let akteur: string;
  let inhaberHash: string;
  if (modus.data === "geschuetzt") {
    akteur = pruefeVerwaltung(aufrufer, wpName);
    inhaberHash = await sha256Hex(akteur);
  } else {
    await pruefeAltcha(body.altcha);
    inhaberHash = await setzeToken(ctx);
    akteur = akteurAnonym(inhaberHash);
  }

  const s = await oeffneSitzung(
    k,
    { featureType: klasse.featureType, einheitId: body.einheit, modus: modus.data, basisVersion, akteur, inhaberHash },
    { ...aufrufer, tokenHash: modus.data === "offen" ? inhaberHash : aufrufer.tokenHash },
  );
  return json(201, { ...sitzungAlsJson(s), mitglieder: await mitglieder(k, s) });
});
