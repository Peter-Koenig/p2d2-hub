// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Erfundene Kommune außerhalb Europas für Integrationstests. Alles läuft in
// einer Transaktion, die `beende` immer zurückrollt; die Kernfunktionen bekommen sie
// als Datenbank und arbeiten in Untertransaktionen.
import postgres from "postgres";
import type { Kontext } from "@p2d2/core/sitzungen";

export const KOMMUNE = "xx-Testhausen";
export type P = [number, number];

/** Rechteck Nr. i, rund 11 × 11 m, nach Osten um `dx` Grad verschoben */
export const flur = (i: number, dx = 0): P[] => {
  const x = Number((10.001 + i * 0.0002 + dx).toFixed(7));
  const o = Number((x + 0.0001).toFixed(7));
  return [[x, 5.001], [o, 5.001], [o, 5.0011], [x, 5.0011], [x, 5.001]];
};
export const mast = (i: number, dx = 0): P => [Number((10.005 + i * 0.0005 + dx).toFixed(7)), 5.005];

export interface Testkommune {
  k: Kontext;
  /** ID in p2d2_kommunen */
  kommune: number;
  q: (text: string, werte?: unknown[]) => Promise<any[]>;
  importiere: (klasse: string, zeilen: { schluessel: string; geom: object; attribute: object }[]) => Promise<any>;
  /** Führt aufgeschobene Trigger aus wie ein COMMIT */
  schliesseAb: () => Promise<void>;
  beende: () => Promise<void>;
}

export async function oeffneTestkommune(): Promise<Testkommune> {
  const { P2D2_STAGE, DB_HOST: host, DB_PORT, DB_NAME: database, DB_USER: username, DB_PASSWORD: password } = process.env;
  const schema = `p2d2_${P2D2_STAGE}`;
  const sql = postgres({ host, port: Number(DB_PORT), database, username, password, max: 1, onnotice: () => {}, connection: { search_path: `${schema},public`, application_name: "p2d2-test" } });
  let tx: any;
  let fertig = () => {};
  let ablauf: Promise<unknown> = Promise.resolve();
  await new Promise<void>((bereit, abbruch) => {
    ablauf = sql
      .begin(async (t) => {
        tx = t;
        bereit();
        await new Promise<void>((r) => (fertig = r));
        throw new Error("ROLLBACK");
      })
      .catch((e) => (e.message === "ROLLBACK" ? undefined : abbruch(e)));
  });
  const beende = async () => {
    fertig();
    await ablauf;
    await sql.end({ timeout: 5 });
  };
  try {
    const q: Testkommune["q"] = (text, werte = []) => tx.unsafe(text, werte);
    const k: Kontext = { db: { begin: (fn: any) => tx.savepoint(fn), unsafe: (t: string, w: any) => tx.unsafe(t, w) } as any, schema, wfst: {} as any };
    const [{ id: kommune }] = await q("INSERT INTO p2d2_kommunen (wp_name, name, osm_relation_id, country_code) VALUES ($1, 'Testhausen', -1, 'XX') RETURNING id", [KOMMUNE]);
    await q(
      `INSERT INTO p2d2_containers (id, container_type, osm_admin_level, osm_id, osm_name, wp_name, municipality, kommune_id, geometry)
       VALUES (-1, 'administrative', 8, 'relation_-1', 'Testhausen', $1, 'Testhausen', $2, ST_Multi(ST_MakeEnvelope(9.9, 4.9, 10.1, 5.1, 4326))),
              (-2, 'cemetery', 8, 'way_-1', 'Testfriedhof', $1, 'Testhausen', $2, ST_Multi(ST_MakeEnvelope(10, 5, 10.01, 5.01, 4326)))`,
      [KOMMUNE, kommune],
    );
    await q("INSERT INTO wf_ebenen (kommune_id, thema, position, container_type, level, bezeichnung) VALUES ($1, 'fahnenmaste', 1, 'administrative', 8, 'Stadt'), ($1, 'friedhoefe', 1, 'cemetery', 8, 'Friedhof')", [kommune]);
    for (const thema of ["fahnenmaste", "friedhoefe"]) await q("SELECT wf_gebiete_bilden($1, $2)", [kommune, thema]);
    for (const [klasse, felder] of [["grabflur", { flur_nr: "NR" }], ["fahnenmast", { hoehe: "H" }]] as const) {
      await q(
        `INSERT INTO wf_importprofile (kommune_id, feature_type, quelle, crs, felder, schluessel, lizenz)
         VALUES ($1, $2, '{"name": "erfunden", "format": "geojson"}', 'EPSG:4326', $3::text::jsonb, 'ID', NULL)`,
        [kommune, klasse, JSON.stringify(felder)],
      );
    }
    return {
      k,
      kommune,
      q,
      async importiere(klasse, zeilen) {
        await tx.unsafe("DROP TABLE IF EXISTS pg_temp.wf_t_import; CREATE TEMP TABLE wf_t_import (nr int, schluessel text, geom geometry, attribute jsonb) ON COMMIT DROP");
        await q(
          `INSERT INTO pg_temp.wf_t_import SELECT row_number() OVER (), z->>'schluessel', ST_SetSRID(ST_GeomFromGeoJSON(z->>'geom'), 4326), z->'attribute'
             FROM jsonb_array_elements($1::text::jsonb) z`,
          [JSON.stringify(zeilen)],
        );
        return (await q("SELECT wf_import_uebernehmen($1, $2, 'test') AS b", [klasse, kommune]))[0].b;
      },
      schliesseAb: async () => void (await tx.unsafe("SET CONSTRAINTS ALL IMMEDIATE; SET CONSTRAINTS ALL DEFERRED")),
      beende,
    };
  } catch (e) {
    await beende();
    throw e;
  }
}
