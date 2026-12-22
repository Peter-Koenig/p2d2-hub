// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — JOSM-Datei aus neuen und geänderten Objekten. Sie löscht nie etwas.
// https://wiki.openstreetmap.org/wiki/JOSM_file_format
import { xml } from "../xml";
import { istRing, type OsmKnoten, type OsmObjekt, type OsmTyp, type Position } from "./osm";

/** Grenzen der OSM-API je Changeset und je Weg */
export const MAX_ELEMENTE = 10_000;
export const MAX_KNOTEN = 2000;

export interface JosmObjekt {
  geometrie: { type: "Point"; coordinates: Position } | { type: "Polygon"; coordinates: Position[][] } | { type: "MultiPolygon"; coordinates: Position[][][] };
  tags: Record<string, string>;
  /** Vorhandenes OSM-Objekt, das geändert wird; `null`: neu */
  osm: OsmObjekt | null;
  /** Bei vorhandenen Objekten: auch die Lage ändern */
  geometrieAendern: boolean;
}

/** Der Grund, aus dem ein Objekt von Hand zu übertragen ist, sonst `null`; `geteilt` wie in `OsmBestand` */
export function vonHand({ geometrie, osm, geometrieAendern, tags }: JosmObjekt, geteilt: ReadonlyMap<number, number> = new Map()): string | null {
  const ringe = geometrie.type === "Point" ? [] : geometrie.type === "Polygon" ? geometrie.coordinates : geometrie.coordinates.flat();
  if (ringe.some((r) => r.length > MAX_KNOTEN)) return `Ein Umriss hat mehr als ${MAX_KNOTEN} Stützpunkte.`;
  if (Object.values(tags).some((v) => [...v].length > 255)) return "Ein Wert ist länger als 255 Zeichen.";
  if (!osm) return null;
  if (osm.typ === "relation") return "Das vorhandene Objekt in OSM ist eine Relation.";
  if (osm.typ === "way" && !istRing(osm.knoten)) return "Das vorhandene Objekt in OSM ist kein geschlossener Umriss.";
  if (geometrieAendern && (osm.typ === "node") !== (geometrie.type === "Point")) return "Punkt und Fläche passen nicht zusammen.";
  if (geometrieAendern && osm.typ === "node" && geteilt.has(osm.id)) return "Der vorhandene Punkt in OSM gehört auch zu einem Weg.";
  if (geometrieAendern && ringe.length > 1) return "Die Fläche besteht aus mehreren Umrissen.";
  return null;
}

const TYPEN = ["node", "way", "relation"] as const;
const gleicheLage = (a: Position, b: Position) => Math.abs(a[0] - b[0]) < 5e-8 && Math.abs(a[1] - b[1]) < 5e-8;

export class JosmDatei {
  #naechste = -1;
  /** Nach Typ getrennt, damit Knoten vor den Wegen stehen, die sie benutzen */
  readonly #zeilen: Record<OsmTyp, string[]> = { node: [], way: [], relation: [] };
  /** Angelegte und geänderte Elemente; nur sie zählen zum Changeset */
  elemente = 0;
  readonly #geteilt: ReadonlyMap<number, number>;
  /** Bisherige Stützpunkte mit der Zahl der Wege, die sie in dieser Datei nicht mehr benutzen */
  readonly #abgelegt = new Map<number, number>();
  /** Neue Stützpunkte nach Lage: Benachbarte Flächen teilen sich ihre Ecken */
  readonly #ecken = new Map<string, number>();
  readonly #geschrieben = new Set<number>();
  /** Einträge des laufenden Objekts, um sie bei Überlänge zurückzunehmen */
  #seit: { ecken: string[]; geschrieben: number[]; abgelegt: number[] } = { ecken: [], geschrieben: [], abgelegt: [] };

  constructor(geteilt: ReadonlyMap<number, number>) {
    this.#geteilt = geteilt;
  }

