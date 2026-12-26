// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Importprofil einer Kommune für eine Klasse (`wf_importprofile`).
import { z } from "zod";

export const importprofilSchema = z
  .object({
    quelle: z
      .object({
        /** Kennung der Quelle; mit dem Schlüssel zusammen erkennt sie Objekte wieder. */
        name: z.string().regex(/^[a-z0-9][a-z0-9-]{1,60}$/),
        format: z.enum(["gml", "geojson"]),
        /** GML: Elementname der Objekte, ohne Namensraum. */
        objekt: z.string().min(1).optional(),
        /**
         * Reihenfolge der Koordinaten in der Datei. Sie hängt vom
         * Koordinatensystem und vom Programm ab, das die Datei schreibt, und
         * wird deshalb angegeben statt geraten.
         */
        achsen: z.enum(["ost_nord", "nord_ost"]).default("ost_nord"),
      })
      .strict()
      .refine((q) => q.format !== "gml" || q.objekt !== undefined, {
        message: "quelle.objekt fehlt (Elementname der Objekte in der GML-Datei)",
      }),
    /** Koordinatensystem der Lieferung; gespeichert wird immer EPSG:4326. */
    crs: z.string().regex(/^EPSG:\d{4,6}$/),
    /** Attribut der Klasse → Feld der Quelle */
    felder: z.record(z.string(), z.string().min(1)),
    /** Attribut der Klasse → Wert der Quelle → zulässiger Wert */
    werte: z.record(z.string(), z.record(z.string(), z.string())).default({}),
    /** Quellfeld mit dem dauerhaften Schlüssel */
    schluessel: z.string().min(1),
  })
  .strict();

export type Importprofil = z.infer<typeof importprofilSchema>;
