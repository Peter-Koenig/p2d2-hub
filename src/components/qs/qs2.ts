// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Zweite Prüfung: Frist, Einwände erheben und entscheiden
import type { Qs2Ansicht, Qs2Einwand, QsFeature } from "@p2d2/core/qs";
import { fristText, ZUSTAND_TEXT, zeitpunkt } from "@/lib/editor/texte";
import { element, frage, hole } from "../editor/dom";
import { PruefAnsicht, type PruefDaten } from "./ansicht";
import { absatz, knopf } from "./helfer";

export class Qs2App extends PruefAnsicht<Qs2Ansicht> {
  /** Wozu der Einwand im Formular gehört; `null` ist die ganze Einheit */
  #ziel: string | null = null;

  constructor(d: PruefDaten) {
    super(d, 2);
  }

  protected angaben(): HTMLElement[] {
    const { frist, demodaten } = this.a;
    const angaben = [absatz(frist ? `Die Frist ${frist.endet > new Date().toISOString() ? "" : "ist "}${fristText(frist)}.` : "Diese Version ist noch nicht angekündigt, die Frist läuft noch nicht.")];
    if (demodaten) angaben.push(absatz("Demodaten: Sie werden nicht bei der OSM-Gruppe angekündigt.", "ed-klein"));
    // Der Link stammt aus einer Eingabe; andere Schemata wie javascript: sind ausgeschlossen
    if (frist?.url?.startsWith("https://")) {
      const zeile = element("p");
      zeile.append(element("a", { href: frist.url, target: "_blank", rel: "noopener noreferrer", class: "ed-link" }, "Ankündigung bei der OSM-Gruppe"));
      angaben.push(zeile);
    }
    return angaben;
  }

  protected aktionen(f: QsFeature): HTMLElement[] {
    return this.a.darfMelden ? [knopf("Einwand zu diesem Objekt erheben", () => this.#oeffne(f.id), { class: "ed-link" })] : [];
  }

  protected richteEin(): void {
    this.#zeichneEinwaende();
    const form = hole<HTMLFormElement>("qs2-einwand");
    hole("qs2-neu").hidden = !this.a.darfMelden;
    hole("qs2-neu").addEventListener("click", () => this.#oeffne(null));
    hole("qs2-abbrechen").addEventListener("click", () => this.#schliesse());
    form.addEventListener("input", () => (this.begonnen = true));
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void this.#melde();
    });
  }

  /** Ein schon begonnener Text bleibt stehen, wenn nur das Objekt wechselt. */
  #oeffne(ziel: string | null): void {
    this.#ziel = ziel;
    hole("qs2-ziel").textContent = `Einwand zu: ${this.name(ziel)}`;
    hole("qs2-einwand").hidden = false;
    hole("qs2-neu").hidden = true;
    hole("qs2-text").focus();
  }

  #schliesse(): void {
    hole<HTMLFormElement>("qs2-einwand").reset();
    hole("qs2-einwand").hidden = true;
    hole("qs2-neu").hidden = false;
    hole("qs2-neu").focus();
    this.begonnen = false;
  }

  async #melde(): Promise<void> {
    const feld = hole<HTMLTextAreaElement>("qs2-text");
    const beschreibung = feld.value.trim();
    if (!beschreibung) {
      feld.value = "";
      feld.reportValidity();
      return;
    }
    const feature = this.#ziel;
    const r = await this.sende<{ id: number }>("/einwand", { versionNr: this.a.versionNr, feature, beschreibung });
    if (!r) return;
    this.a.einwaende.push({ id: r.id, feature, beschreibung, gemeldetAm: new Date().toISOString() });
    this.#schliesse();
    this.#zeichneEinwaende();
    hole("qs-stand").textContent = "Ihr Einwand ist gespeichert. Die Freigabe wartet, bis darüber entschieden ist.";
  }

  #zeichneEinwaende(): void {
    const { einwaende } = this.a;
    hole("qs2-einwaende-titel").textContent = `Offene Einwände (${einwaende.length})`;
    hole("qs2-einwaende").replaceChildren(...einwaende.map((e) => this.#zeile(e)));
    hole("qs-stand").textContent =
      einwaende.length === 0 ? "Keine offenen Einwände" : einwaende.length === 1 ? "1 offener Einwand hält die Freigabe auf" : `${einwaende.length} offene Einwände halten die Freigabe auf`;
  }

  #zeile(e: Qs2Einwand): HTMLElement {
    const zeile = element("li", { class: "qs-mangel" });
    const kopf = element("div");
    kopf.append(this.verweis(e.feature), element("span", { class: "ed-klein" }, zeitpunkt(e.gemeldetAm)));
    zeile.append(kopf, absatz(e.beschreibung, "qs-einwand"));
    if (this.a.darfEntscheiden) {
      const zu = `Einwand zu ${this.name(e.feature)}`;
      const knoepfe = element("div", { class: "ed-knoepfe" });
      knoepfe.append(
        knopf("Verwerfen", () => void this.#entscheide(e, false), { "aria-label": `${zu} verwerfen` }),
        knopf("Bestätigen", () => void this.#entscheide(e, true), { "aria-label": `${zu} bestätigen`, class: "ed-gefahr" }),
      );
      zeile.append(knoepfe);
    }
    return zeile;
  }

  async #entscheide(e: Qs2Einwand, bestaetigt: boolean): Promise<void> {
    if (bestaetigt) {
      hole("qs2-bestaetigen-text").textContent = e.beschreibung;
      if ((await frage("qs2-bestaetigen")) !== "ja") return;
    }
    const r = await this.sende<{ zustand: string }>(`/einwand/${e.id}`, { bestaetigt });
    if (!r) return;
    if (bestaetigt) {
      this.ende("Einwand bestätigt", `Der Einwand steht beim nächsten Öffnen im Editor. Zustand der Arbeitseinheit: ${ZUSTAND_TEXT[r.zustand] ?? r.zustand}.`, false);
      return;
    }
    this.a.einwaende = this.a.einwaende.filter((x) => x !== e);
    this.#zeichneEinwaende();
    hole("qs2-einwaende-titel").focus();
    hole("qs-stand").textContent = `Der Einwand ist verworfen. ${hole("qs-stand").textContent}.`;
  }
}
