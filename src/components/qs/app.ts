// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Ablauf der ersten Prüfung: Änderungen zeigen, entscheiden, melden
//
// Titel, Werte und Kommentare stammen von Fremden und kommen nur über
// `textContent` in die Seite.
import type { FeatureKlasse } from "@p2d2/core/klassen";
import { rufeApi, SitzungsFehler } from "@p2d2/core/editor";
import type { Pruefpunkt, QsAnsicht, QsEntscheidung, QsFeature, QsMangel } from "@p2d2/core/qs";
import { PRUEFPUNKT_TEXT, ZUSTAND_TEXT } from "@/lib/editor/texte";
import { registerUtm } from "@/utils/crs";
import { element, frage, hole } from "../editor/dom";
import { PruefKarte } from "./karte";

export interface PruefDaten {
  klasse: FeatureKlasse;
  einheitId: number;
  /** Nach `wp_name` */
  kommunen: Record<string, { titel: string; projektion: string }>;
}

type Wert = QsFeature["neu"]["attribute"][string];

const vergleiche = new Intl.Collator("de", { numeric: true }).compare;
const zahl = (x: number, stellen: number) => x.toLocaleString("de-DE", { maximumFractionDigits: stellen });
const versionName = (nr: number) => (nr === 0 ? "dem ursprünglichen Import" : `Version ${nr}`);

function knopf(text: string, beiKlick: () => void, attribute: Record<string, string> = {}): HTMLButtonElement {
  const k = element("button", { type: "button", ...attribute }, text);
  k.addEventListener("click", beiKlick);
  return k;
}

export class PruefApp {
  /** Öffentlich für Browsertests */
  karte!: PruefKarte;
  readonly #d: PruefDaten;
  readonly #pfad: string;
  #a!: QsAnsicht;
  #features = new Map<string, QsFeature>();
  #auswahl: string | null = null;
  #entscheiden = false;
  #maengel: QsMangel[] = [];
  /** Eingaben, die beim Verlassen der Seite verloren gingen */
  #begonnen = false;

  constructor(d: PruefDaten) {
    this.#d = d;
    this.#pfad = `/api/qs/1/${d.klasse.featureType}/${d.einheitId}`;
  }

