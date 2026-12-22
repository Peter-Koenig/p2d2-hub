// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Objekte aus OpenStreetMap lesen: Overpass-Antwort und osmChange
import { DOMParser, type Element } from "@xmldom/xmldom";

export type OsmTyp = "node" | "way" | "relation";
export type Position = [number, number];
export type OsmGeometrie = { type: "Point"; coordinates: Position } | { type: "Polygon"; coordinates: Position[][] };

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
  /** `null`: nicht als Punkt oder einfache Fläche lesbar, z. B. eine Relation */
  geometrie: OsmGeometrie | null;
  /** Nur bei Wegen: Stützpunkte in Reihenfolge, bei Flächen ist der letzte gleich dem ersten */
  knoten: OsmKnoten[];
}

export interface OsmBestand {
  objekte: OsmObjekt[];
  /** Stand der Daten */
  stand: string;
  /** Stützpunkte, die mehr als ein Weg benutzt; sie zu verschieben würde den anderen verändern */
  geteilt: Set<number>;
}

const zeichenkette = (text: string) => JSON.stringify(text);

/** Objekte mit den Klassentags im Rechteck [West, Süd, Ost, Nord], dazu ihre Stützpunkte und alle Wege, die diese benutzen. */
export function overpassAbfrage(tags: Record<string, string>, [west, sued, ost, nord]: readonly number[]): string {
  const filter = Object.entries(tags).map(([k, v]) => `[${zeichenkette(k)}=${zeichenkette(v)}]`).join("");
  return `[out:json][timeout:60];nwr${filter}(${[sued, west, nord, ost].map((x) => x.toFixed(7)).join(",")})->.a;(.a;.a >;)->.b;.b out meta;way(bn.b);out skel;`;
}

const flaeche = (knoten: OsmKnoten[]): OsmGeometrie | null =>
  knoten.length >= 4 && knoten[0].id === knoten[knoten.length - 1].id ? { type: "Polygon", coordinates: [knoten.map((n): Position => [n.lon, n.lat])] } : null;

/** Liest die Antwort auf `overpassAbfrage`; eine abgebrochene Abfrage ist ein Fehler, sonst gälten vorhandene Objekte als neu. */
export function leseOverpass(antwort: any, tags: Record<string, string>): OsmBestand {
  const stand = antwort?.osm3s?.timestamp_osm_base;
  if (!Array.isArray(antwort?.elements) || Number.isNaN(Date.parse(stand)) || antwort.remark) {
    throw new Error(`Overpass-Antwort unvollständig${antwort?.remark ? `: ${antwort.remark}` : ""}`);
  }
  const knoten = new Map<number, OsmKnoten>();
  const wege = new Map<number, Set<number>>();
  for (const e of antwort.elements) {
    if (e.type === "node" && e.version) knoten.set(e.id, { id: e.id, version: e.version, lon: e.lon, lat: e.lat, tags: e.tags ?? {} });
    if (e.type === "way") for (const n of e.nodes ?? []) wege.set(n, (wege.get(n) ?? new Set()).add(e.id));
  }
  const gesucht = (e: any) => e.version && Object.entries(tags).every(([k, v]) => e.tags?.[k] === v);
  return {
    stand: new Date(stand).toISOString(),
    geteilt: new Set([...wege].filter(([, w]) => w.size > 1).map(([n]) => n)),
    objekte: antwort.elements.filter(gesucht).map((e: any): OsmObjekt => {
      const punkte = e.type === "way" ? e.nodes.map((n: number) => knoten.get(n)) : [];
      const vollstaendig = punkte.every(Boolean);
      return {
        typ: e.type,
        id: e.id,
        version: e.version,
        tags: e.tags,
        geometrie: e.type === "node" ? { type: "Point", coordinates: [e.lon, e.lat] } : vollstaendig ? flaeche(punkte) : null,
        knoten: vollstaendig ? punkte : [],
      };
    }),
  };
}

/**
 * Liest die von einem Changeset angelegten und geänderten Objekte. Die Geometrie
 * eines Wegs fehlt, wenn er Stützpunkte benutzt, die nicht im Changeset stehen.
 */
export function leseOsmChange(text: string): OsmObjekt[] {
  const doc = new DOMParser().parseFromString(text, "text/xml");
  if (doc.documentElement?.nodeName !== "osmChange") throw new Error("Keine osmChange-Antwort");
  const zahl = (e: Element, name: string) => Number(e.getAttribute(name));
  const kinder = (e: Element, name: string) => Array.from(e.getElementsByTagName(name));
  const tagsVon = (e: Element) => Object.fromEntries(kinder(e, "tag").map((t) => [t.getAttribute("k")!, t.getAttribute("v")!]));
  const elemente = ["create", "modify"].flatMap((art) =>
    kinder(doc.documentElement!, art).flatMap((b) => (["node", "way", "relation"] as const).flatMap((typ) => kinder(b, typ).map((e) => ({ typ, e })))),
  );
  const knoten = new Map(
    elemente.filter((x) => x.typ === "node").map(({ e }) => [zahl(e, "id"), { id: zahl(e, "id"), version: zahl(e, "version"), lon: zahl(e, "lon"), lat: zahl(e, "lat"), tags: tagsVon(e) }]),
  );
  const letzte = new Map<string, OsmObjekt>();
  for (const { typ, e } of elemente) {
    const punkte = typ === "way" ? kinder(e, "nd").map((n) => knoten.get(zahl(n, "ref"))) : [];
    const vollstaendig = punkte.every((p) => p !== undefined);
    const o: OsmObjekt = {
      typ,
      id: zahl(e, "id"),
      version: zahl(e, "version"),
      tags: tagsVon(e),
      geometrie: typ === "node" ? { type: "Point", coordinates: [zahl(e, "lon"), zahl(e, "lat")] } : vollstaendig ? flaeche(punkte) : null,
      knoten: vollstaendig ? punkte : [],
    };
    // Ein Objekt kann in einem Changeset mehrmals vorkommen
    const bisher = letzte.get(`${typ}${o.id}`);
    if (!bisher || bisher.version <= o.version) letzte.set(`${typ}${o.id}`, o);
  }
  return [...letzte.values()];
}
