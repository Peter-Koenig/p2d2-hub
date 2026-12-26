// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Offener Export: Ergebnis je Objekt sammeln, bestätigen oder verwerfen
//
// Titel stammen von Fremden und kommen nur über `textContent` in die Seite.
import { rufeApi, SitzungsFehler } from "@p2d2/core/editor";
import type { ExportAbgleich, ExportBestaetigung, ExportEntscheidung, ExportObjekt, OffenerExport } from "@p2d2/core/export";
import { findeKlasse } from "@p2d2/core/klassen";
import { zeitpunkt, ZUSTAND_TEXT } from "@/lib/editor/texte";
import { element, frage, hole } from "../editor/dom";
import { fehlertext, knopf, sperre, stueckweise, zahl } from "../qs/helfer";
import { osmLink, tagFeld } from "./osm";

const TYPEN = { node: "Punkt (node)", way: "Linie (way)", relation: "Relation" };
const objekte = (n: number) => (n === 1 ? "1 Objekt" : `${zahl(n)} Objekte`);

export function starteOffenenExport(): void {
  const daten = document.getElementById("ex-daten");
  if (daten) void new OffenerExportApp(JSON.parse(daten.textContent!)).starte();
}

class OffenerExportApp {
  #x!: OffenerExport;
  readonly #ergebnisse = new Map<string, ExportEntscheidung>();
  /** Objekte, deren Ergebnis aus dem Abgleich mit diesem Changeset stammt */
  readonly #ausAbgleich = new Set<string>();
  #abgeglichen: number | null = null;
  #begonnen = false;
  /** Üblicher OSM-Typ der Klasse, Vorgabe beim Eintragen von Hand */
  #typ = "way";

  constructor(private readonly d: { id: string; orte: Record<string, string> }) {}

