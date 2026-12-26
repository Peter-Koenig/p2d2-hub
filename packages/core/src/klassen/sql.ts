// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — erzeugt die SQL-Anweisung, die eine Klassenbeschreibung nach
// `wf_klassen` überträgt. Die Ausgabe wird in eine Migration übernommen
// (`npm run klassen:sql -- <featureType> …`).
import { featureKlasseSchema, klassenObjekte, type FeatureKlasse } from "./types";

const text = (wert: string) => `'${wert.replace(/'/g, "''")}'`;
const json = (wert: unknown) => `${text(JSON.stringify(wert))}::jsonb`;

/** Schlüssel in der Datenbank durchgehend mit Unterstrich, dort liest sie SQL. */
export function klassenZeile(eingabe: FeatureKlasse) {
  const k = featureKlasseSchema.parse(eingabe);
  const objekte = klassenObjekte(k);
  return {
    feature_type: k.featureType,
    thema: k.thema,
    version: k.version,
    label: k.label,
    label_mehrzahl: k.labelMehrzahl,
    tabelle: objekte.tabelle,
    fk_spalte: objekte.fkSpalte,
    geometrie: k.geometrie,
    einheit: {
      art: k.einheit.art,
      schwellwert: k.einheit.schwellwert,
      max_abstand_m: k.einheit.maxAbstandM,
    },
    modi: k.modi,
    werkzeuge: k.werkzeuge,
    pruefung:
      k.pruefung.minFlaecheM2 === undefined ? {} : { min_flaeche_m2: k.pruefung.minFlaecheM2 },
    attribute: k.attribute.map(({ osmTag, ...rest }) => ({
      ...rest,
      ...(osmTag === undefined ? {} : { osm_tag: osmTag }),
    })),
    osm: k.osm ?? null,
  };
}

export function klassenSql(klassen: FeatureKlasse[]): string {
  const zeilen = klassen.map((k) => {
    const z = klassenZeile(k);
    return `  (${text(z.feature_type)}, ${text(z.thema)}, ${z.version}, ${text(z.label)}, ${text(z.label_mehrzahl)}, ${text(z.tabelle)}, ${text(z.fk_spalte)}, ${text(z.geometrie)},
   ${json(z.einheit)},
   ARRAY[${z.modi.map(text).join(", ")}],
   ${json(z.werkzeuge)},
   ${json(z.pruefung)},
   ${text(JSON.stringify(z.attribute).replace(/\},\{/g, "},\n     {"))}::jsonb,
   ${z.osm === null ? "NULL" : json(z.osm)})`;
  });
  return `INSERT INTO wf_klassen
  (feature_type, thema, version, label, label_mehrzahl, tabelle, fk_spalte, geometrie, einheit, modi, werkzeuge, pruefung, attribute, osm)
VALUES
${zeilen.join(",\n")}
ON CONFLICT (feature_type) DO UPDATE SET
  thema = excluded.thema, version = excluded.version, label = excluded.label, label_mehrzahl = excluded.label_mehrzahl,
  einheit = excluded.einheit, modi = excluded.modi, werkzeuge = excluded.werkzeuge,
  pruefung = excluded.pruefung, attribute = excluded.attribute, osm = excluded.osm
WHERE wf_klassen.version < excluded.version;
`;
}
