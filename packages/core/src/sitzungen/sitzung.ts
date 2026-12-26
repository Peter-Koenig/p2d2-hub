// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Sitzung einer Arbeitseinheit: öffnen, lesen, Lebenszeichen,
// Entwurf speichern, ohne Version beenden.
//
// Regeln, Sperren und Protokoll liegen in der Datenbank (Migrationen 006–008);
// hier stehen nur Aufrufe und lesende Abfragen. Fachdaten werden
// ausschließlich über WFS-T geschrieben.
import type { Erklaerung } from "../erklaerung";
import type { DbClient } from "../db/types";
import { findeKlasse, klassenObjekte, type AttributBeschreibung, type FeatureKlasse, type Modus } from "../klassen";
import type { Geometrie } from "../wfst/gml";
import { inPortionen, wfstInsert, zeileZuXml, type WfstZiel } from "../wfst/transaktion";
import { quoteIdent } from "../workflow/utils";
import {
  bearbeitbareAttribute,
  entwurfKennungen,
  pruefeEntwurf,
  type AttributWert,
  type Spaltengrenze,
} from "./entwurf";
import { ApiFehler, beiBelegtWiederholen, belegt, fehlerAusDb } from "./fehler";
import { istInhaber, sha256Hex, type Aufrufer, type Inhaberschaft } from "./rechte";

/** Verbindung und Schreibziel einer Stage. */
export interface Kontext {
  db: DbClient;
  schema: string;
  wfst: WfstZiel;
}

export interface Sitzung extends Inhaberschaft {
  id: number;
  klasse: FeatureKlasse;
  einheitId: number;
  zustand: "active" | "paused" | "completed" | "expired" | "aborted";
  basisVersion: number;
  letzteSeq: number;
  ablauf: Date;
  /** Kennung eines laufenden Abschlusses, siehe abschluss.ts. */
  abschlussLaeuft: boolean;
}

/** Frist, nach der ein begonnener Abschluss als abgebrochen gilt. */
export const ABSCHLUSS_FRIST = "2 minutes";
export const MAX_FEATURES_JE_AUFRUF = 5000;

/** Schema-qualifizierter Name; das Schema ist gegen ein festes Muster geprüft. */
export const tab = (k: Kontext, name: string) => `${quoteIdent(k.schema)}.${quoteIdent(name)}`;

/**
 * Kurze Transaktion mit Grenzen für Sperren und Laufzeit: Lieber sofort 503 als
 * eine Verbindung, die auf eine Sperre wartet. JIT würde hier nur Zeit kosten.
 */
export async function transaktion<T>(k: Kontext, fn: (tx: DbClient) => Promise<T>): Promise<T> {
  try {
    return await k.db.begin(async (tx) => {
      await tx.unsafe("SELECT set_config('lock_timeout', '3s', true), set_config('statement_timeout', '30s', true), set_config('jit', 'off', true)");
      return fn(tx);
    });
  } catch (e) {
    throw fehlerAusDb(e);
  }
}

export const abfrage = (k: Kontext, sql: string, werte: readonly unknown[] = []): Promise<any[]> =>
  transaktion(k, async (tx) => tx.unsafe(sql, werte));

const klasseOder404 = (featureType: string): FeatureKlasse => {
  const klasse = findeKlasse(featureType);
  if (!klasse) throw new ApiFehler(404, "KLASSE_UNBEKANNT", "Diese Feature-Klasse gibt es nicht.");
  return klasse;
};

export async function ladeSitzung(k: Kontext, id: number): Promise<Sitzung> {
  const [s] = await abfrage(
    k,
    `SELECT s.id, s.feature_type, s.einheit_id, s.modus, s.akteur, s.inhaber_hash, k.wp_name, s.state, s.basis_version_nr, s.letzte_seq, s.expires_at,
            coalesce((s.abschluss->>'seit')::timestamptz > now() - interval '${ABSCHLUSS_FRIST}', false) AS abschluss_laeuft
       FROM ${tab(k, "wf_sessions")} s JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = s.kommune_id WHERE s.id = $1`,
    [id],
  );
  if (!s) throw new ApiFehler(404, "SITZUNG_UNBEKANNT", "Diese Sitzung gibt es nicht.");
  return {
    id: Number(s.id),
    klasse: klasseOder404(s.feature_type),
    einheitId: s.einheit_id,
    modus: s.modus,
    akteur: s.akteur,
    inhaberHash: s.inhaber_hash,
    wpName: s.wp_name,
    zustand: s.state,
    basisVersion: s.basis_version_nr,
    letzteSeq: s.letzte_seq,
    ablauf: s.expires_at,
    abschlussLaeuft: s.abschluss_laeuft,
  };
}

