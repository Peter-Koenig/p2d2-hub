// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — sichert Änderungen regelmäßig als Entwurf auf dem Server, sonst
// hält ein Lebenszeichen die Sitzung offen. Ohne Eingaben bleibt es aus: Ein
// vergessener Tab soll die Arbeitseinheit nicht sperren. Es läuft immer nur ein Aufruf.
import type { Arbeitsstand } from "./arbeitsstand";
import { SitzungsFehler, type SitzungsClient } from "./client";

export interface Sicherungsstatus {
  art: "gesichert" | "offen" | "sichert" | "gestoert" | "beendet";
  /** Noch nicht gesicherte Features */
  offen: number;
  /** Vom Server abgelehnte Features mit Grund; sie werden erst nach einer Änderung erneut gesendet. */
  abgelehnt: ReadonlyMap<string, string>;
  ablauf: Date | null;
  fehler: SitzungsFehler | null;
}

export interface SicherungOptionen {
  client: Pick<SitzungsClient, "sichere" | "herzschlag" | "zustand" | "sichereBeimVerlassen">;
  stand: Arbeitsstand;
  sitzung: number;
  bearbeitbar: readonly string[];
  melde: (s: Sicherungsstatus) => void;
  intervallMs?: number;
  /** Features je Aufruf */
  portion?: number;
  zeitgeber?: { setTimeout: (fn: () => void, ms: number) => unknown; clearTimeout: (id: unknown) => void };
}

const WARTEZEITEN_MS = [5_000, 10_000, 20_000, 40_000, 60_000];

export class Sicherung {
  readonly #o: Required<SicherungOptionen>;
  readonly #abgelehnt = new Map<string, { seq: number; grund: string }>();
  #laufend: Promise<void> | null = null;
  #timer: unknown = null;
  #fehlversuche = 0;
  #aktiv = false;
  /** Eingaben seit dem letzten Lebenszeichen */
  #eingabe = false;
  #ablauf: Date | null = null;
  #fehler: SitzungsFehler | null = null;
  #beendet = false;

  constructor(o: SicherungOptionen) {
    this.#o = {
      intervallMs: 60_000,
      portion: 500,
      zeitgeber: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (id) => clearTimeout(id as never) },
      ...o,
    };
  }

  starte(ablauf: Date | null = null): void {
    this.#aktiv = true;
    this.#ablauf = ablauf;
    this.#plane(this.#o.intervallMs);
    this.#melde();
  }

  halteAn(): void {
    this.#aktiv = false;
    this.#o.zeitgeber.clearTimeout(this.#timer);
  }

  /** Bei jeder Eingabe aufrufen: Nur dann verlängert der nächste Lauf die Sitzung. */
  eingabe(): void {
    this.#eingabe = true;
  }

  /** Nach jeder Änderung aufrufen, damit die Anzeige stimmt. */
  aenderung(): void {
    this.#melde();
  }

  /** Sofort sichern. Wirft den Fehler des Servers, wenn etwas offen bleibt. */
  async jetzt(): Promise<void> {
    this.#eingabe = true;
    await this.#laufend;
    await this.#lauf();
    if (this.#fehler) throw this.#fehler;
    const [erstes] = this.#aktuelleAblehnungen().values();
    if (erstes) throw new SitzungsFehler(422, "ENTWURF_UNGUELTIG", erstes);
  }

  beimVerlassen(): void {
    if (this.#beendet) return;
    const features = this.#o.stand.zuSichern(new Set(this.#aktuelleAblehnungen().keys()));
    this.#o.client.sichereBeimVerlassen(this.#o.sitzung, features, this.#o.bearbeitbar);
  }

  #plane(ms: number): void {
    this.#o.zeitgeber.clearTimeout(this.#timer);
    if (this.#aktiv) this.#timer = this.#o.zeitgeber.setTimeout(() => void this.#lauf(), ms);
  }

  #lauf(): Promise<void> {
    this.#laufend ??= this.#sende().finally(() => {
      this.#laufend = null;
      this.#melde();
    });
    this.#melde();
    return this.#laufend;
  }

  async #sende(): Promise<void> {
    if (this.#beendet) return;
    const { client, stand, sitzung, bearbeitbar, portion } = this.#o;
    try {
      let gesendet = false;
      for (;;) {
        const features = stand.zuSichern(new Set(this.#aktuelleAblehnungen().keys())).slice(0, portion);
        if (features.length === 0) break;
        gesendet = true;
        try {
          const r = await client.sichere(sitzung, features, bearbeitbar);
          stand.bestaetige(features);
          this.#ablauf = new Date(r.ablauf);
        } catch (e) {
          // Der Server lehnt den ganzen Aufruf ab und nennt die Features; die übrigen gehen erneut hinaus
          if (!(e instanceof SitzungsFehler) || !this.#merkeAblehnungen(e, features)) throw e;
        }
      }
      if (!gesendet) {
        const verlaengern = this.#eingabe;
        this.#eingabe = false; // Was ab jetzt kommt, zählt für den nächsten Lauf
        const s = await (verlaengern ? client.herzschlag(sitzung) : client.zustand(sitzung));
        if (s.zustand !== "active" && s.zustand !== "paused") throw new SitzungsFehler(410, "SITZUNG_BEENDET", "Die Sitzung ist nicht mehr aktiv.");
        this.#ablauf = new Date(s.ablauf);
      }
      this.#fehlversuche = 0;
      this.#fehler = null;
      this.#plane(this.#o.intervallMs);
    } catch (e) {
      this.#fehler = e instanceof SitzungsFehler ? e : new SitzungsFehler(0, "UNBEKANNT", String(e));
      if (this.#fehler.art === "beendet") {
        this.#beendet = true;
        this.halteAn();
        return;
      }
      this.#plane(WARTEZEITEN_MS[Math.min(this.#fehlversuche++, WARTEZEITEN_MS.length - 1)]!);
    }
  }

  #merkeAblehnungen(e: SitzungsFehler, features: readonly { id: string; seq: number }[]): boolean {
    if (e.status !== 422 || !Array.isArray(e.details.felder)) return false;
    let neu = false;
    for (const f of e.details.felder as { feature: string | null; feld: string; grund: string }[]) {
      const gesendet = features.find((x) => x.id === f.feature);
      if (!gesendet) continue;
      this.#abgelehnt.set(gesendet.id, { seq: gesendet.seq, grund: `${f.feld}: ${f.grund}` });
      neu = true;
    }
    return neu;
  }

  /** Nur Ablehnungen, deren Feature seitdem unverändert ist */
  #aktuelleAblehnungen(): Map<string, string> {
    const aktuell = new Map<string, string>();
    for (const [id, a] of this.#abgelehnt) {
      if (this.#o.stand.hole(id)?.seq === a.seq) aktuell.set(id, a.grund);
      else this.#abgelehnt.delete(id);
    }
    return aktuell;
  }

  #melde(): void {
    const offen = this.#o.stand.offen;
    this.#o.melde({
      art: this.#beendet ? "beendet" : this.#fehler ? "gestoert" : this.#laufend && offen > 0 ? "sichert" : offen > 0 ? "offen" : "gesichert",
      offen,
      abgelehnt: this.#aktuelleAblehnungen(),
      ablauf: this.#ablauf,
      fehler: this.#fehler,
    });
  }
}
