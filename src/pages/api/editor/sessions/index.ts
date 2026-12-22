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
  gibAbgelaufeneFrei,
  ladeEinheit,
  mitglieder,
  oeffneSitzung,
  pruefeVerwaltung,
  sha256Hex,
} from "@p2d2/core/sitzungen";
import { modusSchema } from "@p2d2/core/klassen";
import { json, leseJson, protokolliere, route, sitzungAlsJson } from "../../../../lib/editor/route";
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

  const einheitId = body.einheit;
  const oeffne = () =>
    oeffneSitzung(
      k,
      { featureType: klasse.featureType, einheitId, modus: modus.data, basisVersion, akteur, inhaberHash },
      { ...aufrufer, tokenHash: modus.data === "offen" ? inhaberHash : aufrufer.tokenHash },
    );
  const s = await oeffne().catch(async (e) => {
    const belegt = e instanceof ApiFehler && e.code === "EINHEIT_BELEGT";
    // Die eigene Sitzung wird auch nach dem Ablauf fortgesetzt, eine fremde geschlossen
    if (!belegt || e.details.eigeneSitzung) throw e;
    const frei = await gibAbgelaufeneFrei(k, klasse.featureType, einheitId).catch((ursache) => {
      protokolliere("Abgelaufene Sitzung", ursache);
      return null;
    });
    if (!frei) throw e;
    if (frei.versionNr !== null && basisVersion !== null) {
      // Die gewählte Basis kennt die soeben gesicherten Änderungen nicht
      throw new ApiFehler(409, "STAND_GEAENDERT", `Eine abgelaufene Sitzung wurde soeben als Version ${frei.versionNr} gesichert. Bitte laden Sie die Seite neu und wählen Sie, worauf Sie aufbauen.`, {
        versionNr: frei.versionNr,
      });
    }
    return oeffne();
  });
  return json(201, { ...sitzungAlsJson(s), mitglieder: await mitglieder(k, s) });
});