  async starte(): Promise<void> {
    try {
      this.#a = await rufeApi<QsAnsicht>("GET", this.#pfad);
    } catch (e) {
      return this.#nichtGeladen(e);
    }
    const a = this.#a;
    const kommune = this.#d.kommunen[a.kommune.normalize("NFC")];
    this.#features = new Map([...a.geaendert].sort((x, y) => vergleiche(x.titel ?? "", y.titel ?? "")).map((f) => [f.id, f]));
    this.#entscheiden = a.darfEntscheiden && !a.eigene;
    if (this.#entscheiden && a.zustand !== "gesperrt") this.#maengel = a.maengel.map((m) => ({ ...m }));

    const titel = `${this.#d.klasse.label}: ${[...new Set([a.bezeichnung, kommune?.titel ?? a.kommune])].join(", ")}`;
    hole("qs-titel").textContent = titel;
    document.title = `${titel} prüfen | p2d2`;
    hole("qs-laden").remove();
    hole("qs-bereich").hidden = false;
    hole("qs-bereich").dataset.offen = "true";

    const projektion = kommune?.projektion ?? "EPSG:3857";
    registerUtm(projektion);
    this.karte = new PruefKarte({ ziel: hole("qs-karte"), projektion, klasse: this.#d.klasse, ansicht: a, beiAuswahl: (id) => this.#zeigeAuswahl(id) });
    const hintergrund = hole<HTMLSelectElement>("qs-hintergrund");
    for (const h of this.karte.hintergruende) hintergrund.append(element("option", { value: h.id }, h.label));
    hintergrund.addEventListener("change", () => this.karte.setzeHintergrund(hintergrund.value));
    hole("qs-alles").addEventListener("click", () => this.karte.zeigeAlles());

    this.#zeichneAngaben();
    this.#zeichneListe();
    this.#richteEntscheidungEin();
  }

  #nichtGeladen(e: unknown): void {
    const abgemeldet = e instanceof SitzungsFehler && e.status === 401;
    const text = element("h1", {}, abgemeldet ? "Ihre Anmeldung ist abgelaufen." : this.#fehlertext(e));
    const wege = element("p");
    wege.append(
      abgemeldet
        ? element("a", { href: `/api/auth/login?returnTo=${encodeURIComponent(location.pathname)}` }, "Anmelden")
        : element("a", { href: "" }, "Erneut versuchen"),
    );
    hole("qs-laden").setAttribute("role", "alert");
    hole("qs-laden").replaceChildren(text, wege);
  }

  // ---------------------------------------------------------------- Anzeigen

  #zeichneAngaben(): void {
    const a = this.#a;
    const absatz = (text: string, klasse = "") => element("p", klasse ? { class: klasse } : {}, text);
    const eingereicht = new Date(a.eingereicht).toLocaleString("de-DE", { timeZone: "Europe/Berlin", dateStyle: "short", timeStyle: "short" });
    const angaben: HTMLElement[] = [
      absatz(`${a.geaendert.length} von ${a.anzahl} Objekten geändert`),
      absatz(`Version ${a.versionNr} vom ${eingereicht}, verglichen mit ${versionName(a.vergleichVersionNr)}`, "ed-klein"),
    ];
    if (a.imStapel > 0) angaben.push(absatz(a.imStapel === 1 ? "1 Objekt liegt noch im Stapel, also ohne genaue Lage." : `${a.imStapel} Objekte liegen noch im Stapel, also ohne genaue Lage.`));
    if (a.zustand === "gesperrt") angaben.push(absatz("Die Arbeitseinheit ist nach Meldungen gesperrt, bis die Prüfung entscheidet.", "ed-hinweis"));
    if (a.meldungen > 0) angaben.push(absatz(a.meldungen === 1 ? "1 Person hat den Beitrag als Spam gemeldet." : `${a.meldungen} Personen haben den Beitrag als Spam gemeldet.`, "ed-hinweis"));
    if (a.vorbelastet) angaben.push(absatz("Ein früherer Beitrag derselben Herkunft wurde als Vandalismus verworfen.", "ed-hinweis"));
    if (a.eigene) angaben.push(absatz("Das ist Ihr eigener Beitrag. Darüber entscheidet eine andere Person, damit immer vier Augen prüfen.", "ed-hinweis"));
    if (a.kommentar) {
      const zitat = element("figure", { class: "qs-kommentar" });
      zitat.append(element("figcaption", { class: "ed-klein" }, "Kommentar zur Bearbeitung"), element("blockquote", {}, a.kommentar));
      angaben.push(zitat);
    }
    if (a.maengel.length > 0) {
      if (this.#maengel.length > 0) {
        angaben.push(absatz("Nachprüfung: Die offenen Mängel der vorigen Prüfung stehen unten in der Mängelliste."));
      } else {
        const liste = element("ul", { class: "qs-kommentar" });
        liste.append(...a.maengel.map((m) => element("li", {}, `${this.#name(m.feature)}: ${m.beschreibung}`)));
        angaben.push(absatz("Offene Mängel der vorigen Prüfung", "ed-klein"), liste);
      }
    }
    hole("qs-angaben").replaceChildren(...angaben);
  }

  #zeichneListe(): void {
    hole("qs-liste").replaceChildren(
      ...[...this.#features.values()].map((f) => {
        const was = [f.geaendert.geometrie ? "Lage" : "", ...f.geaendert.attribute.map((n) => this.#label(n))].filter(Boolean).join(", ");
        const zeile = element("li", { "data-id": f.id });
        const k = knopf("", () => {
          const id = this.#auswahl === f.id ? null : f.id;
          this.karte.waehle(id, true);
          this.#zeigeAuswahl(id);
        }, { "aria-expanded": "false" });
        k.append(element("span", {}, f.titel || "ohne Nummer"), element("span", { class: "ed-klein" }, was));
        if (f.hinweise.length > 0) k.append(element("span", { class: "qs-marke" }, "Hinweis"));
        zeile.append(k);
        return zeile;
      }),
    );
    hole("qs-objekte-titel").textContent = `Geänderte Objekte (${this.#features.size})`;
  }

  /** Zeile des ausgewählten Objekts aufklappen, alle anderen schließen */
  #zeigeAuswahl(id: string | null): void {
    this.#auswahl = id;
    for (const zeile of hole("qs-liste").children as HTMLCollectionOf<HTMLElement>) {
      const offen = zeile.dataset.id === id;
      zeile.firstElementChild!.setAttribute("aria-expanded", String(offen));
      zeile.querySelector(".qs-einzelheiten")?.remove();
      if (!offen) continue;
      zeile.append(this.#einzelheiten(this.#features.get(id!)!));
      zeile.scrollIntoView({ block: "nearest" });
    }
  }

  #einzelheiten(f: QsFeature): HTMLElement {
    const box = element("div", { class: "qs-einzelheiten" });
    box.append(...f.hinweise.map((h) => element("p", { class: "ed-hinweis" }, h.text)));
    if (f.geaendert.geometrie) {
      const { flaecheAltM2: alt, flaecheNeuM2: neu, verschiebungM } = f.masse;
      const prozent = alt && neu !== null ? Math.round((neu / alt - 1) * 100) : 0;
      const teile = [
        verschiebungM === null ? "" : `um ${zahl(verschiebungM, verschiebungM < 10 ? 2 : 0)} m verschoben`,
        prozent ? `Fläche ${zahl(alt!, 2)} m² → ${zahl(neu!, 2)} m² (${prozent > 0 ? "+" : ""}${zahl(prozent, 0)} %)` : neu === null ? "" : `Fläche unverändert ${zahl(neu, 2)} m²`,
      ].filter(Boolean);
      box.append(element("p", {}, teile.join(", ") || "Lage oder Form geändert"));
    }
    if (f.lageAusOsm) box.append(element("p", {}, "Lage aus OpenStreetMap übernommen"));
    if (f.geaendert.attribute.length > 0) {
      const tabelle = element("table");
      const kopf = element("tr");
      kopf.append(...["Angabe", "bisher", "neu"].map((t) => element("th", { scope: "col" }, t)));
      tabelle.append(kopf);
      for (const name of f.geaendert.attribute) {
        const zeile = element("tr");
        zeile.append(
          element("th", { scope: "row" }, this.#label(name)),
          element("td", {}, this.#wert(name, f.alt.attribute[name] ?? null)),
          element("td", {}, this.#wert(name, f.neu.attribute[name] ?? null)),
        );
        tabelle.append(zeile);
      }
      box.append(tabelle);
    }
    if (this.#entscheiden && this.#a.zustand !== "gesperrt") box.append(knopf("Mangel an diesem Objekt eintragen", () => this.#neuerMangel(f.id), { class: "ed-link" }));
    return box;
  }

  #label(attribut: string): string {
    return this.#d.klasse.attribute.find((a) => a.name === attribut)?.label ?? attribut;
  }
  #wert(attribut: string, wert: Wert): string {
    if (wert === null) return "–";
    if (typeof wert === "number") return wert.toLocaleString("de-DE", { useGrouping: false, maximumFractionDigits: 20 });
    const datum = this.#d.klasse.attribute.find((a) => a.name === attribut)?.typ === "datum";
    return datum ? wert.split("-").reverse().join(".") : wert;
  }
  #name(id: string | null): string {
    if (id === null) return "Ganze Arbeitseinheit";
    const f = this.#features.get(id);
    return f ? `${this.#d.klasse.label} ${f.titel || "ohne Nummer"}` : `${this.#d.klasse.label} (hier unverändert)`;
  }

  // -------------------------------------------------------------- Entscheiden

  #richteEntscheidungEin(): void {
    const a = this.#a;
    const gesperrt = a.zustand === "gesperrt";
    const zeige = (id: string, wenn: boolean, beiKlick: () => void) => {
      hole(id).hidden = !wenn;
      hole(id).addEventListener("click", beiKlick);
    };
    zeige("qs-vandalismus", this.#entscheiden, () => void this.#verwirf());
    zeige("qs-sperre", this.#entscheiden && gesperrt, () => void this.#entscheide({ ergebnis: "sperre_aufgehoben" }));
    zeige("qs-mit-maengeln", this.#entscheiden && !gesperrt, () => {
      if (hole<HTMLFormElement>("qs-entscheidung").reportValidity()) void this.#entscheide({ ergebnis: "maengel", maengel: this.#maengel });
    });
    zeige("qs-bestanden", this.#entscheiden && !gesperrt, () =>
      void this.#entscheide({ ergebnis: "bestanden", checkliste: Object.fromEntries(a.pruefpunkte.map((p) => [p, true])) }),
    );
    zeige("qs-melden", !a.darfEntscheiden && !a.eigene && !gesperrt && !a.gemeldet, () => void this.#meldeSpam());
    if (!this.#entscheiden) {
      if (a.gemeldet) hole("qs-stand").textContent = "Sie haben diesen Beitrag gemeldet.";
      return;
    }

    const form = hole<HTMLFormElement>("qs-entscheidung");
    form.hidden = false;
    form.addEventListener("submit", (e) => e.preventDefault());
    form.addEventListener("input", () => {
      this.#begonnen = true;
      this.#zeichneStand();
    });
    addEventListener("beforeunload", (e) => {
      if (this.#begonnen) e.preventDefault();
    });
    hole("qs-pruefliste").hidden = hole("qs-maengel").hidden = gesperrt;
    if (gesperrt) return;
    hole("qs-punkte").append(
      ...a.pruefpunkte.map((p) => {
        const haken = element("label", { class: "ed-haken" });
        haken.append(element("input", { type: "checkbox", name: "pruefpunkt", value: p }), PRUEFPUNKT_TEXT[p].frage);
        return haken;
      }),
    );
    hole("qs-mangel-neu").addEventListener("click", () => this.#neuerMangel(null));
    for (const m of this.#maengel) this.#fuegeMangelEin(m);
    this.#zeichneStand();
  }

  /** Was für „Bestanden“ noch fehlt */
  #zeichneStand(): void {
    const n = this.#a.pruefpunkte.length;
    const bestaetigt = document.querySelectorAll("#qs-punkte input:checked").length;
    const maengel = this.#maengel.length;
    hole<HTMLButtonElement>("qs-bestanden").disabled = bestaetigt < n || maengel > 0;
    hole<HTMLButtonElement>("qs-mit-maengeln").disabled = maengel === 0;
    hole("qs-stand").textContent = `${bestaetigt} von ${n} Prüfpunkten bestätigt, ${maengel === 1 ? "1 Mangel" : `${maengel} Mängel`}`;
    hole("qs-maengel-titel").textContent = `Mängel (${maengel})`;
  }

  #neuerMangel(feature: string | null): void {
    const m: QsMangel = { feature, punkt: "" as Pruefpunkt, beschreibung: "" };
    this.#maengel.push(m);
    this.#begonnen = true;
    this.#fuegeMangelEin(m).querySelector("select")!.focus();
    this.#zeichneStand();
  }

  #fuegeMangelEin(m: QsMangel): HTMLElement {
    const name = this.#name(m.feature);
    const zeile = element("li", { class: "qs-mangel" });
    const punkt = element("select", { required: "", "aria-label": `Prüfpunkt zu ${name}` });
    punkt.append(element("option", { value: "" }, "Bitte wählen"));
    for (const p of this.#a.pruefpunkte) punkt.append(element("option", { value: p }, PRUEFPUNKT_TEXT[p].kurz));
    punkt.value = m.punkt ?? "";
    punkt.addEventListener("change", () => (m.punkt = punkt.value as Pruefpunkt));
    const text = element("textarea", { rows: "2", maxlength: "500", required: "", placeholder: "Was ist zu verbessern?", "aria-label": `Beschreibung zu ${name}` });
    text.value = m.beschreibung;
    text.addEventListener("change", () => (m.beschreibung = text.value = text.value.trim()));
    const kopf = element("div");
    const ziel = m.feature;
    kopf.append(
      ziel !== null && this.#features.has(ziel)
        ? knopf(name, () => {
            this.karte.waehle(ziel, true);
            this.#zeigeAuswahl(ziel);
          }, { class: "ed-link" })
        : element("strong", {}, name),
      knopf("Entfernen", () => {
        this.#maengel.splice(this.#maengel.indexOf(m), 1);
        this.#begonnen = true;
        zeile.remove();
        hole("qs-mangel-neu").focus();
        this.#zeichneStand();
      }, { class: "ed-link", "aria-label": `Mangel zu ${name} entfernen` }),
    );
    const feld = element("div", { class: "ed-feld" });
    feld.append(punkt, text);
    zeile.append(kopf, feld);
    hole("qs-maengel-liste").append(zeile);
    return zeile;
  }

  async #verwirf(): Promise<void> {
    hole("qs-verwerfen-text").textContent =
      `Alle Änderungen (${this.#a.geaendert.length} Objekte) entfallen, die Arbeitseinheit entspricht danach wieder ${versionName(this.#a.vergleichVersionNr)}. ` +
      "Weitere Beiträge derselben Herkunft sind in der Arbeitsliste gekennzeichnet.";
    if ((await frage("qs-verwerfen")) === "ja") await this.#entscheide({ ergebnis: "vandalismus" });
  }

  async #entscheide(e: Omit<QsEntscheidung, "versionNr" | "kommentar">): Promise<void> {
    const kommentar = String(new FormData(hole<HTMLFormElement>("qs-entscheidung")).get("kommentar") ?? "").trim();
    await this.#sende(async () => {
      const auftrag: QsEntscheidung = { versionNr: this.#a.versionNr, ...e, kommentar: kommentar || null };
      const { zustand } = await rufeApi<{ zustand: string }>("POST", `${this.#pfad}/entscheidung`, auftrag);
      const text = {
        bestanden: "Die erste Prüfung ist bestanden.",
        maengel: "Die Mängel sind gespeichert. Sie stehen beim nächsten Öffnen im Editor.",
        vandalismus: "Die Änderungen sind verworfen.",
        sperre_aufgehoben: "Die Sperre ist aufgehoben.",
      }[e.ergebnis];
      this.#ende("Entscheidung gespeichert", `${text} Zustand der Arbeitseinheit: ${ZUSTAND_TEXT[zustand] ?? zustand}.`, e.ergebnis === "sperre_aufgehoben");
    });
  }

  async #meldeSpam(): Promise<void> {
    if ((await frage("qs-spam")) !== "ja") return;
    const grund = String(new FormData(hole("qs-spam").querySelector("form")!).get("grund")).trim();
    await this.#sende(async () => {
      const { gesperrt } = await rufeApi<{ gesperrt: boolean }>("POST", `${this.#pfad}/meldung`, { versionNr: this.#a.versionNr, ...(grund ? { grund } : {}) });
      hole("qs-melden").hidden = true;
      hole("qs-stand").textContent = `Vielen Dank, Ihre Meldung ist eingegangen.${gesperrt ? " Die Arbeitseinheit ist jetzt gesperrt, bis die Prüfung entscheidet." : ""}`;
    });
  }

