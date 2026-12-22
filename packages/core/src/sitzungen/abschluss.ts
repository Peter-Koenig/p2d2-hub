// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Abschluss einer Sitzung: geänderte Features als neue Version.
//
// Gesendet wird nur die Differenz zur Basisversion, in einem WFS-T-Vorgang.
// Nummer, unveränderte Features, Zustand und Protokoll ergänzt die Datenbank
// beim COMMIT (Migration 008).
//
// Die Ankündigung in `wf_sessions.abschluss` dient zugleich als Sperre: Solange
// sie frisch ist, ändert kein zweiter Abschluss, kein Job und kein Entwurf den
// Stand, der gerade gesendet wird. `kennung` und `seit` wertet nur die
// Anwendung aus.
import { klassenObjekte } from "../klassen";
import { bytes, insertZuXml, wfstInsert, zeileZuXml } from "../wfst/transaktion";
import { bearbeitbareAttribute, pruefeText } from "./entwurf";
import { ApiFehler, beiBelegtWiederholen, belegt } from "./fehler";
import { geometrieGrund } from "./geometrie";
import {
  ABSCHLUSS_FRIST,
  abfrage,
  beendeSitzung,
  ladeSitzung,
  leseStand,
  pruefeOffen,
  standSql,
  tab,
  type Kontext,
  type Sitzung,
  type StandFeature,
} from "./sitzung";

/** Punkte der ersten Prüfung; `osm_uebernahme` nur bei Klassen mit OSM-Abbildung. */
export const PRUEFPUNKTE = ["kein_spam", "zuordnung", "osm_uebernahme", "vollstaendig", "attribute"] as const;
export const pruefpunkte = (klasse: Pick<Sitzung["klasse"], "osm">) => PRUEFPUNKTE.filter((p) => p !== "osm_uebernahme" || klasse.osm);
/** Prüfliste beim Abschluss durch die Verwaltung */
export const ABSCHLUSSPUNKTE = PRUEFPUNKTE.filter((p) => p !== "osm_uebernahme");

/** Grenze des Ingress für eine Anfrage an den GeoServer: 1 MB. */
const MAX_VORGANG_BYTES = 1_000_000;
const MAX_LISTE = 100;

export interface AbschlussAuftrag {
  herkunft: "abschluss" | "timeout";
  publikationsfaehig: boolean;
  pruefliste: Record<string, true> | null;
  kommentar: string | null;
  /** Letzte `seq` des Editors; fehlt ihr Entwurf auf dem Server, wird abgelehnt. */
  letzteSeq: number | null;
}

export interface AbschlussErgebnis {
  /** `null`: ohne Änderung beendet, keine neue Version. */
  versionNr: number | null;
  geaendert: number;
  zustand: string;
}

/** Prüft die Anfrage; wirft 422 mit der Liste der offenen Punkte. */
export function pruefeAuftrag(s: Pick<Sitzung, "klasse" | "modus">, body: unknown): AbschlussAuftrag {
  const { publikationsfaehig, pruefliste, kommentar, letzteSeq = null } = (body ?? {}) as Record<string, unknown>;
  if (typeof publikationsfaehig !== "boolean") {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "publikationsfaehig (true oder false) fehlt.");
  }
  if (letzteSeq !== null && !Number.isInteger(letzteSeq)) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "letzteSeq muss eine ganze Zahl sein.");
  }
  const text = pruefeText(kommentar, 500);
  if ("grund" in text) throw new ApiFehler(422, "KOMMENTAR_UNGUELTIG", `Kommentar: ${text.grund}.`);

  // Im offenen Modus füllt erst die QS-1 die Prüfliste aus
  let bestaetigt: Record<string, true> | null = null;
  if (publikationsfaehig && s.modus === "geschuetzt") {
    const eingabe = (typeof pruefliste === "object" && pruefliste !== null ? pruefliste : {}) as Record<string, unknown>;
    const fehlend = ABSCHLUSSPUNKTE.filter((p) => eingabe[p] !== true);
    if (fehlend.length > 0) {
      throw new ApiFehler(422, "PRUEFLISTE_UNVOLLSTAENDIG", "Die Prüfliste ist nicht vollständig bestätigt.", { fehlend });
    }
    bestaetigt = Object.fromEntries(ABSCHLUSSPUNKTE.map((p) => [p, true as const]));
  }
  return { herkunft: "abschluss", publikationsfaehig, pruefliste: bestaetigt, kommentar: text.wert, letzteSeq: letzteSeq as number | null };
}

