// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Veröffentlichung: Freigaben und Sperrvermerke lesen und ändern.
//
// Die Bedingungen erzwingt die Datenbank (Migrationen 004, 012 und 015); jede
// Änderung steht im Protokoll. Hier werden Eingaben geprüft und Meldungen gebildet.
import { findeKlasse, type FeatureKlasse } from "../klassen";
import { klassenObjekte } from "../klassen/types";
import { ApiFehler } from "../sitzungen/fehler";
import { abfrage, tab, transaktion, type Kontext } from "../sitzungen/sitzung";
import type { DbClient } from "../db/types";
import type { Freigabe, SperrObjekt, Sperrvermerk } from "./typen";

export * from "./typen";

export interface FreigabeRechte {
  akteur: string;
  darfKommune: boolean;
  darfOsm: boolean;
}

const zuLang = (feld: string) => new ApiFehler(422, "EINGABE_UNGUELTIG", `${feld} ist zu lang oder kein Text.`);
function text(wert: unknown, feld: string, max = 500): string | null {
  if (wert === null || wert === undefined) return null;
  if (typeof wert !== "string" || wert.length > max) throw zuLang(feld);
  return wert.trim() || null;
}
const fehlt = (meldung: string) => new ApiFehler(422, "EINGABE_UNGUELTIG", meldung);

async function ladeKommune(k: Kontext, wpName: string): Promise<{ id: number; wpName: string }> {
  const [z] = await abfrage(k, `SELECT id, wp_name FROM ${tab(k, "p2d2_kommunen")} WHERE normalize(wp_name::text) = normalize($1::text)`, [wpName]);
  if (!z) throw new ApiFehler(404, "KOMMUNE_UNBEKANNT", "Diese Kommune gibt es nicht.");
  return { id: z.id, wpName: z.wp_name };
}
function klasseVon(featureType: string): FeatureKlasse {
  const klasse = findeKlasse(featureType);
  if (!klasse) throw new ApiFehler(404, "KLASSE_UNBEKANNT", "Diese Feature-Klasse gibt es nicht.");
  return klasse;
}
const osmAttribute = (klasse: FeatureKlasse) => (klasse.osm ? klasse.attribute.flatMap((a) => (a.osmTag ? [{ name: a.name, label: a.label, tag: a.osmTag }] : [])) : []);

// ------------------------------------------------------------------ Freigaben

export async function ladeFreigaben(k: Kontext, wpName: string, r: FreigabeRechte): Promise<Freigabe[]> {
  const { id } = await ladeKommune(k, wpName);
  const zeilen = await abfrage(
    k,
    `SELECT c.feature_type, c.label_mehrzahl, v.*, (SELECT count(*)::int FROM ${tab(k, "wf_osm_exporte")} x JOIN ${tab(k, "wf_arbeitseinheiten")} e USING (feature_type, einheit_id)
              WHERE x.status = 'datei_erzeugt' AND e.kommune_id = $1 AND x.feature_type = c.feature_type) AS offene_exporte
       FROM ${tab(k, "wf_klassen")} c
       LEFT JOIN LATERAL (SELECT kommune_frei, kommune_beleg, datenlizenz, osm_frei, osm_beleg, osm_attribute, beschwerdestelle, demodaten, geaendert_am
                            FROM ${tab(k, "wf_veroeffentlichungsfreigaben")} WHERE kommune_id = $1 AND feature_type = c.feature_type) v ON true
      WHERE c.aktiv ORDER BY c.label_mehrzahl`,
    [id],
  );
  return zeilen.flatMap((z) => {
    const klasse = findeKlasse(z.feature_type);
    if (!klasse) return [];
    return [
      {
        featureType: z.feature_type,
        klasse: z.label_mehrzahl,
        stand: z.geaendert_am === null ? null : new Date(z.geaendert_am).toISOString(),
        demodaten: z.demodaten ?? false,
        kommune: { frei: z.kommune_frei ?? false, beleg: z.kommune_beleg, datenlizenz: z.datenlizenz, beschwerdestelle: z.beschwerdestelle ?? "" },
        osm: { frei: z.osm_frei ?? false, beleg: z.osm_beleg, attribute: z.osm_attribute ?? [] },
        osmAttribute: osmAttribute(klasse),
        offeneExporte: z.offene_exporte,
        darfKommune: r.darfKommune,
        darfOsm: r.darfOsm && klasse.osm !== undefined,
      },
    ];
  });
}

