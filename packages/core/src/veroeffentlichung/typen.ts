// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Veröffentlichung: Freigaben je Kommune und Klasse, Sperrvermerke je Objekt
//
//   GET    /api/veroeffentlichung/{kommune}                       → { freigaben: Freigabe[] }
//   PUT    /api/veroeffentlichung/{kommune}/{klasse}              FreigabeAenderung → Freigabe
//   GET    /api/sperrvermerke/{kommune}/{klasse}                  → { sperrvermerke: Sperrvermerk[] }
//   GET    /api/sperrvermerke/{kommune}/{klasse}/suche?text=      → { objekte: SperrObjekt[] }
//   PUT    /api/sperrvermerke/{kommune}/{klasse}/{feature}        SperrvermerkEingabe → { offenerExport }
//   DELETE /api/sperrvermerke/{kommune}/{klasse}/{feature}        → {}
//
// Rechte: `setPublicationRelease` und `setBlockNote` nur für die eigene Kommune,
// `setOsmRelease` für alle.

/** Entscheidung der Kommune */
export interface KommuneFreigabe {
  frei: boolean;
  /** z. B. Beschluss mit Datum und Fundstelle; Pflicht, wenn `frei` */
  beleg: string | null;
  datenlizenz: string | null;
  /** Wohin sich Betroffene wenden; Pflicht */
  beschwerdestelle: string;
}

/** Zustimmung der lokalen OSM-Gruppe */
export interface OsmFreigabe {
  frei: boolean;
  /** Link auf die Absprache (https); Pflicht, wenn `frei` */
  beleg: string | null;
  /** Attribute, die nach OSM dürfen; nur solche mit OSM-Tag */
  attribute: string[];
}

export interface Freigabe {
  featureType: string;
  klasse: string;
  /** Zeitpunkt der letzten Änderung, bei Änderungen mitzusenden; `null`: noch keine Freigabe angelegt */
  stand: string | null;
  /** Demodaten gehen nie nach OSM */
  demodaten: boolean;
  kommune: KommuneFreigabe;
  osm: OsmFreigabe;
  /** Attribute mit OSM-Tag; leer, wenn die Klasse nicht nach OSM geht */
  osmAttribute: { name: string; label: string; tag: string }[];
  offeneExporte: number;
  darfKommune: boolean;
  darfOsm: boolean;
}

/**
 * Genau einer der Teile. Nimmt die Kommune ihre Freigabe zurück, endet auch die Zustimmung der OSM-Gruppe.
 * `demodaten` umstellen darf, wer die Zustimmung erfasst.
 */
export type FreigabeAenderung = { stand: string | null } & ({ kommune: KommuneFreigabe } | { osm: OsmFreigabe } | { demodaten: boolean });

export interface SperrObjekt {
  feature: string;
  titel: string | null;
  /** Öffentliche Attribute zur Unterscheidung, z. B. „Name: …“ */
  angaben: string[];
  einheit: string | null;
  /** z. B. `way/123`: schon übertragen. Der Vermerk wirkt dann nur noch auf p2d2, nicht auf OSM */
  osm: string | null;
  gesperrt: boolean;
}

export interface Sperrvermerk extends SperrObjekt {
  /** Gesperrte Attribute; `null`: das ganze Objekt */
  attribute: string[] | null;
  grund: string | null;
  erfasst: string;
}

export interface SperrvermerkEingabe {
  attribute: string[] | null;
  grund: string | null;
}
