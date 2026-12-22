// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Aufrufe der Sitzungs-API aus dem Browser.
import type { Geometry } from "geojson";
import type { Modus } from "../klassen/types";
import type { Attributwert, EditorFeature } from "./arbeitsstand";

export interface SitzungsStand {
  sessionId: number;
  klasse: string;
  einheit: number;
  modus: Modus;
  zustand: string;
  basisVersion: number;
  letzteSeq: number;
  ablauf: string;
}

export interface OeffnenAuftrag {
  klasse: string;
  einheit: number;
  modus: Modus;
  basisVersion?: number;
  altcha?: string;
  /** Fassung der bestätigten Beitragserklärung; entfällt, wenn sie im Profil steht */
  erklaerung?: string;
}

export interface Abschluss {
  publikationsfaehig: boolean;
  pruefliste?: Record<string, boolean>;
  kommentar?: string;
  letzteSeq: number;
}

export interface Sicherungsergebnis {
  gespeichert: number;
  veraltet: string[];
  letzteSeq: number;
  ablauf: string;
}

/**
 * Was die Oberfläche tun kann:
 * - `beendet`: Sitzung ist vorbei, Bearbeitung anhalten
 * - `spaeter`: vorübergehend (Netz, Überlast), erneut versuchen
 * - `abgelehnt`: erneutes Senden hilft nicht
 */
export type Fehlerart = "beendet" | "spaeter" | "abgelehnt";

export class SitzungsFehler extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(message);
  }
  get art(): Fehlerart {
    if (this.status === 410 || this.status === 404) return "beendet";
    if (this.status === 0 || this.status === 429 || this.status >= 500) return "spaeter";
    return "abgelehnt";
  }
}

/** Ruft eine JSON-Route auf; jeder Fehler kommt als `SitzungsFehler`. */
export async function rufeApi<T>(
  methode: string,
  url: string,
  body?: unknown,
  optionen: RequestInit = {},
  hole: typeof fetch = (...a) => fetch(...a),
): Promise<T> {
  let antwort: Response;
  try {
    antwort = await hole(url, {
      method: methode,
      credentials: "same-origin",
      // Auch ohne Body: Sonst weist die Herkunftsprüfung des Servers den Aufruf ab
      ...(methode === "GET" ? {} : { headers: { "Content-Type": "application/json" } }),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...optionen,
    });
  } catch {
    throw new SitzungsFehler(0, "NETZ", "Der Server ist nicht erreichbar.");
  }
  const inhalt = antwort.status === 204 ? null : await antwort.json().catch(() => null);
  if (antwort.ok) return inhalt as T;
  const { error, message, ...details } = (inhalt ?? {}) as Record<string, unknown>;
  throw new SitzungsFehler(
    antwort.status,
    typeof error === "string" ? error : "UNBEKANNT",
    typeof message === "string" ? message : `Der Server hat mit Status ${antwort.status} geantwortet.`,
    details,
  );
}

const alsEntwurf = (f: EditorFeature, bearbeitbar: readonly string[]) => ({
  id: f.id,
  seq: f.seq,
  osmAbgeleitet: f.osmAbgeleitet,
  geometry: f.geometry,
  // Gesperrte Attribute liefert der Server nicht mit, sie fehlen auch hier
  properties: Object.fromEntries(bearbeitbar.filter((n) => n in f.properties).map((n) => [n, f.properties[n]])),
});

export class SitzungsClient {
  constructor(
    private readonly basis = "/api/editor",
    private readonly hole?: typeof fetch,
  ) {}

  #rufe<T>(methode: string, pfad: string, body?: unknown, optionen: RequestInit = {}): Promise<T> {
    return rufeApi(methode, `${this.basis}${pfad}`, body, optionen, this.hole);
  }

  oeffne(a: OeffnenAuftrag): Promise<SitzungsStand & { mitglieder: string[] }> {
    return this.#rufe("POST", "/sessions", a);
  }
  zustand(id: number): Promise<SitzungsStand> {
    return this.#rufe("GET", `/sessions/${id}`);
  }
  async features(id: number): Promise<{ features: EditorFeature[]; letzteSeq: number }> {
    const { features, letzteSeq } = await this.#rufe<{
      letzteSeq: number;
      features: { id: string; geometry: Geometry; properties: Record<string, Attributwert>; seq: number | null; geaendert: boolean; osmAbgeleitet: boolean }[];
    }>("GET", `/sessions/${id}/features`);
    return {
      letzteSeq,
      features: features.map((f) => ({ id: f.id, geometry: f.geometry, properties: f.properties, seq: f.seq, geaendert: f.geaendert, osmAbgeleitet: f.osmAbgeleitet })),
    };
  }
  sichere(id: number, features: readonly EditorFeature[], bearbeitbar: readonly string[]): Promise<Sicherungsergebnis> {
    return this.#rufe("PUT", `/sessions/${id}/entwurf`, { features: features.map((f) => alsEntwurf(f, bearbeitbar)) });
  }
  /**
   * Beim Verlassen der Seite. Browser senden dann höchstens 64 KiB; gesendet
   * wird, was hineinpasst. Der Rest steht im Journal.
   */
  sichereBeimVerlassen(id: number, features: readonly EditorFeature[], bearbeitbar: readonly string[]): number {
    const zeilen: unknown[] = [];
    let groesse = 20;
    for (const f of features) {
      const zeile = alsEntwurf(f, bearbeitbar);
      groesse += new TextEncoder().encode(JSON.stringify(zeile)).length + 1;
      if (groesse > 60_000) break;
      zeilen.push(zeile);
    }
    if (zeilen.length > 0) {
      void this.#rufe("PUT", `/sessions/${id}/entwurf`, { features: zeilen }, { keepalive: true }).catch(() => {});
    }
    return zeilen.length;
  }
  herzschlag(id: number): Promise<SitzungsStand> {
    return this.#rufe("POST", `/sessions/${id}/herzschlag`);
  }
  schliesseAb(id: number, a: Abschluss): Promise<{ versionNr: number | null; geaendert: number; zustand: string }> {
    return this.#rufe("POST", `/sessions/${id}/abschluss`, a);
  }
  brichAb(id: number, verwerfen: boolean): Promise<void> {
    return this.#rufe("DELETE", `/sessions/${id}${verwerfen ? "?verwerfen=true" : ""}`);
  }
}
