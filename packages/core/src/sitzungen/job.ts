// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — regelmäßiger Lauf (jede Minute): pausiert stille Sitzungen,
// schließt abgelaufene und gibt nach Ende der QS-2-Frist frei.
import { ApiFehler, fehlerAusDb } from "./fehler";
import { schliesseAb } from "./abschluss";
import { abfrage, ladeSitzung, tab, type Kontext } from "./sitzung";
import { quoteIdent } from "../workflow/utils";

const PAUSE_NACH = "2 minutes";
/** Danach beginnt der Lauf keine weitere Sitzung; der nächste macht weiter. */
const ZEITBUDGET_MS = 40_000;

export interface JobErgebnis {
  /** Ein anderer Lauf ist noch aktiv, es wurde nichts getan. */
  uebersprungen: boolean;
  pausiert: number;
  versionen: number;
  ohneVersion: number;
  offen: number;
  /** Einheiten, deren Frist in der QS-2 ohne offenen Einwand endete */
  freigegeben: number;
  fehler: { sitzung: number; code: string }[];
}

export async function jobLauf(k: Kontext, protokolliere: (sitzung: number, e: ApiFehler) => void): Promise<JobErgebnis> {
  const ergebnis: JobErgebnis = { uebersprungen: false, pausiert: 0, versionen: 0, ohneVersion: 0, offen: 0, freigegeben: 0, fehler: [] };
  try {
    // Die äußere Transaktion hält nur die Sperre; gearbeitet wird in eigenen
    await k.db.begin(async (tx) => {
      const [{ frei }] = await tx.unsafe("SELECT pg_try_advisory_xact_lock(hashtextextended('wf_job:' || $1::text, 0)) AS frei", [k.schema]);
      if (!frei) {
        ergebnis.uebersprungen = true;
        return;
      }
      await laufe(k, ergebnis, protokolliere);
    });
  } catch (e) {
    throw fehlerAusDb(e);
  }
  return ergebnis;
}

/** Schließt eine Sitzung, die durch Ablauf endet; `null`: ohne Änderung, keine Version. */
async function schliesseAbgelaufene(k: Kontext, id: number): Promise<number | null> {
  const { versionNr } = await schliesseAb(k, await ladeSitzung(k, id), {
    herkunft: "timeout",
    publikationsfaehig: false,
    pruefliste: null,
    kommentar: null,
    letzteSeq: null,
  });
  return versionNr;
}

/**
 * Gibt eine Arbeitseinheit frei, deren Sitzung abgelaufen ist, ohne auf den Lauf
 * zu warten. `versionNr` nennt die dabei gesicherte Version; `null`: Die Einheit
 * ist noch in Bearbeitung.
 */
export async function gibAbgelaufeneFrei(
  k: Kontext,
  featureType: string,
  einheitId: number,
): Promise<{ versionNr: number | null } | null> {
  const [s] = await abfrage(
    k,
    `SELECT id FROM ${tab(k, "wf_sessions")}
      WHERE feature_type = $1 AND einheit_id = $2 AND state IN ('active', 'paused') AND expires_at < now()`,
    [featureType, einheitId],
  );
  if (!s) return null;
  try {
    return { versionNr: await schliesseAbgelaufene(k, Number(s.id)) };
  } catch (e) {
    const fehler = fehlerAusDb(e);
    if (fehler.code !== "SITZUNG_BEENDET") throw fehler;
    // Ein gleichzeitiger Lauf war schneller
    const [v] = await abfrage(k, `SELECT version_nr FROM ${tab(k, "wf_versionen")} WHERE session_id = $1`, [s.id]);
    return { versionNr: v ? Number(v.version_nr) : null };
  }
}

/** Gibt Einheiten frei, deren QS-2-Frist ohne offenen Einwand abgelaufen ist. */
export async function schliesseFristen(k: Kontext): Promise<number> {
  const [{ n }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_fristen_abschliessen() AS n`);
  return n;
}

async function laufe(k: Kontext, ergebnis: JobErgebnis, protokolliere: (sitzung: number, e: ApiFehler) => void): Promise<void> {
  ergebnis.freigegeben = await schliesseFristen(k);
  const sitzungen = tab(k, "wf_sessions");
  const pausiert = await abfrage(
    k,
    `UPDATE ${sitzungen} SET state = 'paused'
      WHERE id IN (SELECT id FROM ${sitzungen} WHERE state = 'active'
                      AND last_active < now() - interval '${PAUSE_NACH}' FOR NO KEY UPDATE SKIP LOCKED)
      RETURNING id`,
  );
  ergebnis.pausiert = pausiert.length;

  // Zufällige Reihenfolge: Eine Sitzung, die immer scheitert, verdrängt keine andere
  const abgelaufen = await abfrage(
    k,
    `SELECT id FROM ${sitzungen} WHERE state IN ('active', 'paused') AND expires_at < now() ORDER BY random()`,
  );
  const ende = Date.now() + ZEITBUDGET_MS;
  for (const [i, { id }] of abgelaufen.entries()) {
    if (Date.now() > ende) {
      ergebnis.offen = abgelaufen.length - i;
      break;
    }
    try {
      if ((await schliesseAbgelaufene(k, Number(id))) === null) ergebnis.ohneVersion++;
      else ergebnis.versionen++;
    } catch (e) {
      const fehler = fehlerAusDb(e);
      ergebnis.fehler.push({ sitzung: Number(id), code: fehler.code });
      protokolliere(Number(id), fehler);
    }
  }
}