export async function aendereFreigabe(k: Kontext, wpName: string, featureType: string, r: FreigabeRechte, body: unknown): Promise<Freigabe> {
  const { id } = await ladeKommune(k, wpName);
  const klasse = klasseVon(featureType);
  const { stand, kommune, osm } = (body ?? {}) as Record<string, any>;
  if ((kommune === undefined) === (osm === undefined) || (stand !== null && Number.isNaN(Date.parse(stand)))) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "Erwartet werden stand und genau einer der Teile kommune und osm.");
  }
  if (kommune !== undefined ? !r.darfKommune : !r.darfOsm) throw new ApiFehler(403, "KEIN_RECHT", "Dafür fehlt das Recht.");

  let aendere: (tx: DbClient) => PromiseLike<any[]>;
  if (kommune !== undefined) {
    const beschwerdestelle = text(kommune?.beschwerdestelle, "Die Beschwerdestelle");
    const beleg = text(kommune?.beleg, "Der Beleg");
    const lizenz = text(kommune?.datenlizenz, "Die Datenlizenz");
    if (typeof kommune?.frei !== "boolean") throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "frei ist erforderlich.");
    if (!beschwerdestelle) throw fehlt("Bitte eine Beschwerdestelle angeben.");
    if (kommune.frei && !beleg) throw fehlt("Für die Freigabe ist ein Beleg nötig, z. B. ein Beschluss mit Datum.");
    aendere = (tx) =>
      tx.unsafe(
        `INSERT INTO ${tab(k, "wf_veroeffentlichungsfreigaben")} AS v (kommune_id, feature_type, kommune_frei, kommune_beleg, datenlizenz, beschwerdestelle, geaendert_von, geaendert_am)
         VALUES ($1, $2, $3, $4, $5, $6, $7, clock_timestamp())
         ON CONFLICT (kommune_id, feature_type) DO UPDATE SET kommune_frei = excluded.kommune_frei, kommune_beleg = excluded.kommune_beleg, datenlizenz = excluded.datenlizenz,
           beschwerdestelle = excluded.beschwerdestelle, geaendert_von = excluded.geaendert_von, geaendert_am = excluded.geaendert_am, osm_frei = v.osm_frei AND excluded.kommune_frei`,
        [id, featureType, kommune.frei, beleg, lizenz, beschwerdestelle, r.akteur],
      );
  } else {
    const beleg = text(osm?.beleg, "Der Link");
    const erlaubt = osmAttribute(klasse).map((a) => a.name);
    if (!klasse.osm) throw fehlt("Diese Klasse geht nicht nach OpenStreetMap.");
    if (typeof osm?.frei !== "boolean" || !Array.isArray(osm.attribute)) throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "frei und attribute sind erforderlich.");
    if (!osm.attribute.every((a: unknown) => erlaubt.includes(a as string))) throw fehlt("Mindestens ein Attribut darf nicht nach OpenStreetMap.");
    if (osm.frei && !(beleg && /^https:\/\/\S+$/.test(beleg) && URL.canParse(beleg))) throw fehlt("Für die Zustimmung ist ein Link auf die Absprache nötig, der mit https:// beginnt.");
    aendere = (tx) =>
      tx.unsafe(
        `UPDATE ${tab(k, "wf_veroeffentlichungsfreigaben")} SET osm_frei = $3, osm_beleg = $4, osm_attribute = $5::text::text[], geaendert_von = $6, geaendert_am = clock_timestamp()
          WHERE kommune_id = $1 AND feature_type = $2`,
        [id, featureType, osm.frei, beleg, `{${[...new Set(osm.attribute as string[])].join(",")}}`, r.akteur],
      );
  }

  await transaktion(k, async (tx) => {
    const [alt] = await tx.unsafe(`SELECT kommune_frei, demodaten, geaendert_am FROM ${tab(k, "wf_veroeffentlichungsfreigaben")} WHERE kommune_id = $1 AND feature_type = $2 FOR UPDATE`, [id, featureType]);
    if ((alt ? new Date(alt.geaendert_am).toISOString() : null) !== (stand === null ? null : new Date(stand).toISOString())) {
      throw new ApiFehler(409, "INZWISCHEN_GEAENDERT", "Die Freigabe wurde inzwischen geändert. Bitte die Ansicht neu laden.");
    }
    if (osm !== undefined && !alt) throw new ApiFehler(409, "FREIGABE_FEHLT", "Zuerst muss die Kommune die Klasse freigeben.");
    if (osm?.frei && alt.demodaten) throw new ApiFehler(409, "DEMODATEN", "Demodaten gehen nie nach OpenStreetMap.");
    if (osm?.frei && !alt.kommune_frei) throw new ApiFehler(409, "FREIGABE_FEHLT", "Zuerst muss die Kommune die Klasse freigeben.");
    await aendere(tx);
  });
  return (await ladeFreigaben(k, wpName, r)).find((f) => f.featureType === featureType)!;
}

