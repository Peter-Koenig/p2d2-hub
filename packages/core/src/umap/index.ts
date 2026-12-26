// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Eigene uMap-Ebene je Arbeitseinheit, ab der bestandenen ersten Prüfung.
//
// Der minütliche Lauf vergleicht, was öffentlich sein soll, mit dem, was zuletzt
// geschrieben wurde (wf_umap_ebenen). So kommen auch Sperrvermerke, Rücknahmen
// und nachgeholte Fehlversuche an, ohne dass eine Aktion daran denken muss.
import { createHash, randomUUID } from "node:crypto";
import { findeKlasse, type FeatureKlasse } from "../klassen";
import { featuresSql } from "../qs/umap";
import { abfrage, tab, type Kontext } from "../sitzungen/sitzung";
import { ebenenname, gliederungSql } from "./namen";
import { UmapFehler, UmapKarte, kartenkennung, type UmapEbene, type UmapZugang } from "./karte";

export * from "./namen";
export { istUmapLink, kartenkennung, UmapFehler, UmapKarte, type UmapEbene, type UmapZugang } from "./karte";

/** Je Lauf, damit die gespendeten Server der uMap nicht viel auf einmal bekommen */
const MAX_JE_LAUF = 20;
/** Danach beginnt der Lauf keine weitere Ebene */
const ZEITBUDGET_MS = 30_000;
/** Pause, wenn schon der Zugang zur Karte scheitert */
const PAUSE_MS = 10 * 60_000;

export interface UmapErgebnis {
  angelegt: number;
  ersetzt: number;
  geloescht: number;
  /** Ohne Zugangsdaten */
  fehler: string[];
}

interface Soll extends UmapEbene {
  featureType: string;
  einheitId: number;
  versionNr: number;
  pruefsumme: string;
}

/** Was gerade eine Ebene haben soll: erste Prüfung bestanden, von der Kommune freigegeben, noch nicht in OpenStreetMap. */
async function ladeSoll(k: Kontext): Promise<Soll[]> {
  const g = gliederungSql(k);
  const einheiten = await abfrage(
    k,
    `SELECT e.feature_type, e.einheit_id, e.bezeichnung, e.kandidat_version_nr AS version_nr, c.label_mehrzahl, k.name AS kommune, f.demodaten, f.datenlizenz, f.beschwerdestelle, ${g.spalten}
       FROM ${tab(k, "wf_arbeitseinheiten")} e
       JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv
       JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
       JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} f ON f.kommune_id = e.kommune_id AND f.feature_type = e.feature_type AND f.kommune_frei
       ${g.verbunden}
      WHERE e.kandidat_version_nr IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM ${tab(k, "wf_osm_exporte")} x WHERE x.feature_type = e.feature_type AND x.einheit_id = e.einheit_id
                                                                     AND x.version_nr = e.kandidat_version_nr AND x.status = 'bestaetigt')
      ORDER BY e.einheit_id`,
  );
  const soll: Soll[] = [];
  for (const klasse of new Set(einheiten.map((e) => e.feature_type as string))) {
    const beschreibung = findeKlasse(klasse);
    if (!beschreibung) continue;
    const inhalte = await ladeInhalte(k, beschreibung, einheiten.filter((e) => e.feature_type === klasse).map((e) => e.einheit_id));
    for (const e of einheiten.filter((x) => x.feature_type === klasse)) {
      const features = inhalte.get(e.einheit_id);
      // Alles gesperrt: keine leere Ebene
      if (!features) continue;
      const name = ebenenname({
        kommune: e.kommune,
        bezeichnung: e.bezeichnung,
        ebene: e.gliederung,
        adminLevel: e.admin_level,
        klasse: e.label_mehrzahl,
        demodaten: e.demodaten,
      });
      const text = [
        `Vorschlag für OpenStreetMap, in p2d2 geprüft (Version ${e.version_nr}), noch nicht importiert.`,
        ...(e.datenlizenz ? [`Lizenz: ${e.datenlizenz}.`] : []),
        `Beschwerdestelle: ${e.beschwerdestelle}.`,
      ].join(" ");
      const geojson = `{"type":"FeatureCollection","features":[${features}]}`;
      const pruefsumme = createHash("sha256").update([name, text, geojson].join("\0")).digest("hex");
      soll.push({ featureType: klasse, einheitId: e.einheit_id, versionNr: e.version_nr, name, beschreibung: text, geojson, pruefsumme });
    }
  }
  return soll;
}

async function ladeInhalte(k: Kontext, klasse: FeatureKlasse, einheiten: number[]): Promise<Map<number, string>> {
  const zeilen = await abfrage(k, `SELECT einheit_id, ${featuresSql(klasse)} AS features FROM ${tab(k, `v_${klasse.name}_kandidat`)} WHERE einheit_id = ANY ($2::int[]) GROUP BY einheit_id`, [
    klasse.label,
    einheiten,
  ]);
  return new Map(zeilen.map((z) => [z.einheit_id, z.features]));
}

