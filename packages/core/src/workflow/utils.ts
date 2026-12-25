// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — SQL-Bezeichner und Stage-Auflösung.

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

// ---------------------------------------------------------------------------
// Stage-Auflösung aus der URL
// ---------------------------------------------------------------------------

export interface StageConfig {
  stage: string;
  geoPrefix: string;
}

const GEO_PREFIX_EXCEPTIONS: Record<string, string> = {
  develop: "dev",
};

/** GeoServer-Workspace einer Stage. */
export function geoPrefixFuerStage(stage: string): string {
  return GEO_PREFIX_EXCEPTIONS[stage] ?? stage;
}

/** Umkehrung von {@link geoPrefixFuerStage}. */
export function stageFuerGeoPrefix(workspace: string): string {
  return Object.keys(GEO_PREFIX_EXCEPTIONS).find((stage) => GEO_PREFIX_EXCEPTIONS[stage] === workspace) ?? workspace;
}

/**
 * Gehört ein Workspace zur Stage? "fv" und "Verwaltungsdaten_fv" gehören zu fv;
 * ein Name ohne Stage am Ende ("Verwaltungsdaten") gehört zu main.
 */
export function workspacePasstZuStage(workspace: string, stage: string): boolean {
  const ende = stageFuerGeoPrefix(workspace.slice(workspace.lastIndexOf("_") + 1));
  return (["develop", "de1", "de2", "fv"].includes(ende) ? ende : "main") === stage;
}

export function resolveStageFromUrl(hostname: string): StageConfig {
  const host = hostname.split(":")[0].toLowerCase();

  if (host === "localhost" || host === "127.0.0.1" || host === "0.0.0.0") {
    return { stage: "de1", geoPrefix: "de1" };
  }

  const subdomain = host.split(".")[0];

  if (subdomain === "www") {
    return { stage: "main", geoPrefix: "main" };
  }

  if (subdomain.startsWith("f-")) {
    const shortName = subdomain.slice(2);
    return { stage: shortName, geoPrefix: geoPrefixFuerStage(shortName) };
  }

  return { stage: subdomain, geoPrefix: geoPrefixFuerStage(subdomain) };
}
