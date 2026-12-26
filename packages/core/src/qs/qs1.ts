// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — QS-1: Arbeitsliste, Prüfansicht, Entscheidung, Meldung.
//
// Geprüft wird alles, was von der letzten Version mit bestandener erster Prüfung
// (sonst vom Import) abweicht, auch Änderungen ungeprüfter Vorgänger. Zustand und
// Vier-Augen-Prinzip erzwingt die Datenbank (Migration 012).
import { klassenObjekte, type AttributBeschreibung, type FeatureKlasse } from "../klassen";
import { pruefpunkte } from "../sitzungen/abschluss";
import { pruefeText } from "../sitzungen/entwurf";
import { ApiFehler } from "../sitzungen/fehler";
import type { Aufrufer } from "../sitzungen/rechte";
import { abfrage, ladeEinheit, normSql, tab, type Kontext } from "../sitzungen/sitzung";
import { quoteIdent } from "../workflow/utils";
import { QS_ERGEBNISSE, type EigenerBeitrag, type QsAnsicht, type QsAufgabe, type QsEntscheidung, type QsHinweis, type QsMangel, type QsStand, type QsVergleich } from "./typen";

const MAX_AUFGABEN = 500;
const MAX_MAENGEL = 200;
/** Gemeinsame Fläche, bezogen auf das kleinere Objekt; darunter gilt sie als Zeichenungenauigkeit. */
const UEBERLAPPUNG_AB = 0.05;

const BEFUND_TEXT: Record<string, string> = {
  geometrie_pruefen: "Die Fläche ist ungewöhnlich klein.",
  geometrie_ungueltig: "Die Geometrie ist ungültig.",
  zuordnung_unsicher: "Die Zuordnung zur Arbeitseinheit ist unsicher.",
  beziehung_fehlt: "Das zugehörige Objekt fehlt, z. B. die Grabflur.",
  beziehung_abweichend: "Die Angabe zum zugehörigen Objekt passt nicht zur Lage.",
};

export function pruefeAnmeldung({ person }: Aufrufer): string {
  if (!person) throw new ApiFehler(401, "NICHT_ANGEMELDET", "Bitte anmelden.");
  return person.akteur;
}

export function pruefeQs1Recht(aufrufer: Aufrufer): string {
  const akteur = pruefeAnmeldung(aufrufer);
  if (!aufrufer.person!.berechtigt) throw new ApiFehler(403, "KEIN_RECHT", "Für die Prüfung fehlt das Recht.");
  return akteur;
}

/**
 * Einheiten mit einer Version in der QS, deren Daten die Kommune freigegeben hat (f).
 * Verglichen wird in der ersten Prüfung mit dem öffentlich sichtbaren Stand, in der
 * zweiten mit dem zuletzt endgültig freigegebenen.
 */
export const einheitenSql = (k: Kontext, spalten: string, verbunden = "") => `
  SELECT e.feature_type, c.label, e.einheit_id, e.bezeichnung, k.wp_name, e.state, v.version_nr, v.created_at, v.anzahl_geaendert, v.anzahl, v.kommentar,
         coalesce(CASE e.state WHEN 'qs2_ausstehend' THEN e.freigegeben_version_nr ELSE e.kandidat_version_nr END, 0) AS vergleich, ${spalten}
    FROM ${tab(k, "wf_arbeitseinheiten")} e
    JOIN ${tab(k, "wf_klassen")} c ON c.feature_type = e.feature_type AND c.aktiv
    JOIN ${tab(k, "p2d2_kommunen")} k ON k.id = e.kommune_id
    JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} f ON f.kommune_id = e.kommune_id AND f.feature_type = e.feature_type AND f.kommune_frei
    JOIN ${tab(k, "wf_versionen")} v ON v.feature_type = e.feature_type AND v.einheit_id = e.einheit_id AND v.version_nr = e.qs_version_nr
    ${verbunden}`;