/** Übernimmt den Abschluss für diesen Vorgang; `undefined`, wenn das nicht möglich ist. */
async function uebernehme(k: Kontext, s: Sitzung, a: AbschlussAuftrag): Promise<string | undefined> {
  const kennung = crypto.randomUUID();
  // Die Anzahl steht erst nach dem Vergleich fest, siehe sende()
  const { herkunft, publikationsfaehig, pruefliste, kommentar } = a;
  const ankuendigung = { herkunft, umfang: "differenz", anzahl: 0, publikationsfaehig, pruefliste, kommentar, kennung };
  const [zeile] = await abfrage(
    k,
    `UPDATE ${tab(k, "wf_sessions")} SET abschluss = $2::text::jsonb || jsonb_build_object('seit', now())
      WHERE id = $1 AND state IN ('active', 'paused') AND ziel_version_nr IS NULL
        AND coalesce((abschluss->>'seit')::timestamptz, '-infinity') < now() - interval '${ABSCHLUSS_FRIST}'
        AND ($3::boolean OR expires_at < now())
      RETURNING id`,
    [s.id, JSON.stringify(ankuendigung), herkunft !== "timeout"],
  );
  return zeile && kennung;
}

async function gibFrei(k: Kontext, s: Sitzung, kennung: string): Promise<void> {
  await abfrage(
    k,
    `UPDATE ${tab(k, "wf_sessions")} SET abschluss = NULL WHERE id = $1 AND abschluss->>'kennung' = $2 AND ziel_version_nr IS NULL`,
    [s.id, kennung],
  );
}

/** Ergebnis einer Sitzung, deren Abschluss schon gespeichert ist. */
async function gespeichert(k: Kontext, s: Sitzung, a: AbschlussAuftrag): Promise<AbschlussErgebnis | undefined> {
  const [v] = await abfrage(
    k,
    `SELECT v.version_nr, v.anzahl_geaendert, v.herkunft, v.publikationsfaehig, e.state
       FROM ${tab(k, "wf_versionen")} v JOIN ${tab(k, "wf_arbeitseinheiten")} e USING (feature_type, einheit_id)
      WHERE v.session_id = $1`,
    [s.id],
  );
  if (!v || v.herkunft !== a.herkunft || v.publikationsfaehig !== a.publikationsfaehig) return undefined;
  return { versionNr: v.version_nr, geaendert: v.anzahl_geaendert, zustand: v.state };
}

async function pruefeGeometrien(k: Kontext, s: Sitzung): Promise<void> {
  const zeilen = await abfrage(
    k,
    `SELECT y.id, y.sichtbar, (y.d).reason AS grund, ST_X((y.d).location) AS laenge, ST_Y((y.d).location) AS breite
       FROM (SELECT x.id, x.sichtbar, ST_IsValidDetail(x.geom) AS d FROM (${standSql(k, s)}) x) y
      WHERE (y.d).valid IS NOT TRUE ORDER BY 1`,
    [s.id],
  );
  if (zeilen.length === 0) return;
  const features = zeilen
    .filter((z) => z.sichtbar)
    .slice(0, MAX_LISTE)
    .map((z) => ({ feature: z.id, grund: geometrieGrund(z.grund), position: z.laenge === null ? null : [z.laenge, z.breite] }));
  throw new ApiFehler(422, "GEOMETRIE_UNGUELTIG", "Ungültige Geometrien bitte vor der Freigabe reparieren.", {
    features,
    anzahl: zeilen.length,
  });
}

