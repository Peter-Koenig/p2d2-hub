// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Editor-Journal in IndexedDB
import { SpeicherJournal, type EditorFeature, type Journal } from "@p2d2/core/editor";

const STORE = "eintraege";
interface Zeile {
  sitzung: number;
  id: string;
  zeit: number;
  feature: EditorFeature;
}

const fertig = (tx: IDBTransaction) =>
  new Promise<void>((ok, fehler) => {
    tx.oncomplete = () => ok();
    tx.onerror = tx.onabort = () => fehler(tx.error);
  });
const ergebnis = <T>(anfrage: IDBRequest<T>) =>
  new Promise<T>((ok, fehler) => {
    anfrage.onsuccess = () => ok(anfrage.result);
    anfrage.onerror = () => fehler(anfrage.error);
  });
const derSitzung = (sitzung: number) => IDBKeyRange.bound([sitzung], [sitzung, []]);

class IdbJournal implements Journal {
  readonly dauerhaft = true;
  constructor(private readonly db: IDBDatabase) {}

  async schreibe(sitzung: number, features: readonly EditorFeature[]): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite");
    const zeit = Date.now();
    for (const feature of features) tx.objectStore(STORE).put({ sitzung, id: feature.id, zeit, feature } satisfies Zeile);
    await fertig(tx);
  }
  async lies(sitzung: number, abSeq: number): Promise<EditorFeature[]> {
    const zeilen: Zeile[] = await ergebnis(this.db.transaction(STORE).objectStore(STORE).getAll(derSitzung(sitzung)));
    return zeilen.map((z) => z.feature).filter((f) => (f.seq ?? 0) > abSeq);
  }
  async loesche(sitzung: number): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).delete(derSitzung(sitzung));
    await fertig(tx);
  }
  async raeumeAuf(tage: number): Promise<void> {
    const tx = this.db.transaction(STORE, "readwrite");
    const alt = IDBKeyRange.upperBound(Date.now() - tage * 86_400_000);
    const cursor = tx.objectStore(STORE).index("zeit").openCursor(alt);
    cursor.onsuccess = () => {
      cursor.result?.delete();
      cursor.result?.continue();
    };
    await fertig(tx);
  }
}

export async function oeffneJournal(name = "p2d2-editor"): Promise<Journal> {
  try {
    const anfrage = indexedDB.open(name, 1);
    anfrage.onupgradeneeded = () => {
      anfrage.result.createObjectStore(STORE, { keyPath: ["sitzung", "id"] }).createIndex("zeit", "zeit");
    };
    return new IdbJournal(await ergebnis(anfrage));
  } catch {
    return new SpeicherJournal();
  }
}
