// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Ablauf im Editor: Sitzung öffnen, bearbeiten, sichern, abschließen
import type { Geometry } from "geojson";
import { solveChallenge } from "altcha-lib";
import type { FeatureKlasse, Modus } from "@p2d2/core/klassen";
import type { QsMangel } from "@p2d2/core/qs";
import {
  Arbeitsstand,
  Sicherung,
  SitzungsClient,
  SitzungsFehler,
  type EditorFeature,
  type Journal,
  type Sicherungsstatus,
  type SitzungsStand,
  type Stand,
} from "@p2d2/core/editor";
import { registerUtm } from "@/utils/crs";
import { verlasse } from "@/utils/fenster";
import { element, frage, hole } from "./dom";
import { Formular } from "./formular";
import { hintergrundWahl } from "./hintergrund";
import { oeffneJournal } from "./idb-journal";
import { EditorKarte, type Werkzeug } from "./karte";

export interface EditorDaten {
  klasse: FeatureKlasse;
  einheitId: number;
  projektion: string;
  grenze: Geometry | null;
  ausdehnung: [number, number, number, number];
  /** Offene Mängel der letzten Prüfung */
  maengel: QsMangel[];
  /** Seite, auf der das Teilgebiet gewählt wurde; dorthin geht es nach dem Ende zurück. */
  auswahl: string | null;
}

/** So lange steht das Ergebnis da, bevor sich der Editor schließt. */
const ERGEBNIS_MS = 2000;
/** Mehr Einträge zeigt die Objektliste nicht; dafür gibt es die Suche. */
const MAX_LISTE = 200;
/** Woran sich zeigt, dass noch jemand am Editor sitzt */
const EINGABEN = ["pointerdown", "pointermove", "wheel", "keydown"] as const;
const vergleiche = new Intl.Collator("de", { numeric: true }).compare;

const uhrzeit = (d: Date) => d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });

export class EditorApp {
  readonly #client = new SitzungsClient();
  /** Öffentlich für Browsertests */
  readonly karte: EditorKarte;
  readonly #d: EditorDaten;
  #formular!: Formular;
  #journal!: Journal;
  #sitzung: SitzungsStand | null = null;
  #stand: Arbeitsstand | null = null;
  #sicherung: Sicherung | null = null;
  #status: Sicherungsstatus | null = null;
  #auswahl: string[] = [];
  /** Zuletzt in der Leiste gewähltes Werkzeug; der zweite Klick auf ein Objekt nimmt es wieder auf. */
  #letztesWerkzeug: Werkzeug | null = null;
  /** Sperre gegen einen zweiten Tab mit derselben Sitzung */
  #gibTabFrei: () => void = () => {};

  constructor(d: EditorDaten) {
    this.#d = d;
    registerUtm(d.projektion);
    this.karte = new EditorKarte({
      ziel: hole("ed-karte"),
      ...d,
      titel: (id) => this.#titel(id),
      istGeaendert: (f) => this.#stand?.istGeaendert(f) ?? false,
      sortiere: (ids) => ids.sort((a, b) => vergleiche(this.#titel(a), this.#titel(b)) || vergleiche(a, b)),
      beiAenderung: (g) => this.#geometrieGeaendert(g),
      beiAuswahl: (ids) => {
        this.#auswahl = ids;
        this.#zeichne();
      },
      beiBearbeiten: (id) => {
        // Aus einem Stapel wird jedes Objekt zuerst an seinen Platz gelegt
        const formbar = d.klasse.werkzeuge.stuetzpunkte && this.karte.imStapel(id) === 1;
        this.#setzeWerkzeug(formbar ? (this.#letztesWerkzeug ?? "stuetzpunkte") : "verschieben");
      },
      beschreibe: (id) => this.#beschreibe(id),
    });
    this.#verbindeLeiste();
  }

  async starte(): Promise<void> {
    this.#journal = await oeffneJournal();
    void this.#journal.raeumeAuf(30).catch(() => {});
    hole("ed-start-form").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.#oeffne();
    });
    hole<HTMLDialogElement>("ed-start").showModal();
  }

