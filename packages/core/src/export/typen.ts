// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — OSM-Export: Datenformate zwischen API und Oberfläche. Alle Aufrufe
// verlangen das Recht `exportOsm`. p2d2 lädt nichts nach OSM hoch.
//
//   GET  /api/export/einheiten?kommune=&klasse=     → { einheiten: ExportEinheit[] }
//   POST /api/export/{klasse}/{einheit}             { versionNr } → ExportErgebnis
//   GET  /api/export/offen/{id}                     → OffenerExport
//   GET  /api/export/offen/{id}/abgleich?changeset= → ExportAbgleich
//   POST /api/export/offen/{id}/bestaetigung        ExportBestaetigung → { zustand, geloescht }
//   POST /api/export/offen/{id}/verwerfen           → {}
import type { OsmTyp } from "./osm";

export interface ExportEinheit {
  featureType: string;
  klasse: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  versionNr: number;
  /** Objekte, die noch in p2d2 liegen */
  anzahl: number;
  /** Davon mit Sperrvermerk; sie gehen nicht nach OSM */
  gesperrt: number;
  /** Ohne Zustimmung der OSM-Gruppe ist kein Export möglich, bei Demodaten nie */
  osmFrei: boolean;
  demodaten: boolean;
  offen: { exportId: number; erzeugt: string; anzahl: number } | null;
  /** Bestätigte Exporte derselben Version */
  changesets: number[];
}

export interface ExportHinweis {
  feature: string;
  titel: string | null;
  text: string;
}

export interface ExportErgebnis {
  exportId: number;
  dateiname: string;
  /** Inhalt der JOSM-Datei; p2d2 speichert ihn nicht */
  datei: string;
  neu: number;
  geaendert: number;
  /** Schon so in OSM vorhanden, nicht in der Datei */
  identisch: number;
  /** Passt nicht mehr in ein Changeset, folgt im nächsten Export */
  spaeter: number;
  /** Noch ohne genaue Lage, also mit anderen am selben Platz; nie in der Datei */
  imStapel: number;
  hinweise: ExportHinweis[];
  /** OSM-Objekte der Klasse im Gebiet ohne Gegenstück in p2d2, z. B. `way/123`; sie bleiben unberührt */
  nurInOsm: string[];
  /** Vor dem Hochladen in JOSM einzutragen */
  changesetTags: Record<string, string>;
  osmStand: string;
}

export interface ExportObjekt {
  feature: string;
  titel: string | null;
  /** `identisch`: war schon in OSM und braucht keine Entscheidung */
  status: "in_datei" | "identisch";
  osmTyp: OsmTyp | null;
  osmId: number | null;
}

export interface OffenerExport {
  exportId: number;
  featureType: string;
  klasse: string;
  einheitId: number;
  bezeichnung: string;
  kommune: string;
  versionNr: number;
  erzeugt: string;
  osmStand: string;
  /** Vor dem Hochladen in JOSM einzutragen */
  changesetTags: Record<string, string>;
  objekte: ExportObjekt[];
}

/** Ergebnis je Objekt der Datei. `osmTyp` und `osmId` sind bei `uebernommen` Pflicht. */
export interface ExportEntscheidung {
  feature: string;
  status: "uebernommen" | "nicht_uebernommen";
  osmTyp?: OsmTyp | null;
  osmId?: number | null;
  osmVersion?: number | null;
}

export interface ExportAbgleich {
  changeset: number;
  /** Eindeutig im Changeset gefunden */
  gefunden: (ExportEntscheidung & { titel: string | null })[];
  /** Nicht eindeutig zugeordnet, von Hand zu entscheiden */
  offen: { feature: string; titel: string | null }[];
}

export interface ExportBestaetigung {
  /** Pflicht, sobald ein Objekt übernommen ist; `null`, wenn alles schon vorher in OSM stand */
  changeset: number | null;
  /** Eine Entscheidung für jedes Objekt mit Status `in_datei` */
  objekte: ExportEntscheidung[];
}