/** $1 Person, $2 Hash des Tokens; ohne Token bleibt vom eigenen Beitrag nur der des Kontos. */
const aufgabenSql = (k: Kontext) => `${einheitenSql(
  k,
  `m.n AS meldungen, m.eigene AS gemeldet, ${quoteIdent(k.schema)}.wf_eigener_beitrag(e.feature_type, e.einheit_id, $1, $2) AS eigene,
         ${quoteIdent(k.schema)}.wf_eigener_beitrag(e.feature_type, e.einheit_id, $1, '') AS eigenes_konto,
         EXISTS (SELECT 1 FROM ${tab(k, "wf_qs_pruefungen")} p JOIN ${tab(k, "wf_versionen")} x USING (feature_type, einheit_id, version_nr)
                  WHERE p.ergebnis = 'vandalismus' AND x.akteur = v.akteur) AS vorbelastet,
         EXISTS (SELECT 1 FROM ${tab(k, "wf_qs_maengel")} q
                  WHERE q.feature_type = e.feature_type AND q.einheit_id = e.einheit_id AND q.erledigt_am IS NULL) AS nachpruefung`,
  `CROSS JOIN LATERAL (SELECT count(*)::int AS n, coalesce(bool_or(x.gemeldet_von = $1), false) AS eigene FROM ${tab(k, "wf_meldungen")} x
                        WHERE x.feature_type = e.feature_type AND x.einheit_id = e.einheit_id AND x.version_nr = v.version_nr AND x.erledigt_am IS NULL) m`,
)} WHERE e.state IN ('qs1_ausstehend', 'gesperrt')`;

const eigenerBeitrag = (z: { eigene: boolean; eigenes_konto: boolean }): EigenerBeitrag => (!z.eigene ? null : z.eigenes_konto ? "konto" : "browser");

const alsAufgabe = (z: any): QsAufgabe => ({
  featureType: z.feature_type,
  klasse: z.label,
  einheitId: z.einheit_id,
  bezeichnung: z.bezeichnung,
  kommune: z.wp_name,
  zustand: z.state,
  versionNr: z.version_nr,
  eingereicht: new Date(z.created_at).toISOString(),
  geaendert: z.anzahl_geaendert,
  anzahl: z.anzahl,
  meldungen: z.meldungen,
  eigene: eigenerBeitrag(z),
  vorbelastet: z.vorbelastet,
  nachpruefung: z.nachpruefung,
});

export async function ladeAufgaben(k: Kontext, aufrufer: Aufrufer, filter: { kommune?: string | null; klasse?: string | null } = {}): Promise<QsAufgabe[]> {
  const akteur = pruefeQs1Recht(aufrufer);
  const zeilen = await abfrage(
    k,
    `${aufgabenSql(k)} AND ($3::text IS NULL OR normalize(k.wp_name::text) = normalize($3::text)) AND ($4::text IS NULL OR e.feature_type = $4::text)
      ORDER BY v.created_at, e.einheit_id LIMIT ${MAX_AUFGABEN}`,
    [akteur, aufrufer.tokenHash, filter.kommune ?? null, filter.klasse ?? null],
  );
  return zeilen.map(alsAufgabe);
}

/** Offene Mängel einer Einheit, für Prüfansicht und Editor. */
export async function ladeMaengel(k: Kontext, featureType: string, einheitId: number): Promise<QsMangel[]> {
  const zeilen = await abfrage(
    k,
    `SELECT feature_id, punkt, beschreibung FROM ${tab(k, "wf_qs_maengel")}
      WHERE feature_type = $1 AND einheit_id = $2 AND erledigt_am IS NULL ORDER BY id`,
    [featureType, einheitId],
  );
  return zeilen.map((z) => ({ feature: z.feature_id, punkt: z.punkt, beschreibung: z.beschreibung }));
}

/**
 * Alle Features der Version neben dem Vergleichsstand. $1 Einheit, $2 Version,
 * $3 Vergleichsversion. Sperrvermerke gelten auch hier: Im offenen Modus kann
 * niemand gesperrte Angaben geändert haben, zu prüfen gibt es daran nichts.
 */
