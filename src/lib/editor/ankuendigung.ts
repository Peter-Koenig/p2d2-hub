// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Textvorschlag, mit dem ein Import bei der lokalen OSM-Gruppe angekündigt wird
//
// Der Text ist einfaches Markdown und passt so ins Forum, in Zulip und in eine
// E-Mail. Abschicken und auf Antworten reagieren muss ein Mensch.

export interface AnkuendigungsEinheit {
  kommune: string;
  /** Mehrzahl, z. B. „Grabflure“ */
  klasse: string;
  /** Mit Gliederungsebene, z. B. „Friedhof Deutz“ */
  ort: string;
  anzahl: number;
  umap: string | null;
  datenlizenz: string | null;
  /** Vorgesehene Tags, z. B. „cemetery=sector, ref=*“ */
  tags: string;
}

const einmalig = (werte: string[]) => [...new Set(werte)];
const liste = new Intl.ListFormat("de", { type: "conjunction" });

export function ankuendigungstext(einheiten: readonly AnkuendigungsEinheit[], ende: Date): string {
  const kommunen = einmalig(einheiten.map((e) => e.kommune));
  const klassen = einmalig(einheiten.map((e) => e.klasse));
  const lizenzen = einmalig(einheiten.map((e) => e.datenlizenz ?? "(bitte ergänzen)"));
  const tags = einmalig(einheiten.map((e) => (klassen.length > 1 ? `${e.klasse}: ${e.tags}` : e.tags)));
  const zeile = (e: AnkuendigungsEinheit) => {
    const was = [e.ort, ...(kommunen.length > 1 ? [e.kommune] : []), ...(klassen.length > 1 ? [e.klasse] : [])].join(", ");
    return `- ${was}: ${e.anzahl} ${e.anzahl === 1 ? "Objekt" : "Objekte"}${e.umap ? `, ${e.umap}` : ""}`;
  };
  return [
    `${liste.format(kommunen)}: ${liste.format(klassen)}, Prüfung vor dem Import`,
    "",
    "Hallo zusammen,",
    "",
    `wir möchten ${liste.format(klassen)} in ${liste.format(kommunen)} nach OpenStreetMap importieren und bitten euch vorher um eine Prüfung:`,
    "",
    ...einheiten.map(zeile),
    "",
    `Vorgesehene Tags: ${tags.join("; ")}`,
    `Lizenz der Daten: ${lizenzen.join("; ")}`,
    "",
    `Einwände und Hinweise bitte bis zum ${ende.toLocaleDateString("de-DE", { timeZone: "Europe/Berlin", day: "2-digit", month: "2-digit", year: "numeric" })} hier antworten. Importiert wird frühestens danach und nur, wenn kein Einwand mehr offen ist.`,
  ].join("\n");
}
