// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Erste Prüfung: Prüfliste, Mängel, Entscheidung, Spam melden
import type { Pruefpunkt, QsAnsicht, QsEntscheidung, QsFeature, QsMangel } from "@p2d2/core/qs";
import { PRUEFPUNKT_TEXT, ZUSTAND_TEXT, kartendatenPfad } from "@/lib/editor/texte";
import { element, frage, hole } from "../editor/dom";
import { PruefAnsicht, versionName, type PruefDaten } from "./ansicht";
import { absatz, knopf, kopiere } from "./helfer";

const EIGENER_BEITRAG = {
  konto: "Dieser Beitrag kommt von Ihrem Konto. Freigeben muss ihn eine andere Person.",
  browser: "Dieser Beitrag wurde in diesem Browser ohne Anmeldung bearbeitet. Freigeben kann ihn deshalb nur eine andere Person in ihrem eigenen Browser, egal welches Konto hier angemeldet ist.",
};

export class Qs1App extends PruefAnsicht<QsAnsicht> {
  #entscheiden = false;
  #maengel: QsMangel[] = [];

  constructor(d: PruefDaten) {
    super(d, 1);
  }

  protected angaben(): HTMLElement[] {
    const a = this.a;
    const angaben: HTMLElement[] = [];
    if (a.zustand === "gesperrt") angaben.push(absatz("Die Arbeitseinheit ist nach Meldungen gesperrt, bis die Prüfung entscheidet.", "ed-hinweis"));
    if (a.meldungen > 0) angaben.push(absatz(a.meldungen === 1 ? "1 Person hat den Beitrag als Spam gemeldet." : `${a.meldungen} Personen haben den Beitrag als Spam gemeldet.`, "ed-hinweis"));
    if (a.vorbelastet) angaben.push(absatz("Ein früherer Beitrag derselben Herkunft wurde als Vandalismus verworfen.", "ed-hinweis"));
    if (a.eigene) angaben.push(absatz(EIGENER_BEITRAG[a.eigene], "ed-hinweis"));
    if (a.maengel.length > 0) {
      if (this.#maengel.length > 0) {
        angaben.push(absatz("Nachprüfung: Die offenen Mängel der vorigen Prüfung stehen unten in der Mängelliste."));
      } else {
        const liste = element("ul", { class: "qs-kommentar" });
        liste.append(...a.maengel.map((m) => element("li", {}, `${this.name(m.feature)}: ${m.beschreibung}`)));
        angaben.push(absatz("Offene Mängel der vorigen Prüfung", "ed-klein"), liste);
      }
    }
    return angaben;
  }

  protected aktionen(f: QsFeature): HTMLElement[] {
    if (!this.#entscheiden || this.a.zustand === "gesperrt") return [];
    return [knopf("Mangel an diesem Objekt eintragen", () => this.#neuerMangel(f.id), { class: "ed-link" })];
  }

  protected richteEin(): void {
    const a = this.a;
    this.#entscheiden = a.darfEntscheiden && !a.eigene;
    if (this.#entscheiden && a.zustand !== "gesperrt") this.#maengel = a.maengel.map((m) => ({ ...m }));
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
      this.begonnen = true;
      this.#zeichneStand();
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
    const n = this.a.pruefpunkte.length;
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
    this.begonnen = true;
    this.#fuegeMangelEin(m).querySelector("select")!.focus();
    this.#zeichneStand();
  }

  #fuegeMangelEin(m: QsMangel): HTMLElement {
    const name = this.name(m.feature);
    const zeile = element("li", { class: "qs-mangel" });
    const punkt = element("select", { required: "", "aria-label": `Prüfpunkt zu ${name}` });
    punkt.append(element("option", { value: "" }, "Bitte wählen"));
    for (const p of this.a.pruefpunkte) punkt.append(element("option", { value: p }, PRUEFPUNKT_TEXT[p].kurz));
    punkt.value = m.punkt ?? "";
    punkt.addEventListener("change", () => (m.punkt = punkt.value as Pruefpunkt));
    const text = element("textarea", { rows: "2", maxlength: "500", required: "", placeholder: "Was ist zu verbessern?", "aria-label": `Beschreibung zu ${name}` });
    text.value = m.beschreibung;
    text.addEventListener("change", () => (m.beschreibung = text.value = text.value.trim()));
    const kopf = element("div");
    kopf.append(
      this.verweis(m.feature),
      knopf("Entfernen", () => {
        this.#maengel.splice(this.#maengel.indexOf(m), 1);
        this.begonnen = true;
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
      `Alle Änderungen (${this.a.geaendert.length} Objekte) entfallen, die Arbeitseinheit entspricht danach wieder ${versionName(this.a.vergleichVersionNr)}. ` +
      "Weitere Beiträge derselben Herkunft sind in der Arbeitsliste gekennzeichnet.";
    if ((await frage("qs-verwerfen")) === "ja") await this.#entscheide({ ergebnis: "vandalismus" });
  }

  async #entscheide(e: Omit<QsEntscheidung, "versionNr" | "kommentar">): Promise<void> {
    const kommentar = String(new FormData(hole<HTMLFormElement>("qs-entscheidung")).get("kommentar") ?? "").trim();
    const auftrag: QsEntscheidung = { versionNr: this.a.versionNr, ...e, kommentar: kommentar || null };
    const r = await this.sende<{ zustand: string }>("/entscheidung", auftrag);
    if (!r) return;
    const text = {
      bestanden: "Die erste Prüfung ist bestanden. Die Daten stehen jetzt im Feed.",
      maengel: "Die Mängel sind gespeichert. Sie stehen beim nächsten Öffnen im Editor.",
      vandalismus: "Die Änderungen sind verworfen.",
      sperre_aufgehoben: "Die Sperre ist aufgehoben.",
    }[e.ergebnis];
    if (e.ergebnis === "bestanden") {
      const bereich = hole("qs-kartendaten");
      // Mit eigener uMap steht hier nur ein Hinweis
      const feld = bereich.querySelector("input");
      if (feld) {
        feld.value = location.origin + kartendatenPfad(this.a.kommune, this.a.featureType);
        const kopieren = hole<HTMLButtonElement>("qs-kartendaten-kopieren");
        kopieren.onclick = () => void kopiere(kopieren, feld);
      }
      bereich.hidden = false;
    }
    this.ende("Entscheidung gespeichert", `${text} Zustand der Arbeitseinheit: ${ZUSTAND_TEXT[r.zustand] ?? r.zustand}.`, e.ergebnis === "sperre_aufgehoben");
  }

  async #meldeSpam(): Promise<void> {
    if ((await frage("qs-spam")) !== "ja") return;
    const grund = String(new FormData(hole("qs-spam").querySelector("form")!).get("grund")).trim();
    const r = await this.sende<{ gesperrt: boolean }>("/meldung", { versionNr: this.a.versionNr, ...(grund ? { grund } : {}) });
    if (!r) return;
    hole("qs-melden").hidden = true;
    hole("qs-stand").textContent = `Vielen Dank, Ihre Meldung ist eingegangen.${r.gesperrt ? " Die Arbeitseinheit ist jetzt gesperrt, bis die Prüfung entscheidet." : ""}`;
  }
}