function vergleichSql(k: Kontext, klasse: FeatureKlasse, attribute: AttributBeschreibung[]): string {
  const o = klassenObjekte(klasse);
  const wert = (a: AttributBeschreibung, ausdruck: string) => `CASE WHEN '${a.name}' = ANY (sv.attribute) THEN NULL ELSE ${ausdruck} END`;
  const alt = (spalte: string) => `CASE WHEN v.version_id IS NULL THEN f.${spalte} ELSE v.${spalte} END`;
  return `
    SELECT n.${o.fkSpalte} AS id, n.geom AS neu, ${alt("geom")} AS alt, n.geom IS DISTINCT FROM ${alt("geom")} AS verlegt,
           coalesce(n.herkunft_attribute->>'geom' = 'osm', false) AS aus_osm,
           ${attribute.map((a) => `${wert(a, `n.${a.name}`)} AS n_${a.name}, ${wert(a, alt(a.name))} AS a_${a.name}`).join(", ")}
      FROM ${tab(k, o.versionen)} n
      JOIN ${tab(k, o.tabelle)} f ON f.p2d2_uuid = n.${o.fkSpalte}
      LEFT JOIN ${tab(k, o.versionen)} v ON v.${o.fkSpalte} = n.${o.fkSpalte} AND v.einheit_id = $1 AND v.version_nr = $3
      LEFT JOIN ${tab(k, "wf_sperrvermerke")} sv ON sv.feature_type = '${klasse.featureType}' AND sv.feature_id = n.${o.fkSpalte}
     WHERE n.einheit_id = $1 AND n.version_nr = $2 AND (sv.feature_id IS NULL OR sv.attribute IS NOT NULL)`;
}

export async function ladeAnsicht(k: Kontext, aufrufer: Aufrufer, featureType: string, einheitId: number): Promise<QsAnsicht> {
  const akteur = pruefeAnmeldung(aufrufer);
  const { klasse } = await ladeEinheit(k, featureType, einheitId, "offen");
  const [e] = await abfrage(k, `${aufgabenSql(k)} AND e.feature_type = $3 AND e.einheit_id = $4`, [akteur, aufrufer.tokenHash, featureType, einheitId]);
  if (!e) throw new ApiFehler(409, "ZUSTAND_UNZULAESSIG", "Diese Arbeitseinheit wartet nicht auf die erste Prüfung.");
  const pruefer = aufrufer.person!.berechtigt;
  const [vergleich, maengel] = await Promise.all([ladeVergleich(k, klasse, e), ladeMaengel(k, featureType, einheitId)]);
  return {
    ...vergleich,
    zustand: e.state,
    darfEntscheiden: pruefer && !e.eigene,
    darfOeffnen: pruefer && e.state === "qs1_ausstehend",
    eigene: eigenerBeitrag(e),
    // Hinweise auf andere Personen sind nur für die Prüfung bestimmt
    vorbelastet: pruefer && e.vorbelastet,
    meldungen: pruefer ? e.meldungen : 0,
    gemeldet: e.gemeldet,
    maengel,
    pruefpunkte: pruefpunkte(klasse),
  };
}