  // ------------------------------------------------------------------ Öffnen

  async #oeffne(): Promise<void> {
    const knopf = hole<HTMLButtonElement>("ed-start-knopf");
    const melde = (text: string) => (hole("ed-start-meldung").textContent = text);
    knopf.disabled = true;
    try {
      const form = new FormData(hole<HTMLFormElement>("ed-start-form"));
      const modus = form.get("modus") as Modus;
      melde(modus === "offen" ? "Prüfung gegen automatische Zugriffe …" : "Wird geöffnet …");
      const altcha = modus === "offen" ? await loeseAufgabe() : undefined;
      melde("Wird geöffnet …");
      let sitzung: SitzungsStand;
      let eigene = false;
      try {
        sitzung = await this.#client.oeffne({
          klasse: this.#d.klasse.featureType,
          einheit: this.#d.einheitId,
          modus,
          basisVersion: Number(form.get("basisVersion")),
          altcha,
          erklaerung: (form.get("erklaerung") as string | null) ?? undefined,
        });
      } catch (e) {
        const nr = e instanceof SitzungsFehler && e.code === "EINHEIT_BELEGT" ? Number(e.details.eigeneSitzung) : NaN;
        if (!nr) throw e;
        sitzung = await this.#client.zustand(nr);
        eigene = true;
      }
      if (!(await this.#belegeTab(sitzung.sessionId))) {
        throw new Error("Diese Arbeitseinheit ist bereits in einem anderen Tab geöffnet.");
      }
      melde("Objekte werden geladen …");
      await this.#uebernimm(sitzung);
      hole<HTMLDialogElement>("ed-start").close();
      if (eigene) this.#hinweis("Ihre offene Sitzung wird fortgesetzt.");
    } catch (e) {
      this.#gibTabFrei();
      melde(await this.#fehlertext(e));
    } finally {
      knopf.disabled = false;
    }
  }

  async #uebernimm(sitzung: SitzungsStand): Promise<void> {
    const { features, letzteSeq } = await this.#client.features(sitzung.sessionId);
    const stand = new Arbeitsstand(features, letzteSeq);
    // Änderungen, die vor einem Absturz nur im Browser ankamen
    const lokal = (await this.#journal.lies(sitzung.sessionId, 0)).filter((e) => (e.seq ?? 0) > (stand.hole(e.id)?.seq ?? 0) && stand.hole(e.id));
    if (lokal.length > 0) {
      hole("ed-wieder-anzahl").textContent = String(lokal.length);
      if ((await frage("ed-wieder")) === "verwerfen") await this.#journal.loesche(sitzung.sessionId);
      else stand.stelleWiederHer(lokal);
    }

    this.#sitzung = sitzung;
    this.#stand = stand;
    this.#formular = new Formular({
      ziel: hole("ed-formular"),
      klasse: this.#d.klasse,
      modus: sitzung.modus,
      beiAenderung: (id, properties) => this.#aendere([{ id, teil: { properties: { ...stand.hole(id)!.properties, ...properties } } }]),
    });
    this.#sicherung = new Sicherung({
      client: this.#client,
      stand,
      sitzung: sitzung.sessionId,
      bearbeitbar: this.#d.klasse.attribute.filter((a) => a.bearbeitbar[sitzung.modus]).map((a) => a.name),
      melde: (s) => {
        this.#status = s;
        if (s.art === "beendet") void this.#sitzungVorbei();
        this.#zeichne();
      },
    });
    // Zuerst die Bedienelemente: Sie nehmen der Karte Platz, auf den sie danach einpasst
    hole("ed-arbeitsbereich").dataset.offen = "true";
    this.karte.olMap.updateSize();
    this.karte.lade(stand.alle());
    this.karte.sperre(false);
    this.#sicherung.starte(new Date(sitzung.ablauf));
    // Verwaltungen geben selbst frei, alle anderen bitten um die erste Prüfung
    hole("ed-freigeben").textContent = sitzung.modus === "geschuetzt" ? "Alles fertig, freigeben" : "Alles fertig, bitte QS-1";
    for (const art of EINGABEN) addEventListener(art, this.#beiEingabe, { passive: true });
    if (!this.#journal.dauerhaft) this.#hinweis("Dieser Browser speichert nichts dauerhaft. Bitte sichern Sie vor dem Schließen.");
    addEventListener("pagehide", this.#beimVerlassen);
    document.addEventListener("visibilitychange", this.#beiSichtwechsel);
    this.#zeichne();
  }

  /** `false`, wenn ein anderer Tab die Sitzung schon bearbeitet */
  #belegeTab(id: number): Promise<boolean> {
    if (!navigator.locks) return Promise.resolve(true);
    return new Promise((ok) => {
      void navigator.locks.request(`p2d2-sitzung-${id}`, { ifAvailable: true }, (sperre) => {
        ok(sperre !== null);
        if (sperre) return new Promise<void>((frei) => (this.#gibTabFrei = frei));
      });
    });
  }

  // -------------------------------------------------------------- Bearbeiten

  #geometrieGeaendert(g: { id: string; geometry: Geometry }[]): void {
    this.#aendere(g.map(({ id, geometry }) => ({ id, teil: { geometry } })));
  }

  #aendere(aenderungen: { id: string; teil: Partial<Stand> }[]): void {
    if (!this.#stand) return;
    this.#nachAenderung(aenderungen.map(({ id, teil }) => this.#stand!.aendere(id, teil)));
  }

  #nachAenderung(neu: (EditorFeature | null)[]): void {
    const features = neu.filter((f) => f !== null);
    if (features.length === 0) return;
    void this.#journal
      .schreibe(this.#sitzung!.sessionId, features)
      .catch(() => this.#hinweis("Die Änderung konnte im Browser nicht zwischengespeichert werden. Bitte sichern Sie jetzt."));
    for (const f of features) this.karte.setze(f);
    this.#sicherung!.aenderung();
  }

  #schritt(richtung: "rueckgaengig" | "wiederholen"): void {
    const f = this.#stand?.[richtung]();
    if (!f) return;
    this.#nachAenderung([f]);
    this.karte.waehle([f.id]);
  }

  // ---------------------------------------------------------------- Beenden

  async #fertig(): Promise<void> {
    if (!this.#stand || !this.#sitzung) return;
    const dialog = hole<HTMLDialogElement>("ed-fertig");
    hole("ed-fertig-anzahl").textContent = String(this.#stand.geaendert);
    hole("ed-pruefliste").hidden = this.#sitzung.modus !== "geschuetzt";
    this.#zeigeAbschlussfehler("");
    for (;;) {
      const wahl = await frage("ed-fertig");
      if (wahl !== "freigeben" && wahl !== "speichern") return;
      const form = new FormData(dialog.querySelector("form")!);
      dialog.showModal();
      if (await this.#schliesseAb(wahl === "freigeben", form)) return;
    }
  }

  /** Ergebnis `false`: Der Dialog nennt den Grund und bleibt offen. */
  async #schliesseAb(freigeben: boolean, form: FormData): Promise<boolean> {
    const dialog = hole<HTMLDialogElement>("ed-fertig");
    const felder = hole<HTMLFieldSetElement>("ed-fertig-felder");
    const halteOffen = (e: Event) => e.preventDefault();
    felder.disabled = true;
    dialog.addEventListener("cancel", halteOffen);
    this.#zeigeAbschlussfehler("Wird gespeichert …");
    try {
      await this.#sicherung!.jetzt();
      const kommentar = String(form.get("kommentar") ?? "").trim();
      const r = await this.#client.schliesseAb(this.#sitzung!.sessionId, {
        publikationsfaehig: freigeben,
        pruefliste: Object.fromEntries(form.getAll("pruefpunkt").map((p) => [String(p), true])),
        ...(kommentar ? { kommentar } : {}),
        letzteSeq: this.#stand!.letzteSeq,
      });
      dialog.close();
      await this.#beende(
        r.versionNr === null
          ? "Es gab keine Änderungen, deshalb entstand keine neue Version."
          : freigeben
            ? `Version ${r.versionNr} ist gespeichert und ${this.#sitzung!.modus === "geschuetzt" ? "freigegeben" : "geht in die Prüfung"}.`
            : `Version ${r.versionNr} ist gespeichert.`,
      );
      return true;
    } catch (e) {
      if (!this.#sitzung) return true; // inzwischen beendet, siehe #sitzungVorbei
      const features = e instanceof SitzungsFehler && e.code === "GEOMETRIE_UNGUELTIG" ? (e.details.features as { feature: string; grund: string }[]) : [];
      this.#zeigeAbschlussfehler(await this.#fehlertext(e), features);
      return false;
    } finally {
      felder.disabled = false;
      dialog.removeEventListener("cancel", halteOffen);
    }
  }

  #zeigeAbschlussfehler(text: string, features: { feature: string; grund: string }[] = []): void {
    hole("ed-fertig-meldung").textContent = text;
    hole("ed-fertig-liste").replaceChildren(
      ...features.map(({ feature, grund }) => {
        const knopf = element("button", { type: "button", class: "ed-link" }, `${this.#name(feature)}: ${grund}`);
        knopf.addEventListener("click", () => {
          hole<HTMLDialogElement>("ed-fertig").close();
          this.karte.waehle([feature], true);
          this.#setzeWerkzeug("stuetzpunkte");
        });
        const zeile = element("li");
        zeile.append(knopf);
        return zeile;
      }),
    );
  }

  async #abbrechen(): Promise<void> {
    if (!this.#stand || !this.#sitzung) return;
    hole("ed-abbruch-anzahl").textContent = String(this.#stand.geaendert);
    if (this.#stand.geaendert > 0) {
      const wahl = await frage("ed-abbruch");
      if (wahl === "speichern") return this.#fertig();
      if (wahl !== "verwerfen") return;
    }
    try {
      this.#sicherung!.halteAn();
      await this.#client.brichAb(this.#sitzung.sessionId, true);
      await this.#beende();
    } catch (e) {
      this.#sicherung!.starte(this.#status?.ablauf);
      this.#hinweis(await this.#fehlertext(e));
    }
  }

  /** Schließt den Editor von selbst; ein Ergebnis bleibt vorher kurz stehen. */
  async #beende(ergebnis?: string): Promise<void> {
    this.#sicherung?.halteAn();
    await this.#journal.loesche(this.#sitzung!.sessionId).catch(() => {});
    this.#raeumeAuf();
    if (ergebnis) this.#hinweis(ergebnis);
    const { auswahl } = this.#d;
    setTimeout(() => (auswahl ? location.assign(auswahl) : verlasse("/")), ergebnis ? ERGEBNIS_MS : 0);
  }

  /** Abgelaufen oder anderswo beendet. Das Journal bleibt, bis es altert. */
  async #sitzungVorbei(): Promise<void> {
    if (!this.#sitzung) return;
    const offen = this.#stand?.offen ?? 0;
    this.#raeumeAuf();
    for (const d of document.querySelectorAll<HTMLDialogElement>("dialog[open]")) d.close();
    hole("ed-ende-text").textContent =
      "Es gab längere Zeit keine Eingaben, oder die Sitzung wurde anderswo beendet. Gesicherte Änderungen bleiben als Version ohne Freigabe erhalten." +
      (offen > 0 ? ` ${offen} zuletzt geänderte Objekte waren noch nicht gesichert.` : "");
    hole<HTMLDialogElement>("ed-ende").showModal();
  }

  #raeumeAuf(): void {
    this.karte.sperre(true);
    this.#sitzung = null;
    this.#gibTabFrei();
    removeEventListener("pagehide", this.#beimVerlassen);
    document.removeEventListener("visibilitychange", this.#beiSichtwechsel);
    for (const art of EINGABEN) removeEventListener(art, this.#beiEingabe);
    delete hole("ed-arbeitsbereich").dataset.offen;
  }

  readonly #beimVerlassen = () => this.#sicherung?.beimVerlassen();
  readonly #beiEingabe = () => this.#sicherung?.eingabe();
  readonly #beiSichtwechsel = () => {
    if (document.visibilityState === "hidden") this.#sicherung?.beimVerlassen();
    // Zeitgeber ruhen in verborgenen Tabs: Ablauf und Zustand sofort prüfen
    else void this.#sicherung?.jetzt().catch(() => {});
  };

  // --------------------------------------------------------------- Oberfläche

  #verbindeLeiste(): void {
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-werkzeug]")) {
      b.addEventListener("click", () => {
        const w = b.dataset.werkzeug as Werkzeug;
        if (w !== "auswahl") this.#letztesWerkzeug = w;
        this.#setzeWerkzeug(w);
      });
    }
    hole("ed-hintergrund").append(...hintergrundWahl(this.karte.hintergruende));
    hole("ed-suche").addEventListener("input", () => this.#zeichneListe());
    hole("ed-objekte").addEventListener("toggle", () => this.#zeichneListe());
    const fangen = document.getElementById("ed-fangen") as HTMLInputElement | null;
    fangen?.addEventListener("change", () => this.karte.setzeFangen(fangen.checked));
    const klick = (id: string, fn: () => void) => document.getElementById(id)?.addEventListener("click", fn);
    klick("ed-zurueck", () => this.#schritt("rueckgaengig"));
    klick("ed-vor", () => this.#schritt("wiederholen"));
    klick("ed-punkt-loeschen", () => this.#loeschePunkt());
    klick("ed-naechstes", () => this.karte.holeVomStapel(this.#auswahl.at(-1) ?? null));
    klick("ed-alles", () => this.karte.zeigeAlles());
    klick("ed-sichern", () => void this.#sicherung?.jetzt().catch(() => {}));
    klick("ed-abschliessen", () => void this.#fertig());
    klick("ed-abbrechen", () => void this.#abbrechen());

    addEventListener("keydown", (e) => {
      const ziel = e.target as HTMLElement;
      if (!this.#sitzung || ziel.closest("input:not([type=checkbox]), select, textarea, dialog")) return;
      const taste = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && (taste === "z" || taste === "y")) this.#schritt(taste === "y" || e.shiftKey ? "wiederholen" : "rueckgaengig");
      else if (e.ctrlKey || e.metaKey || e.altKey) return;
      else if (e.key === "Delete") this.#loeschePunkt();
      else if (e.key === "Escape") this.karte.waehle([]);
      else {
        const knopf = document.querySelector<HTMLButtonElement>(`[data-taste="${CSS.escape(taste)}"]`);
        if (!knopf) return;
        knopf.click();
      }
      e.preventDefault();
    });
  }

  #setzeWerkzeug(w: Werkzeug): void {
    this.karte.setzeWerkzeug(w);
    this.#zeichne();
  }

  #loeschePunkt(): void {
    if (this.karte.werkzeug !== "stuetzpunkte") return;
    if (!this.karte.loescheStuetzpunkt()) this.#hinweis("Bitte zuerst einen Stützpunkt antippen. Eine Fläche behält mindestens drei Punkte.");
  }

  #titel(id: string): string {
    return String(this.#stand?.hole(id)?.properties[this.#d.klasse.titel] ?? "");
  }
  #name(id: string): string {
    return `${this.#d.klasse.label} ${this.#titel(id) || "ohne Nummer"}`;
  }

  /** Öffentliche Angaben mit Wert, ohne die schon im Titel genannte */
  #beschreibe(id: string): { titel: string; angaben: [string, string][] } {
    const werte = this.#stand?.hole(id)?.properties ?? {};
    const angaben = this.#d.klasse.attribute
      .filter((a) => a.klasse !== "intern" && a.name !== this.#d.klasse.titel && werte[a.name] !== null && werte[a.name] !== undefined && werte[a.name] !== "")
      .map((a): [string, string] => [a.label, String(werte[a.name])]);
    return { titel: this.#name(id), angaben };
  }

  #maengel(id: string): QsMangel[] {
    return this.#d.maengel.filter((m) => m.feature === id);
  }

  #zeichneListe(): void {
    if (!this.#stand || !hole<HTMLDetailsElement>("ed-objekte").open) return;
    const suche = hole<HTMLInputElement>("ed-suche").value.trim().toLocaleLowerCase("de");
    const treffer = [...this.#stand.alle()]
      .filter((f) => !suche || Object.values(f.properties).some((w) => w !== null && String(w).toLocaleLowerCase("de").includes(suche)))
      .sort((a, b) => vergleiche(this.#titel(a.id), this.#titel(b.id)));
    hole("ed-liste").replaceChildren(
      ...treffer.slice(0, MAX_LISTE).map((f) => {
        const zusatz = [this.karte.imStapel(f.id) > 1 ? "im Stapel" : "", this.#stand!.istGeaendert(f) ? "geändert" : "", this.#maengel(f.id).length > 0 ? "Mangel" : ""].filter(Boolean).join(", ");
        const knopf = element("button", { type: "button", "aria-pressed": String(this.#auswahl.includes(f.id)) }, `${this.#titel(f.id) || "ohne Nummer"}${zusatz ? ` (${zusatz})` : ""}`);
        knopf.addEventListener("click", () => this.karte.waehle([f.id], this.karte.imStapel(f.id) === 1));
        const zeile = element("li");
        zeile.append(knopf);
        return zeile;
      }),
    );
    hole("ed-liste-rest").textContent = treffer.length > MAX_LISTE ? `${MAX_LISTE} von ${treffer.length} gezeigt, bitte Suche eingrenzen.` : treffer.length === 0 ? "Keine Treffer" : "";
  }

  #zeichne(): void {
    const { kannZurueck = false, kannVor = false, geaendert = 0, anzahl = 0 } = this.#stand ?? {};
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-werkzeug]")) {
      b.setAttribute("aria-pressed", String(b.dataset.werkzeug === this.karte.werkzeug));
    }
    hole<HTMLButtonElement>("ed-zurueck").disabled = !kannZurueck;
    hole<HTMLButtonElement>("ed-vor").disabled = !kannVor;
    const punkt = document.getElementById("ed-punkt-loeschen") as HTMLButtonElement | null;
    if (punkt) punkt.disabled = this.karte.werkzeug !== "stuetzpunkte" || this.#auswahl.length === 0;

    const eines = this.#auswahl.length === 1 ? (this.#stand?.hole(this.#auswahl[0]!) ?? null) : null;
    hole("ed-auswahl").textContent = eines
      ? this.#name(eines.id)
      : this.#auswahl.length > 1
        ? `${this.#auswahl.length} Objekte ausgewählt`
        : "Ein Klick vergrößert ein Objekt, ein zweiter öffnet es zum Bearbeiten.";
    if (this.#formular) {
      const hinweise = eines ? this.#maengel(eines.id).map((m) => `${m.punkt ? "Mangel" : "Einwand"} aus der Prüfung: ${m.beschreibung}`) : [];
      const abgelehnt = eines && this.#status?.abgelehnt.get(eines.id);
      if (abgelehnt) hinweise.push(`Nicht gesichert – ${this.#feldname(abgelehnt)}`);
      if (eines && this.karte.istZuKlein(eines.id)) hinweise.push("Geometrie prüfen: Die Fläche ist ungewöhnlich klein.");
      this.#formular.zeige(eines, hinweise);
    }
    const flaeche = eines && this.karte.flaecheM2(eines.id);
    const stapel = eines ? this.karte.imStapel(eines.id) : 1;
    hole("ed-flaeche").textContent = [
      flaeche ? `Fläche ${flaeche.toLocaleString("de-DE", { maximumFractionDigits: 2 })} m²` : "",
      stapel > 1 ? `liegt mit ${stapel - 1} weiteren im Stapel` : "",
    ].filter(Boolean).join(", ");
    hole("ed-naechstes").hidden = !this.karte.hatStapel;
    this.#zeichneListe();
    hole("ed-zaehler").textContent = `${geaendert} von ${anzahl} geändert`;

    const s = this.#status;
    const text = !s
      ? ""
      : s.abgelehnt.size > 0
        ? `${s.abgelehnt.size} nicht gesichert: Angaben prüfen`
        : {
            gesichert: "Alles gesichert",
            offen: `${s.offen} noch nicht gesichert`,
            sichert: "Wird gesichert …",
            gestoert: `Sicherung gestört, neuer Versuch folgt (${s.offen} offen)`,
            beendet: "Sitzung beendet",
          }[s.art];
    const status = hole("ed-status");
    status.dataset.art = s?.abgelehnt.size ? "gestoert" : (s?.art ?? "");
    if (status.textContent !== text) status.textContent = text;
    hole("ed-ablauf").textContent = s?.ablauf && this.#sitzung ? `Sitzung bis ${uhrzeit(s.ablauf)} Uhr, verlängert sich, solange Sie arbeiten` : "";
    hole<HTMLButtonElement>("ed-sichern").disabled = !this.#sitzung || s?.art === "sichert";
  }

  /** „attribut: Grund“ mit der Bezeichnung statt des Spaltennamens */
  #feldname(text: string): string {
    const [feld, ...grund] = text.split(": ");
    const label = feld === "geometry" ? "Geometrie" : this.#d.klasse.attribute.find((a) => a.name === feld)?.label;
    return `${label ?? feld}: ${grund.join(": ")}`;
  }

  #hinweis(text: string): void {
    const zeile = element("p", { class: "ed-meldung" }, text);
    hole("ed-meldungen").append(zeile);
    setTimeout(() => zeile.remove(), 8000);
  }

  async #fehlertext(e: unknown): Promise<string> {
    if (!(e instanceof SitzungsFehler)) return e instanceof Error ? e.message : String(e);
    const ablauf = typeof e.details.ablauf === "string" ? new Date(e.details.ablauf) : null;
    if (e.code === "EINHEIT_BELEGT") {
      return `Diese Arbeitseinheit wird gerade bearbeitet.${ablauf ? ` Ohne weitere Aktivität ist sie ab ${uhrzeit(ablauf)} Uhr wieder frei.` : ""}`;
    }
    if (e.code === "SITZUNG_VORHANDEN") return "Sie bearbeiten in diesem Browser bereits eine andere Arbeitseinheit. Bitte schließen Sie diese zuerst ab.";
    if (e.code === "NICHT_ANGEMELDET") return "Ihre Anmeldung ist abgelaufen. Bitte melden Sie sich in einem neuen Tab an und versuchen Sie es erneut.";
    return e.message;
  }
}

async function loeseAufgabe(): Promise<string> {
  const antwort = await fetch("/api/altcha/challenge?zweck=sitzung", { cache: "no-store" });
  if (!antwort.ok) throw new Error("Die Prüfung gegen automatische Zugriffe ist gerade nicht verfügbar.");
  const { algorithm, challenge, salt, signature } = (await antwort.json()) as Record<"algorithm" | "challenge" | "salt" | "signature", string>;
  const loesung = await solveChallenge(challenge, salt, algorithm, 100_000).promise;
  if (!loesung) throw new Error("Die Prüfung gegen automatische Zugriffe ist fehlgeschlagen.");
  return btoa(JSON.stringify({ algorithm, challenge, number: loesung.number, salt, signature }));
}
