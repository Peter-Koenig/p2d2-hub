// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Exportliste: Datei erzeugen, Ergebnis zeigen, Datei speichern
//
// Titel und Hinweise stammen von Fremden und kommen nur über `textContent` in die Seite.
import { rufeApi, SitzungsFehler } from "@p2d2/core/editor";
import type { ExportErgebnis, ExportHinweis } from "@p2d2/core/export";
import { zeitpunkt } from "@/lib/editor/texte";
import { element, hole } from "../editor/dom";
import { absatz, fehlertext, knopf, kopiere, sperre, stueckweise, zahl } from "../qs/helfer";
import { osmLink } from "./osm";

/** Laufende Aufrufe und noch nicht gespeicherte Dateien; beides ginge beim Verlassen verloren. */
const gefaehrdet = new Set<object>();

export function verbindeExportListe(): void {
  const knoepfe = document.querySelectorAll<HTMLButtonElement>("[data-erzeugen]");
  for (const k of knoepfe) k.addEventListener("click", () => void erzeuge(k, knoepfe));
  addEventListener("beforeunload", (e) => {
    if (gefaehrdet.size > 0) e.preventDefault();
  });
}

async function erzeuge(k: HTMLButtonElement, knoepfe: Iterable<HTMLButtonElement>): Promise<void> {
  const { klasse, einheit, version, name } = k.dataset;
  const zelle = k.closest("td")!;
  const stand = zelle.querySelector<HTMLElement>("[data-stand]")!;
  zelle.querySelector("[role=alert]")?.remove();
  stand.replaceChildren(
    element("progress", { class: "ex-laeuft", "aria-label": "Datei wird erzeugt" }),
    absatz("p2d2 vergleicht die Objekte mit OpenStreetMap. Das kann mehr als eine Minute dauern. Bitte lassen Sie die Seite offen.", "ed-klein"),
  );
  gefaehrdet.add(k);
  try {
    const x = await sperre(knoepfe, () => rufeApi<ExportErgebnis>("POST", `/api/export/${klasse}/${einheit}`, { versionNr: Number(version) }));
    const offen = element("a", { href: `/export/${x.exportId}`, class: "ed-link" }, "Export offen");
    zelle.replaceChildren(offen);
    const tafel = ergebnis(x, name!);
    hole("ex-ergebnisse").prepend(tafel);
    tafel.querySelector("h2")!.focus();
  } catch (e) {
    stand.replaceChildren();
    zelle.append(fehler(e));
  } finally {
    gefaehrdet.delete(k);
  }
}

function fehler(e: unknown): HTMLElement {
  const kasten = element("div", { role: "alert", class: "ed-hinweis" });
  const code = e instanceof SitzungsFehler ? e.code : "";
  // Ohne Antwort des Servers kann der Export trotzdem angelegt sein, die Datei ist dann verloren
  const unklar = ["NETZ", "UNBEKANNT"].includes(code);
  kasten.append(absatz(unklar ? "Es kam keine Antwort. Bitte laden Sie die Liste neu. Steht dort ein offener Export, verwerfen Sie ihn und erzeugen Sie die Datei neu." : fehlertext(e)));
  if (unklar || ["EXPORT_OFFEN", "ZUSTAND_UNZULAESSIG", "FREIGABE_FEHLT"].includes(code)) kasten.append(element("a", { href: "", class: "ed-link" }, "Liste neu laden"));
  const hinweise = e instanceof SitzungsFehler ? e.details.hinweise : undefined;
  if (Array.isArray(hinweise) && hinweise.length > 0) kasten.append(aufklappbar(`Hinweise (${zahl(hinweise.length)})`, hinweise, hinweisZeile));
  return kasten;
}

