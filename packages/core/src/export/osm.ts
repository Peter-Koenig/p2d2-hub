// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Objekte aus OpenStreetMap lesen: Overpass-Antwort und osmChange
import { DOMParser, type Element } from "@xmldom/xmldom";

export type OsmTyp = "node" | "way" | "relation";
export type Position = [number, number];
export type OsmGeometrie = { type: "Point"; coordinates: Position } | { type: "Polygon"; coordinates: Position[][] } | { type: "MultiLineString"; coordinates: Position[][] };

export interface OsmKnoten {
  id: number;
  version: number;
  lon: number;
  lat: number;
  tags: Record<string, string>;
}

export interface OsmObjekt {
  typ: OsmTyp;
  id: number;
  version: number;
  tags: Record<string, string>;
  /** Relationen und offene Wege als Linien, aus denen erst der Vergleich eine Fläche bildet; `null`: ohne lesbare Lage */
  geometrie: OsmGeometrie | null;
  /** Nur bei Wegen: Stützpunkte in Reihenfolge, bei Flächen ist der letzte gleich dem ersten */
  knoten: OsmKnoten[];
}

export interface OsmBestand {
  objekte: OsmObjekt[];
  /** Stand der Daten */
  stand: string;
  /** Punkte, die nicht verschoben werden dürfen, weil ein anderes Objekt sie benutzt, mit der Zahl der Wege */
  geteilt: Map<number, number>;
}

const zeichenkette = (text: string) => JSON.stringify(text);

/** Objekte mit den Klassentags im Rechteck [West, Süd, Ost, Nord], dazu ihre Stützpunkte und alle Wege, die diese benutzen. */
export function overpassAbfrage(tags: Record<string, string>, [west, sued, ost, nord]: readonly number[]): string {
  const filter = Object.entries(tags).map(([k, v]) => `[${zeichenkette(k)}=${zeichenkette(v)}]`).join("");
  return `[out:json][timeout:40];nwr${filter}(${[sued, west, nord, ost].map((x) => x.toFixed(7)).join(",")})->.a;(.a;.a >;)->.b;.b out meta;way(bn.b);out skel;`;
}

/** Umriss: geschlossen und mit allen Stützpunkten bekannt */
export const istRing = (knoten: readonly OsmKnoten[]) => knoten.length >= 4 && knoten[0].id === knoten[knoten.length - 1].id;

/** Element, wie es die Dienste liefern; `refs`: Stützpunkte eines Wegs oder die Wege einer Relation */
interface Roh extends OsmKnoten {
  typ: OsmTyp;
  refs: number[];
}

function baue(roh: Roh[], gesucht: (r: Roh) => boolean): OsmObjekt[] {
  const knoten = new Map(roh.filter((r) => r.typ === "node").map(({ id, version, lon, lat, tags }) => [id, { id, version, lon, lat, tags }]));
  const wege = new Map(roh.filter((r) => r.typ === "way").map((r) => [r.id, r.refs]));
  const linie = (refs: number[] = []): OsmKnoten[] => (refs.length > 1 && refs.every((n) => knoten.has(n)) ? refs.map((n) => knoten.get(n)!) : []);
  const lagen = (k: OsmKnoten[]) => k.map((n): Position => [n.lon, n.lat]);
  return roh.filter(gesucht).map(({ typ, id, version, tags, lon, lat, refs }) => {
    const stuetzpunkte = typ === "way" ? linie(refs) : [];
    const linien = (typ === "relation" ? refs.map((w) => linie(wege.get(w))) : [stuetzpunkte]).filter((l) => l.length > 0).map(lagen);
    const geometrie: OsmGeometrie | null =
      typ === "node" ? { type: "Point", coordinates: [lon, lat] } : istRing(stuetzpunkte) ? { type: "Polygon", coordinates: linien } : linien.length > 0 ? { type: "MultiLineString", coordinates: linien } : null;
    return { typ, id, version, tags, geometrie, knoten: stuetzpunkte };
  });
}

/** Liest die Antwort auf `overpassAbfrage`; eine abgebrochene Abfrage ist ein Fehler, sonst gälten vorhandene Objekte als neu. */
export function leseOverpass(antwort: any, tags: Record<string, string>): OsmBestand {
  const stand = antwort?.osm3s?.timestamp_osm_base;
  if (!Array.isArray(antwort?.elements) || Number.isNaN(Date.parse(stand)) || antwort.remark) {
    throw new Error(`Overpass-Antwort unvollständig${antwort?.remark ? `: ${antwort.remark}` : ""}`);
  }
  // Ohne Version sind es nur Wege, die Stützpunkte mitbenutzen
  const roh = antwort.elements.filter((e: any) => e.version).map(
    (e: any): Roh => ({ typ: e.type, id: e.id, version: e.version, lon: e.lon, lat: e.lat, tags: e.tags ?? {}, refs: e.nodes ?? (e.members ?? []).filter((m: any) => m.type === "way").map((m: any) => m.ref) }),
  );
  const objekte = baue(roh, (r) => Object.entries(tags).every(([k, v]) => r.tags[k] === v));
  const nutzung = new Map<number, Set<number>>();
  for (const e of antwort.elements) if (e.type === "way") for (const n of e.nodes ?? []) nutzung.set(n, (nutzung.get(n) ?? new Set()).add(e.id));
  // Einen Punkt, der selbst das Objekt ist, benutzt schon ein einziger Weg mit
  const eigene = new Set(objekte.filter((o) => o.typ === "node").map((o) => o.id));
  return {
    stand: new Date(stand).toISOString(),
    objekte,
    geteilt: new Map([...nutzung].filter(([n, w]) => w.size > 1 || eigene.has(n)).map(([n, w]) => [n, w.size])),
  };
}

/**
 * Liest die Objekte, die nach einem Changeset vorhanden sind; darin wieder gelöschte fehlen.
 * Einem Weg fehlt die Lage, wenn er Stützpunkte benutzt, die nicht im Changeset stehen.
 */
export function leseOsmChange(text: string): OsmObjekt[] {
  const doc = new DOMParser().parseFromString(text, "text/xml").documentElement;
  if (doc?.nodeName !== "osmChange") throw new Error("Keine osmChange-Antwort");
  const zahl = (e: Element, name: string) => Number(e.getAttribute(name));
  const kinder = (e: Element, name: string) => Array.from(e.getElementsByTagName(name));
  // Ein Objekt kann in einem Changeset mehrmals vorkommen; es gilt die höchste Version
  const letzte = new Map<string, Roh & { geloescht: boolean }>();
  for (const art of ["create", "modify", "delete"]) {
    for (const block of kinder(doc, art)) {
      for (const typ of ["node", "way", "relation"] as const) {
        for (const e of kinder(block, typ)) {
          const r = { typ, id: zahl(e, "id"), version: zahl(e, "version"), geloescht: art === "delete" };
          if ((letzte.get(`${typ}/${r.id}`)?.version ?? 0) > r.version) continue;
          letzte.set(`${typ}/${r.id}`, {
            ...r,
            lon: zahl(e, "lon"),
            lat: zahl(e, "lat"),
            tags: Object.fromEntries(kinder(e, "tag").map((t) => [t.getAttribute("k")!, t.getAttribute("v")!])),
            refs: [...kinder(e, "nd"), ...kinder(e, "member").filter((m) => m.getAttribute("type") === "way")].map((n) => zahl(n, "ref")),
          });
        }
      }
    }
  }
  return baue([...letzte.values()].filter((r) => !r.geloescht), () => true);
}
