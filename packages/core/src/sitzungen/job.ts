// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — regelmäßiger Lauf (jede Minute): pausiert stille Sitzungen und
// schließt abgelaufene. Betrifft nur Sitzungen einer Arbeitseinheit; die der
// bisherigen Editoren (einheit_id NULL) bleiben unberührt.
import { ApiFehler, fehlerAusDb } from "./fehler";
import { schliesseAb } from "./abschluss";
import { abfrage, ladeSitzung, tab, type Kontext } from "./sitzung";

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
  fehler: { sitzung: number; code: string }[];
}

export async function jobLauf(k: Kontext, protokolliere: (sitzung: number, e: ApiFehler) => void): Promise<JobErgebnis> {
  const ergebnis: JobErgebnis = { uebersprungen: false, pausiert: 0, versionen: 0, ohneVersion: 0, offen: 0, fehler: [] };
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

async function laufe(k: Kontext, ergebnis: JobErgebnis, protokolliere: (sitzung: number, e: ApiFehler) => void): Promise<void> {
  const sitzungen = tab(k, "wf_sessions");
  const pausiert = await abfrage(
    k,
    `UPDATE ${sitzungen} SET state = 'paused'
      WHERE id IN (SELECT id FROM ${sitzungen} WHERE einheit_id IS NOT NULL AND state = 'active'
                      AND last_active < now() - interval '${PAUSE_NACH}' FOR NO KEY UPDATE SKIP LOCKED)
      RETURNING id`,
  );
  ergebnis.pausiert = pausiert.length;

  // Zufällige Reihenfolge: Eine Sitzung, die immer scheitert, verdrängt keine andere
  const abgelaufen = await abfrage(
    k,
    `SELECT id FROM ${sitzungen} WHERE einheit_id IS NOT NULL AND state IN ('active', 'paused') AND expires_at < now() ORDER BY random()`,
  );
  const ende = Date.now() + ZEITBUDGET_MS;
  for (const [i, { id }] of abgelaufen.entries()) {
    if (Date.now() > ende) {
      ergebnis.offen = abgelaufen.length - i;
      break;
    }
    try {
      const { versionNr } = await schliesseAb(k, await ladeSitzung(k, Number(id)), {
        herkunft: "timeout",
        publikationsfaehig: false,
        pruefliste: null,
        kommentar: null,
        letzteSeq: null,
      });
      if (versionNr === null) ergebnis.ohneVersion++;
      else ergebnis.versionen++;
    } catch (e) {
      const fehler = fehlerAusDb(e);
      ergebnis.fehler.push({ sitzung: Number(id), code: fehler.code });
      protokolliere(Number(id), fehler);
    }
  }
}
