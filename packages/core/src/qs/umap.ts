// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Veröffentlichte Versionen als GeoJSON, z. B. für eine uMap-Ebene
// „Ausgelagerte Daten“: ab der bestandenen ersten Prüfung, bis eine neuere sie
// besteht. Freigabe der Kommune, Zustand und Sperrvermerke berücksichtigt die
// Sicht v_<k>_kandidat.
import { findeKlasse, type FeatureKlasse } from "../klassen";
import { ApiFehler } from "../sitzungen/fehler";
import { abfrage, tab, type Kontext } from "../sitzungen/sitzung";

/** Alle Features einer Kandidatensicht als GeoJSON-Text mit Kommas; $1 ist die Bezeichnung der Klasse. */
export function featuresSql(klasse: FeatureKlasse): string {
  const attribute = klasse.attribute.filter((a) => a.klasse !== "intern").map((a) => a.name);
  return `string_agg(json_build_object('type', 'Feature', 'id', p2d2_uuid, 'geometry', ST_AsGeoJSON(geom, 9)::json, 'properties',
            json_build_object('name', concat_ws(' ', $1::text, ${klasse.titel}::text), ${attribute.map((a) => `'${a}', ${a}`).join(", ")}))::text, ',' ORDER BY p2d2_uuid)`;
}

/** GeoJSON als Text; ohne Freigabe der Kommune 404. */
export async function kandidatenGeojson(k: Kontext, kommune: string, featureType: string): Promise<string> {
  const klasse = findeKlasse(featureType);
  const [f] = await abfrage(
    k,
    `SELECT k.id FROM ${tab(k, "p2d2_kommunen")} k JOIN ${tab(k, "wf_veroeffentlichungsfreigaben")} f ON f.kommune_id = k.id
      WHERE normalize(k.wp_name::text) = normalize($1::text) AND f.feature_type = $2 AND f.kommune_frei`,
    [kommune, featureType],
  );
  if (!klasse || !f) throw new ApiFehler(404, "UNBEKANNT", "Für diese Kommune und Klasse gibt es keine freigegebenen Daten.");
  const [{ features }] = await abfrage(k, `SELECT coalesce(${featuresSql(klasse)}, '') AS features FROM ${tab(k, `v_${klasse.name}_kandidat`)} WHERE kommune_id = $2`, [klasse.label, f.id]);
  return `{"type":"FeatureCollection","features":[${features}]}`;
}