// -------------------------------------------------------------- Sperrvermerke

const LISTE = 500;
const TREFFER = 50;

/** Abfrage auf Objekte einer Kommune mit ihren öffentlichen Attributen und ihrem Sperrvermerk */
function objekteSql(k: Kontext, klasse: FeatureKlasse, bedingung: string, grenze: number): string {
  const oeffentlich = klasse.attribute.filter((a) => a.klasse !== "intern");
  return `SELECT f.p2d2_uuid::text AS feature, f.${klasse.titel}::text AS titel, e.bezeichnung, s.feature_id IS NOT NULL AS gesperrt, s.attribute, s.grund, s.erfasst_am,
                 json_build_object(${oeffentlich.map((a) => `'${a.name}', f.${a.name}::text`).join(", ")}) AS werte
            FROM ${tab(k, klassenObjekte(klasse).tabelle)} f
            LEFT JOIN ${tab(k, "wf_sperrvermerke")} s ON s.feature_type = '${klasse.featureType}' AND s.feature_id = f.p2d2_uuid
            LEFT JOIN ${tab(k, "wf_einheit_mitglieder")} m ON m.feature_type = '${klasse.featureType}' AND m.feature_id = f.p2d2_uuid
            LEFT JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.feature_type = m.feature_type AND e.einheit_id = m.einheit_id
           WHERE f.kommune_id = $1 AND ${bedingung} LIMIT ${grenze}`;
}

function alsObjekt(klasse: FeatureKlasse, z: any): SperrObjekt {
  return {
    feature: z.feature,
    titel: z.titel,
    angaben: klasse.attribute.filter((a) => a.name !== klasse.titel && z.werte[a.name]).map((a) => `${a.label}: ${z.werte[a.name]}`),
    einheit: z.bezeichnung,
    gesperrt: z.gesperrt,
  };
}

/** Die jüngsten zuerst */
export async function ladeSperrvermerke(k: Kontext, wpName: string, featureType: string): Promise<Sperrvermerk[]> {
  const klasse = klasseVon(featureType);
  const { id } = await ladeKommune(k, wpName);
  const zeilen = await abfrage(k, objekteSql(k, klasse, "s.feature_id IS NOT NULL ORDER BY s.erfasst_am DESC", LISTE), [id]);
  return zeilen.map((z) => ({ ...alsObjekt(klasse, z), attribute: z.attribute, grund: z.grund, erfasst: new Date(z.erfasst_am).toISOString() }));
}

/** Objekte, deren öffentliche Attribute alle Wörter des Suchtexts enthalten */
export async function sucheObjekte(k: Kontext, wpName: string, featureType: string, suchtext: string | null): Promise<SperrObjekt[]> {
  const klasse = klasseVon(featureType);
  const woerter = (text(suchtext, "Der Suchtext", 200) ?? "").split(/\s+/).filter(Boolean);
  if (woerter.join("").length < 2) throw fehlt("Bitte mindestens zwei Zeichen eingeben.");
  const { id } = await ladeKommune(k, wpName);
  const inhalt = `concat_ws(' ', ${klasse.attribute.filter((a) => a.klasse !== "intern").map((a) => `f.${a.name}`).join(", ")})`;
  const muster = woerter.map((w) => `%${w.replace(/[\\%_]/g, "\\$&")}%`);
  const zeilen = await abfrage(k, objekteSql(k, klasse, `${muster.map((_, i) => `${inhalt} ILIKE $${i + 2}`).join(" AND ")} ORDER BY f.${klasse.titel}, f.p2d2_uuid`, TREFFER), [id, ...muster]);
  return zeilen.map((z) => alsObjekt(klasse, z));
}

