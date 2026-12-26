// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// PUT /api/editor/sessions/:id/entwurf – geänderte Features speichern
//
// Body: { features: [{ id, geometry, properties, seq, osmAbgeleitet? }] }, GeoJSON
// in EPSG:4326. `properties` enthält genau die im Modus bearbeitbaren
// Attribute, null für leer. Ein höherer `seq` ersetzt den gespeicherten Stand.
import { speichereEntwurf } from "@p2d2/core/sitzungen";
import { json, leseJson, sitzungsRoute } from "../../../../../lib/editor/route";

const MAX_BYTES = 10 * 1024 * 1024;

export const PUT = sitzungsRoute("saveDraft", async ({ request }, k, s) =>
  json(200, await speichereEntwurf(k, s, await leseJson(request, MAX_BYTES))),
);