export const istOffen = (s: Sitzung) => s.zustand === "active" || s.zustand === "paused";

export function pruefeOffen(s: Sitzung): void {
  if (!istOffen(s)) throw new ApiFehler(410, "SITZUNG_BEENDET", "Die Sitzung ist nicht mehr aktiv.", { zustand: s.zustand });
}

/**
 * Klasse, Modus und Kommune der Einheit, bevor Rechte geprüft werden. Der offene
 * Modus zeigt Daten ohne Anmeldung und setzt deshalb wie die öffentlichen Layer
 * die Freigabe der Kommune voraus. Fehlt sie, gilt die Einheit als unbekannt.
 */
export async function ladeEinheit(k: Kontext, featureType: string, einheitId: number, modus: Modus) {
  const klasse = klasseOder404(featureType);
  if (!klasse.modi.includes(modus)) {
    throw new ApiFehler(422, "MODUS_ODER_BASIS", "Dieser Modus ist für die Feature-Klasse nicht vorgesehen.");
  }
  const [e] = await abfrage(
    k,
    `SELECT k.wp_name, EXISTS (SELECT 1 FROM ${tab(k, "wf_veroeffentlichungsfreigaben")} f
                                WHERE f.kommune_id = e.kommune_id AND f.feature_type = e.feature_type AND f.kommune_frei) AS frei
       FROM ${tab(k, "wf_arbeitseinheiten")} e JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
      WHERE e.feature_type = $1 AND e.einheit_id = $2`,
    [featureType, einheitId],
  );
  if (!e || (modus === "offen" && !e.frei)) throw new ApiFehler(404, "EINHEIT_UNBEKANNT", "Diese Arbeitseinheit gibt es nicht.");
  return { klasse, wpName: e.wp_name as string };
}

export interface OeffnenParameter {
  featureType: string;
  einheitId: number;
  modus: Modus;
  basisVersion: number | null;
  akteur: string;
  inhaberHash: string;
  erklaerung: Erklaerung;
}

export async function oeffneSitzung(k: Kontext, p: OeffnenParameter, aufrufer: Aufrufer): Promise<Sitzung> {
  try {
    const id = await transaktion(k, async (tx) => {
      if (p.modus === "offen") {
        // Je Token höchstens eine Sitzung, sonst könnte eine Person viele Einheiten sperren
        await tx.unsafe("SELECT pg_advisory_xact_lock(hashtextextended('wf_inhaber:' || $1::text, 0))", [p.inhaberHash]);
        const [vorhanden] = await tx.unsafe(
          `SELECT id FROM ${tab(k, "wf_sessions")} WHERE inhaber_hash = $1 AND modus = 'offen' AND einheit_id IS NOT NULL
              AND state IN ('active', 'paused') AND (feature_type, einheit_id) <> ($2::text, $3::int) LIMIT 1`,
          [p.inhaberHash, p.featureType, p.einheitId],
        );
        if (vorhanden) {
          throw new ApiFehler(409, "SITZUNG_VORHANDEN", "Es ist bereits eine andere Arbeitseinheit in Bearbeitung.", {
            eigeneSitzung: Number(vorhanden.id),
          });
        }
      }
      const [r] = await tx.unsafe(`SELECT ${quoteIdent(k.schema)}.wf_session_oeffnen($1, $2, $3, $4, $5, $6) AS id`, [
        p.featureType,
        p.einheitId,
        p.modus,
        p.akteur,
        p.inhaberHash,
        p.basisVersion,
      ]);
      await tx.unsafe(`UPDATE ${tab(k, "wf_sessions")} SET erklaerung_fassung = $2, erklaerung_herkunft = $3, person_hash = $4 WHERE id = $1`, [
        r.id,
        p.erklaerung.fassung,
        p.erklaerung.herkunft,
        // Nur zum Wiedererkennen in der QS-1, siehe Migration 012
        p.modus === "offen" && aufrufer.person ? await sha256Hex(`${aufrufer.person.akteur}|${p.inhaberHash}`) : null,
      ]);
      return Number(r.id);
    });
    return await ladeSitzung(k, id);
  } catch (e) {
    if (!(e instanceof ApiFehler) || e.code !== "EINHEIT_BELEGT") throw e;
    // Ablauf der fremden Sitzung nennen; die eigene kann fortgesetzt werden
    const [s] = await abfrage(
      k,
      `SELECT id FROM ${tab(k, "wf_sessions")} WHERE feature_type = $1 AND einheit_id = $2 AND state IN ('active', 'paused')`,
      [p.featureType, p.einheitId],
    );
    const andere = s && (await ladeSitzung(k, Number(s.id)));
    throw new ApiFehler(e.status, e.code, e.message, {
      ablauf: andere?.ablauf ?? null,
      ...(andere && istInhaber(andere, aufrufer) ? { eigeneSitzung: andere.id } : {}),
    });
  }
}

