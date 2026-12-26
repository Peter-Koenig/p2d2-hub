// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Wer ruft auf? Anmeldung (geschützter Modus) und Token im Cookie (offener Modus)
import { randomBytes } from "node:crypto";
import type { APIContext } from "astro";
import { extractParams, verifySolution } from "altcha-lib";
import { ALTCHA_HMAC_KEY, OIDC_ISSUER } from "astro:env/server";
import type { Qs2Aufrufer } from "@p2d2/core/qs";
import type { FreigabeRechte } from "@p2d2/core/veroeffentlichung";
import { ApiFehler, akteurPerson, sha256Hex, type Aufrufer } from "@p2d2/core/sitzungen";
import { hasPermission } from "../../config/roles";

const COOKIE = "p2d2_bearbeitung";
/** Das Pseudonym überdauert die Sitzung, damit QS-1 eigene Beiträge ohne Anmeldung erkennt. */
const COOKIE_TAGE = 30;

const leseToken = (cookies: APIContext["cookies"]) => {
  const token = cookies.get(COOKIE)?.value;
  return token && /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
};

export const kommunenVon = (user: APIContext["locals"]["user"]) =>
  (user.memberships ?? []).flatMap((m) => (m.type === "kommune" && m.wp_name ? [m.wp_name] : []));

/** Rechte in der zweiten Prüfung; sie hängen an verschiedenen Rollen. */
export function leseQs2Aufrufer({ locals: { user, isAuthenticated } }: Pick<APIContext, "locals">): Qs2Aufrufer {
  const angemeldet = isAuthenticated && !user.isAnonymous;
  const darf = (recht: string) => angemeldet && hasPermission(user.roles, recht);
  return {
    akteur: angemeldet ? akteurPerson(OIDC_ISSUER, user.id) : null,
    darfAnkuendigen: darf("startQs2Period"),
    darfMelden: darf("reportQs2Defect"),
    entscheidetFuer: !darf("decideQs2Defect") ? [] : user.roles.includes("qs1_reviewer") ? "alle" : kommunenVon(user),
  };
}

/** Rechte an Freigaben und Sperrvermerken einer Kommune; ohne Anmeldung 401. */
export function leseVeroeffentlichung({ locals: { user, isAuthenticated } }: Pick<APIContext, "locals">, kommune: string): FreigabeRechte & { darfSperren: boolean } {
  if (!isAuthenticated || user.isAnonymous) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
  const eigene = kommunenVon(user).some((w) => w.normalize("NFC") === kommune.normalize("NFC"));
  return {
    akteur: akteurPerson(OIDC_ISSUER, user.id),
    darfKommune: eigene && hasPermission(user.roles, "setPublicationRelease"),
    darfOsm: hasPermission(user.roles, "setOsmRelease"),
    darfSperren: eigene && hasPermission(user.roles, "setBlockNote"),
  };
}

export async function leseAufrufer({ locals, cookies }: APIContext, recht: string): Promise<Aufrufer> {
  const token = leseToken(cookies);
  const { user, isAuthenticated } = locals;
  return {
    tokenHash: token && (await sha256Hex(token)),
    person:
      isAuthenticated && !user.isAnonymous
        ? {
            akteur: akteurPerson(OIDC_ISSUER, user.id),
            berechtigt: hasPermission(user.roles, recht),
            wpNamen: kommunenVon(user),
          }
        : null,
  };
}

/** Vorhandenes oder neues Token als Cookie setzen; zurück kommt nur der Hash. */
export async function setzeToken({ cookies }: APIContext): Promise<string> {
  const token = leseToken(cookies) ?? randomBytes(32).toString("base64url");
  cookies.set(COOKIE, token, {
    httpOnly: true,
    secure: import.meta.env.PROD,
    sameSite: "strict",
    path: "/",
    maxAge: COOKIE_TAGE * 24 * 60 * 60,
  });
  return sha256Hex(token);
}

/** Eingelöste Aufgaben bis zu ihrem Ablauf; je Serverprozess. */
const eingeloest = new Map<string, number>();

/** Prüft die Lösung einer Aufgabe aus `/api/altcha/challenge?zweck=sitzung`; sie gilt einmal. */
export async function pruefeAltcha(loesung: unknown): Promise<void> {
  const falsch = (grund: string) => new ApiFehler(403, "ALTCHA_UNGUELTIG", "Die Prüfung gegen automatische Zugriffe ist fehlgeschlagen.", { grund });
  if (typeof loesung !== "string" || loesung.length > 4096) throw falsch("fehlt");
  let aufgabe: string;
  let ablauf: number;
  try {
    aufgabe = String(JSON.parse(atob(loesung)).challenge);
    ablauf = Number(extractParams(loesung).expires) * 1000;
    if (!(ablauf > Date.now())) throw falsch("abgelaufen");
    if (!(await verifySolution(loesung, ALTCHA_HMAC_KEY))) throw falsch("falsch");
  } catch (e) {
    throw e instanceof ApiFehler ? e : falsch("falsch");
  }
  for (const [a, bis] of eingeloest) if (bis < Date.now()) eingeloest.delete(a);
  if (eingeloest.has(aufgabe)) throw falsch("bereits verwendet");
  eingeloest.set(aufgabe, ablauf);
}