  /** Anzahl der Stützpunkte vorhandener Wege, die kein Weg mehr benutzt */
  get frei(): number {
    return [...this.#abgelegt].filter(([id, n]) => n > 0 && n >= (this.#geteilt.get(id) ?? 1)).length;
  }

  /** Nimmt das Objekt auf; `false`: Die Datei würde größer als `max` und bleibt unverändert. */
  fuegeHinzu(o: JosmObjekt, max = MAX_ELEMENTE): boolean {
    const vorher = { naechste: this.#naechste, zeilen: TYPEN.map((t) => this.#zeilen[t].length), elemente: this.elemente };
    this.#seit = { ecken: [], geschrieben: [], abgelegt: [] };
    this.#schreibe(o);
    if (this.elemente <= max) return true;
    this.#naechste = vorher.naechste;
    TYPEN.forEach((t, i) => (this.#zeilen[t].length = vorher.zeilen[i]));
    this.elemente = vorher.elemente;
    for (const e of this.#seit.ecken) this.#ecken.delete(e);
    for (const g of this.#seit.geschrieben) this.#geschrieben.delete(g);
    for (const a of this.#seit.abgelegt) this.#abgelegt.set(a, this.#abgelegt.get(a)! - 1);
    return false;
  }

  alsText(): string {
    return `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="p2d2">\n${TYPEN.flatMap((t) => this.#zeilen[t]).join("\n")}\n</osm>\n`;
  }

  #schreibe({ geometrie, tags, osm, geometrieAendern }: JosmObjekt): void {
    if (osm) {
      // Vorhandene Tags bleiben, gleichnamige werden ersetzt
      const alle = { ...osm.tags, ...tags };
      if (osm.typ === "node") {
        const lage = geometrieAendern && geometrie.type === "Point" ? geometrie.coordinates : osm.geometrie!.coordinates;
        return this.#knoten(osm.id, lage as Position, alle, osm.version, true);
      }
      const ring = geometrie.type === "Polygon" ? geometrie.coordinates[0] : geometrie.type === "MultiPolygon" ? geometrie.coordinates[0][0] : [];
      const refs = geometrieAendern ? this.#passeAn(ring, osm.knoten) : osm.knoten.map((n) => this.#unveraendert(n));
      return this.#element("way", osm.id, refs.map((r) => `<nd ref="${r}"/>`), alle, osm.version);
    }
    if (geometrie.type === "Point") return this.#knoten(this.#naechste--, geometrie.coordinates, tags);
    const flaechen = geometrie.type === "Polygon" ? [geometrie.coordinates] : geometrie.coordinates;
    if (flaechen.length === 1 && flaechen[0].length === 1) {
      this.#weg(flaechen[0][0], tags);
      return;
    }
    const mitglieder = flaechen.flatMap((ringe) => ringe.map((r, i) => `<member type="way" ref="${this.#weg(r, {})}" role="${i === 0 ? "outer" : "inner"}"/>`));
    this.#element("relation", this.#naechste--, mitglieder, { type: "multipolygon", ...tags });
  }

  #weg(ring: Position[], tags: Record<string, string>): number {
    const refs = ring.slice(0, -1).map((p) => this.#ecke(p));
    const id = this.#naechste--;
    this.#element("way", id, [...refs, refs[0]].map((r) => `<nd ref="${r}"/>`), tags);
    return id;
  }

  #ecke(p: Position): number {
    const lage = p.map((x) => x.toFixed(7)).join(" ");
    let id = this.#ecken.get(lage);
    if (id === undefined) {
      id = this.#naechste--;
      this.#ecken.set(lage, id);
      this.#seit.ecken.push(lage);
      this.#knoten(id, p, {});
    }
    return id;
  }

  /** Neuer Umriss mit möglichst vielen vorhandenen Stützpunkten, damit deren Geschichte erhalten bleibt. */
  #passeAn(ring: Position[], alt: OsmKnoten[]): number[] {
    const uebrig = new Map(alt.map((n) => [n.id, n]));
    const refs: (number | null)[] = ring.slice(0, -1).map((p) => {
      const n = [...uebrig.values()].find((x) => gleicheLage([x.lon, x.lat], p));
      if (!n) return null;
      uebrig.delete(n.id);
      return this.#unveraendert(n);
    });
    // Verschoben wird nur, was allein zu diesem Weg gehört und selbst nichts bedeutet
    const beweglich = [...uebrig.values()].filter((n) => !this.#geteilt.has(n.id) && Object.keys(n.tags).length === 0 && !this.#geschrieben.has(n.id));
    refs.forEach((r, i) => {
      if (r !== null) return;
      const p = ring[i];
      const entfernung = (n: OsmKnoten) => Math.hypot((n.lon - p[0]) * Math.cos((p[1] * Math.PI) / 180), n.lat - p[1]);
      const n = beweglich.sort((a, b) => entfernung(a) - entfernung(b)).shift();
      if (!n) {
        refs[i] = this.#ecke(p);
        return;
      }
      uebrig.delete(n.id);
      this.#merke(n.id);
      this.#knoten(n.id, p, {}, n.version, true);
      refs[i] = n.id;
    });
    for (const n of uebrig.values()) {
      if (Object.keys(n.tags).length > 0) continue;
      this.#abgelegt.set(n.id, (this.#abgelegt.get(n.id) ?? 0) + 1);
      this.#seit.abgelegt.push(n.id);
    }
    return [...refs, refs[0]] as number[];
  }

  #unveraendert(n: OsmKnoten): number {
    if (!this.#geschrieben.has(n.id)) {
      this.#merke(n.id);
      this.#knoten(n.id, [n.lon, n.lat], n.tags, n.version, false);
    }
    return n.id;
  }

  #merke(id: number): void {
    this.#geschrieben.add(id);
    this.#seit.geschrieben.push(id);
  }

  #knoten(id: number, [lon, lat]: Position, tags: Record<string, string>, version?: number, geaendert = true): void {
    this.#element("node", id, [], tags, version, geaendert, ` lat="${lat.toFixed(7)}" lon="${lon.toFixed(7)}"`);
  }

  #element(typ: OsmTyp, id: number, inhalt: string[], tags: Record<string, string>, version?: number, geaendert = true, lage = ""): void {
    if (geaendert) this.elemente++;
    const zeilen = [...inhalt, ...Object.entries(tags).map(([k, v]) => `<tag k="${xml(k)}" v="${xml(v)}"/>`)].map((z) => `    ${z}`);
    const kopf = `  <${typ} id="${id}"${geaendert ? ' action="modify"' : ""} visible="true"${version === undefined ? "" : ` version="${version}"`}${lage}`;
    this.#zeilen[typ].push(...(zeilen.length ? [`${kopf}>`, ...zeilen, `  </${typ}>`] : [`${kopf}/>`]));
  }
}