function ergebnis(x: ExportErgebnis, name: string): HTMLElement {
  const leer = x.neu + x.geaendert === 0;
  const tafel = element("article", { class: "ex-tafel" });
  tafel.append(element("h2", { tabindex: "-1" }, `Datei für ${name}`));

  if (leer) {
    tafel.append(absatz("Alle Objekte stehen schon so in OpenStreetMap. Es gibt nichts hochzuladen."));
  } else {
    gefaehrdet.add(x);
    const gestartet = element("p", { role: "status", class: "ed-klein" });
    const speichern = knopf("Datei speichern", () => {
      const url = URL.createObjectURL(new Blob([x.datei], { type: "application/xml" }));
      element("a", { href: url, download: x.dateiname }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      gefaehrdet.delete(x);
      gestartet.textContent = `Der Download von ${x.dateiname} ist gestartet. Bitte prüfen Sie, ob die Datei angekommen ist.`;
    }, { class: "ed-haupt" });
    const reihe = element("div", { class: "ed-knoepfe" });
    reihe.append(speichern);
    tafel.append(
      absatz("p2d2 speichert die Datei nicht. Bitte speichern Sie sie, bevor Sie diese Seite verlassen. Geht sie verloren, verwerfen Sie den Export und erzeugen die Datei neu.", "ed-hinweis"),
      reihe,
      gestartet,
    );
  }

  const zahlen = element("dl", { class: "ex-zahlen" });
  const zeilen: [string, number, boolean][] = [
    ["neu", x.neu, true],
    ["geändert", x.geaendert, true],
    ["schon gleich in OSM, nicht in der Datei", x.identisch, false],
    ["zu viel für ein Changeset, folgen im nächsten Export", x.spaeter, false],
    ["noch im Stapel, also ohne genaue Lage; bleiben in p2d2", x.imStapel, false],
  ];
  for (const [text, n, immer] of zeilen) if (immer || n > 0) zahlen.append(element("dt", {}, zahl(n)), element("dd", {}, text));
  tafel.append(zahlen, absatz(`Verglichen mit dem Stand von OpenStreetMap vom ${zeitpunkt(x.osmStand)}`, "ed-klein"));

  if (x.hinweise.length > 0) tafel.append(aufklappbar(`Hinweise, bitte in JOSM prüfen (${zahl(x.hinweise.length)})`, x.hinweise, hinweisZeile, true));
  if (x.nurInOsm.length > 0) {
    const nur = aufklappbar(`Nur in OSM, ohne Gegenstück in p2d2 (${zahl(x.nurInOsm.length)})`, x.nurInOsm, (o) => {
      const zeile = element("li");
      zeile.append(osmLink(...(o.split("/") as [string, string])));
      return zeile;
    });
    nur.querySelector("summary")!.after(absatz("Diese Objekte bleiben unberührt.", "ed-klein"));
    tafel.append(nur);
  }

  if (!leer) {
    const tags = element("textarea", { readonly: "", rows: String(Object.keys(x.changesetTags).length), wrap: "off", "aria-label": "Tags für das Changeset" });
    tags.value = Object.entries(x.changesetTags).map(([k, w]) => `${k}=${w}`).join("\n");
    const kopieren = knopf("Tags kopieren", () => void kopiere(kopieren, tags));
    const reihe = element("div", { class: "ed-knoepfe" });
    reihe.append(kopieren);
    const feld = element("div", { class: "ed-feld" });
    feld.append(tags);
    const schritte = element("ol");
    schritte.append(
      ...[
        "Öffnen Sie die Datei in JOSM und prüfen Sie die Hinweise.",
        "Tragen Sie die Tags oben beim Changeset ein. p2d2 zeigt sie nur auf dieser Seite.",
        "Laden Sie die Änderungen mit Ihrem Importkonto hoch. p2d2 lädt nichts hoch.",
        "Tragen Sie die Nummer des Changesets beim offenen Export ein.",
      ].map((t) => element("li", {}, t)),
    );
    tafel.append(element("h3", {}, "Tags für das Changeset"), feld, reihe, element("h3", {}, "So geht es weiter"), schritte);
  }
  tafel.append(element("a", { href: `/export/${x.exportId}`, class: "ed-link" }, "Zum offenen Export"));
  return tafel;
}

function hinweisZeile(h: ExportHinweis): HTMLElement {
  const zeile = element("li");
  if (h.titel) zeile.append(element("strong", {}, h.titel), ": ");
  zeile.append(h.text);
  return zeile;
}

function aufklappbar<T>(titel: string, eintraege: readonly T[], zeile: (t: T) => HTMLElement, offen = false): HTMLElement {
  const kasten = element("details", offen ? { open: "" } : {});
  const liste = element("ul");
  stueckweise(liste, eintraege, zeile);
  kasten.append(element("summary", {}, titel), liste);
  return kasten;
}
