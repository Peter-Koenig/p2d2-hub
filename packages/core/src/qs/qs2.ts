// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — QS-2: Ankündigung bei der OSM-Gruppe, Einwände, Entscheidung.
//
// Fristen und Zustände erzwingt die Datenbank (Migration 013). Nach Ablauf gibt
// der Job die Einheit frei; bis er eingerichtet ist, genügt das Öffnen der Liste.
import { abfrage, ladeEinheit, tab, transaktion, type Kontext } from "../sitzungen/sitzung";
import { ApiFehler } from "../sitzungen/fehler";
import { schliesseFristen } from "../sitzungen/job";
import { ebenenverweis, gliederungSql, ortsname } from "../umap/namen";
import { quoteIdent } from "../workflow/utils";
import { einheitenSql, istFeatureId, istVersion, ladeVergleich, pruefeMitglieder, textOder422 } from "./qs1";
import type { Qs2Ansicht, Qs2Einheit, Qs2Frist } from "./typen";

/** Import Guidelines von OpenStreetMap: 14 Tage zwischen Ankündigung und Import. */
export const FRIST_MINUTEN = 14 * 24 * 60;
const MAX_MINUTEN = 366 * 24 * 60;
const MAX_EINHEITEN = 500;

export interface Qs2Aufrufer {
  /** `null`, wenn niemand angemeldet ist */
  akteur: string | null;
  darfAnkuendigen: boolean;
  darfMelden: boolean;
  /** Kommunen, für die die Person über Einwände entscheidet */
  entscheidetFuer: "alle" | readonly string[];
}

function pruefe(aufrufer: Qs2Aufrufer, erlaubt: boolean): string {
  if (!aufrufer.akteur) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
  if (!erlaubt) throw new ApiFehler(403, "KEIN_RECHT", "Dafür fehlt das Recht.");
  return aufrufer.akteur;
}

const entscheidetFuer = ({ entscheidetFuer: e }: Qs2Aufrufer, wpName: string) =>
  e === "alle" || e.some((n) => n.normalize("NFC") === wpName.normalize("NFC"));

const qs2Sql = (k: Kontext, spalten = "", verbunden = "") => `${einheitenSql(
  k,
  `f.demodaten, r.beginnt_am, r.endet_am, r.url,
   (SELECT count(*)::int FROM ${tab(k, "wf_qs_maengel")} q WHERE q.feature_type = e.feature_type AND q.einheit_id = e.einheit_id AND q.erledigt_am IS NULL) AS einwaende${spalten}`,
  `LEFT JOIN ${tab(k, "wf_fristen")} r ON r.feature_type = e.feature_type AND r.einheit_id = e.einheit_id AND r.version_nr = v.version_nr ${verbunden}`,
)} WHERE e.state = 'qs2_ausstehend'`;

const frist = (z: any): Qs2Frist | null =>
  z.endet_am && { beginnt: new Date(z.beginnt_am).toISOString(), endet: new Date(z.endet_am).toISOString(), url: z.url };

export async function ladeQs2Einheiten(k: Kontext, aufrufer: Qs2Aufrufer, filter: { kommune?: string | null; klasse?: string | null } = {}): Promise<Qs2Einheit[]> {
  pruefe(aufrufer, aufrufer.darfAnkuendigen || aufrufer.darfMelden || aufrufer.entscheidetFuer.length > 0);
  await schliesseFristen(k);
  const g = gliederungSql(k);
  const zeilen = await abfrage(
    k,
    `${qs2Sql(k, `, f.datenlizenz, u.karte, u.ebene, ${g.spalten}`, `${g.verbunden} LEFT JOIN ${tab(k, "wf_umap_ebenen")} u ON u.feature_type = e.feature_type AND u.einheit_id = e.einheit_id`)} AND ($1::text IS NULL OR normalize(k.wp_name::text) = normalize($1::text)) AND ($2::text IS NULL OR e.feature_type = $2::text)
      ORDER BY r.endet_am NULLS FIRST, v.created_at, e.einheit_id LIMIT ${MAX_EINHEITEN}`,
    [filter.kommune ?? null, filter.klasse ?? null],
  );
  return zeilen.map((z) => ({
    featureType: z.feature_type,
    klasse: z.label,
    einheitId: z.einheit_id,
    bezeichnung: z.bezeichnung,
    kommune: z.wp_name,
    versionNr: z.version_nr,
    eingereicht: new Date(z.created_at).toISOString(),
    geaendert: z.anzahl_geaendert,
    anzahl: z.anzahl,
    demodaten: z.demodaten,
    frist: frist(z),
    einwaende: z.einwaende,
    ort: ortsname({ bezeichnung: z.bezeichnung, ebene: z.gliederung, adminLevel: z.admin_level }),
    datenlizenz: z.datenlizenz,
    umap: z.karte && ebenenverweis(z.karte, z.ebene),
  }));
}

