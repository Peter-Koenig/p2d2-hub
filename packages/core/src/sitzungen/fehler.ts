// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Fehler der Sitzungs-API und ihre Herkunft aus Datenbank und
// GeoServer. An den Client gehen nur `code`, `message` und `details`; der
// technische Text steht in `cause` und ist allein für das Server-Log.

export class ApiFehler extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
    ursache?: unknown,
  ) {
    super(message, ursache === undefined ? undefined : { cause: ursache });
    this.name = "ApiFehler";
  }
}

/** Sekunden für `Retry-After` bei Status 503. */
export const WARTEZEIT_S = 2;

type Abbildung = readonly [status: number, code: string, message: string];

const BELEGT: Abbildung = [503, "BELEGT", "Die Daten sind gerade in Benutzung. Bitte kurz warten und erneut versuchen."];
const INTERN: Abbildung = [500, "INTERN", "Interner Fehler. Bitte später erneut versuchen."];

/** Fehlercodes des Datenmodells (Migrationen, LIESMICH „Fehlercodes“). */
const WF_CODES: Record<string, Abbildung> = {
  WF001: BELEGT,
  WF002: [410, "SITZUNG_BEENDET", "Die Sitzung ist nicht mehr aktiv."],
  WF003: [422, "NICHT_MITGLIED", "Mindestens ein Feature gehört nicht zur Sitzung."],
  WF004: [422, "BEZIEHUNG_UNBEKANNT", "Eine Beziehung verweist auf ein unbekanntes Feature."],
  WF005: [503, "VERSION_UNVOLLSTAENDIG", "Die Version wurde nicht vollständig übertragen. Bitte erneut versuchen."],
  WF006: [422, "GEOMETRIE_UNGUELTIG", "Mindestens eine Geometrie ist ungültig."],
  WF007: INTERN,
  WF008: [409, "ZUSTAND_UNZULAESSIG", "Der Zustand der Arbeitseinheit erlaubt das nicht. Bitte die Ansicht neu laden."],
  WF009: [409, "FREIGABE_FEHLT", "Die nötige Freigabe der Kommune oder der OSM-Gruppe fehlt."],
  WF010: [409, "EINHEIT_BELEGT", "Die Arbeitseinheit wird bereits bearbeitet."],
  WF011: [409, "EINTEILUNG_IN_BENUTZUNG", "Die Einteilung ist in Benutzung."],
  WF012: [422, "MODUS_ODER_BASIS", "Modus oder Basisversion ist nicht zulässig."],
  WF013: [422, "CHANGESET_FEHLT", "Die Changeset-Nummer fehlt."],
  WF014: [409, "ENTWUERFE_VORHANDEN", "Die Sitzung hat ungesicherte Entwürfe."],
  WF015: [409, "EXPORT_OFFEN", "Ein Export ist noch offen. Er muss erst bestätigt oder verworfen werden."],
  WF017: [403, "EIGENER_BEITRAG", "Eigene Beiträge muss eine andere Person prüfen."],
  WF019: [409, "NUR_ALS_DEMODATEN_GEPRUEFT", "Diese Version wurde nur als Demodaten geprüft. Vor dem Export muss sie neu bearbeitet, angekündigt und geprüft werden."],
};

/** SQLSTATE: Sperre nicht erhalten, Verklemmung, Serialisierung, Zeitgrenze. */
const VORUEBERGEHEND = new Set(["55P03", "40P01", "40001", "57014"]);

function aus([status, code, message]: Abbildung, ursache: unknown): ApiFehler {
  return new ApiFehler(status, code, message, {}, ursache);
}

export const belegt = (ursache: unknown) => aus(BELEGT, ursache);

/** Fehler einer SQL-Abfrage; `code` ist bei postgres.js der SQLSTATE. */
export function fehlerAusDb(e: unknown): ApiFehler {
  if (e instanceof ApiFehler) return e;
  const code = String((e as { code?: unknown } | null)?.code ?? "");
  return aus(WF_CODES[code] ?? (VORUEBERGEHEND.has(code) ? BELEGT : INTERN), e);
}

const GEOSERVER: Abbildung = [502, "GEOSERVER", "Die Daten konnten nicht gespeichert werden. Bitte später erneut versuchen."];

/**
 * Fehlerantwort des GeoServers. Der Code steht am Anfang der PostgreSQL-Meldung
 * („ERROR: WF003 …“). Nur dort wird gesucht, weil die Antwort auch
 * Attributwerte enthalten kann.
 */
export function fehlerAusWfst(status: number, antwort: string): ApiFehler {
  const text = (antwort.match(/<ows:ExceptionText>([\s\S]*?)<\/ows:ExceptionText>/)?.[1] ?? antwort).replace(/\s+/g, " ");
  const ursache = `WFS-T HTTP ${status}: ${text.slice(0, 500)}`;
  const code = text.match(/ERROR: (WF0\d\d) /)?.[1];
  if (code && WF_CODES[code]) return aus(WF_CODES[code], ursache);
  if (/ERROR: (canceling statement due to (lock|statement) timeout|deadlock detected)/.test(text)) return aus(BELEGT, ursache);
  if (status === 413) return new ApiFehler(413, "ZU_GROSS", "Zu viele Änderungen für einen Vorgang.", {}, ursache);
  return aus(GEOSERVER, ursache);
}

const pause = (ms: number) => new Promise<void>((weiter) => setTimeout(weiter, ms));

/** Wiederholt bis zu dreimal, solange die Sitzung belegt ist (WF001). */
export async function beiBelegtWiederholen<T>(
  vorgang: () => Promise<T>,
  warten: (versuch: number) => Promise<void> = (versuch) => pause(versuch * (100 + Math.random() * 300)),
): Promise<T> {
  for (let versuch = 1; ; versuch++) {
    try {
      return await vorgang();
    } catch (e) {
      if (!(e instanceof ApiFehler) || e.code !== BELEGT[1] || versuch > 3) throw e;
      await warten(versuch);
    }
  }
}