let pauseBis = 0;

/** Bringt die uMap auf den Stand der Datenbank. Läuft schon ein Abgleich, geschieht nichts. */
export async function gleicheUmapAb(k: Kontext, zugang: UmapZugang): Promise<UmapErgebnis> {
  const ergebnis: UmapErgebnis = { angelegt: 0, ersetzt: 0, geloescht: 0, fehler: [] };
  if (Date.now() < pauseBis) return ergebnis;
  // Die Transaktion hält nur die Sperre, wie beim Lauf der Sitzungen
  await k.db.begin(async (tx) => {
    const [{ frei }] = await tx.unsafe("SELECT pg_try_advisory_xact_lock(hashtextextended('wf_umap:' || $1::text, 0)) AS frei", [k.schema]);
    if (frei) await gleicheAb(k, zugang, ergebnis);
  });
  return ergebnis;
}

async function gleicheAb(k: Kontext, zugang: UmapZugang, ergebnis: UmapErgebnis): Promise<void> {
  const ziel = kartenkennung(zugang.link);
  const ebenen = tab(k, "wf_umap_ebenen");
  const soll = await ladeSoll(k);
  // Zuerst die Zeile, dann die Ebene: Bricht der Lauf dazwischen ab, ist ihre Nummer bekannt
  await abfrage(k, `INSERT INTO ${ebenen} (feature_type, einheit_id) SELECT * FROM unnest($1::text[], $2::int[]) ON CONFLICT DO NOTHING`, [
    soll.map((s) => s.featureType),
    soll.map((s) => s.einheitId),
  ]);
  const ist = await abfrage(k, `SELECT *, naechster_versuch <= now() AS faellig FROM ${ebenen} ORDER BY naechster_versuch, einheit_id`);
  const gesucht = new Map(soll.map((s) => [`${s.featureType}/${s.einheitId}`, s]));
  const offen = ist
    .map((i) => ({ ist: i, soll: gesucht.get(`${i.feature_type}/${i.einheit_id}`) }))
    .filter(({ ist: i, soll: s }) => i.faellig && !(s && i.pruefsumme === s.pruefsumme && kartenkennung(i.karte) === ziel))
    .slice(0, MAX_JE_LAUF);
  if (offen.length === 0) return;

  let karte: UmapKarte;
  try {
    karte = await UmapKarte.oeffne(zugang);
  } catch (e) {
    if (!(e instanceof UmapFehler)) throw e;
    pauseBis = Date.now() + PAUSE_MS;
    ergebnis.fehler.push(e.message);
    return;
  }
  if (!karte.oeffentlich) ergebnis.fehler.push("Die Karte ist noch ein Entwurf oder privat. Verweise auf ihre Ebenen funktionieren erst, wenn sie öffentlich ist.");
  const ende = Date.now() + ZEITBUDGET_MS;
  for (const { ist: i, soll: s } of offen) {
    if (Date.now() > ende) break;
    const schluessel = [i.feature_type, i.einheit_id];
    try {
      if (!s) {
        // Auf einer früheren Karte lässt sich mit diesem Zugang nichts mehr löschen
        const da = karte.hat(i.ebene);
        await karte.loesche(i.ebene);
        await abfrage(k, `DELETE FROM ${ebenen} WHERE feature_type = $1 AND einheit_id = $2`, schluessel);
        if (da) ergebnis.geloescht++;
        continue;
      }
      // Nummern gelten für den ganzen Server. Wurde die Ebene in uMap von Hand
      // gelöscht oder gehört sie zu einer früheren Karte, ist ihre verbraucht.
      const ebene = i.karte !== null && !karte.hat(i.ebene) ? randomUUID() : i.ebene;
      const neu = !karte.hat(ebene);
      await karte.speichere(ebene, s);
      await abfrage(
        k,
        `UPDATE ${ebenen} SET ebene = $3, karte = $4, version_nr = $5, pruefsumme = $6, stand = now(), versuche = 0, naechster_versuch = now(), fehler = NULL
          WHERE feature_type = $1 AND einheit_id = $2`,
        [...schluessel, ebene, karte.adresse, s.versionNr, s.pruefsumme],
      );
      ergebnis[neu ? "angelegt" : "ersetzt"]++;
    } catch (e) {
      if (!(e instanceof UmapFehler)) throw e;
      ergebnis.fehler.push(`${s?.name ?? `${i.feature_type} ${i.einheit_id}`}: ${e.message}`);
      // 2, 4, 8 … Minuten, höchstens ein Tag
      await abfrage(
        k,
        `UPDATE ${ebenen} SET versuche = versuche + 1, naechster_versuch = now() + make_interval(mins => least(2 ^ least(versuche + 1, 11), 1440)::int), fehler = $3
          WHERE feature_type = $1 AND einheit_id = $2`,
        [...schluessel, e.message],
      );
    }
  }
}
