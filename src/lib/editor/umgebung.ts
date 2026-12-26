// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Stage, Datenbank und GeoServer-Ziel der Sitzungs-API
//
// Die Stage kommt nur aus der Umgebung. Aus dem Hostnamen abgeleitet wäre
// localhost die Stage de1, und ein Testaufruf schriebe in fremde Daten.
// Ohne P2D2_STAGE gilt der GeoServer-Workspace, für den der Server ohnehin
// eingerichtet ist (WFST_WORKSPACE, z. B. "fv"). Der Workspace darf anders heißen
// ("Verwaltungsdaten_fv"), muss aber zur Stage gehören. WFST_NAMESPACE_URI ist nur
// nötig, wenn sein Namensraum nicht urn:data-dna:govdata:<workspace> lautet.
import { P2D2_STAGE, WFST_WORKSPACE } from "astro:env/server";
import { deriveWorkspaceEndpoint, geoPrefixFuerStage, stageFuerGeoPrefix, workspacePasstZuStage } from "@p2d2/core";
import { ApiFehler, type Kontext } from "@p2d2/core/sitzungen";
import { getDb } from "../db";

export function leseKontext(): Kontext {
  const stage = P2D2_STAGE || stageFuerGeoPrefix(WFST_WORKSPACE);
  if (!/^[a-z][a-z0-9]{1,20}$/.test(stage)) {
    throw new ApiFehler(503, "NICHT_EINGERICHTET", "Die Bearbeitung ist hier nicht eingerichtet.", {}, "weder P2D2_STAGE noch WFST_WORKSPACE nennt eine Stage");
  }
  const wert = (name: string, allgemein: string) => process.env[`${name}_${stage.toUpperCase()}`] || process.env[allgemein] || "";
  const workspace = WFST_WORKSPACE || geoPrefixFuerStage(stage);
  if (!workspacePasstZuStage(workspace, stage)) {
    throw new ApiFehler(503, "NICHT_EINGERICHTET", "Die Bearbeitung ist hier nicht eingerichtet.", {}, `WFST_WORKSPACE ${workspace} gehört nicht zur Stage ${stage}`);
  }
  const wfst = {
    workspace,
    namensraum: process.env.WFST_NAMESPACE_URI || undefined,
    endpoint: deriveWorkspaceEndpoint(wert("WFST_ENDPOINT", "WFST_ENDPOINT"), workspace),
    username: wert("WFST_USER", "WFST_USERNAME"),
    password: wert("WFST_PW", "WFST_PASSWORD"),
  };
  if (!wfst.endpoint || !wfst.username || !wfst.password) {
    throw new ApiFehler(503, "NICHT_EINGERICHTET", "Die Bearbeitung ist hier nicht eingerichtet.", {}, `WFS-T-Konfiguration der Stage ${stage} fehlt`);
  }
  return { db: getDb(), schema: `p2d2_${stage}`, wfst };
}
