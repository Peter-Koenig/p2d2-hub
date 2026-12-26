// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Arbeitsstand einer Bearbeitung im Browser, ohne DOM und Karte.
//
// Jede Änderung ersetzt den ganzen Stand eines Features und bekommt eine
// laufende Nummer (`seq`). Der Server behält je Feature den höchsten; damit
// schadet weder doppeltes noch verspätetes Senden.
import type { Geometry, Position } from "geojson";

export type Attributwert = string | number | null;

export interface Stand {
  geometry: Geometry;
  properties: Record<string, Attributwert>;
  /** Lage aus den Daten von OSM kopiert (ODbL): geht nicht in den Datensatz der Kommune. Die Karte als Hintergrund zählt nicht. */
  osmAbgeleitet: boolean;
}

export interface EditorFeature extends Stand {
  id: string;
  /** `null`: seit Beginn der Sitzung nicht bearbeitet */
  seq: number | null;
  /** Nur vom Server: `false`, wenn der Entwurf dem Stand zu Beginn gleicht */
  geaendert?: boolean;
}

interface Schritt {
  id: string;
  vorher: Stand;
  nachher: Stand;
}

const MAX_SCHRITTE = 200;

export class Arbeitsstand {
  readonly #features = new Map<string, EditorFeature>();
  /** Stand zu Beginn der Sitzung; fehlt, wenn sie mit Änderungen fortgesetzt wird */
  readonly #anfang = new Map<string, Stand>();
  /** Noch nicht vom Server bestätigt */
  readonly #offen = new Set<string>();
  #seq: number;
  #zurueck: Schritt[] = [];
  #vor: Schritt[] = [];

  constructor(features: Iterable<EditorFeature>, letzteSeq: number) {
    for (const f of features) {
      this.#features.set(f.id, f);
      if (f.seq === null || f.geaendert === false) this.#anfang.set(f.id, f);
    }
    this.#seq = letzteSeq;
  }

  hole(id: string): EditorFeature | undefined {
    return this.#features.get(id);
  }
  alle(): IterableIterator<EditorFeature> {
    return this.#features.values();
  }
  get anzahl(): number {
    return this.#features.size;
  }
  /** Seit Beginn der Sitzung geändert, auch wenn schon gesichert; Rückgängiges zählt nicht. */
  istGeaendert(f: EditorFeature): boolean {
    const anfang = this.#anfang.get(f.id);
    return f.seq !== null && (!anfang || !gleich(anfang, f));
  }
  get geaendert(): number {
    let n = 0;
    for (const f of this.#features.values()) if (this.istGeaendert(f)) n++;
    return n;
  }
  get letzteSeq(): number {
    return this.#seq;
  }
  get offen(): number {
    return this.#offen.size;
  }
  get kannZurueck(): boolean {
    return this.#zurueck.length > 0;
  }
  get kannVor(): boolean {
    return this.#vor.length > 0;
  }

  /** `null`, wenn sich nichts ändert */
  aendere(id: string, teil: Partial<Stand>): EditorFeature | null {
    const alt = this.#features.get(id);
    if (!alt) return null;
    const vorher: Stand = { geometry: alt.geometry, properties: alt.properties, osmAbgeleitet: alt.osmAbgeleitet };
    const nachher: Stand = { ...vorher, ...teil };
    if (gleich(vorher, nachher)) return null;
    this.#zurueck.push({ id, vorher, nachher });
    if (this.#zurueck.length > MAX_SCHRITTE) this.#zurueck.shift();
    this.#vor = [];
    return this.#setze(id, nachher);
  }

  rueckgaengig(): EditorFeature | null {
    const s = this.#zurueck.pop();
    if (!s) return null;
    this.#vor.push(s);
    return this.#setze(s.id, s.vorher);
  }

  wiederholen(): EditorFeature | null {
    const s = this.#vor.pop();
    if (!s) return null;
    this.#zurueck.push(s);
    return this.#setze(s.id, s.nachher);
  }

  /** Stand aus dem Journal übernehmen; ältere und unbekannte Einträge zählen nicht. */
  stelleWiederHer(eintraege: Iterable<EditorFeature>): number {
    let n = 0;
    for (const e of eintraege) {
      const alt = this.#features.get(e.id);
      if (!alt || e.seq === null || e.seq <= (alt.seq ?? 0)) continue;
      this.#features.set(e.id, e);
      this.#offen.add(e.id);
      this.#seq = Math.max(this.#seq, e.seq);
      n++;
    }
    return n;
  }

  /** Noch zu sichernde Features, die ältesten Änderungen zuerst */
  zuSichern(ausser: ReadonlySet<string> = new Set()): (EditorFeature & { seq: number })[] {
    return [...this.#offen]
      .filter((id) => !ausser.has(id))
      .map((id) => this.#features.get(id) as EditorFeature & { seq: number })
      .sort((a, b) => a.seq - b.seq);
  }

  /** Nach dem Sichern; ein inzwischen weiter geändertes Feature bleibt offen. */
  bestaetige(gesendet: Iterable<{ id: string; seq: number }>): void {
    for (const { id, seq } of gesendet) if (this.#features.get(id)?.seq === seq) this.#offen.delete(id);
  }

  #setze(id: string, stand: Stand): EditorFeature {
    const neu: EditorFeature = { id, ...stand, seq: ++this.#seq };
    this.#features.set(id, neu);
    this.#offen.add(id);
    return neu;
  }
}

function gleich(a: Stand, b: Stand): boolean {
  if (a.osmAbgeleitet !== b.osmAbgeleitet) return false;
  if (a.geometry !== b.geometry && JSON.stringify(a.geometry) !== JSON.stringify(b.geometry)) return false;
  const namen = new Set([...Object.keys(a.properties), ...Object.keys(b.properties)]);
  return [...namen].every((n) => (a.properties[n] ?? null) === (b.properties[n] ?? null));
}

/**
 * Stützpunkte, die nur durch das Hin- und Zurückrechnen der Kartenprojektion
 * abweichen, behalten ihre ursprünglichen Koordinaten. 1e-9 Grad sind höchstens
 * rund 0,1 mm.
 */
export function ohneRundung<G extends Geometry>(vorher: Geometry, nachher: G, toleranz = 1e-9): G {
  if (!("coordinates" in vorher) || !("coordinates" in nachher)) return nachher;
  const punkte = new Map<string, Position[]>();
  const schluessel = (x: number, y: number) => `${Math.round(x / 1e-7)}:${Math.round(y / 1e-7)}`;
  const sammle = (wert: unknown): void => {
    if (!Array.isArray(wert)) return;
    if (typeof wert[0] !== "number") return wert.forEach(sammle);
    const s = schluessel(wert[0], wert[1]);
    punkte.set(s, [...(punkte.get(s) ?? []), wert as Position]);
  };
  sammle(vorher.coordinates);
  const ersetze = (wert: unknown): unknown => {
    if (!Array.isArray(wert)) return wert;
    if (typeof wert[0] !== "number") return wert.map(ersetze);
    const [x, y] = wert as [number, number];
    for (const dx of [0, -1, 1]) {
      for (const dy of [0, -1, 1]) {
        const treffer = punkte
          .get(schluessel(x + dx * 1e-7, y + dy * 1e-7))
          ?.find((p) => Math.abs(p[0]! - x) <= toleranz && Math.abs(p[1]! - y) <= toleranz);
        if (treffer) return treffer;
      }
    }
    return wert;
  };
  return { ...nachher, coordinates: ersetze(nachher.coordinates) } as G;
}