async function pruefeObjekt(k: Kontext, wpName: string, featureType: string, feature: string): Promise<FeatureKlasse> {
  const klasse = klasseVon(featureType);
  const { id } = await ladeKommune(k, wpName);
  const [z] = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(feature) ? await abfrage(k, `SELECT 1 FROM ${tab(k, klassenObjekte(klasse).tabelle)} WHERE p2d2_uuid = $1::uuid AND kommune_id = $2`, [feature, id]) : [];
  if (!z) throw new ApiFehler(404, "OBJEKT_UNBEKANNT", "Dieses Objekt gibt es in der Kommune nicht.");
  return klasse;
}

/**
 * Setzt oder ändert den Sperrvermerk. Er gilt sofort, auch bei offenem Export:
 * Dessen Nummer kommt zurück, weil das Objekt dann schon in der Datei steht.
 */
export async function setzeSperrvermerk(k: Kontext, wpName: string, featureType: string, feature: string, akteur: string, body: unknown): Promise<{ offenerExport: number | null }> {
  const klasse = await pruefeObjekt(k, wpName, featureType, feature);
  const { attribute = null, grund = null } = (body ?? {}) as Record<string, unknown>;
  const erlaubt = klasse.attribute.filter((a) => a.klasse !== "intern").map((a) => a.name);
  if (attribute !== null && !(Array.isArray(attribute) && attribute.length > 0 && attribute.every((a) => erlaubt.includes(a)))) {
    throw fehlt("Bitte das ganze Objekt oder mindestens ein öffentliches Attribut sperren.");
  }
  await abfrage(
    k,
    `INSERT INTO ${tab(k, "wf_sperrvermerke")} (feature_type, feature_id, attribute, grund, erfasst_von) VALUES ($1, $2::uuid, $3::text::text[], $4, $5)
     ON CONFLICT (feature_type, feature_id) DO UPDATE SET attribute = excluded.attribute, grund = excluded.grund, erfasst_von = excluded.erfasst_von, erfasst_am = now()`,
    [featureType, feature, attribute === null ? null : `{${[...new Set(attribute as string[])].join(",")}}`, text(grund, "Der Grund"), akteur],
  );
  const [x] = await abfrage(
    k,
    `SELECT x.export_id FROM ${tab(k, "wf_osm_exporte")} x JOIN ${tab(k, "wf_osm_export_objekte")} o USING (export_id) WHERE x.status = 'datei_erzeugt' AND x.feature_type = $1 AND o.feature_id = $2::uuid AND o.status = 'in_datei'`,
    [featureType, feature],
  );
  return { offenerExport: x ? Number(x.export_id) : null };
}

export async function loescheSperrvermerk(k: Kontext, wpName: string, featureType: string, feature: string, akteur: string): Promise<void> {
  await pruefeObjekt(k, wpName, featureType, feature);
  const [z] = await transaktion(k, async (tx) => {
    // Das Protokoll nennt beim Löschen `erfasst_von`; dort muss stehen, wer die Sperre aufhebt
    await tx.unsafe(`UPDATE ${tab(k, "wf_sperrvermerke")} SET erfasst_von = $3 WHERE feature_type = $1 AND feature_id = $2::uuid`, [featureType, feature, akteur]);
    return tx.unsafe(`DELETE FROM ${tab(k, "wf_sperrvermerke")} WHERE feature_type = $1 AND feature_id = $2::uuid RETURNING 1`, [featureType, feature]);
  });
  if (!z) throw new ApiFehler(404, "SPERRE_UNBEKANNT", "Für dieses Objekt gibt es keinen Sperrvermerk.");
}