/** Hält die Sitzung offen. Schreibt gerade ein anderer Vorgang, genügt dessen Zeitstempel. */
export async function lebenszeichen(k: Kontext, s: Sitzung): Promise<Sitzung> {
  await abfrage(
    k,
    `UPDATE ${tab(k, "wf_sessions")} SET state = 'active', last_active = now(), expires_at = now() + inaktiv_nach
      WHERE id = (SELECT id FROM ${tab(k, "wf_sessions")} WHERE id = $1 AND state IN ('active', 'paused') FOR NO KEY UPDATE SKIP LOCKED)`,
    [s.id],
  );
  const stand = await ladeSitzung(k, s.id);
  pruefeOffen(stand);
  return stand;
}

export const JOB_AKTEUR = "system:job";

/** Ende ohne Version; vorhandene Entwürfe gehen nur mit `verwerfen` verloren. */
export async function beendeSitzung(k: Kontext, s: Sitzung, art: { verwerfen: boolean; abgelaufen: boolean }): Promise<void> {
  await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_session_beenden($1, $2, $3, $4)`, [
    s.id,
    art.abgelaufen ? JOB_AKTEUR : s.akteur,
    art.verwerfen,
    art.abgelaufen,
  ]);
}

/** Abbruch durch die Inhaberin oder den Inhaber. */
export async function brichAb(k: Kontext, s: Sitzung, verwerfen: boolean): Promise<void> {
  if (s.abschlussLaeuft) throw belegt("Abschluss läuft");
  await beiBelegtWiederholen(() => beendeSitzung(k, s, { verwerfen, abgelaufen: false }));
}

// --------------------------------------------------------------------- Stand

export interface StandFeature {
  id: string;
  geometrie: Geometrie;
  attribute: Record<string, AttributWert>;
  /** `null` ohne Entwurf. */
  seq: number | null;
  osmAbgeleitet: boolean;
  /** Entwurf weicht von der Basis ab. */
  geaendert: boolean;
  /** Attribute mit Sperrvermerk, nur im offenen Modus. */
  gesperrt: string[];
}

/** Öffentliche Attribute; interne verlassen die Datenbank nicht. */
const oeffentlich = (s: Sitzung) => s.klasse.attribute.filter((a) => a.klasse !== "intern");

/** Zum Vergleichen: Leerer Text und Rand überstehen WFS-T nicht und zählen nicht als Änderung. */
export const normSql = (a: AttributBeschreibung, ausdruck: string) =>
  a.typ === "text" || a.typ === "auswahl" ? `nullif(btrim(${ausdruck}, E' \\t\\r\\n'), '')` : ausdruck;

/**
 * Abfrage über alle Mitglieder: Entwurf, sonst Basisversion, sonst Import.
 * Parameter $1 ist die Sitzung. Im offenen Modus gilt für gesperrte Attribute
 * immer der Basiswert; `sichtbar` ist bei ganz gesperrten Features falsch.
 *
 * LATERAL mit LIMIT erzwingt den Zugriff je Feature. Bei veralteter Statistik,
 * etwa nach der ersten Version einer Stage, las der Planer sonst je Feature die
 * ganze Version: 7 s statt 0,2 s bei 4933 Features.
 */
export function standSql(k: Kontext, s: Sitzung): string {
  const o = klassenObjekte(s.klasse);
  const attribute = oeffentlich(s);
  const frei = new Set(bearbeitbareAttribute(s.klasse, s.modus).map((a) => a.name));
  const offen = s.modus === "offen";
  const spalten = ["geom", ...attribute.map((a) => a.name)];
  const gesperrt = (a: AttributBeschreibung) => (offen ? `coalesce('${a.name}' = ANY (sv.attribute), false)` : "false");
  const wert = (a: AttributBeschreibung) =>
    frei.has(a.name) ? `CASE WHEN d.feature_id IS NULL OR ${gesperrt(a)} THEN b.${a.name} ELSE d.${a.name} END` : `b.${a.name}`;
  const anders = attribute
    .filter((a) => frei.has(a.name))
    .map((a) => ` OR (NOT ${gesperrt(a)} AND ${normSql(a, `d.${a.name}`)} IS DISTINCT FROM ${normSql(a, `b.${a.name}`)})`);
  return `
    SELECT b.id, CASE WHEN d.feature_id IS NULL THEN b.geom ELSE d.geom END AS geom,
           ${attribute.map((a) => `(${wert(a)})${a.typ === "datum" ? "::text" : ""} AS ${a.name}`).join(", ")},
           d.seq, coalesce(d.osm_abgeleitet, false) AS osm_abgeleitet,
           d.feature_id IS NOT NULL AND (d.geom IS DISTINCT FROM b.geom${anders.join("")}) AS geaendert,
           ${offen ? "coalesce(sv.attribute, '{}')" : "'{}'::text[]"} AS gesperrt,
           ${offen ? "sv.feature_id IS NULL OR sv.attribute IS NOT NULL" : "true"} AS sichtbar
      FROM (SELECT m.feature_id AS id, ${spalten.map((c) => `CASE WHEN v.version_id IS NULL THEN f.${c} ELSE v.${c} END AS ${c}`).join(", ")}
              FROM ${tab(k, "wf_session_mitglieder")} m
              JOIN ${tab(k, "wf_sessions")} s ON s.id = m.session_id
              JOIN ${tab(k, o.tabelle)} f ON f.p2d2_uuid = m.feature_id
              LEFT JOIN LATERAL (SELECT * FROM ${tab(k, o.versionen)} x WHERE x.${o.fkSpalte} = m.feature_id
                                    AND x.einheit_id = s.einheit_id AND x.version_nr = s.basis_version_nr LIMIT 1) v ON true
             WHERE m.session_id = $1) b
      LEFT JOIN LATERAL (SELECT * FROM ${tab(k, o.entwurf)} x WHERE x.session_id = $1 AND x.feature_id = b.id LIMIT 1) d ON true
      LEFT JOIN ${tab(k, "wf_sperrvermerke")} sv ON sv.feature_type = '${s.klasse.featureType}' AND sv.feature_id = b.id`;
}

/** Features aus `standSql`; `bedingung` bezieht sich auf dessen Spalten (x). */
export async function leseStand(k: Kontext, s: Sitzung, bedingung: string, werte: readonly unknown[] = []): Promise<StandFeature[]> {
  const zeilen = await abfrage(
    k,
    `SELECT x.*, ST_AsGeoJSON(x.geom, 17) AS geojson FROM (${standSql(k, s)}) x WHERE ${bedingung}`,
    [s.id, ...werte],
  );
  return zeilen.map((z) => ({
    id: z.id,
    geometrie: JSON.parse(z.geojson),
    attribute: Object.fromEntries(
      oeffentlich(s).map((a) => [a.name, a.typ === "zahl" && z[a.name] !== null ? Number(z[a.name]) : z[a.name]]),
    ),
    seq: z.seq,
    osmAbgeleitet: z.osm_abgeleitet,
    geaendert: z.geaendert,
    gesperrt: z.gesperrt,
  }));
}

/** Kennungen der im Modus sichtbaren Features. */
export async function mitglieder(k: Kontext, s: Sitzung): Promise<string[]> {
  const zeilen = await abfrage(k, `SELECT x.id FROM (${standSql(k, s)}) x WHERE x.sichtbar ORDER BY 1`, [s.id]);
  return zeilen.map((z) => z.id);
}

/** Stand als GeoJSON, auf Wunsch nur die Features mit Entwurf. */
export async function standAlsGeojson(k: Kontext, s: Sitzung, nurEntwuerfe: boolean) {
  const features = await leseStand(k, s, `x.sichtbar${nurEntwuerfe ? " AND x.seq IS NOT NULL" : ""} ORDER BY x.id`);
  return {
    type: "FeatureCollection" as const,
    letzteSeq: features.reduce((max, f) => Math.max(max, f.seq ?? 0), s.letzteSeq),
    features: features.map((f) => ({
      type: "Feature" as const,
      id: f.id,
      geometry: f.geometrie,
      properties: Object.fromEntries(Object.entries(f.attribute).filter(([name]) => !f.gesperrt.includes(name))),
      seq: f.seq,
      geaendert: f.geaendert,
      osmAbgeleitet: f.osmAbgeleitet,
    })),
  };
}

// ------------------------------------------------------------------- Entwurf

const grenzenCache = new Map<string, Record<string, Spaltengrenze>>();

/** Längen und Zahlentypen der Entwurfstabelle; ein Verstoß käme sonst erst als Fehler des GeoServers. */
async function spaltengrenzen(k: Kontext, klasse: FeatureKlasse): Promise<Record<string, Spaltengrenze>> {
  const tabelle = klassenObjekte(klasse).entwurf;
  const schluessel = `${k.schema}.${tabelle}`;
  const bekannt = grenzenCache.get(schluessel);
  if (bekannt) return bekannt;
  const zeilen = await abfrage(
    k,
    `SELECT column_name AS name, character_maximum_length AS laenge, data_type IN ('integer', 'smallint', 'bigint') AS ganz
       FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
    [k.schema, tabelle],
  );
  const grenzen: Record<string, Spaltengrenze> = Object.fromEntries(
    zeilen.map((z) => [z.name, { ganzzahl: z.ganz, ...(z.laenge === null ? {} : { maxLaenge: z.laenge }) }]),
  );
  grenzenCache.set(schluessel, grenzen);
  return grenzen;
}