async function sende(k: Kontext, s: Sitzung, kennung: string, features: StandFeature[]): Promise<void> {
  const o = klassenObjekte(s.klasse);
  const frei = bearbeitbareAttribute(s.klasse, s.modus);
  const zeilen = features.map((f) =>
    zeileZuXml(o.layer.versionen, {
      werte: { [o.fkSpalte]: f.id, session_id: s.id, ...Object.fromEntries(frei.map((x) => [x.name, f.attribute[x.name]])) },
      geometrie: f.geometrie,
    }),
  );
  if (bytes(insertZuXml(k.wfst.workspace, zeilen)) > MAX_VORGANG_BYTES) {
    throw new ApiFehler(413, "ZU_GROSS", `Zu viele Änderungen für einen Abschluss (${features.length} Features).`, { geaendert: features.length });
  }
  const [bereit] = await abfrage(
    k,
    `UPDATE ${tab(k, "wf_sessions")} SET abschluss = abschluss || jsonb_build_object('anzahl', $3::int)
      WHERE id = $1 AND abschluss->>'kennung' = $2 AND state IN ('active', 'paused') RETURNING id`,
    [s.id, kennung, zeilen.length],
  );
  if (!bereit) throw belegt("Abschluss von anderem Vorgang übernommen");
  await wfstInsert(k.wfst, zeilen);
}

/** Beendet ohne Version; Entwürfe, die der Basis gleichen, gehen dabei verloren. */
async function ohneVersion(k: Kontext, s: Sitzung, a: AbschlussAuftrag): Promise<AbschlussErgebnis> {
  await beendeSitzung(k, s, { verwerfen: true, abgelaufen: a.herkunft === "timeout" });
  const [e] = await abfrage(k, `SELECT state FROM ${tab(k, "wf_arbeitseinheiten")} WHERE einheit_id = $1`, [s.einheitId]);
  return { versionNr: null, geaendert: 0, zustand: e.state };
}

async function versuche(k: Kontext, s: Sitzung, a: AbschlussAuftrag): Promise<AbschlussErgebnis> {
  const kennung = await uebernehme(k, s, a);
  if (!kennung) {
    const ergebnis = await gespeichert(k, s, a);
    if (ergebnis) return ergebnis; // wiederholter Aufruf nach verlorener Antwort
    pruefeOffen(await ladeSitzung(k, s.id));
    throw belegt("Abschluss läuft bereits");
  }

  try {
    // Erst jetzt lesen: Ab hier nimmt die Anwendung keinen Entwurf mehr an
    const entwuerfe = await leseStand(k, s, "x.seq IS NOT NULL");
    const seq = entwuerfe.reduce((max, f) => Math.max(max, f.seq!), s.letzteSeq);
    if (a.letzteSeq !== null && a.letzteSeq > seq) {
      throw new ApiFehler(409, "ENTWURF_FEHLT", "Die letzten Änderungen sind noch nicht gespeichert.", { letzteSeq: seq });
    }
    let features = entwuerfe.filter((f) => f.geaendert);
    if (a.publikationsfaehig) {
      await pruefeGeometrien(k, s);
      // Eine Freigabe ohne Änderung braucht eine Zeile, die sie auslöst
      if (features.length === 0) features = await leseStand(k, s, "true ORDER BY x.id LIMIT 1");
    }
    if (features.length === 0) return await ohneVersion(k, s, a);
    await sende(k, s, kennung, features);
  } catch (e) {
    // Auch nach einem Fehler kann die Version stehen, z. B. bei verlorener Antwort
    const ergebnis = await gespeichert(k, s, a);
    if (ergebnis) return ergebnis;
    if (!(e instanceof ApiFehler) || e.code !== "AUSGANG_OFFEN") await gibFrei(k, s, kennung);
    throw e;
  }
  const ergebnis = await gespeichert(k, s, a);
  if (!ergebnis) throw new ApiFehler(502, "GEOSERVER", "Die Version wurde nicht gespeichert. Bitte erneut versuchen.");
  return ergebnis;
}

/** Bildet die Version; ist die Sitzung belegt, bis zu drei weitere Versuche. */
export function schliesseAb(k: Kontext, s: Sitzung, a: AbschlussAuftrag): Promise<AbschlussErgebnis> {
  return beiBelegtWiederholen(() => versuche(k, s, a));
}