/** `e` ist eine Zeile aus `einheitenSql`. */
export async function ladeVergleich(k: Kontext, klasse: FeatureKlasse, e: any): Promise<QsVergleich> {
  const o = klassenObjekte(klasse);
  const attribute = klasse.attribute.filter((a) => a.klasse !== "intern");
  const anders = attribute.map((a) => `${normSql(a, `x.n_${a.name}`)} IS DISTINCT FROM ${normSql(a, `x.a_${a.name}`)}`);
  const flaechig = klasse.geometrie.endsWith("Polygon");
  const basis = `WITH x AS MATERIALIZED (${vergleichSql(k, klasse, attribute)}),
    y AS MATERIALIZED (SELECT x.*, ARRAY[${anders.join(", ")}] AS anders FROM x)`;
  const werte = [e.einheit_id, e.version_nr, e.vergleich];
  const [geaendert, uebrige, [gesamt], befunde] = await Promise.all([
    abfrage(
      k,
      `${basis}
       SELECT y.*, ST_AsGeoJSON(y.neu, 17) AS neu_json, ST_AsGeoJSON(y.alt, 17) AS alt_json,
              ${flaechig ? "ST_Area(y.alt::geography) AS flaeche_alt, ST_Area(y.neu::geography) AS flaeche_neu," : ""}
              CASE WHEN y.verlegt THEN greatest(
                ST_Distance(ST_Centroid(y.alt::geography), ST_Centroid(y.neu::geography)),
                (SELECT max(ST_Distance(p.geom::geography, y.alt::geography)) FROM ST_DumpPoints(y.neu) p)) END AS verschiebung,
              y.verlegt AND NOT coalesce(ST_Covers(e.gebiet, ST_PointOnSurface(y.neu)), true) AS ausserhalb,
              ${
                flaechig
                  ? `CASE WHEN y.verlegt THEN (SELECT count(*)::int FROM y z WHERE z.id <> y.id AND z.neu && y.neu
                       AND ST_Area(ST_Intersection(z.neu, y.neu)) > ${UEBERLAPPUNG_AB} * least(ST_Area(z.neu), ST_Area(y.neu))) ELSE 0 END`
                  : "0"
              } AS ueberlappungen
         FROM y JOIN ${tab(k, "wf_arbeitseinheiten")} e ON e.einheit_id = $1
        WHERE y.verlegt OR true = ANY (y.anders) ORDER BY y.n_${klasse.titel}, y.id`,
      werte,
    ),
    abfrage(k, `${basis} SELECT ST_AsGeoJSON(neu, 9) AS json, count(*)::int AS n FROM y WHERE NOT verlegt AND NOT true = ANY (anders) GROUP BY neu`, werte),
    abfrage(
      k,
      `SELECT ARRAY[ST_XMin(r.box), ST_YMin(r.box), ST_XMax(r.box), ST_YMax(r.box)] AS ausdehnung, r.n - r.einzeln AS stapel,
              (SELECT ST_AsGeoJSON(gebiet, 9) FROM ${tab(k, "wf_arbeitseinheiten")} WHERE einheit_id = $1) AS grenze
         FROM (SELECT ST_Extent(g.geom) AS box, sum(g.n)::int AS n, (count(*) FILTER (WHERE g.n = 1))::int AS einzeln
                 FROM (SELECT geom, count(*) AS n FROM ${tab(k, o.versionen)} WHERE einheit_id = $1 AND version_nr = $2 GROUP BY geom) g) r`,
      [e.einheit_id, e.version_nr],
    ),
    abfrage(
      k,
      `SELECT b.feature_id AS id, b.art FROM ${tab(k, "wf_befunde")} b JOIN ${tab(k, "wf_einheit_mitglieder")} m USING (feature_type, feature_id)
        WHERE m.feature_type = $1 AND m.einheit_id = $2 ORDER BY b.art`,
      [klasse.featureType, e.einheit_id],
    ),
  ]);

  const befundeJe = new Map<string, QsHinweis[]>();
  for (const b of befunde) befundeJe.set(b.id, [...(befundeJe.get(b.id) ?? []), { art: "befund", text: BEFUND_TEXT[b.art] ?? b.art }]);
  const stand = (z: any, art: "n" | "a"): QsStand => ({
    geometrie: JSON.parse(art === "n" ? z.neu_json : z.alt_json),
    attribute: Object.fromEntries(
      attribute.map((a) => {
        const w = z[`${art}_${a.name}`];
        return [a.name, w === null ? null : a.typ === "zahl" ? Number(w) : w instanceof Date ? w.toISOString().slice(0, 10) : w];
      }),
    ),
  });
  return {
    featureType: klasse.featureType,
    einheitId: e.einheit_id,
    bezeichnung: e.bezeichnung,
    kommune: e.wp_name,
    versionNr: e.version_nr,
    vergleichVersionNr: e.vergleich,
    eingereicht: new Date(e.created_at).toISOString(),
    kommentar: e.kommentar,
    anzahl: e.anzahl,
    imStapel: gesamt.stapel,
    grenze: gesamt.grenze && JSON.parse(gesamt.grenze),
    ausdehnung: gesamt.ausdehnung,
    geaendert: geaendert.map((z) => ({
      id: z.id,
      titel: z[`n_${klasse.titel}`] === null ? null : String(z[`n_${klasse.titel}`]),
      neu: stand(z, "n"),
      alt: stand(z, "a"),
      geaendert: { geometrie: z.verlegt, attribute: attribute.filter((_, i) => z.anders[i]).map((a) => a.name) },
      masse: { flaecheAltM2: z.flaeche_alt ?? null, flaecheNeuM2: z.flaeche_neu ?? null, verschiebungM: z.verschiebung },
      lageAusOsm: z.aus_osm,
      hinweise: [
        ...(z.ausserhalb ? [{ art: "ausserhalb" as const, text: "Liegt außerhalb der Arbeitseinheit." }] : []),
        ...(z.ueberlappungen > 0
          ? [{ art: "ueberlappung" as const, text: `Überlappt ${z.ueberlappungen === 1 ? "ein anderes Objekt" : `${z.ueberlappungen} andere Objekte`}.` }]
          : []),
        ...(befundeJe.get(z.id) ?? []),
      ],
    })),
    unveraendert: uebrige.map((z) => ({ geometrie: JSON.parse(z.json), anzahl: z.n })),
  };
}