/** Startet die Frist für alle genannten Einheiten oder für keine. */
export async function kuendigeAn(k: Kontext, aufrufer: Qs2Aufrufer, body: unknown): Promise<{ endet: string }> {
  const akteur = pruefe(aufrufer, aufrufer.darfAnkuendigen);
  const { einheiten, url = null, minuten = FRIST_MINUTEN } = (body ?? {}) as Record<string, unknown>;
  const gueltig = (e: any) => typeof e?.klasse === "string" && istVersion(e.einheit) && istVersion(e.versionNr);
  if (!Array.isArray(einheiten) || einheiten.length === 0 || einheiten.length > MAX_EINHEITEN || !einheiten.every(gueltig)) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "einheiten mit klasse, einheit und versionNr sind erforderlich.");
  }
  if (!istVersion(minuten) || minuten > MAX_MINUTEN) throw new ApiFehler(422, "FRIST_UNGUELTIG", "Die Frist muss zwischen einer Minute und einem Jahr liegen.");
  if (url !== null && !(typeof url === "string" && url.length <= 500 && /^https:\/\/[^\s]+$/.test(url))) {
    throw new ApiFehler(422, "LINK_UNGUELTIG", "Der Link zur Ankündigung muss mit https:// beginnen.");
  }
  const endet = await transaktion(k, async (tx) => {
    let ende: Date;
    // Feste Reihenfolge, damit sich zwei gleichzeitige Aufrufe nicht verklemmen
    for (const e of [...einheiten].sort((a, b) => a.einheit - b.einheit)) {
      const [z] = await tx.unsafe(`${qs2Sql(k)} AND e.feature_type = $1 AND e.einheit_id = $2`, [e.klasse, e.einheit]);
      if (!z) throw new ApiFehler(409, "ZUSTAND_UNZULAESSIG", "Mindestens eine Arbeitseinheit wartet nicht mehr auf die zweite Prüfung. Bitte die Ansicht neu laden.");
      if (!z.demodaten && !url) throw new ApiFehler(422, "LINK_FEHLT", `${z.bezeichnung}: Der Link zur Ankündigung bei der OSM-Gruppe fehlt.`);
      if (!z.demodaten && minuten < FRIST_MINUTEN) throw new ApiFehler(422, "FRIST_UNGUELTIG", `${z.bezeichnung}: Die Frist beträgt mindestens 14 Tage.`);
      [{ ende }] = await tx.unsafe(`SELECT ${quoteIdent(k.schema)}.wf_qs2_ankuendigen($1, $2, $3, $4, $5, make_interval(mins => $6)) AS ende`, [
        e.klasse,
        e.einheit,
        e.versionNr,
        akteur,
        url,
        minuten,
      ]);
    }
    return ende!;
  });
  return { endet: new Date(endet).toISOString() };
}

export async function ladeQs2Ansicht(k: Kontext, aufrufer: Qs2Aufrufer, featureType: string, einheitId: number): Promise<Qs2Ansicht> {
  pruefe(aufrufer, true);
  const { klasse } = await ladeEinheit(k, featureType, einheitId, "geschuetzt");
  const [e] = await abfrage(k, `${qs2Sql(k)} AND e.feature_type = $1 AND e.einheit_id = $2`, [featureType, einheitId]);
  if (!e) throw new ApiFehler(409, "ZUSTAND_UNZULAESSIG", "Diese Arbeitseinheit wartet nicht auf die zweite Prüfung.");
  const [vergleich, einwaende] = await Promise.all([
    ladeVergleich(k, klasse, e),
    abfrage(
      k,
      `SELECT id, feature_id, beschreibung, gemeldet_am FROM ${tab(k, "wf_qs_maengel")}
        WHERE feature_type = $1 AND einheit_id = $2 AND quelle = 'qs2' AND erledigt_am IS NULL ORDER BY id`,
      [featureType, einheitId],
    ),
  ]);
  return {
    ...vergleich,
    demodaten: e.demodaten,
    frist: frist(e),
    einwaende: einwaende.map((z) => ({ id: Number(z.id), feature: z.feature_id, beschreibung: z.beschreibung, gemeldetAm: new Date(z.gemeldet_am).toISOString() })),
    darfMelden: aufrufer.darfMelden,
    darfEntscheiden: entscheidetFuer(aufrufer, e.wp_name),
    darfOeffnen: aufrufer.entscheidetFuer === "alle",
  };
}

export async function meldeEinwand(k: Kontext, aufrufer: Qs2Aufrufer, featureType: string, einheitId: number, body: unknown): Promise<{ id: number }> {
  const akteur = pruefe(aufrufer, aufrufer.darfMelden);
  await ladeEinheit(k, featureType, einheitId, "geschuetzt");
  const { versionNr, feature = null, beschreibung } = (body ?? {}) as Record<string, unknown>;
  if (!istVersion(versionNr) || !(feature === null || istFeatureId(feature))) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "versionNr ist erforderlich, feature muss eine UUID sein.");
  }
  const text = textOder422(beschreibung, "Einwand");
  if (!text) throw new ApiFehler(422, "BESCHREIBUNG_FEHLT", "Bitte den Einwand beschreiben.");
  if (feature) await pruefeMitglieder(k, featureType, einheitId, [feature]);
  const [{ id }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_qs2_melden($1, $2, $3, $4, $5::text::uuid, $6) AS id`, [
    featureType,
    einheitId,
    versionNr,
    akteur,
    feature,
    text,
  ]);
  return { id: Number(id) };
}

export async function entscheideEinwand(k: Kontext, aufrufer: Qs2Aufrufer, featureType: string, einheitId: number, id: number, body: unknown): Promise<{ zustand: string }> {
  const { wpName } = await ladeEinheit(k, featureType, einheitId, "geschuetzt");
  const akteur = pruefe(aufrufer, entscheidetFuer(aufrufer, wpName));
  const bestaetigt = (body as { bestaetigt?: unknown } | null)?.bestaetigt;
  if (typeof bestaetigt !== "boolean") throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "bestaetigt (true oder false) fehlt.");
  const [m] = await abfrage(
    k,
    `SELECT 1 FROM ${tab(k, "wf_qs_maengel")} WHERE id = $1 AND feature_type = $2 AND einheit_id = $3 AND quelle = 'qs2'`,
    [id, featureType, einheitId],
  );
  if (!m) throw new ApiFehler(404, "EINWAND_UNBEKANNT", "Diesen Einwand gibt es nicht.");
  const [{ zustand }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_qs2_entscheiden($1, $2, $3) AS zustand`, [id, bestaetigt, akteur]);
  return { zustand };
}
