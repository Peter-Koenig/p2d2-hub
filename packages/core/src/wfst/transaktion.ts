// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — WFS-T-Insert vieler Features in einem Vorgang.
import { ApiFehler, fehlerAusWfst } from "../sitzungen/fehler";
import { geometrieZuGml, type Geometrie } from "./gml";
import { buildBasicAuthHeader } from "./wfs-url";

/** Schreibziel einer Stage; ohne `namensraum` folgt er aus dem Workspace. */
export interface WfstZiel {
  endpoint: string;
  username: string;
  password: string;
  workspace: string;
  namensraum?: string;
}

export interface WfstZeile {
  werte: Record<string, string | number | boolean | null>;
  geometrie: Geometrie;
}

const xmlText = (wert: string) =>
  wert
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\r/g, "&#13;");

/** Ein Feature; NULL entsteht durch das Weglassen des Elements. */
export function zeileZuXml(layer: string, { werte, geometrie }: WfstZeile): string {
  const spalten = Object.entries(werte)
    .filter(([, wert]) => wert !== null)
    .map(([name, wert]) => `<f:${name}>${xmlText(String(wert))}</f:${name}>`)
    .join("");
  return `<f:${layer}>${spalten}<f:geom>${geometrieZuGml(geometrie)}</f:geom></f:${layer}>`;
}

export function insertZuXml({ workspace, namensraum }: Pick<WfstZiel, "workspace" | "namensraum">, zeilenXml: readonly string[]): string {
  return (
    '<wfs:Transaction service="WFS" version="2.0.0" xmlns:wfs="http://www.opengis.net/wfs/2.0"' +
    ` xmlns:f="${xmlText(namensraum || `urn:data-dna:govdata:${workspace}`).replace(/"/g, "&quot;")}" xmlns:gml="http://www.opengis.net/gml/3.2">` +
    `<wfs:Insert>${zeilenXml.join("")}</wfs:Insert></wfs:Transaction>`
  );
}

export const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Teilt so auf, dass jede Portion unter `grenze` Bytes bleibt (Ingress: 1 MB). */
export function inPortionen(zeilenXml: readonly string[], grenze = 800_000): string[][] {
  const portionen: string[][] = [];
  let frei = 0;
  for (const zeile of zeilenXml) {
    const groesse = bytes(zeile);
    if (portionen.length === 0 || groesse > frei) {
      portionen.push([]);
      frei = grenze - 1000; // Hülle des Vorgangs
    }
    portionen[portionen.length - 1].push(zeile);
    frei -= groesse;
  }
  return portionen;
}

/**
 * Sendet einen Vorgang. Wirft bei jedem anderen Ergebnis als „alle eingefügt“.
 * Ist der Ausgang offen (keine Antwort, Zeitgrenze des Ingress), hat der Fehler
 * den Code `AUSGANG_OFFEN`: Der Vorgang kann noch erfolgreich enden.
 */
export async function wfstInsert(ziel: WfstZiel, zeilenXml: readonly string[], zeitgrenzeMs = 60_000): Promise<void> {
  const offen = (ursache: unknown) =>
    new ApiFehler(503, "AUSGANG_OFFEN", "Der GeoServer antwortet nicht. Bitte kurz warten und erneut versuchen.", {}, ursache);
  let antwort: Response;
  let text: string;
  try {
    antwort = await fetch(ziel.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/xml; charset=UTF-8", Authorization: buildBasicAuthHeader(ziel) },
      body: insertZuXml(ziel, zeilenXml),
      signal: AbortSignal.timeout(zeitgrenzeMs),
    });
    text = await antwort.text();
  } catch (e) {
    throw offen(e);
  }
  if (antwort.status === 502 || antwort.status === 504) throw offen(`WFS-T HTTP ${antwort.status}`);
  const eingefuegt = Number(text.match(/<wfs:totalInserted>(\d+)</)?.[1] ?? -1);
  if (!antwort.ok || eingefuegt !== zeilenXml.length) throw fehlerAusWfst(antwort.status, text);
}
