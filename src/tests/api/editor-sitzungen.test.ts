// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Integrationstests der Sitzungs-API gegen eine echte Stage
//
// Übersprungen ohne P2D2_TEST_URL. Sonst wie der Server zu setzen: P2D2_STAGE,
// P2D2_JOB_TOKEN, DB_*, SESSION_SECRET, OIDC_ISSUER. Voraussetzung sind die
// Demodaten (Grabflure und Gräber in Köln).
//
// Die Tests legen Sitzungen und Versionen an drei Arbeitseinheiten an und
// entfernen genau diese wieder; Einheiten in Benutzung führen zum Abbruch.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { solveChallenge } from "altcha-lib";
import { DOMParser } from "@xmldom/xmldom";
import postgres from "postgres";
import { ERKLAERUNG_FASSUNG } from "@p2d2/core/erklaerung";
import { ABSCHLUSSPUNKTE, PRUEFPUNKTE, ladeEinheit, type Kontext } from "@p2d2/core/sitzungen";
import { applySessionCookie } from "../../lib/auth/session";

vi.mock("astro:env/server", () => ({ SESSION_SECRET: process.env.SESSION_SECRET ?? "x", OIDC_CLIENT_ID: "x" }));

const { P2D2_TEST_URL: URL_BASIS, P2D2_STAGE: STAGE, P2D2_JOB_TOKEN: JOB_TOKEN, OIDC_ISSUER } = process.env;
const AKTEUR = "test#ap2";

let sql: postgres.Sql<{}>;
const q = <T = any>(text: string, werte: unknown[] = []): Promise<T[]> => sql.unsafe(text, werte as any[]) as any;

// ------------------------------------------------------------------- Aufrufe

type Antwort = { status: number; body: any; headers: Headers; ms: number };
async function ruf(methode: string, pfad: string, cookie: string | null, body?: unknown, kopf: Record<string, string> = {}): Promise<Antwort> {
  const t = performance.now();
  const r = await fetch(`${URL_BASIS}${pfad}`, {
    method: methode,
    headers: { ...(methode === "GET" ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}), ...kopf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  return { status: r.status, body: /json/.test(r.headers.get("content-type") ?? "") ? JSON.parse(text) : text || null, headers: r.headers, ms: performance.now() - t };
}

async function anmelden(name: string, roles: string[], wpName: string, erklaerung?: string): Promise<string> {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const r = await applySessionCookie(new Response(null), {
    userId: `${AKTEUR}-${name}`,
    userName: name,
    displayName: name,
    email: "test@example.org",
    roles,
    memberships: [{ type: "kommune", key: "test", role: "verwaltung", wp_name: wpName }],
    erklaerung,
    expiresAt: Math.floor(Date.now() / 1000) + 3600,
  });
  log.mockRestore();
  return r.headers.get("set-cookie")!.split(";")[0];
}

const geoeffnet = new Set<number>();
async function oeffnen(einheit: Einheit, cookie: string | null, extra: Record<string, unknown> = {}): Promise<Antwort> {
  const r = await ruf("POST", "/api/editor/sessions", cookie, { klasse: einheit.klasse, einheit: einheit.id, modus: "geschuetzt", erklaerung: ERKLAERUNG_FASSUNG, ...extra });
  if (r.status === 201) geoeffnet.add(r.body.sessionId);
  return r;
}

async function altcha(): Promise<string> {
  const c = (await ruf("GET", "/api/altcha/challenge?zweck=sitzung", null)).body;
  const loesung = await solveChallenge(c.challenge, c.salt, c.algorithm, 50_000).promise;
  return btoa(JSON.stringify({ ...c, number: loesung!.number }));
}

const job = (token = JOB_TOKEN) => ruf("POST", "/api/workflow/jobs/tick", null, undefined, { Authorization: `Bearer ${token}` });
const pfad = (id: number, rest = "") => `/api/editor/sessions/${id}${rest}`;
const PRUEFLISTE = Object.fromEntries(PRUEFPUNKTE.map((p) => [p, true]));

// ------------------------------------------------------------------ Testdaten

interface Einheit { klasse: string; id: number; anzahl: number; state: string; head: number; qs: number | null; frei: number | null; kandidat: number | null }
const TABELLEN: Record<string, { tabelle: string; fk: string }> = {
  grabflur: { tabelle: "p2d2_grabflure", fk: "grabflur_id" },
  grab: { tabelle: "p2d2_graeber", fk: "grab_id" },
};
let flure: Einheit, klein: Einheit, gross: Einheit;
let verwaltung: string, fremd: string, andereKommune: string, ohneRolle: string;

async function einheit(bedingung: string): Promise<Einheit> {
  const [e] = await q(`SELECT e.feature_type AS klasse, e.einheit_id AS id, n.anzahl, e.state, e.head_version_nr AS head, e.qs_version_nr AS qs, e.freigegeben_version_nr AS frei, e.kandidat_version_nr AS kandidat
    FROM wf_arbeitseinheiten e JOIN (SELECT einheit_id, count(*)::int AS anzahl FROM wf_einheit_mitglieder GROUP BY 1) n USING (einheit_id)
    WHERE ${bedingung} LIMIT 1`);
  const [{ belegt }] = await q("SELECT count(*)::int AS belegt FROM wf_sessions WHERE einheit_id = $1 AND state IN ('active', 'paused')", [e.id]);
  if (belegt || e.state !== "unbearbeitet") throw new Error(`Einheit ${e.id} ist in Benutzung, Test abgebrochen`);
  return e;
}

/** Entfernt die Sitzungen dieses Laufs samt Folgen und setzt die Einheiten zurück. */
async function aufraeumen(): Promise<void> {
  const reste = await q("SELECT id FROM wf_sessions WHERE akteur LIKE $1", [`%#${AKTEUR}-%`]);
  const ids = `{${[...geoeffnet, ...reste.map((r) => r.id)].join(",")}}`;
  for (let versuch = 1; ; versuch++) {
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe("SET LOCAL lock_timeout = '3s'");
        const x = (text: string) => tx.unsafe(text, [ids]);
        for (const { tabelle } of Object.values(TABELLEN)) {
          await x(`DELETE FROM ${tabelle}_versionen WHERE session_id = ANY ($1::text::bigint[])`);
          await x(`DELETE FROM ${tabelle}_entwurf WHERE session_id = ANY ($1::text::bigint[])`);
        }
        await x("DELETE FROM p2d2_beziehungen_versionen b USING wf_versionen v WHERE v.session_id = ANY ($1::text::bigint[]) AND b.einheit_id = v.einheit_id AND b.version_nr = v.version_nr");
        await tx.unsafe("SET LOCAL p2d2.testdaten_loeschen = 'on'");
        await x("DELETE FROM wf_freigaben f USING wf_versionen v WHERE v.session_id = ANY ($1::text::bigint[]) AND f.einheit_id = v.einheit_id AND f.version_nr = v.version_nr");
        await x("DELETE FROM wf_versionen WHERE session_id = ANY ($1::text::bigint[])");
        await x("DELETE FROM wf_protokoll WHERE session_id = ANY ($1::text::bigint[])");
        await x("DELETE FROM wf_sessions WHERE id = ANY ($1::text::bigint[])");
        await tx.unsafe("DELETE FROM wf_sperrvermerke WHERE erfasst_von = $1", [AKTEUR]);
        // Entscheidungen, Meldungen und Fristen der QS hängen an keiner Sitzung
        const einheiten = `{${[flure, klein, gross].filter(Boolean).map((e) => e.id).join(",")}}`;
        await tx.unsafe("DELETE FROM wf_protokoll WHERE created_by = $1 OR created_by LIKE $2 OR (created_by IN ('system:meldungen', 'system:job', 'system:feed') AND (details->>'einheit_id')::int = ANY ($3::text::int[]))", [AKTEUR, `%#${AKTEUR}-%`, einheiten]);
        for (const e of [flure, klein, gross].filter(Boolean)) {
          await tx.unsafe("UPDATE wf_arbeitseinheiten SET state = $2, head_version_nr = $3, qs_version_nr = $4, freigegeben_version_nr = $5, kandidat_version_nr = $6 WHERE einheit_id = $1", [e.id, e.state, e.head, e.qs, e.frei, e.kandidat] as any[]);
        }
      });
      geoeffnet.clear();
      return;
    } catch (e) {
      if (versuch === 8) throw e;
      await new Promise((weiter) => setTimeout(weiter, 2000));
    }
  }
}

/** Entwurf aus einem Feature der API: nur bearbeitbare Attribute, um `dx` Grad verschoben. */
function entwurf(f: any, seq: number, attribute: Record<string, unknown>, dx = 0.0000012345678): any {
  const schiebe = (c: any): any => (typeof c[0] === "number" ? [c[0] + dx, c[1]] : c.map(schiebe));
  return { type: "Feature", id: f.id, seq, geometry: { ...f.geometry, coordinates: schiebe(f.geometry.coordinates) }, properties: attribute };
}
const flur = (f: any, seq: number, nr: string | null = "T1", dx?: number) => entwurf(f, seq, { flur_nr: nr, fh_name: f.properties.fh_name }, dx);
const GRAB_GESCHUETZT = ["grabnummer", "vorname", "nachname", "geburtsdatum", "sterbedatum", "grabflur", "grabart", "anzahl_grabstellen", "sperrung", "grabstaette_status", "bestattungsart", "probleme"];
const GRAB_OFFEN = GRAB_GESCHUETZT.slice(0, 5);
const grab = (f: any, seq: number, felder = GRAB_GESCHUETZT) => entwurf(f, seq, { ...Object.fromEntries(felder.map((n) => [n, f.properties[n]])), grabnummer: `T${seq}` });

const version = async (sessionId: number) =>
  (await q("SELECT v.version_nr, v.basis_version_nr, v.herkunft, v.publikationsfaehig, v.anzahl, v.anzahl_geaendert, v.akteur, e.state, s.state AS sitzung FROM wf_sessions s JOIN wf_arbeitseinheiten e USING (einheit_id) LEFT JOIN wf_versionen v ON v.session_id = s.id WHERE s.id = $1", [sessionId]))[0];