/** PostgreSQL-Array aus geprüften UUIDs. */
const uuidListe = (ids: readonly string[]) => `{${ids.join(",")}}`;

/**
 * Speichert den Stand der gesendeten Features. Je Portion ein WFS-T-Vorgang;
 * bricht er ab, bleiben frühere Portionen bestehen. Erneutes Senden mit
 * derselben `seq` ist unschädlich.
 */
export async function speichereEntwurf(k: Kontext, s: Sitzung, body: unknown) {
  pruefeOffen(s);
  if (s.abschlussLaeuft) throw belegt("Abschluss läuft");
  const ids = entwurfKennungen(body, MAX_FEATURES_JE_AUFRUF);
  const bisher = new Map(
    (await leseStand(k, s, "x.sichtbar AND x.id = ANY ($2::text::uuid[])", [uuidListe(ids)])).map((f) => [f.id, f]),
  );
  const features = pruefeEntwurf(s.klasse, s.modus, body, bisher, await spaltengrenzen(k, s.klasse));
  const frei = bearbeitbareAttribute(s.klasse, s.modus).map((a) => a.name);
  const zeilen = features.map((f) =>
    zeileZuXml(klassenObjekte(s.klasse).layer.entwurf, {
      werte: {
        session_id: s.id,
        feature_id: f.id,
        seq: f.seq,
        osm_abgeleitet: f.osmAbgeleitet,
        // Gesperrte Attribute behalten ihren Wert, auch wenn der Vermerk später entfällt
        ...Object.fromEntries(frei.map((n) => [n, n in f.attribute ? f.attribute[n] : bisher.get(f.id)!.attribute[n]])),
      },
      geometrie: f.geometrie,
    }),
  );
  for (const portion of inPortionen(zeilen)) {
    await beiBelegtWiederholen(() => wfstInsert(k.wfst, portion, 30_000));
  }

  const seqs = await abfrage(
    k,
    `SELECT feature_id AS id, seq FROM ${tab(k, klassenObjekte(s.klasse).entwurf)} WHERE session_id = $1 AND feature_id = ANY ($2::text::uuid[])`,
    [s.id, uuidListe(ids)],
  );
  const gespeichert = new Map(seqs.map((z) => [z.id, z.seq]));
  // Begann inzwischen ein Abschluss, ist offen, ob er diesen Entwurf noch enthält
  const stand = await ladeSitzung(k, s.id);
  pruefeOffen(stand);
  if (stand.abschlussLaeuft) throw belegt("Abschluss begann während des Speicherns");
  return {
    gespeichert: features.length,
    /** Features, deren gespeicherter Stand neuer ist als der gesendete. */
    veraltet: features.filter((f) => (gespeichert.get(f.id) ?? 0) > f.seq).map((f) => f.id),
    letzteSeq: stand.letzteSeq,
    ablauf: stand.ablauf,
  };
}