export const istVersion = (wert: unknown): wert is number => Number.isInteger(wert) && (wert as number) > 0 && (wert as number) < 2 ** 31;

export function textOder422(wert: unknown, feld: string): string | null {
  const text = pruefeText(wert, 500);
  if ("grund" in text) throw new ApiFehler(422, "KOMMENTAR_UNGUELTIG", `${feld}: ${text.grund}.`);
  return text.wert;
}

/** Prüft die Anfrage; wirft 400 oder 422. */
export function pruefeEntscheidung(klasse: Pick<FeatureKlasse, "osm">, body: unknown): Required<QsEntscheidung> {
  const { versionNr, ergebnis, checkliste, kommentar, maengel } = (body ?? {}) as Record<string, unknown>;
  if (!istVersion(versionNr) || !QS_ERGEBNISSE.includes(ergebnis as never)) {
    throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", `versionNr und ergebnis (${QS_ERGEBNISSE.join(", ")}) sind erforderlich.`);
  }
  const punkte = pruefpunkte(klasse);
  if (ergebnis === "bestanden") {
    const eingabe = (typeof checkliste === "object" && checkliste !== null ? checkliste : {}) as Record<string, unknown>;
    const fehlend = punkte.filter((p) => eingabe[p] !== true);
    if (fehlend.length > 0) throw new ApiFehler(422, "PRUEFLISTE_UNVOLLSTAENDIG", "Die Prüfliste ist nicht vollständig bestätigt.", { fehlend });
  }
  const liste: QsMangel[] = [];
  if (ergebnis === "maengel") {
    if (!Array.isArray(maengel) || maengel.length === 0 || maengel.length > MAX_MAENGEL) {
      throw new ApiFehler(422, "MAENGEL_FEHLEN", `Bitte einen bis ${MAX_MAENGEL} Mängel beschreiben.`);
    }
    for (const m of maengel as (Partial<QsMangel> | null)[]) {
      const beschreibung = textOder422(m?.beschreibung, "Mangel");
      const feature = m?.feature ?? null;
      if (!beschreibung || !punkte.includes(m!.punkt!) || !(feature === null || istFeatureId(feature))) {
        throw new ApiFehler(422, "MAENGEL_FEHLEN", "Jeder Mangel braucht einen Prüfpunkt und eine Beschreibung.");
      }
      liste.push({ feature, punkt: m!.punkt!, beschreibung });
    }
  }
  return {
    versionNr,
    ergebnis: ergebnis as QsEntscheidung["ergebnis"],
    checkliste: ergebnis === "bestanden" ? Object.fromEntries(punkte.map((p) => [p, true as const])) : {},
    kommentar: textOder422(kommentar, "Kommentar"),
    maengel: liste,
  };
}