  async starte(): Promise<void> {
    try {
      this.#x = await rufeApi<OffenerExport>("GET", `/api/export/offen/${this.d.id}`);
    } catch (e) {
      hole("ex-laden").setAttribute("role", "alert");
      hole("ex-laden").textContent = fehlertext(e);
      return;
    }
    const x = this.#x;
    const typ = findeKlasse(x.featureType)?.osm?.elementtyp;
    if (typ) this.#typ = typ === "area" ? "way" : typ;
    hole("ex-titel").textContent = `Offener Export: ${x.klasse} ${x.bezeichnung}`;
    hole("ex-angaben").textContent = `${this.d.orte[x.kommune.normalize("NFC")] ?? x.kommune}, Version ${x.versionNr}, Datei erzeugt am ${zeitpunkt(x.erzeugt)}, ${objekte(x.objekte.length - this.#zahlen().identisch)} in der Datei`;
    // Ohne Datei gibt es kein Changeset
    const ohneDatei = x.objekte.every((o) => o.status === "identisch");
    hole("ex-hochladen").hidden = ohneDatei;
    if (ohneDatei) hole<HTMLSelectElement>("ex-anzeige").value = "alle";
    hole("ex-tags").append(...tagFeld(x.changesetTags));
    hole("ex-laden").remove();
    hole("ex-bereich").hidden = false;

    hole("ex-abgleich").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.#gleicheAb();
    });
    hole("ex-changeset").addEventListener("input", () => this.#nummerGeaendert());
    hole("ex-anzeige").addEventListener("change", () => this.#zeichneListe());
    hole("ex-suche").addEventListener("input", () => this.#zeichneListe());
    hole("ex-rest").addEventListener("click", () => this.#restNichtUebernommen());
    hole("ex-bestaetigen").addEventListener("click", () => void this.#bestaetige());
    hole("ex-verwerfen").addEventListener("click", () => void this.#verwirf());
    hole("ex-ende").addEventListener("cancel", (e) => e.preventDefault());
    addEventListener("beforeunload", (e) => {
      if (this.#begonnen) e.preventDefault();
    });
    this.#zeichneStand();
    this.#zeichneListe();
  }

  // ------------------------------------------------------------------ Changeset

  /** Eingetragene Nummer; `null`, solange sie fehlt oder ungültig ist */
  #changeset(): number | null {
    const feld = hole<HTMLInputElement>("ex-changeset");
    return feld.value && feld.validity.valid ? Number(feld.value) : null;
  }

  /** Funde aus einem anderen Changeset gelten nicht mehr. */
  #nummerGeaendert(): void {
    this.#begonnen = true;
    if (this.#abgeglichen !== null && this.#changeset() !== this.#abgeglichen) {
      this.#vergissAbgleich();
      hole("ex-abgleich-stand").textContent = "Die Nummer ist geändert. Bitte gleichen Sie neu ab.";
      this.#zeichneListe();
    }
    this.#zeichneStand();
  }

  #vergissAbgleich(): void {
    for (const id of this.#ausAbgleich) this.#ergebnisse.delete(id);
    this.#ausAbgleich.clear();
    this.#abgeglichen = null;
  }

  async #gleicheAb(): Promise<void> {
    const nummer = this.#changeset();
    if (nummer === null) return;
    hole("ex-abgleich-fehler").textContent = "";
    hole("ex-abgleich-stand").textContent = "p2d2 fragt OpenStreetMap ab …";
    try {
      const a = await this.#sende<ExportAbgleich>("GET", `/abgleich?changeset=${nummer}`);
      if (this.#changeset() !== nummer) {
        hole("ex-abgleich-stand").textContent = "Die Nummer ist geändert. Bitte gleichen Sie neu ab.";
        return;
      }
      this.#vergissAbgleich();
      this.#abgeglichen = nummer;
      // Der Fund geht vor, wenn dieselbe Nummer von Hand bei einem anderen Objekt steht
      const gefunden = new Set(a.gefunden.map((g) => `${g.osmTyp}/${g.osmId}`));
      for (const e of this.#ergebnisse.values()) if (gefunden.has(`${e.osmTyp}/${e.osmId}`)) this.#ergebnisse.delete(e.feature);
      for (const { feature, status, osmTyp, osmId, osmVersion } of a.gefunden) {
        this.#ergebnisse.set(feature, { feature, status, osmTyp, osmId, osmVersion });
        this.#ausAbgleich.add(feature);
      }
      const { offen } = this.#zahlen();
      hole("ex-abgleich-stand").textContent =
        a.gefunden.length === 0
          ? "In diesem Changeset ist keines der Objekte zu finden. Bitte prüfen Sie die Nummer."
          : `${objekte(a.gefunden.length)} gefunden. ${offen === 0 ? "Es ist nichts mehr offen." : `Bitte entscheiden Sie unten noch über ${objekte(offen)}.`}`;
      this.#zeichneStand();
      this.#zeichneListe();
    } catch (e) {
      hole("ex-abgleich-stand").textContent = "";
      const vonHand = e instanceof SitzungsFehler && e.status >= 500 ? " Sie können die Ergebnisse unten auch von Hand eintragen." : "";
      hole("ex-abgleich-fehler").textContent = fehlertext(e) + vonHand;
    }
  }

  // ------------------------------------------------------------------- Objekte

  #lage(o: ExportObjekt): "offen" | "identisch" | ExportEntscheidung["status"] {
    return o.status === "identisch" ? "identisch" : (this.#ergebnisse.get(o.feature)?.status ?? "offen");
  }

  #zahlen() {
    const n = { offen: 0, uebernommen: 0, nicht_uebernommen: 0, identisch: 0 };
    for (const o of this.#x.objekte) n[this.#lage(o)]++;
    return n;
  }

  #zeichneStand(): void {
    const n = this.#zahlen();
    hole("ex-stand").textContent = [
      `${zahl(n.offen)} offen`,
      `${zahl(n.uebernommen)} übernommen`,
      `${zahl(n.nicht_uebernommen)} nicht übernommen`,
      ...(n.identisch > 0 ? [`${zahl(n.identisch)} schon vorher in OSM`] : []),
    ].join(", ");
    hole("ex-rest").hidden = n.offen === 0;
    hole("ex-rest").textContent = n.offen === 1 ? "Das offene Objekt als nicht übernommen eintragen" : `Alle ${zahl(n.offen)} offenen Objekte als nicht übernommen eintragen`;

    const nichts = n.offen === 0 && n.uebernommen + n.identisch === 0;
    const fehlt = [...(n.uebernommen > 0 && this.#changeset() === null ? ["die Nummer des Changesets"] : []), ...(n.offen > 0 ? [`das Ergebnis für ${objekte(n.offen)}`] : [])];
    hole("ex-fehlt").textContent = nichts
      ? "Keines der Objekte ist in OpenStreetMap angekommen. Bitte verwerfen Sie den Export."
      : fehlt.length > 0
        ? `Zum Bestätigen fehlt noch: ${fehlt.join(" und ")}.`
        : "Alle Angaben sind vollständig.";
    hole<HTMLButtonElement>("ex-bestaetigen").disabled = nichts || fehlt.length > 0;
  }

  #zeichneListe(): void {
    const anzeige = hole<HTMLSelectElement>("ex-anzeige").value;
    const suche = hole<HTMLInputElement>("ex-suche").value.trim().toLocaleLowerCase("de");
    const auswahl = this.#x.objekte.filter((o) => (anzeige === "alle" || this.#lage(o) === anzeige) && (o.titel ?? "").toLocaleLowerCase("de").includes(suche));
    if (auswahl.length === 0) hole("ex-objekte").replaceChildren(element("li", {}, "Keine Objekte in dieser Auswahl"));
    else
      stueckweise(hole("ex-objekte"), auswahl, (o) => {
        const zeile = element("li", { class: "ex-objekt" });
        this.#zeichneZeile(zeile, o);
        return zeile;
      });
  }

  #zeichneZeile(zeile: HTMLElement, o: ExportObjekt): void {
    const name = o.titel || "ohne Nummer";
    zeile.replaceChildren(element("strong", {}, name));
    const e = this.#ergebnisse.get(o.feature);
    if (o.status === "identisch") {
      zeile.append(element("span", {}, "schon vorher in OSM"), osmLink(o.osmTyp!, o.osmId!));
    } else if (e) {
      zeile.append(element("span", {}, e.status === "uebernommen" ? "übernommen" : "nicht übernommen"));
      if (e.status === "uebernommen") zeile.append(osmLink(e.osmTyp!, e.osmId!));
      zeile.append(knopf("Ändern", () => {
        this.#setze(o.feature, null);
        this.#zeichneZeile(zeile, o);
        zeile.querySelector("select")!.focus();
      }, { class: "ed-link", "aria-label": `Ergebnis für ${name} ändern` }));
    } else {
      zeile.append(this.#formular(zeile, o, name));
    }
  }

  #formular(zeile: HTMLElement, o: ExportObjekt, name: string): HTMLElement {
    const form = element("form");
    const typ = element("select", { "aria-label": `OSM-Typ für ${name}` });
    for (const [wert, text] of Object.entries(TYPEN)) typ.append(element("option", { value: wert }, text));
    typ.value = o.osmTyp ?? this.#typ;
    const nummer = element("input", { required: "", inputmode: "numeric", autocomplete: "off", pattern: "[1-9][0-9]{0,14}", placeholder: "OSM-Nummer", title: "Nur Ziffern", "aria-label": `OSM-Nummer für ${name}` });
    nummer.value = o.osmId === null ? "" : String(o.osmId);
    const fertig = (e: ExportEntscheidung) => {
      this.#setze(o.feature, e);
      this.#zeichneZeile(zeile, o);
      zeile.querySelector("button")!.focus();
    };
    // Zwei Objekte auf derselben Nummer: Beim Bestätigen würde eines zu Unrecht gelöscht
    const pruefe = () => {
      const belegt = this.#x.objekte.find((z) => {
        const e = z.status === "identisch" ? z : this.#ergebnisse.get(z.feature);
        return e?.osmTyp === typ.value && e.osmId === Number(nummer.value);
      });
      nummer.setCustomValidity(belegt ? `Diese Nummer gehört schon zu ${belegt.titel || "einem Objekt ohne Nummer"}.` : "");
    };
    nummer.addEventListener("input", () => nummer.setCustomValidity(""));
    const uebernommen = element("button", {}, "Übernommen");
    uebernommen.addEventListener("click", pruefe);
    form.append(typ, nummer, uebernommen, knopf("Nicht übernommen", () => fertig({ feature: o.feature, status: "nicht_uebernommen" })));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      fertig({ feature: o.feature, status: "uebernommen", osmTyp: typ.value as ExportEntscheidung["osmTyp"], osmId: Number(nummer.value) });
    });
    return form;
  }

  #setze(feature: string, e: ExportEntscheidung | null): void {
    this.#begonnen = true;
    this.#ausAbgleich.delete(feature);
    if (e) this.#ergebnisse.set(feature, e);
    else this.#ergebnisse.delete(feature);
    this.#zeichneStand();
  }

  #restNichtUebernommen(): void {
    this.#begonnen = true;
    for (const o of this.#x.objekte) if (this.#lage(o) === "offen") this.#ergebnisse.set(o.feature, { feature: o.feature, status: "nicht_uebernommen" });
    this.#zeichneStand();
    this.#zeichneListe();
    hole("ex-anzeige").focus();
  }

  // ---------------------------------------------------------------- Abschließen

  async #bestaetige(): Promise<void> {
    const n = this.#zahlen();
    const changeset = n.uebernommen > 0 ? this.#changeset() : null;
    const geloescht = n.uebernommen + n.identisch;
    hole("ex-frage-bestaetigen-titel").textContent = `${objekte(geloescht)} endgültig aus p2d2 löschen?`;
    const teile = [...(changeset ? [`Changeset ${changeset}: ${zahl(n.uebernommen)} übernommen`] : []), ...(n.identisch > 0 ? [`${zahl(n.identisch)} schon vorher in OSM`] : [])];
    hole("ex-frage-text").textContent = `${teile.join(", ")}. ${
      n.nicht_uebernommen > 0 ? `${objekte(n.nicht_uebernommen)} ohne Übernahme ${n.nicht_uebernommen === 1 ? "bleibt" : "bleiben"} in p2d2.` : ""
    }`;
    hole("ex-frage-ungeprueft").hidden = changeset === null || this.#abgeglichen === changeset;
    if ((await frage("ex-frage-bestaetigen")) !== "ja") return;
    const auftrag: ExportBestaetigung = { changeset, objekte: [...this.#ergebnisse.values()] };
    const r = await this.#schliesse<{ zustand: string; geloescht: number }>("/bestaetigung", auftrag);
    if (!r) return;
    // Der Server prüft jedes Objekt noch einmal in OSM und lässt inzwischen Gesperrtes stehen
    const bleibt = geloescht - r.geloescht;
    const mehr = bleibt > 0 ? ` ${objekte(bleibt)} ${bleibt === 1 ? "bleibt" : "bleiben"} in p2d2, weil gesperrt oder nicht mehr in OpenStreetMap.` : "";
    this.#ende("Export bestätigt", `${objekte(r.geloescht)} ${r.geloescht === 1 ? "ist" : "sind"} aus p2d2 gelöscht.${mehr} Zustand der Arbeitseinheit: ${ZUSTAND_TEXT[r.zustand] ?? r.zustand}.`);
  }

  async #verwirf(): Promise<void> {
    if ((await frage("ex-frage-verwerfen")) !== "ja") return;
    if (await this.#schliesse("/verwerfen")) this.#ende("Export verworfen", "In p2d2 ist alles erhalten. Sie können eine neue Datei erzeugen.");
  }

  async #schliesse<T>(pfad: string, body?: unknown): Promise<T | undefined> {
    hole("ex-fehler").textContent = "";
    try {
      return await this.#sende<T>("POST", pfad, body);
    } catch (e) {
      if (e instanceof SitzungsFehler && ["EXPORT_ENTSCHIEDEN", "EXPORT_UNBEKANNT"].includes(e.code)) this.#ende("Dieser Export ist nicht mehr offen", "Inzwischen ist darüber entschieden. Ihre Angaben wurden nicht gespeichert.");
      else hole("ex-fehler").textContent = fehlertext(e);
      return undefined;
    }
  }

  #sende<T>(methode: string, pfad: string, body?: unknown): Promise<T> {
    return sperre(document.querySelectorAll<HTMLButtonElement>("#ex-bereich button"), () => rufeApi<T>(methode, `/api/export/offen/${this.d.id}${pfad}`, body));
  }

  #ende(titel: string, text: string): void {
    this.#begonnen = false;
    hole("ex-ende-titel").textContent = titel;
    hole("ex-ende-text").textContent = text;
    hole<HTMLDialogElement>("ex-ende").showModal();
  }
}
