// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Übernimmt eine Datenlieferung nach dem Importprofil der Kommune:
//
//   npm run import -- --kommune de-Köln --klasse fahrradstaender --datei <pfad> [--apply]
//
// Ohne --apply wird alles geprüft und zurückgerollt. Ausgabe ist der Bericht als
// JSON. Umgebung: P2D2_STAGE, DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD.
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import postgres from "postgres";
import { importprofilSchema, leseQuelle, ordneZu, pruefeProfil } from "@p2d2/core/import";
import { findeKlasse, klassenObjekte } from "@p2d2/core/klassen";

class Abbruch extends Error {}
const PORTION = 2000;

/** Anzahl je Grund und Attribut, dazu Beispiele; die ganze Liste kann sehr lang sein */
function zusammenfassen(meldungen) {
  const nach = {};
  for (const m of meldungen) {
    const name = m.attribut ? `${m.grund}:${m.attribut}` : m.grund;
    nach[name] = (nach[name] ?? 0) + 1;
  }
  return { anzahl: meldungen.length, nach_grund: nach, beispiele: meldungen.slice(0, 50) };
}

async function main() {
  const { values: arg } = parseArgs({
    options: { kommune: { type: "string" }, klasse: { type: "string" }, datei: { type: "string" }, apply: { type: "boolean", default: false } },
  });
  if (!arg.kommune || !arg.klasse || !arg.datei) {
    throw new Abbruch("Aufruf: npm run import -- --kommune <wp_name> --klasse <featureType> --datei <pfad> [--apply]");
  }
  const stage = process.env.P2D2_STAGE ?? "";
  if (!/^[a-z][a-z0-9]{1,20}$/.test(stage)) throw new Abbruch("P2D2_STAGE fehlt oder ist ungültig");
  const klasse = findeKlasse(arg.klasse);
  if (!klasse) throw new Abbruch(`Unbekannte Klasse: ${arg.klasse}`);
  const text = await readFile(arg.datei, "utf8");

  const { DB_HOST: host, DB_PORT: port, DB_NAME: database, DB_USER: username, DB_PASSWORD: password } = process.env;
  const sql = postgres({
    host, port: Number(port), database, username, password, max: 1,
    connection: { search_path: `p2d2_${stage},public`, application_name: "p2d2-import" },
    onnotice: () => {},
  });
  try {
    const [zeile] = await sql`
      SELECT k.id AS kommune_id, c.version, c.tabelle, p.quelle, p.crs, p.felder, p.werte, p.schluessel
        FROM wf_importprofile p JOIN p2d2_kommunen k ON k.id = p.kommune_id JOIN wf_klassen c USING (feature_type)
       WHERE k.wp_name = ${arg.kommune} AND p.feature_type = ${arg.klasse}`;
    if (!zeile) throw new Abbruch(`Kein Importprofil für ${arg.kommune} / ${arg.klasse}`);
    const { kommune_id: kommuneId, version, tabelle, ...roh } = zeile;
    if (version !== klasse.version || tabelle !== klassenObjekte(klasse).tabelle) {
      throw new Abbruch(`Klasse ${arg.klasse}: Version ${version} in der Datenbank, ${klasse.version} im Code`);
    }
    const profil = importprofilSchema.parse(roh);
    const fehler = pruefeProfil(klasse, profil);
    if (fehler.length > 0) throw new Abbruch(`Importprofil fehlerhaft: ${fehler.join("; ")}`);

    const objekte = leseQuelle(text, profil.quelle);
    if (objekte.length === 0) throw new Abbruch("Die Lieferung enthält keine Objekte");
    const { zeilen, meldungen } = ordneZu(klasse, profil, objekte);
    const srid = Number(profil.crs.slice("EPSG:".length));

    let bericht;
    await sql
      .begin(async (tx) => {
        await tx`CREATE TEMP TABLE wf_t_import (nr int, schluessel text, geom geometry, attribute jsonb) ON COMMIT DROP`;
        for (let i = 0; i < zeilen.length; i += PORTION) {
          await tx`
            INSERT INTO pg_temp.wf_t_import
            SELECT z.nr, z.schluessel, ST_Transform(ST_SetSRID(ST_GeomFromGeoJSON(z.geom), ${srid}::int), 4326), z.attribute
              FROM jsonb_to_recordset(${tx.json(zeilen.slice(i, i + PORTION))}) AS z(nr int, schluessel text, geom jsonb, attribute jsonb)`;
        }
        const [ergebnis] = await tx`
          SELECT wf_import_uebernehmen(${klasse.featureType}, ${kommuneId}, 'system:import', ${tx.json(zusammenfassen(meldungen))}) AS bericht`;
        bericht = ergebnis.bericht;
        if (!arg.apply) throw new Abbruch("Probelauf");
      })
      .catch((e) => {
        if (!(e instanceof Abbruch && bericht)) throw e;
      });
    console.log(JSON.stringify({ angewendet: arg.apply, gelesen: objekte.length, ...bericht }, null, 2));
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((e) => {
  // Keine Verbindungsdaten und keine ganzen Abfragen ausgeben
  console.error(`FEHLER: ${e instanceof Abbruch ? e.message : `${e.name}: ${String(e.message).split("\n")[0]}`}`);
  process.exitCode = 1;
});