export const istFeatureId = (wert: unknown): wert is string => typeof wert === "string" && /^[0-9a-f-]{36}$/.test(wert);

export async function pruefeMitglieder(k: Kontext, featureType: string, einheitId: number, features: string[]): Promise<void> {
  const [{ fremd }] = await abfrage(
    k,
    `SELECT EXISTS (SELECT 1 FROM jsonb_array_elements_text($1::text::jsonb) f WHERE NOT EXISTS (
       SELECT 1 FROM ${tab(k, "wf_einheit_mitglieder")} m WHERE m.feature_type = $2 AND m.einheit_id = $3 AND m.feature_id::text = f)) AS fremd`,
    [JSON.stringify(features), featureType, einheitId],
  );
  if (fremd) throw new ApiFehler(422, "NICHT_MITGLIED", "Das genannte Objekt gehört nicht zur Arbeitseinheit.");
}

export async function entscheide(k: Kontext, aufrufer: Aufrufer, featureType: string, einheitId: number, body: unknown): Promise<{ zustand: string }> {
  const akteur = pruefeQs1Recht(aufrufer);
  const { klasse } = await ladeEinheit(k, featureType, einheitId, "offen");
  const e = pruefeEntscheidung(klasse, body);
  await pruefeMitglieder(k, featureType, einheitId, e.maengel.flatMap((m) => m.feature ?? []));
  const [{ zustand }] = await abfrage(
    k,
    `SELECT ${quoteIdent(k.schema)}.wf_qs1_entscheiden($1, $2, $3, $4, $5, $6, $7::text::jsonb, $8, $9::text::jsonb) AS zustand`,
    [
      featureType,
      einheitId,
      e.versionNr,
      e.ergebnis,
      akteur,
      aufrufer.tokenHash,
      e.ergebnis === "bestanden" ? JSON.stringify(e.checkliste) : null,
      e.kommentar,
      JSON.stringify(e.maengel),
    ],
  );
  return { zustand };
}

/** Nimmt die Fertigmeldung in beiden Prüfungen zurück; das ist keine Freigabe und geht deshalb auch beim eigenen Beitrag. */
export async function oeffneWieder(k: Kontext, aufrufer: Aufrufer, featureType: string, einheitId: number, body: unknown): Promise<{ zustand: string }> {
  const akteur = pruefeQs1Recht(aufrufer);
  await ladeEinheit(k, featureType, einheitId, "geschuetzt");
  const versionNr = (body as { versionNr?: unknown } | null)?.versionNr;
  if (!istVersion(versionNr)) throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "versionNr ist erforderlich.");
  const [{ zustand }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_wieder_oeffnen($1, $2, $3, $4) AS zustand`, [featureType, einheitId, versionNr, akteur]);
  return { zustand };
}

/** Meldung durch ein angemeldetes Konto; ab der vierten ist die Einheit gesperrt. */
export async function meldeSpam(k: Kontext, aufrufer: Aufrufer, featureType: string, einheitId: number, body: unknown): Promise<{ gesperrt: boolean }> {
  const akteur = pruefeAnmeldung(aufrufer);
  await ladeEinheit(k, featureType, einheitId, "offen");
  const { versionNr, grund } = (body ?? {}) as Record<string, unknown>;
  if (!istVersion(versionNr)) throw new ApiFehler(400, "ANFRAGE_UNGUELTIG", "versionNr ist erforderlich.");
  const [{ gesperrt }] = await abfrage(k, `SELECT ${quoteIdent(k.schema)}.wf_spam_melden($1, $2, $3, $4, $5) AS gesperrt`, [
    featureType,
    einheitId,
    versionNr,
    akteur,
    textOder422(grund, "Grund"),
  ]);
  return { gesperrt };
}