const zeige = (was: string, ms: number) => console.info(`[Messwert] ${was}: ${(ms / 1000).toFixed(2)} s`);

describe.skipIf(!URL_BASIS)("Sitzungs-API", () => {
  beforeAll(async () => {
    const { DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD } = process.env;
    sql = postgres({ host: DB_HOST, port: Number(DB_PORT), database: DB_NAME, user: DB_USER, password: DB_PASSWORD, max: 3, onnotice: () => {}, connection: { search_path: `p2d2_${STAGE},public` } });
    await aufraeumen(); // Reste eines abgebrochenen Laufs
    // Nur unberührte Einheiten: An den übrigen arbeitet vielleicht gerade jemand
    const frisch = "e.state = 'unbearbeitet' AND e.head_version_nr = 0";
    // Mit ungültigen Geometrien aus der Lieferung, die „Freigabe im geschützten Modus“ repariert
    const ungueltig = "(SELECT count(*) FROM v_grabflure_bearbeitung f WHERE f.einheit_id = e.einheit_id AND NOT ST_IsValid(f.geom))";
    flure = await einheit(`e.feature_type = 'grabflur' AND ${frisch} AND ${ungueltig} > 0 ORDER BY n.anzahl, e.einheit_id`);
    klein = await einheit(`e.feature_type = 'grab' AND ${frisch} AND n.anzahl BETWEEN 5 AND 40 ORDER BY n.anzahl, e.einheit_id`);
    gross = await einheit(`e.feature_type = 'grab' AND ${frisch} ORDER BY n.anzahl DESC`);
    verwaltung = await anmelden("verwaltung", ["verwaltung"], "de-Köln");
    fremd = await anmelden("fremd", ["verwaltung"], "de-Köln");
    andereKommune = await anmelden("bonn", ["verwaltung"], "de-Bonn");
    ohneRolle = await anmelden("editor", ["editor"], "de-Köln");
  });
  afterAll(async () => {
    await aufraeumen();
    await sql.end();
  });

  it("führt frühere Editor-Adressen aus dem Masterportal nach der Lage zum Friedhof", async () => {
    // So ruft das Portal auf: Name der Fläche in OSM, Ausdehnung als Rechteck ihrer UTM-Koordinaten
    const ziel = async (name: string, extent: string, typ = "cemetery") => {
      const suche = new URLSearchParams({ wp_name: "de-Köln", container_type: typ, name, extent, projection: "EPSG:25832", osm_admin_level: "8" });
      const r = await fetch(`${URL_BASIS}/feature-editor/${encodeURIComponent(name)}?${suche}`, { redirect: "manual" });
      return new URL(r.headers.get("location")!, URL_BASIS).pathname;
    };
    const { deutz, nord, neu } = Object.fromEntries((await q("SELECT CASE bezeichnung WHEN 'Deutz' THEN 'deutz' WHEN 'Nordfriedhof' THEN 'nord' WHEN 'Rheinkassel' THEN 'rhein' ELSE 'neu' END AS n, einheit_id FROM wf_arbeitseinheiten WHERE feature_type = 'grabflur'")).map((z) => [z.n, `/editor/grabflure/grabflur/${z.einheit_id}`]));
    expect(await ziel("Deutzer Friedhof", "6.9841923,50.9212966,6.9918274,50.928817")).toBe(deutz);
    expect(await ziel("Nordfriedhof", "6.93745,50.97539,6.94635,50.97905")).toBe(nord);
    expect(await ziel("Nordfriedhof (neuer Teil)", "6.93205,50.97689,6.94272,50.98411")).toBe(neu);
    // Ohne Daten an dieser Stelle, ohne brauchbare Ausdehnung, kein Friedhof
    expect(await ziel("Melatenfriedhof", "6.909,50.935,6.923,50.944")).toBe("/");
    for (const extent of ["", "1,2,3", "a,b,c,d", "6.99,50.93,6.98,50.92"]) expect(await ziel("Deutzer Friedhof", extent)).toBe("/");
    expect(await ziel("Deutz", "6.9841923,50.9212966,6.9918274,50.928817", "administrative")).toBe("/");
  });

  describe("geschützter Modus", () => {
    let id: number;
    let features: any[];

    it("öffnet nur mit Anmeldung, Rolle und Mitgliedschaft in der Kommune", async () => {
      expect((await oeffnen(flure, null)).status).toBe(401);
      expect((await oeffnen(flure, ohneRolle)).body.error).toBe("KEIN_RECHT");
      expect((await oeffnen(flure, andereKommune)).body.error).toBe("FREMDE_KOMMUNE");
      expect((await oeffnen({ ...flure, id: 999999 }, verwaltung)).status).toBe(404);
      expect((await oeffnen({ ...flure, klasse: "gibtesnicht" }, verwaltung)).status).toBe(404);
      expect((await oeffnen(flure, verwaltung, { basisVersion: 77 })).body.error).toBe("MODUS_ODER_BASIS");

      const r = await oeffnen(flure, verwaltung);
      expect(r.status).toBe(201);
      expect(r.body).toMatchObject({ klasse: "grabflur", modus: "geschuetzt", zustand: "active", basisVersion: 0, letzteSeq: 0 });
      expect(r.body.mitglieder).toHaveLength(flure.anzahl);
      id = r.body.sessionId;
      const [s] = await q("SELECT akteur, started_by FROM wf_sessions WHERE id = $1", [id]);
      expect(s).toEqual({ akteur: `${OIDC_ISSUER}#${AKTEUR}-verwaltung`, started_by: `${OIDC_ISSUER}#${AKTEUR}-verwaltung` });
    });

    it("verlangt die Beitragserklärung in gültiger Fassung, aus der Anfrage oder dem Profil", async () => {
      const ohne = { erklaerung: undefined };
      for (const extra of [ohne, { erklaerung: "2020-01" }, { erklaerung: true }]) {
        const r = await oeffnen(flure, verwaltung, extra);
        expect(r.status).toBe(422);
        expect(r.body).toMatchObject({ error: "ERKLAERUNG_FEHLT", fassung: ERKLAERUNG_FASSUNG });
      }
      // Auch ohne Konto, und zwar vor der ALTCHA-Prüfung
      expect((await oeffnen(klein, null, { modus: "offen", ...ohne })).body.error).toBe("ERKLAERUNG_FEHLT");
      const [s] = await q("SELECT erklaerung_fassung, erklaerung_herkunft FROM wf_sessions WHERE id = $1", [id]);
      expect(s).toEqual({ erklaerung_fassung: ERKLAERUNG_FASSUNG, erklaerung_herkunft: "sitzung" });

      const rollen = ["verwaltung"];
      const alt = await anmelden("profil", rollen, "de-Köln", "2020-01");
      expect((await oeffnen(gross, alt, ohne)).body.error).toBe("ERKLAERUNG_FEHLT");
      const mitProfil = await anmelden("profil", rollen, "de-Köln", ERKLAERUNG_FASSUNG);
      const r = await oeffnen(gross, mitProfil, ohne);
      expect(r.status).toBe(201);
      const [p] = await q("SELECT erklaerung_fassung, erklaerung_herkunft FROM wf_sessions WHERE id = $1", [r.body.sessionId]);
      expect(p).toEqual({ erklaerung_fassung: ERKLAERUNG_FASSUNG, erklaerung_herkunft: "profil" });
      expect((await ruf("DELETE", pfad(r.body.sessionId), mitProfil)).status).toBeLessThan(300);
    });

    it("lehnt eine zweite Sitzung ab und nennt der eigenen Person ihre Sitzung", async () => {
      const andere = await oeffnen(flure, fremd);
      expect(andere.status).toBe(409);
      expect(andere.body).toMatchObject({ error: "EINHEIT_BELEGT", ablauf: expect.any(String) });
      expect(andere.body).not.toHaveProperty("eigeneSitzung");
      expect((await oeffnen(flure, verwaltung)).body.eigeneSitzung).toBe(id);
    });

    it("lässt nur die Inhaberin zu", async () => {
      for (const [methode, rest, body] of [["GET", ""], ["GET", "/features"], ["GET", "/wiederherstellen"], ["POST", "/herzschlag"], ["DELETE", ""], ["PUT", "/entwurf", {}], ["POST", "/abschluss", {}]] as const) {
        expect((await ruf(methode, pfad(id, rest), fremd, body)).body.error, `${methode} ${rest}`).toBe("FREMDE_SITZUNG");
        expect((await ruf(methode, pfad(id, rest), null, body)).status, `${methode} ${rest}`).toBe(401);
      }
      expect((await ruf("GET", pfad(id), verwaltung)).status).toBe(200);
      expect((await ruf("GET", pfad(2 ** 40), verwaltung)).status).toBe(404);
    });

    it("liefert die Features in voller Genauigkeit und ohne interne Attribute", async () => {
      const r = await ruf("GET", pfad(id, "/features"), verwaltung);
      features = r.body.features;
      expect(features).toHaveLength(flure.anzahl);
      expect(Object.keys(features[0].properties)).toEqual(["flur_nr", "fh_nr", "fh_name"]);
      const [{ gleich }] = await q("SELECT bool_and(ST_GeomFromGeoJSON(f->>'geometry') = g.geom) AS gleich FROM jsonb_array_elements($1::text::jsonb) f JOIN p2d2_grabflure g ON g.p2d2_uuid = (f->>'id')::uuid", [JSON.stringify(features)]);
      expect(gleich).toBe(true);
    });

    it("verlängert mit dem Lebenszeichen", async () => {
      await q("UPDATE wf_sessions SET state = 'paused', expires_at = now() + interval '1 minute' WHERE id = $1", [id]);
      const r = await ruf("POST", pfad(id, "/herzschlag"), verwaltung);
      expect(r.body.zustand).toBe("active");
      expect(new Date(r.body.ablauf).getTime()).toBeGreaterThan(Date.now() + 25 * 60_000);
    });

    it("speichert Entwürfe exakt und behält bei veralteter seq den neueren Stand", async () => {
      const neu = [flur(features[0], 5, "T5"), flur(features[1], 5, "Ä<&>\"' 5")];
      const r = await ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: neu });
      expect(r.body).toMatchObject({ gespeichert: 2, veraltet: [], letzteSeq: 5 });
      const alt = await ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: [flur(features[0], 4, "T4")] });
      expect(alt.body).toMatchObject({ gespeichert: 1, veraltet: [features[0].id], letzteSeq: 5 });

      const stand = (await ruf("GET", pfad(id, "/wiederherstellen"), verwaltung)).body;
      expect(stand.letzteSeq).toBe(5);
      const nachId = new Map(stand.features.map((f: any) => [f.id, f]));
      expect(nachId.size).toBe(2);
      for (const f of neu) {
        expect(nachId.get(f.id)).toMatchObject({ seq: 5, osmAbgeleitet: false, geometry: f.geometry, properties: f.properties });
      }
    });

    it("speichert gleichzeitige Entwürfe nacheinander", async () => {
      const r = await Promise.all([11, 12, 13].map((seq) => ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: [flur(features[2], seq, `T${seq}`)] })));
      expect(r.map((x) => x.status)).toEqual([200, 200, 200]);
      const [z] = await q("SELECT seq, flur_nr FROM p2d2_grabflure_entwurf WHERE session_id = $1 AND feature_id = $2", [id, features[2].id]);
      expect(z).toEqual({ seq: 13, flur_nr: "T13" });
    });

    it("lehnt unzulässige Angaben mit Feldliste ab", async () => {
      const f = features[3];
      const r = await ruf("PUT", pfad(id, "/entwurf"), verwaltung, {
        features: [
          { ...flur(f, 20), properties: { flur_nr: "x".repeat(21), fh_nr: "1", id_intern: 1, quatsch: 1 } },
          { ...flur({ ...f, id: "00000000-0000-4000-8000-000000000000" }, 20) },
        ],
      });
      expect(r.status).toBe(422);
      expect(r.body.felder.map((x: any) => [x.feld, x.grund])).toEqual([
        ["fh_nr", "hier nicht bearbeitbar"],
        ["id_intern", "unbekanntes Attribut"],
        ["quatsch", "unbekanntes Attribut"],
        ["flur_nr", "höchstens 20 Zeichen"],
        ["fh_name", "fehlt (null für leer)"],
        ["id", "gehört nicht zur Sitzung"],
      ]);
    });

    it("bricht mit Entwürfen nur ausdrücklich ab", async () => {
      expect((await ruf("DELETE", pfad(id), verwaltung)).body.error).toBe("ENTWUERFE_VORHANDEN");
    });

    it("nimmt schreibende Aufrufe nur mit JSON-Content-Type an", async () => {
      const r = await fetch(`${URL_BASIS}${pfad(id, "/herzschlag")}`, { method: "POST", headers: { Cookie: verwaltung } });
      expect([403, 415]).toContain(r.status); // 403: Herkunftsprüfung im Produktions-Build
    });

    it("wartet auf eine belegte Einheit und meldet dann 503", async () => {
      await sql.begin(async (tx) => {
        await tx.unsafe("SELECT 1 FROM wf_arbeitseinheiten WHERE einheit_id = $1 FOR UPDATE", [flure.id]);
        const r = await ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: false });
        expect(r.status).toBe(503);
        expect(r.body).toEqual({ error: "BELEGT", message: expect.any(String) });
        expect(r.headers.get("retry-after")).toBe("2");
      });
    });

    it("meldet fehlende Entwürfe, statt sie zu verlieren", async () => {
      const r = await ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: false, letzteSeq: 99 });
      expect(r.body).toMatchObject({ error: "ENTWURF_FEHLT", letzteSeq: 13 });
    });

    it("bildet eine Version nur aus geänderten Features, auch bei doppeltem Aufruf genau eine", async () => {
      // Feature 3 gleicht der Basis und zählt nicht als Änderung
      const gleich = await ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: [flur(features[3], 21, features[3].properties.flur_nr, 0)] });
      expect(gleich.status).toBe(200);
      const [a, b] = await Promise.all([1, 2].map(() => ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: false, kommentar: "Test <&>" })));
      expect(a.body).toEqual({ versionNr: 1, geaendert: 3, zustand: "bearbeitet" });
      expect(b.body).toEqual(a.body);
      expect(await version(id)).toMatchObject({ version_nr: 1, herkunft: "abschluss", anzahl: flure.anzahl, anzahl_geaendert: 3, state: "bearbeitet", sitzung: "completed" });
      const zeilen = await q("SELECT grabflur_id AS id, flur_nr, ST_AsGeoJSON(geom, 17)::json AS g FROM p2d2_grabflure_versionen WHERE session_id = $1", [id]);
      expect(zeilen).toHaveLength(flure.anzahl);
      const erste = zeilen.find((z) => z.id === features[0].id);
      expect(erste).toMatchObject({ flur_nr: "T5", g: flur(features[0], 5).geometry });
    });

    it("antwortet nach dem Ende mit 410", async () => {
      for (const [methode, rest, body] of [["GET", "/features"], ["POST", "/herzschlag"], ["DELETE", ""], ["PUT", "/entwurf", { features: [flur(features[0], 30)] }], ["POST", "/abschluss", { publikationsfaehig: true, pruefliste: PRUEFLISTE }]] as const) {
        expect((await ruf(methode, pfad(id, rest), verwaltung, body)).status, `${methode} ${rest}`).toBe(410);
      }
    });
  });

  describe("Freigabe im geschützten Modus", () => {
    let id: number;
    let ungueltig: string[];

    it("verlangt die vollständige Prüfliste", async () => {
      const r = await oeffnen(flure, verwaltung);
      expect(r.body.basisVersion).toBe(1);
      id = r.body.sessionId;
      const ohne = await ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: true, pruefliste: { ...PRUEFLISTE, zuordnung: false } });
      expect(ohne.status).toBe(422);
      expect(ohne.body).toMatchObject({ error: "PRUEFLISTE_UNVOLLSTAENDIG", fehlend: ["zuordnung"] });
    });

    it("nennt ungültige Geometrien", async () => {
      const r = await ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: true, pruefliste: PRUEFLISTE });
      expect(r.status).toBe(422);
      const erwartet = await q("SELECT p2d2_uuid::text AS id FROM v_grabflure_bearbeitung WHERE einheit_id = $1 AND NOT ST_IsValid(geom)", [flure.id]);
      expect(r.body).toMatchObject({ error: "GEOMETRIE_UNGUELTIG", anzahl: erwartet.length, features: erwartet.map(() => ({ grund: expect.any(String), position: [expect.any(Number), expect.any(Number)] })) });
      ungueltig = r.body.features.map((f: any) => f.feature);
      expect([...ungueltig].sort()).toEqual(erwartet.map((z) => z.id).sort());
      expect((await q("SELECT abschluss, state FROM wf_sessions WHERE id = $1", [id]))[0]).toEqual({ abschluss: null, state: "active" });
    });

    it("gibt nach der Reparatur frei", async () => {
      const { features } = (await ruf("GET", pfad(id, "/features"), verwaltung)).body;
      const repariert = [];
      for (const fehlerhaft of ungueltig) {
        const f = features.find((x: any) => x.id === fehlerhaft);
        // Mit Rand, denn manche Flächen der Lieferung bestehen nur aus einer Linie
        const [{ g }] = await q("SELECT ST_AsGeoJSON(ST_ConvexHull(ST_Buffer(geom::geography, 1)::geometry), 17)::json AS g FROM p2d2_grabflure WHERE p2d2_uuid = $1", [fehlerhaft]);
        repariert.push({ ...flur(f, 1, f.properties.flur_nr), geometry: g, osmAbgeleitet: true });
      }
      expect((await ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: repariert })).status).toBe(200);
      const r = await ruf("POST", pfad(id, "/abschluss"), verwaltung, { publikationsfaehig: true, pruefliste: PRUEFLISTE });
      expect(r.body).toEqual({ versionNr: 2, geaendert: ungueltig.length, zustand: "qs2_ausstehend" });
      const [v] = await q("SELECT v.herkunft_attribute, w.pruefliste FROM p2d2_grabflure_versionen v JOIN wf_versionen w USING (session_id) WHERE v.session_id = $1 AND v.grabflur_id = $2", [id, ungueltig[0]]);
      expect(v).toEqual({ herkunft_attribute: { geom: "osm" }, pruefliste: Object.fromEntries(ABSCHLUSSPUNKTE.map((p) => [p, true])) });

      // In der zweiten Prüfung weiter zu bearbeiten; nach einem Abbruch steht sie wieder dort
      const wieder = await oeffnen(flure, verwaltung);
      expect(wieder.status).toBe(201);
      expect((await ruf("DELETE", pfad(wieder.body.sessionId), verwaltung)).status).toBeLessThan(300);
      expect(await q("SELECT state FROM wf_arbeitseinheiten WHERE einheit_id = $1", [flure.id])).toEqual([{ state: "qs2_ausstehend" }]);
    });
  });

  describe("offener Modus", () => {
    let id: number;
    let cookie: string;
    let loesung: string;
    let gesperrt: { ganz: string; teil: string };

    it("öffnet mit ALTCHA und speichert vom Token nur den Hash", async () => {
      const ids = (await q("SELECT feature_id AS id FROM wf_einheit_mitglieder WHERE einheit_id = $1 ORDER BY 1", [klein.id])).map((z) => z.id);
      gesperrt = { ganz: ids[0], teil: ids[1] };
      await q("INSERT INTO wf_sperrvermerke (feature_type, feature_id, attribute, erfasst_von) VALUES ('grab', $1, NULL, $3), ('grab', $2, '{grabnummer}', $3)", [gesperrt.ganz, gesperrt.teil, AKTEUR]);

      expect((await oeffnen(klein, null, { modus: "offen" })).body).toMatchObject({ error: "ALTCHA_UNGUELTIG", grund: "fehlt" });
      loesung = await altcha();
      const r = await oeffnen(klein, null, { modus: "offen", altcha: loesung });
      expect(r.status).toBe(201);
      id = r.body.sessionId;
      expect(r.body.mitglieder).toHaveLength(klein.anzahl - 1);
      const gesetzt = r.headers.get("set-cookie")!;
      expect(gesetzt).toMatch(/HttpOnly/i);
      expect(gesetzt).toMatch(/SameSite=Strict/i);
      cookie = gesetzt.split(";")[0];
      const token = cookie.split("=")[1];
      const [s] = await q("SELECT akteur, inhaber_hash, row_to_json(s)::text AS alles FROM wf_sessions s WHERE id = $1", [id]);
      expect(s.akteur).toBe(`anon#${s.inhaber_hash.slice(0, 12)}`);
      expect(s.alles).not.toContain(token);
    });

    it("setzt die Freigabe der Kommune voraus", async () => {
      // Der Server sieht die Änderung nicht: Sie bleibt in einer Transaktion, die zurückgerollt wird
      const zurueck = new Error("ROLLBACK");
      const ergebnis: unknown[] = [];
      const lauf = sql.begin(async (tx) => {
        await tx.unsafe("SET LOCAL lock_timeout = '3s'");
        const k = { schema: `p2d2_${STAGE}`, db: { begin: (fn: any) => tx.savepoint(fn) } } as unknown as Kontext;
        const lade = (e: Einheit, modus: "offen" | "geschuetzt") => ladeEinheit(k, e.klasse, e.id, modus).then((r) => r.wpName, (f) => f.code);
        ergebnis.push(await lade(klein, "offen"));
        await tx.unsafe("UPDATE wf_veroeffentlichungsfreigaben SET kommune_frei = false, geaendert_von = $1 WHERE feature_type = 'grab'", [AKTEUR]);
        ergebnis.push(await lade(klein, "offen"), await lade(klein, "geschuetzt"), await lade(flure, "offen"));
        await tx.unsafe("DELETE FROM wf_veroeffentlichungsfreigaben WHERE feature_type = 'grab'");
        ergebnis.push(await lade(klein, "offen"));
        throw zurueck;
      });
      await expect(lauf).rejects.toBe(zurueck);
      expect(ergebnis).toEqual(["de-Köln", "EINHEIT_UNBEKANNT", "de-Köln", "de-Köln", "EINHEIT_UNBEKANNT"]);
    });

    it("löst eine Aufgabe nur einmal ein und erlaubt eine Sitzung je Token", async () => {
      expect((await oeffnen(flure, null, { modus: "offen", altcha: loesung })).body.grund).toBe("bereits verwendet");
      const zweite = await oeffnen(gross, cookie, { modus: "offen", altcha: await altcha() });
      expect(zweite.body).toMatchObject({ error: "SITZUNG_VORHANDEN", eigeneSitzung: id });
    });

    it("weist fremde Aufrufer ab", async () => {
      expect((await ruf("GET", pfad(id), null)).status).toBe(403);
      expect((await ruf("GET", pfad(id), verwaltung)).status).toBe(403);
      expect((await ruf("GET", pfad(id), `p2d2_bearbeitung=${"A".repeat(43)}`)).status).toBe(403);
    });

    it("verbirgt Gesperrtes und erhält dessen Werte", async () => {
      const { features } = (await ruf("GET", pfad(id, "/features"), cookie)).body;
      expect(features.map((f: any) => f.id)).not.toContain(gesperrt.ganz);
      const teil = features.find((f: any) => f.id === gesperrt.teil);
      expect(teil.properties).not.toHaveProperty("grabnummer");

      const ohne = GRAB_OFFEN.slice(1);
      const e = entwurf(teil, 1, Object.fromEntries(ohne.map((n) => [n, teil.properties[n]])));
      const verboten = await ruf("PUT", pfad(id, "/entwurf"), cookie, { features: [{ ...e, properties: { ...e.properties, grabnummer: "X", probleme: null } }, { ...e, id: gesperrt.ganz }] });
      expect(verboten.status).toBe(422);
      expect(verboten.body.felder.map((f: any) => [f.feature, f.feld])).toEqual([[gesperrt.teil, "grabnummer"], [gesperrt.teil, "probleme"], [gesperrt.ganz, "id"]]);

      const tage = { ...e.properties, vorname: "  Zoë\n😀 ", geburtsdatum: "1583-01-01", sterbedatum: "1945-04-30" };
      expect((await ruf("PUT", pfad(id, "/entwurf"), cookie, { features: [{ ...e, properties: tage }] })).status).toBe(200);
      // Der Sperrvermerk entfällt vor dem Abschluss: Der Wert muss trotzdem bleiben
      await q("DELETE FROM wf_sperrvermerke WHERE feature_id = $1", [gesperrt.teil]);
      const r = await ruf("POST", pfad(id, "/abschluss"), cookie, { publikationsfaehig: false });
      expect(r.body).toEqual({ versionNr: 1, geaendert: 1, zustand: "bearbeitet" });
      const [v] = await q("SELECT v.grabnummer = f.grabnummer AS gleich, v.vorname, v.geburtsdatum::text, v.sterbedatum::text, w.akteur FROM p2d2_graeber_versionen v JOIN p2d2_graeber f ON f.p2d2_uuid = v.grab_id JOIN wf_versionen w USING (session_id) WHERE v.session_id = $1 AND v.grab_id = $2", [id, gesperrt.teil]);
      expect(v).toMatchObject({ gleich: true, vorname: "Zoë\n😀", geburtsdatum: "1583-01-01", sterbedatum: "1945-04-30", akteur: expect.stringMatching(/^anon#/) });
    });

    it("endet ohne Änderung ohne Version", async () => {
      const r = await oeffnen(klein, cookie, { modus: "offen", altcha: await altcha() });
      expect(r.body.basisVersion).toBe(1);
      const ende = await ruf("POST", pfad(r.body.sessionId, "/abschluss"), cookie, { publikationsfaehig: false });
      expect(ende.body).toEqual({ versionNr: null, geaendert: 0, zustand: "bearbeitet" });
      expect(await version(r.body.sessionId)).toMatchObject({ version_nr: null, sitzung: "aborted", state: "bearbeitet" });
    });

    it("bricht ab", async () => {
      const r = await oeffnen(klein, cookie, { modus: "offen", altcha: await altcha() });
      expect((await ruf("DELETE", pfad(r.body.sessionId), cookie)).status).toBe(204);
      expect(await version(r.body.sessionId)).toMatchObject({ version_nr: null, sitzung: "aborted", state: "bearbeitet" });
    });

    it("gibt auch ohne Änderung frei", async () => {
      const r = await oeffnen(klein, cookie, { modus: "offen", altcha: await altcha() });
      const ende = await ruf("POST", pfad(r.body.sessionId, "/abschluss"), cookie, { publikationsfaehig: true });
      expect(ende.body).toEqual({ versionNr: 2, geaendert: 0, zustand: "qs1_ausstehend" });
      expect(await version(r.body.sessionId)).toMatchObject({ publikationsfaehig: true, anzahl: klein.anzahl, basis_version_nr: 1 });
    });
  });

  describe("Job", () => {
    const ablaufen = (id: number) => q("UPDATE wf_sessions SET last_active = now() - interval '1 hour', expires_at = now() - interval '1 second' WHERE id = $1", [id]);

    it("verlangt das Service-Token", async () => {
      expect((await job("falsch")).status).toBe(401);
      expect((await ruf("POST", "/api/workflow/jobs/tick", verwaltung)).status).toBe(401);
    });

    it("pausiert, schließt mit und ohne Entwurf und läuft nicht doppelt", async () => {
      const mit = (await oeffnen(gross, verwaltung)).body.sessionId;
      const features = (await ruf("GET", pfad(mit, "/features"), verwaltung)).body.features;
      expect((await ruf("PUT", pfad(mit, "/entwurf"), verwaltung, { features: features.slice(0, 3).map((f: any) => grab(f, 1)) })).status).toBe(200);
      await aufEinheitFreigeben(flure);
      await aufEinheitFreigeben(klein);
      const ohne = (await oeffnen(flure, verwaltung)).body.sessionId;
      const still = (await oeffnen(klein, verwaltung)).body.sessionId;
      await q("UPDATE wf_sessions SET last_active = now() - interval '3 minutes' WHERE id = $1", [still]);
      await ablaufen(mit);
      await ablaufen(ohne);

      const laeufe = await Promise.all([job(), job()]);
      expect(laeufe.map((r) => r.status)).toEqual([200, 200]);
      const getan = laeufe.filter((r) => !r.body.uebersprungen);
      expect(getan.flatMap((r) => r.body.fehler)).toEqual([]);
      expect(getan.reduce((n, r) => n + r.body.versionen, 0)).toBe(1);
      expect(getan.reduce((n, r) => n + r.body.ohneVersion, 0)).toBe(1);
      zeige("Job mit Timeout der größten Einheit", Math.max(...laeufe.map((r) => r.ms)));

      expect(await version(mit)).toMatchObject({ herkunft: "timeout", publikationsfaehig: false, anzahl_geaendert: 3, state: "bearbeitet", sitzung: "completed" });
      expect(await version(ohne)).toMatchObject({ version_nr: null, sitzung: "expired" });
      expect(await version(still)).toMatchObject({ version_nr: null, sitzung: "paused", state: "in_bearbeitung" });
      // Wer zu spät abschließt, erfährt vom Timeout, statt eine Freigabe zu vermuten
      const spaet = await ruf("POST", pfad(mit, "/abschluss"), verwaltung, { publikationsfaehig: false });
      expect(spaet.body).toMatchObject({ error: "SITZUNG_BEENDET", zustand: "completed" });
      expect((await ruf("DELETE", pfad(still), verwaltung)).status).toBe(204);
    });

    it("gibt eine abgelaufene Einheit beim nächsten Öffnen frei", async () => {
      for (const e of [flure, klein]) await aufEinheitFreigeben(e);
      const offen = async (e: Einheit, extra: Record<string, unknown> = {}) => oeffnen(e, null, { modus: "offen", altcha: await altcha(), ...extra });

      // Ohne Entwurf: die Einheit ist sofort frei
      const leer = (await oeffnen(flure, verwaltung)).body.sessionId;
      expect((await offen(flure)).body).toMatchObject({ error: "EINHEIT_BELEGT" });
      await ablaufen(leer);
      const danach = await offen(flure, { basisVersion: 0 });
      expect(danach.status).toBe(201);
      expect(await version(leer)).toMatchObject({ version_nr: null, sitzung: "expired" });

      // Mit Entwurf: Er wird Version, und die veraltete Basis wird abgelehnt
      const mit = (await oeffnen(klein, verwaltung)).body.sessionId;
      const { features } = (await ruf("GET", pfad(mit, "/features"), verwaltung)).body;
      expect((await ruf("PUT", pfad(mit, "/entwurf"), verwaltung, { features: [grab(features[0], 1)] })).status).toBe(200);
      await ablaufen(mit);
      const veraltet = await offen(klein, { basisVersion: 0 });
      const gesichert = await version(mit);
      expect(gesichert).toMatchObject({ herkunft: "timeout", publikationsfaehig: false, anzahl_geaendert: 1, sitzung: "completed" });
      expect(veraltet).toMatchObject({ status: 409, body: { error: "STAND_GEAENDERT", versionNr: gesichert.version_nr } });
    });

    /** Beendet die QS aus den vorigen Tests, damit die Einheit wieder zu öffnen ist. */
    const aufEinheitFreigeben = (e: Einheit) => q("UPDATE wf_arbeitseinheiten SET state = 'bearbeitet', qs_version_nr = NULL WHERE einheit_id = $1", [e.id]);
  });

  // ---- offene Beiträge zur kleinen Einheit, für beide Prüfungen
  const token = async (cookie: string | null) => {
    const r = await oeffnen(klein, cookie, { modus: "offen", altcha: await altcha() });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const gesetzt = r.headers.get("set-cookie")?.split(";")[0];
    return { id: r.body.sessionId as number, cookie: [cookie, gesetzt].filter(Boolean).join("; ") };
  };
  /** Offene Version: ein Grab umbenannt, ein anderes um etwa einen Meter verschoben. */
  const einreichen = async (cookie: string | null = null, publikationsfaehig = true) => {
    const s = await token(cookie);
    const { features } = (await ruf("GET", pfad(s.id, "/features"), s.cookie)).body;
    const verschoben = entwurf(features[1], 2, Object.fromEntries(GRAB_OFFEN.map((n) => [n, features[1].properties[n]])), 0.0000142);
    await ruf("PUT", pfad(s.id, "/entwurf"), s.cookie, { features: [{ ...grab(features[0], 1, GRAB_OFFEN), geometry: features[0].geometry }, verschoben] });
    const ende = await ruf("POST", pfad(s.id, "/abschluss"), s.cookie, { publikationsfaehig, kommentar: "Bitte prüfen" });
    expect(ende.status, JSON.stringify(ende.body)).toBe(200);
    return { ...s, versionNr: ende.body.versionNr as number, ids: [features[0].id, features[1].id] as string[] };
  };

  describe("erste Prüfung (QS-1)", () => {
    const qs = (rest = "") => `/api/qs/1/grab/${klein.id}${rest}`;
    const entscheide = (cookie: string | null, body: unknown) => ruf("POST", qs("/entscheidung"), cookie, body);
    const bestanden = (versionNr: number) => ({ versionNr, ergebnis: "bestanden", checkliste: PRUEFLISTE });
    let pruefer: string, zweiter: string;
    let erste: Awaited<ReturnType<typeof einreichen>>;

    beforeAll(async () => {
      await aufraeumen();
      pruefer = await anmelden("pruefer", ["qs1_reviewer"], "de-Bonn");
      zweiter = await anmelden("zweiter", ["qs1_reviewer"], "de-Bonn");
      erste = await einreichen();
    });
    afterAll(aufraeumen);

    it("zeigt Arbeitsliste und Entscheidung nur mit Prüfrecht", async () => {
      expect((await ruf("GET", "/api/qs/1/aufgaben", null)).status).toBe(401);
      expect((await ruf("GET", "/api/qs/1/aufgaben", verwaltung)).body.error).toBe("KEIN_RECHT");
      expect((await entscheide(verwaltung, bestanden(1))).body.error).toBe("KEIN_RECHT");
      const { aufgaben } = (await ruf("GET", "/api/qs/1/aufgaben?klasse=grab&kommune=de-K%C3%B6ln", pruefer)).body;
      expect(aufgaben.find((a: any) => a.einheitId === klein.id)).toMatchObject({ versionNr: 1, geaendert: 2, anzahl: klein.anzahl, eigene: null, nachpruefung: false, vorbelastet: false, meldungen: 0 });
      expect((await ruf("GET", "/api/qs/1/aufgaben?kommune=de-Bonn", pruefer)).body.aufgaben).toEqual([]);
    });

    it("stellt geänderte Objekte dem freigegebenen Stand gegenüber", async () => {
      expect((await ruf("GET", qs(), null)).status).toBe(401);
      const { body } = await ruf("GET", qs(), pruefer);
      expect(body).toMatchObject({ versionNr: 1, vergleichVersionNr: 0, kommentar: "Bitte prüfen", darfEntscheiden: true, eigene: null, maengel: [], pruefpunkte: [...PRUEFPUNKTE] });
      const [umbenannt, verschoben] = erste.ids.map((id) => body.geaendert.find((f: any) => f.id === id));
      expect(body.geaendert).toHaveLength(2);
      expect(umbenannt).toMatchObject({ titel: "T1", geaendert: { geometrie: false, attribute: ["grabnummer"] }, neu: { attribute: { grabnummer: "T1" } }, masse: { verschiebungM: null } });
      expect(umbenannt.neu.attribute).not.toHaveProperty("gkey");
      expect(verschoben.geaendert).toEqual({ geometrie: true, attribute: [] });
      expect(verschoben.masse.verschiebungM).toBeGreaterThan(0.9);
      expect(verschoben.masse.verschiebungM).toBeLessThan(1.1);
      expect(verschoben.masse.flaecheNeuM2).toBeCloseTo(verschoben.masse.flaecheAltM2, 3);
      expect(body.unveraendert.reduce((n: number, u: any) => n + u.anzahl, 0)).toBe(klein.anzahl - 2);
      expect((await ruf("GET", qs(), ohneRolle)).body.darfEntscheiden).toBe(false);
      expect((await ruf("GET", `/api/qs/1/grab/${gross.id}`, pruefer)).body.error).toBe("ZUSTAND_UNZULAESSIG");
      expect((await ruf("GET", "/api/qs/1/grab/999999", pruefer)).status).toBe(404);
    });

    it("erzwingt das Vier-Augen-Prinzip", async () => {
      const selbst = `${pruefer}; ${erste.cookie}`;
      expect((await ruf("GET", qs(), selbst)).body).toMatchObject({ eigene: "browser", darfEntscheiden: false });
      for (const body of [bestanden(1), { versionNr: 1, ergebnis: "vandalismus" }, { versionNr: 1, ergebnis: "maengel", maengel: [{ feature: null, punkt: "attribute", beschreibung: "x" }] }]) {
        const r = await entscheide(selbst, body);
        expect([r.status, r.body.error]).toEqual([403, "EIGENER_BEITRAG"]);
      }
      expect(await version(erste.id)).toMatchObject({ state: "qs1_ausstehend" });
    });

    it("unterscheidet Konten im selben Browser", async () => {
      await aufraeumen();
      const { cookie } = await einreichen(zweiter);
      const browser = cookie.split("; ").at(-1);
      expect((await ruf("GET", qs(), cookie)).body).toMatchObject({ eigene: "konto", darfEntscheiden: false });
      expect((await ruf("GET", qs(), zweiter)).body).toMatchObject({ eigene: "konto", darfEntscheiden: false });
      expect((await ruf("GET", qs(), `${pruefer}; ${browser}`)).body).toMatchObject({ eigene: null, darfEntscheiden: true });
      await aufraeumen();
      erste = await einreichen();
    });

    it("prüft die Entscheidung", async () => {
      const mangel = { feature: erste.ids[0], punkt: "attribute", beschreibung: "falsch" };
      const faelle: [unknown, number, string][] = [
        [{ versionNr: 1, ergebnis: "bestanden", checkliste: { ...PRUEFLISTE, attribute: false } }, 422, "PRUEFLISTE_UNVOLLSTAENDIG"],
        [{ versionNr: 1, ergebnis: "maengel" }, 422, "MAENGEL_FEHLEN"],
        [{ versionNr: 1, ergebnis: "maengel", maengel: [{ ...mangel, beschreibung: " " }] }, 422, "MAENGEL_FEHLEN"],
        [{ versionNr: 1, ergebnis: "maengel", maengel: [null] }, 422, "MAENGEL_FEHLEN"],
        [{ versionNr: 1, ergebnis: "maengel", maengel: [{ ...mangel, feature: "00000000-0000-4000-8000-000000000000" }] }, 422, "NICHT_MITGLIED"],
        [{ versionNr: 1, ergebnis: "gut" }, 400, "ANFRAGE_UNGUELTIG"],
        [{ ...bestanden(2) }, 409, "ZUSTAND_UNZULAESSIG"],
        [{ versionNr: 1, ergebnis: "sperre_aufgehoben" }, 409, "ZUSTAND_UNZULAESSIG"],
      ];
      for (const [body, status, code] of faelle) {
        const r = await entscheide(pruefer, body);
        expect([r.status, r.body.error], JSON.stringify(body)).toEqual([status, code]);
      }
    });

    it("lehnt mit Mängeln ab, prüft nach und erkennt angemeldete Beitragende", async () => {
      const maengel = [{ feature: erste.ids[0], punkt: "attribute", beschreibung: "Nummer <b>falsch</b>" }];
      expect((await entscheide(pruefer, { versionNr: 1, ergebnis: "maengel", maengel })).body).toEqual({ zustand: "qs1_abgelehnt" });

      // Angemeldet, aber im offenen Modus: Das Konto wird auch ohne das Cookie erkannt
      const zweite = await einreichen(zweiter);
      expect(zweite.versionNr).toBe(2);
      expect((await ruf("GET", qs(), zweiter)).body).toMatchObject({ eigene: "konto", maengel });
      expect((await entscheide(zweiter, bestanden(2))).body.error).toBe("EIGENER_BEITRAG");
      const [s] = await q("SELECT row_to_json(s)::text AS alles FROM wf_sessions s WHERE id = $1", [zweite.id]);
      expect(s.alles).not.toContain("zweiter");
      // Das Konto hat den Beitrag übernommen: Der anonyme Vorgänger sperrt seinen Browser nicht mehr
      expect((await ruf("GET", qs(), `${pruefer}; ${erste.cookie}`)).body).toMatchObject({ eigene: null, darfEntscheiden: true });

      const { aufgaben } = (await ruf("GET", "/api/qs/1/aufgaben", pruefer)).body;
      expect(aufgaben.find((a: any) => a.einheitId === klein.id)).toMatchObject({ versionNr: 2, nachpruefung: true });
      const gleichzeitig = await Promise.all([1, 2, 3].map(() => entscheide(pruefer, bestanden(2))));
      expect(gleichzeitig.map((r) => r.status).sort()).toEqual([200, 409, 409]);
      expect(gleichzeitig.find((r) => r.status === 200)!.body).toEqual({ zustand: "qs2_ausstehend" });
      expect(await q("SELECT 1 FROM wf_qs_maengel WHERE einheit_id = $1 AND erledigt_am IS NULL", [klein.id])).toHaveLength(0);
    });

    it("sperrt nach vier Meldungen, entsperrt und verwirft Vandalismus", async () => {
      await aufraeumen();
      const s = await einreichen();
      const melde = (cookie: string | null) => ruf("POST", qs("/meldung"), cookie, { versionNr: 1, grund: "Werbung" });
      expect((await melde(null)).status).toBe(401);
      const konten = await Promise.all([1, 2, 3, 4].map((n) => anmelden(`konto${n}`, ["editor"], "de-Köln")));
      const antworten = [];
      for (const konto of [konten[0], ...konten]) antworten.push((await melde(konto)).body.gesperrt);
      expect(antworten).toEqual([false, false, false, false, true]);
      expect((await ruf("GET", qs(), konten[0])).body).toMatchObject({ zustand: "gesperrt", gemeldet: true, meldungen: 0 });
      expect((await ruf("GET", qs(), pruefer)).body).toMatchObject({ gemeldet: false, meldungen: 4 });
      expect((await entscheide(pruefer, bestanden(1))).body.error).toBe("ZUSTAND_UNZULAESSIG");
      expect((await entscheide(pruefer, { versionNr: 1, ergebnis: "sperre_aufgehoben" })).body).toEqual({ zustand: "qs1_ausstehend" });
      expect((await entscheide(pruefer, { versionNr: 1, ergebnis: "vandalismus", kommentar: "Werbung" })).body).toEqual({ zustand: "unbearbeitet" });

      await einreichen(s.cookie);
      const { aufgaben } = (await ruf("GET", "/api/qs/1/aufgaben", pruefer)).body;
      expect(aufgaben.find((a: any) => a.einheitId === klein.id)).toMatchObject({ versionNr: 2, vorbelastet: true });
    });

    it("öffnet auch den eigenen Beitrag wieder, aber nur mit Prüfrecht", async () => {
      await aufraeumen();
      const eigener = await einreichen(zweiter);
      const oeffne = (cookie: string | null, body: unknown, stufe = 1) => ruf("POST", `/api/qs/${stufe}/grab/${klein.id}/oeffnen`, cookie, body);
      expect((await ruf("GET", qs(), zweiter)).body).toMatchObject({ darfEntscheiden: false, darfOeffnen: true });
      expect((await oeffne(null, { versionNr: 1 })).status).toBe(401);
      expect((await oeffne(verwaltung, { versionNr: 1 })).body.error).toBe("KEIN_RECHT");
      expect((await oeffne(zweiter, {})).body.error).toBe("ANFRAGE_UNGUELTIG");
      expect((await oeffne(zweiter, { versionNr: 2 })).body.error).toBe("ZUSTAND_UNZULAESSIG");
      expect((await oeffne(zweiter, { versionNr: eigener.versionNr })).body).toEqual({ zustand: "bearbeitet" });
      expect((await oeffne(zweiter, { versionNr: eigener.versionNr })).body.error).toBe("ZUSTAND_UNZULAESSIG");
      expect((await ruf("GET", qs(), pruefer)).body.error).toBe("ZUSTAND_UNZULAESSIG");
      // Die Änderungen sind noch da, und die Einheit lässt sich wieder bearbeiten
      const s = await oeffnen(klein, verwaltung);
      expect(s.status).toBe(201);
      expect((await ruf("GET", pfad(s.body.sessionId, "/features"), verwaltung)).body.features.find((f: any) => f.id === eigener.ids[0]).properties.grabnummer).toBe("T1");
    });

    it("zeigt die größte Einheit in vertretbarer Zeit", async () => {
      const r = await oeffnen(gross, null, { modus: "offen", altcha: await altcha() });
      const cookie = r.headers.get("set-cookie")!.split(";")[0];
      const { features } = (await ruf("GET", pfad(r.body.sessionId, "/features"), cookie)).body;
      const neu = features.slice(0, 400).map((f: any, i: number) => entwurf(f, i + 1, Object.fromEntries(GRAB_OFFEN.map((n) => [n, f.properties[n]])), 0.00001 * (i + 1)));
      await ruf("PUT", pfad(r.body.sessionId, "/entwurf"), cookie, { features: neu });
      expect((await ruf("POST", pfad(r.body.sessionId, "/abschluss"), cookie, { publikationsfaehig: true })).body.zustand).toBe("qs1_ausstehend");
      const ansicht = await ruf("GET", `/api/qs/1/grab/${gross.id}`, pruefer);
      zeige("Prüfansicht, 400 von 4933 geändert", ansicht.ms);
      expect(ansicht.body.geaendert).toHaveLength(400);
      expect(ansicht.body.imStapel).toBeGreaterThan(4000);
      expect(ansicht.ms).toBeLessThan(5000);
    }, 60_000);
  });

  describe("zweite Prüfung (QS-2)", () => {
    const qs2 = (rest = "") => `/api/qs/2/grab/${klein.id}${rest}`;
    const kuendigeAn = (cookie: string | null, body: Record<string, unknown> = {}) =>
      ruf("POST", "/api/qs/2/ankuendigung", cookie, { einheiten: [{ klasse: "grab", einheit: klein.id, versionNr: 1 }], minuten: 60, ...body });
    const einwand = (cookie: string | null, body: Record<string, unknown> = {}) => ruf("POST", qs2("/einwand"), cookie, { versionNr: 1, beschreibung: "Liegt falsch", ...body });
    const entscheide = (cookie: string | null, id: number, bestaetigt: unknown) => ruf("POST", qs2(`/einwand/${id}`), cookie, { bestaetigt });
    const umap = (kommune = "de-K%C3%B6ln", klasse = "grab") => ruf("GET", `/api/umap/${kommune}/${klasse}.geojson`, null);
    const zustand = async () => (await q("SELECT state FROM wf_arbeitseinheiten WHERE einheit_id = $1", [klein.id]))[0].state;
    const fristVorbei = () => q("UPDATE wf_fristen SET beginnt_am = now() - interval '2 hours', endet_am = now() - interval '1 second' WHERE einheit_id = $1", [klein.id]);
    let exportAdmin: string, osm: string, pruefer: string;
    let erste: Awaited<ReturnType<typeof einreichen>>;

    const inDieQs2 = async () => {
      await aufraeumen();
      erste = await einreichen();
      expect((await umap()).body.features.some((f: any) => f.id === erste.ids[0])).toBe(false);
      const r = await ruf("POST", `/api/qs/1/grab/${klein.id}/entscheidung`, pruefer, { versionNr: 1, ergebnis: "bestanden", checkliste: PRUEFLISTE });
      expect(r.body).toEqual({ zustand: "qs2_ausstehend" });
    };
    const imFeed = () => q("SELECT version_nr, anlass FROM wf_freigaben WHERE einheit_id = $1 AND sichtbar_ab IS NOT NULL ORDER BY version_nr", [klein.id]);
    const aufKarte = async () => (await umap()).body.features.some((f: any) => f.id === erste.ids[0]);
    beforeAll(async () => {
      exportAdmin = await anmelden("export", ["export_admin"], "de-Bonn");
      osm = await anmelden("osm", ["osm"], "de-Bonn");
      pruefer = await anmelden("pruefer", ["qs1_reviewer"], "de-Bonn");
      await inDieQs2();
    });
    afterAll(aufraeumen);

    it("veröffentlicht mit der bestandenen ersten Prüfung im Feed und in den Kartendaten, ohne interne Attribute", async () => {
      expect(await imFeed()).toEqual([{ version_nr: 1, anlass: "erste_pruefung" }]);
      const r = await umap();
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toContain("application/geo+json");
      expect(r.headers.get("access-control-allow-origin")).toBe("*");
      const [andere] = await q("SELECT count(*)::int AS n FROM wf_einheit_mitglieder m JOIN wf_arbeitseinheiten e USING (feature_type, einheit_id) WHERE e.feature_type = 'grab' AND (e.state = 'qs2_ausstehend' OR e.freigegeben_version_nr IS NOT NULL) AND e.einheit_id <> $1", [klein.id]);
      expect(r.body.features).toHaveLength(klein.anzahl + andere.n);
      const f = r.body.features.find((x: any) => x.id === erste.ids[0]);
      expect(f.properties).toMatchObject({ grabnummer: "T1", name: expect.stringContaining("T1") });
      for (const intern of ["gkey", "kommentar", "akteur", "session_id"]) expect(f.properties).not.toHaveProperty(intern);
      expect((await umap("de-Bonn")).status).toBe(404);
      expect((await umap("de-K%C3%B6ln", "gibtesnicht")).status).toBe(404);
    });

    it("zeigt Liste und Ansicht nach Rechten", async () => {
      expect((await ruf("GET", "/api/qs/2/einheiten", null)).status).toBe(401);
      expect((await ruf("GET", "/api/qs/2/einheiten", ohneRolle)).body.error).toBe("KEIN_RECHT");
      const { einheiten } = (await ruf("GET", "/api/qs/2/einheiten?klasse=grab&kommune=de-K%C3%B6ln", exportAdmin)).body;
      expect(einheiten.find((e: any) => e.einheitId === klein.id)).toMatchObject({ versionNr: 1, geaendert: 2, demodaten: true, frist: null, einwaende: 0 });
      expect((await ruf("GET", qs2(), null)).status).toBe(401);
      const { body } = await ruf("GET", qs2(), osm);
      expect(body).toMatchObject({ versionNr: 1, vergleichVersionNr: 0, demodaten: true, frist: null, einwaende: [], darfMelden: true, darfEntscheiden: false });
      expect(body.geaendert).toHaveLength(2);
      expect((await ruf("GET", qs2(), verwaltung)).body).toMatchObject({ darfMelden: false, darfEntscheiden: true });
      expect((await ruf("GET", qs2(), andereKommune)).body).toMatchObject({ darfEntscheiden: false });
      expect((await ruf("GET", `/api/qs/2/grab/${gross.id}`, osm)).body.error).toBe("ZUSTAND_UNZULAESSIG");
    });

    it("startet die Frist einmal und nur mit gültigen Angaben", async () => {
      expect((await kuendigeAn(null)).status).toBe(401);
      for (const cookie of [osm, pruefer, verwaltung]) expect((await kuendigeAn(cookie)).body.error).toBe("KEIN_RECHT");
      const einheit = { klasse: "grab", einheit: klein.id, versionNr: 1 };
      const faelle: [Record<string, unknown>, number, string][] = [
        [{ einheiten: [] }, 400, "ANFRAGE_UNGUELTIG"],
        [{ einheiten: [null] }, 400, "ANFRAGE_UNGUELTIG"],
        [{ minuten: 0 }, 422, "FRIST_UNGUELTIG"],
        [{ minuten: 1e9 }, 422, "FRIST_UNGUELTIG"],
        [{ url: "http://example.org" }, 422, "LINK_UNGUELTIG"],
        [{ url: "javascript:alert(1)" }, 422, "LINK_UNGUELTIG"],
        [{ einheiten: [{ ...einheit, versionNr: 2 }] }, 409, "ZUSTAND_UNZULAESSIG"],
        // Eine unzulässige Einheit verhindert die ganze Ankündigung
        [{ einheiten: [einheit, { ...einheit, einheit: gross.id }] }, 409, "ZUSTAND_UNZULAESSIG"],
      ];
      for (const [body, status, code] of faelle) {
        const r = await kuendigeAn(exportAdmin, body);
        expect([r.status, r.body.error], JSON.stringify(body)).toEqual([status, code]);
      }
      expect(await q("SELECT 1 FROM wf_fristen WHERE einheit_id = $1", [klein.id])).toHaveLength(0);

      const gleichzeitig = await Promise.all([1, 2].map(() => kuendigeAn(exportAdmin)));
      expect(gleichzeitig.map((r) => r.status).sort()).toEqual([200, 409]);
      const { endet } = gleichzeitig.find((r) => r.status === 200)!.body;
      expect(Math.abs(Date.parse(endet) - Date.now() - 3_600_000)).toBeLessThan(60_000);
      expect((await ruf("GET", qs2(), osm)).body.frist).toMatchObject({ endet, url: null });
    });

    it("hält mit einem Einwand die Freigabe auf und gibt danach frei", async () => {
      expect((await einwand(verwaltung)).body.error).toBe("KEIN_RECHT");
      expect((await einwand(osm, { beschreibung: " " })).body.error).toBe("BESCHREIBUNG_FEHLT");
      expect((await einwand(osm, { feature: "x" })).status).toBe(400);
      expect((await einwand(osm, { feature: "00000000-0000-4000-8000-000000000000" })).body.error).toBe("NICHT_MITGLIED");
      expect((await einwand(osm, { versionNr: 2 })).status).toBe(409);
      const { status, body } = await einwand(osm, { feature: erste.ids[1] });
      expect(status).toBe(201);
      expect((await ruf("GET", qs2(), osm)).body.einwaende).toMatchObject([{ id: body.id, feature: erste.ids[1], beschreibung: "Liegt falsch" }]);

      await fristVorbei();
      expect((await job()).status).toBe(200);
      expect(await zustand()).toBe("qs2_ausstehend");

      for (const cookie of [osm, exportAdmin, andereKommune]) expect((await entscheide(cookie, body.id, false)).body.error).toBe("KEIN_RECHT");
      expect((await entscheide(verwaltung, body.id, "ja")).status).toBe(400);
      expect((await entscheide(verwaltung, 999999999, false)).status).toBe(404);
      expect((await entscheide(verwaltung, body.id, false)).body).toEqual({ zustand: "qs2_ausstehend" });
      expect((await entscheide(verwaltung, body.id, true)).status).toBe(409);

      expect((await job()).body.freigegeben).toBeGreaterThanOrEqual(1);
      expect(await zustand()).toBe("exportbereit");
      expect(await aufKarte()).toBe(true);
      expect(await imFeed()).toHaveLength(1);
      expect((await einwand(osm)).status).toBe(409);
    });

    it("veröffentlicht die Freigabe im Feed der Kommune", async () => {
      const [f] = await q("SELECT freigabe_id::int AS id, sha256 FROM wf_freigaben WHERE einheit_id = $1", [klein.id]);
      const nutzlast = await ruf("GET", `/api/freigaben/${f.id}.geojson`, null);
      expect(nutzlast.headers.get("content-type")).toContain("application/geo+json");
      expect(nutzlast.body.features).toHaveLength(klein.anzahl);
      const objekt = () => nutzlast.body.features.find((x: any) => x.id === erste.ids[0]);
      expect(objekt().properties).toMatchObject({ grabnummer: "T1", "p2d2:aenderung": "neu" });
      expect(objekt().properties).toHaveProperty("nachname");
      expect(objekt().properties).not.toHaveProperty("gkey");
      const etag = nutzlast.headers.get("etag")!;
      expect((await ruf("GET", `/api/freigaben/${f.id}.geojson`, null, undefined, { "If-None-Match": `W/${etag}` })).status).toBe(304);
      expect((await ruf("GET", "/api/freigaben/999999999.geojson", null)).status).toBe(404);

      for (const pfad of ["/feeds/de-K%C3%B6ln.atom", "/feeds/de-K%C3%B6ln/grab.atom"]) {
        const feed = await ruf("GET", pfad, null);
        expect(feed.headers.get("content-type")).toContain("application/atom+xml");
        const doc = new DOMParser().parseFromString(feed.body, "text/xml");
        const eintrag = Array.from(doc.getElementsByTagName("entry")).find((e) => e.getElementsByTagName("id")[0].textContent!.endsWith(`:freigabe:${f.id}`))!;
        expect(eintrag.getElementsByTagName("title")[0].textContent).toMatch(/^Demodaten · Gräber · .+ · Version 1$/);
        const [sued, west, nord, ost] = eintrag.getElementsByTagName("georss:box")[0].textContent!.split(" ").map(Number);
        expect(sued).toBeGreaterThan(50);
        expect(west).toBeLessThan(8);
        expect(nord > sued && ost > west).toBe(true);
        expect(new URL(eintrag.getElementsByTagName("link")[0].getAttribute("href")!).pathname).toBe(`/api/freigaben/${f.id}.geojson`);
        expect((await ruf("GET", pfad, null, undefined, { "If-None-Match": feed.headers.get("etag")! })).status).toBe(304);
      }
      expect((await ruf("GET", "/feeds/de-K%C3%B6ln/grabflur.atom", null)).body).not.toContain(`:freigabe:${f.id}<`);
      expect((await ruf("GET", "/feeds/de-Bonn.atom", null)).status).toBe(404);
      for (const seite of ["0", "x", "999"]) expect((await ruf("GET", `/feeds/de-K%C3%B6ln.atom?seite=${seite}`, null)).status).toBe(404);
    });

    it("bietet Demodaten zum Export an, erzeugt aber keine Datei", async () => {
      const liste = await ruf("GET", "/api/export/einheiten?kommune=de-K%C3%B6ln&klasse=grab", exportAdmin);
      expect(liste.body.einheiten.find((e: any) => e.einheitId === klein.id)).toMatchObject({ demodaten: true, osmFrei: false, offen: null, anzahl: klein.anzahl });
      const r = await ruf("POST", `/api/export/grab/${klein.id}`, exportAdmin, { versionNr: 1 });
      expect([r.status, r.body.error]).toEqual([409, "FREIGABE_FEHLT"]);
    });

    it("gibt nach einem bestätigten Einwand zurück in die Bearbeitung", async () => {
      await inDieQs2();
      await kuendigeAn(exportAdmin);
      const { id } = (await einwand(osm, { feature: erste.ids[1] })).body;
      expect((await entscheide(pruefer, id, true)).body).toEqual({ zustand: "qs2_abgelehnt" });
      expect(await aufKarte()).toBe(false);
      await fristVorbei();
      await job();
      expect(await zustand()).toBe("qs2_abgelehnt");

      const zweite = await einreichen();
      expect(zweite.versionNr).toBe(2);
      expect(await zustand()).toBe("qs1_ausstehend");
      expect((await ruf("GET", `/api/qs/1/grab/${klein.id}`, pruefer)).body.maengel).toMatchObject([{ feature: erste.ids[1], punkt: null, beschreibung: "Liegt falsch" }]);
      await ruf("POST", `/api/qs/1/grab/${klein.id}/entscheidung`, pruefer, { versionNr: 2, ergebnis: "bestanden", checkliste: PRUEFLISTE });
      expect((await ruf("GET", qs2(), osm)).body).toMatchObject({ versionNr: 2, frist: null, einwaende: [] });
      expect(await imFeed()).toMatchObject([{ version_nr: 1 }, { version_nr: 2 }]);
    });

    it("bleibt bearbeitbar; die geprüfte Fassung gilt, bis eine neue die erste Prüfung bestanden hat", async () => {
      await inDieQs2();
      const seite = async () => String((await ruf("GET", `/editor/friedhoefe/grab/${klein.id}`, null)).body);
      const urteil = (versionNr: number, rest: object) => ruf("POST", `/api/qs/1/grab/${klein.id}/entscheidung`, pruefer, { versionNr, ...rest });
      expect(await seite()).toMatch(/bleiben veröffentlicht[\s\S]*Bearbeitung starten/);

      const s = await token(null);
      expect(await aufKarte()).toBe(true);
      expect((await ruf("DELETE", pfad(s.id), s.cookie)).status).toBeLessThan(300);
      expect(await zustand()).toBe("qs2_ausstehend");

      const zweite = await einreichen();
      expect([zweite.versionNr, await zustand(), await aufKarte()]).toEqual([2, "qs1_ausstehend", true]);
      const gesperrt = await seite();
      expect(gesperrt).toContain("wartet ein Beitrag auf die erste Prüfung");
      expect(gesperrt).not.toContain("Bearbeitung starten");
      expect((await ruf("GET", `/api/qs/1/grab/${klein.id}`, pruefer)).body).toMatchObject({ versionNr: 2, vergleichVersionNr: 1 });
      expect((await urteil(2, { ergebnis: "vandalismus" })).body).toEqual({ zustand: "qs2_ausstehend" });
      expect([await aufKarte(), await imFeed()]).toEqual([true, [{ version_nr: 1, anlass: "erste_pruefung" }]]);

      const dritte = await einreichen();
      expect((await urteil(dritte.versionNr, { ergebnis: "bestanden", checkliste: PRUEFLISTE })).body).toEqual({ zustand: "qs2_ausstehend" });
      expect((await imFeed()).map((f) => f.version_nr)).toEqual([1, dritte.versionNr]);
      expect((await ruf("GET", qs2(), osm)).body).toMatchObject({ versionNr: dritte.versionNr, vergleichVersionNr: 0 });
    });
  });

  describe("größte Einheit", () => {
    it("schließt 50 Änderungen ab", async () => {
      const auf = await oeffnen(gross, verwaltung);
      zeige(`Öffnen (${gross.anzahl} Features)`, auf.ms);
      const lesen = await ruf("GET", pfad(auf.body.sessionId, "/features"), verwaltung);
      zeige("Features lesen", lesen.ms);
      const r = await ruf("PUT", pfad(auf.body.sessionId, "/entwurf"), verwaltung, { features: lesen.body.features.slice(0, 50).map((f: any) => grab(f, 1)) });
      zeige("50 Entwürfe", r.ms);
      const ende = await ruf("POST", pfad(auf.body.sessionId, "/abschluss"), verwaltung, { publikationsfaehig: false });
      zeige("Abschluss, 50 geändert", ende.ms);
      expect(ende.body).toMatchObject({ geaendert: 50, zustand: "bearbeitet" });
      expect(await version(auf.body.sessionId)).toMatchObject({ anzahl: gross.anzahl, anzahl_geaendert: 50 });
    });

    it("speichert 400 Entwürfe in Portionen", async () => {
      const id = (await oeffnen(gross, verwaltung)).body.sessionId;
      const features = (await ruf("GET", pfad(id, "/features"), verwaltung)).body.features.slice(0, 400);
      // Zusätzliche Punkte auf der ersten Kante, bis eine Portion nicht reicht
      const verdichtet = features.map((f: any) => {
        const e = grab(f, 1);
        const ring = e.geometry.coordinates[0][0];
        const [[x0, y0], [x1, y1]] = ring;
        ring.splice(1, 0, ...Array.from({ length: 60 }, (_, i) => [x0 + ((x1 - x0) * (i + 1)) / 61, y0 + ((y1 - y0) * (i + 1)) / 61]));
        return e;
      });
      const r = await ruf("PUT", pfad(id, "/entwurf"), verwaltung, { features: verdichtet });
      zeige(`400 Entwürfe (${(JSON.stringify(verdichtet).length / 1e6).toFixed(2)} MB)`, r.ms);
      expect(r.body).toMatchObject({ gespeichert: 400, veraltet: [] });
      const [{ n }] = await q("SELECT count(*)::int AS n FROM p2d2_graeber_entwurf WHERE session_id = $1", [id]);
      expect(n).toBe(400);
      expect((await ruf("DELETE", `${pfad(id)}?verwerfen=true`, verwaltung)).status).toBe(204);
    });
  });

  describe("Rechte an Export, Freigaben und Sperrvermerken", () => {
    const KOELN = "de-K%C3%B6ln";
    let exportAdmin: string;
    beforeAll(async () => {
      exportAdmin = await anmelden("export", ["export_admin"], "de-Bonn");
    });

    it("lässt nur export_admin exportieren", async () => {
      const aufrufe: [string, string, unknown?][] = [
        ["GET", "/api/export/einheiten"],
        ["POST", `/api/export/grab/${klein.id}`, { versionNr: 1 }],
        ["GET", "/api/export/offen/1"],
        ["GET", "/api/export/offen/1/abgleich?changeset=1"],
        ["POST", "/api/export/offen/1/bestaetigung", { changeset: 1, objekte: [] }],
        ["POST", "/api/export/offen/1/verwerfen"],
      ];
      for (const [methode, pfad, body] of aufrufe) {
        const status = await Promise.all([null, verwaltung].map(async (c) => (await ruf(methode, pfad, c, body)).status));
        expect([methode, pfad, status]).toEqual([methode, pfad, [401, 403]]);
      }
      for (const id of ["999999999", "x"]) expect((await ruf("GET", `/api/export/offen/${id}`, exportAdmin)).status).toBe(404);
      // Ohne JSON-Content-Type wird auch ein leerer Aufruf abgewiesen
      expect((await ruf("POST", "/api/export/offen/999999999/verwerfen", exportAdmin, undefined, { "Content-Type": "text/plain" })).status).toBe(415);
    });

    it("trennt die Freigabe der Kommune von der Zustimmung der OSM-Gruppe", async () => {
      const lies = (c: string | null) => ruf("GET", `/api/veroeffentlichung/${KOELN}`, c);
      expect((await Promise.all([null, ohneRolle, andereKommune].map(lies))).map((r) => r.status)).toEqual([401, 403, 403]);
      const { freigaben } = (await lies(verwaltung)).body;
      const grab = freigaben.find((f: any) => f.featureType === "grab");
      expect(grab).toMatchObject({ demodaten: true, darfKommune: true, darfOsm: false, kommune: { frei: true }, osm: { frei: false } });
      expect(grab.osmAttribute.map((a: any) => a.tag)).toContain("ref");
      expect((await lies(exportAdmin)).body.freigaben.find((f: any) => f.featureType === "grab")).toMatchObject({ darfKommune: false, darfOsm: true });

      const aendere = (c: string, body: object) => ruf("PUT", `/api/veroeffentlichung/${KOELN}/grab`, c, { stand: grab.stand, ...body });
      const osm = { frei: true, beleg: "https://forum.example", attribute: [] };
      expect([(await aendere(verwaltung, { osm })).status, (await aendere(exportAdmin, { kommune: grab.kommune })).status, (await aendere(andereKommune, { kommune: grab.kommune })).status]).toEqual([403, 403, 403]);
      expect((await aendere(exportAdmin, { osm })).body.error).toBe("DEMODATEN");
      expect((await aendere(verwaltung, { kommune: grab.kommune, stand: "2026-01-01T00:00:00Z" })).body.error).toBe("INZWISCHEN_GEAENDERT");
      expect((await lies(verwaltung)).body.freigaben).toEqual(freigaben);
    });

    it("lässt nur die eigene Verwaltung Objekte sperren", async () => {
      const basis = `/api/sperrvermerke/${KOELN}/grab`;
      const [{ id, nr }] = await q("SELECT p2d2_uuid::text AS id, grabnummer AS nr FROM p2d2_graeber JOIN wf_einheit_mitglieder m ON m.feature_id = p2d2_uuid WHERE m.einheit_id = $1 AND length(grabnummer) > 1 LIMIT 1", [klein.id]);
      for (const c of [null, ohneRolle, andereKommune, exportAdmin]) expect((await ruf("PUT", `${basis}/${id}`, c, { attribute: null })).status).toBe(c ? 403 : 401);
      const suche = await ruf("GET", `${basis}/suche?text=${encodeURIComponent(nr)}`, verwaltung);
      expect(suche.body.objekte.length).toBeGreaterThan(0);
      expect(JSON.stringify(suche.body)).not.toMatch(/gkey/i);

      expect((await ruf("PUT", `${basis}/${id}`, verwaltung, { attribute: null, grund: "Test" })).body).toEqual({ offenerExport: null });
      const [vermerk] = (await ruf("GET", basis, verwaltung)).body.sperrvermerke;
      expect(vermerk).toMatchObject({ feature: id, attribute: null, grund: "Test", gesperrt: true });
      expect((await ruf("DELETE", `${basis}/${id}`, verwaltung)).status).toBe(200);
      expect((await ruf("GET", basis, verwaltung)).body.sperrvermerke.some((v: any) => v.feature === id)).toBe(false);
    });
  });
});
