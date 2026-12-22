// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Journal im Browser: erste Stufe gegen Datenverlust. Hält je
// Sitzung und Feature den letzten Stand, bis die Sitzung abgeschlossen ist.
import type { EditorFeature } from "./arbeitsstand";

export interface Journal {
  /** Falsch, wenn der Browser nicht dauerhaft speichert (z. B. privates Fenster) */
  readonly dauerhaft: boolean;
  schreibe(sitzung: number, features: readonly EditorFeature[]): Promise<void>;
  /** Einträge mit `seq` größer als `abSeq` */
  lies(sitzung: number, abSeq: number): Promise<EditorFeature[]>;
  loesche(sitzung: number): Promise<void>;
  /** Einträge entfernen, die älter als die angegebenen Tage sind */
  raeumeAuf(tage: number): Promise<void>;
}

/** Ohne IndexedDB und für Tests; übersteht kein Neuladen. */
export class SpeicherJournal implements Journal {
  readonly dauerhaft = false;
  readonly #zeilen = new Map<number, Map<string, EditorFeature>>();
  async schreibe(sitzung: number, features: readonly EditorFeature[]): Promise<void> {
    const zeilen = this.#zeilen.get(sitzung) ?? new Map<string, EditorFeature>();
    for (const f of features) zeilen.set(f.id, f);
    this.#zeilen.set(sitzung, zeilen);
  }
  async lies(sitzung: number, abSeq: number): Promise<EditorFeature[]> {
    return [...(this.#zeilen.get(sitzung)?.values() ?? [])].filter((f) => (f.seq ?? 0) > abSeq);
  }
  async loesche(sitzung: number): Promise<void> {
    this.#zeilen.delete(sitzung);
  }
  async raeumeAuf(): Promise<void> {}
}
