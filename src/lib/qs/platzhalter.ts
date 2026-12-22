// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: PLATZHALTER mit Beispieldaten, bis `ladeAufgaben` in @p2d2/core/qs liegt
import type { QsAufgabe } from "@p2d2/core/qs";
import type { Aufrufer, Kontext } from "@p2d2/core/sitzungen";

const vor = (stunden: number) => new Date(Date.now() - stunden * 3_600_000).toISOString();
const basis = { zustand: "qs1_ausstehend", versionNr: 1, meldungen: 0, eigene: false, vorbelastet: false, nachpruefung: false } as const;
const BEISPIELE: QsAufgabe[] = [
  { ...basis, featureType: "fahnenmast", klasse: "Fahnenmast", einheitId: 1059, bezeichnung: "Innenstadt", kommune: "de-Köln", eingereicht: vor(0.4), geaendert: 7, anzahl: 24 },
  { ...basis, featureType: "grab", klasse: "Grab", einheitId: 319, bezeichnung: "Melaten, Flur 12", kommune: "de-Köln", eingereicht: vor(75), geaendert: 148, anzahl: 212, versionNr: 3, nachpruefung: true, meldungen: 1 },
  { ...basis, featureType: "grab", klasse: "Grab", einheitId: 320, bezeichnung: "Melaten, Flur 13", kommune: "de-Köln", zustand: "gesperrt", eingereicht: vor(30), geaendert: 3, anzahl: 180, meldungen: 4, vorbelastet: true },
  { ...basis, featureType: "fahrradstaender", klasse: "Fahrradständer", einheitId: 709, bezeichnung: "Beuel", kommune: "de-Bonn", eingereicht: vor(5), geaendert: 1, anzahl: 57, eigene: true },
];

export async function ladeAufgaben(_k: Kontext, _aufrufer: Aufrufer, filter: { kommune?: string; klasse?: string }): Promise<QsAufgabe[]> {
  return BEISPIELE.filter((a) => (!filter.kommune || a.kommune === filter.kommune) && (!filter.klasse || a.featureType === filter.klasse));
}