  /** Sperrt die Knöpfe während des Aufrufs und zeigt Fehler an. */
  async #sende(vorgang: () => Promise<void>): Promise<void> {
    const knoepfe = [...document.querySelectorAll<HTMLButtonElement>("#qs-bereich .ed-fuss button:enabled")];
    for (const k of knoepfe) k.disabled = true;
    hole("qs-meldung").textContent = "";
    try {
      await vorgang();
    } catch (e) {
      if (e instanceof SitzungsFehler && e.code === "ZUSTAND_UNZULAESSIG") {
        this.#ende("Inzwischen hat sich der Stand geändert", "Jemand anderes hat bereits entschieden oder es gibt eine neue Version. Ihre Entscheidung wurde nicht gespeichert.", true);
      } else {
        hole("qs-meldung").textContent = this.#fehlertext(e);
      }
    } finally {
      for (const k of knoepfe) k.disabled = false;
    }
  }

  #ende(titel: string, text: string, neuLaden: boolean): void {
    this.#begonnen = false;
    hole("qs-ende-titel").textContent = titel;
    hole("qs-ende-text").textContent = text;
    hole("qs-neu-laden").hidden = !neuLaden;
    hole<HTMLDialogElement>("qs-ende").showModal();
  }

  #fehlertext(e: unknown): string {
    if (!(e instanceof SitzungsFehler)) return e instanceof Error ? e.message : String(e);
    if (e.code === "NICHT_ANGEMELDET") return "Ihre Anmeldung ist abgelaufen. Bitte melden Sie sich in einem neuen Tab an und versuchen Sie es erneut.";
    return e.message;
  }
}
