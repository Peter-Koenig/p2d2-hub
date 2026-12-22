// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Klassenbeschreibung einer Feature-Klasse.
//
// Die Beschreibung ist die einzige Quelle für Editor, API und Datenbank.
// `klassenSql()` (sql.ts) erzeugt daraus die Zeilen für `wf_klassen`; die
// Datenbank legt danach mit `wf_klasse_einrichten` Tabellen, Trigger und
// Sichten an.
import { z } from "zod";

/** Modus der Bearbeitung: ohne Konto (mit QS-1) oder durch die Verwaltung. */
export const modusSchema = z.enum(["offen", "geschuetzt"]);

/**
 * Attributklasse: `osm` und `verwaltung` sind öffentlich, `intern` nie.
 * Ob ein `osm`-Attribut wirklich nach OSM geht, bestimmt zusätzlich die
 * Veröffentlichungsfreigabe der Kommune.
 */
export const attributKlasseSchema = z.enum(["osm", "verwaltung", "intern"]);

/** Spaltennamen gehen unverändert in SQL-Bezeichner ein. */
const bezeichner = z.string().regex(/^[a-z][a-z0-9_]{0,50}$/);

export const attributSchema = z
  .object({
    name: bezeichner,
    label: z.string().min(1),
    typ: z.enum(["text", "zahl", "datum", "auswahl"]),
    /** Zulässige Werte bei `typ: "auswahl"`; wird zu einem CHECK-Constraint. */
    auswahl: z.array(z.string().min(1)).nonempty().optional(),
    klasse: attributKlasseSchema,
    bearbeitbar: z.object({ offen: z.boolean(), geschuetzt: z.boolean() }),
    osmTag: z.string().min(1).optional(),
  })
  .strict()
  .refine((a) => (a.typ === "auswahl") === (a.auswahl !== undefined), {
    message: "auswahl gehört genau zu typ 'auswahl'",
  })
  .refine((a) => a.osmTag === undefined || a.klasse === "osm", {
    message: "osmTag nur bei Attributklasse 'osm'",
  })
  .refine(
    (a) => a.klasse !== "intern" || (!a.bearbeitbar.offen && !a.bearbeitbar.geschuetzt),
    { message: "interne Attribute sind nicht bearbeitbar" },
  );

/**
 * Regel, nach der Arbeitseinheiten entstehen. Bei `container` wird die
 * Ebenenkette der Kommune (`wf_ebenen`) von oben durchlaufen: Liegen mehr
 * Objekte als `schwellwert` in einem Gebiet und gibt es darunter weitere
 * Gebiete, wird auf diese aufgeteilt.
 */
export const einheitRegelSchema = z
  .object({
    art: z.literal("container"),
    schwellwert: z.number().int().positive(),
    /** Objekte außerhalb aller Gebiete zählen bis zu diesem Abstand zum nächsten. */
    maxAbstandM: z.number().nonnegative(),
  })
  .strict();

export const featureKlasseSchema = z
  .object({
    featureType: bezeichner,
    /** Slug der Content-Kategorie, z. B. "friedhoefe". */
    thema: z.string().regex(/^[a-z][a-z0-9-]*$/),
    version: z.number().int().positive(),
    /** Namensteil der Tabellen und Layer: p2d2_<name>, v_<name>_aktuell, … */
    name: bezeichner,
    label: z.string().min(1),
    labelMehrzahl: z.string().min(1),
    /** Öffentliches Attribut, das ein Objekt für Menschen bezeichnet, z. B. die Grabnummer */
    titel: bezeichner,
    geometrie: z.enum([
      "Point",
      "LineString",
      "MultiLineString",
      "Polygon",
      "MultiPolygon",
    ]),
    einheit: einheitRegelSchema,
    modi: z.array(modusSchema).nonempty(),
    werkzeuge: z
      .object({
        verschieben: z.boolean(),
        drehen: z.boolean(),
        stuetzpunkte: z.boolean(),
        fangen: z.boolean(),
        anlegen: z.boolean(),
        loeschen: z.boolean(),
      })
      .strict(),
    /** Schwellen für automatische Hinweise (`wf_befunde`), keine Sperren. */
    pruefung: z.object({ minFlaecheM2: z.number().positive().optional() }).strict(),
    attribute: z.array(attributSchema).nonempty(),
    /** Fehlt die Abbildung, durchläuft die Klasse keine QS-2 und keinen Export. */
    osm: z
      .object({
        elementtyp: z.enum(["node", "way", "area", "relation"]),
        tags: z.record(z.string(), z.string()),
      })
      .strict()
      .optional(),
    stil: z.object({ sld: z.string().min(1) }).strict(),
  })
  .strict()
  .refine((k) => new Set(k.attribute.map((a) => a.name)).size === k.attribute.length, {
    message: "Attributnamen müssen eindeutig sein",
  })
  .refine((k) => k.attribute.some((a) => a.name === k.titel && a.klasse !== "intern"), {
    message: "titel muss ein öffentliches Attribut nennen",
  });

export type Modus = z.infer<typeof modusSchema>;
export type AttributBeschreibung = z.infer<typeof attributSchema>;
export type EinheitRegel = z.infer<typeof einheitRegelSchema>;
export type FeatureKlasse = z.infer<typeof featureKlasseSchema>;

/** Von `name` abgeleitete Tabellen- und Layernamen. */
export function klassenObjekte(klasse: Pick<FeatureKlasse, "featureType" | "name">) {
  return {
    tabelle: `p2d2_${klasse.name}`,
    versionen: `p2d2_${klasse.name}_versionen`,
    entwurf: `p2d2_${klasse.name}_entwurf`,
    fkSpalte: `${klasse.featureType}_id`,
    layer: {
      aktuell: klasse.name,
      versionen: `${klasse.name}_versionen`,
      entwurf: `${klasse.name}_entwurf`,
    },
  };
}
