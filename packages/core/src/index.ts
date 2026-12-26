// SPDX-FileCopyrightText: 2026-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
//
// @p2d2/core — Public API surface.
//
//   - Content-Schemata, Kommunen-/Kategorien-Domänenlogik (pure Teile)
//   - OSM-Admin-Level-Regel der Geo-Container (getOsmAdminLevel)
//   - Preference-Parsing (metadata-parser), Karten-Grundkonfiguration (MAP_CONFIG)
//   - Reine WFS-URL-/Request-Bau-Logik
//   - DbClient-Interface, SQL-Bezeichner und Stage-Auflösung
//   - Klassenbeschreibungen (klassen) und Kartennavigation über Gebiete (navigation)
//
// Nur über eigene Pfade: Editor (./editor), Import (./import) und die
// Sitzungen der Arbeitseinheiten (./sitzungen).

export * from "./content/schemas";
export * from "./content/kommunen";
export * from "./content/kategorien";
export * from "./content/osm-admin-level";
export * from "./preferences/metadata-parser";
export * from "./map/map-config";
export * from "./wfst/wfs-url";
export * from "./db/types";
export * from "./workflow/utils";
export * from "./klassen";
export * from "./navigation";
