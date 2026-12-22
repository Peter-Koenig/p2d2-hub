// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Attributformular aus der Klassenbeschreibung
import type { AttributBeschreibung, FeatureKlasse, Modus } from "@p2d2/core/klassen";
import type { Attributwert, EditorFeature } from "@p2d2/core/editor";

export interface FormularOptionen {
  ziel: HTMLElement;
  klasse: FeatureKlasse;
  modus: Modus;
  beiAenderung: (id: string, teil: { properties?: Record<string, Attributwert>; osmAbgeleitet?: boolean }) => void;
}

export class Formular {
  readonly #o: FormularOptionen;
  #id: string | null = null;
  constructor(o: FormularOptionen) {
    this.#o = o;
  }

  /** `hinweise`: Texte über den Feldern, z. B. eine Ablehnung des Servers */
  zeige(f: EditorFeature | null, hinweise: readonly string[] = []): void {
    // Beim erneuten Zeichnen desselben Features behält das Feld den Fokus
    const aktiv = f?.id === this.#id && this.#o.ziel.contains(document.activeElement) ? document.activeElement?.getAttribute("name") : null;
    this.#id = f?.id ?? null;
    this.#o.ziel.replaceChildren(...(f ? this.#felder(f, hinweise) : []));
    if (aktiv) this.#o.ziel.querySelector<HTMLElement>(`[name="${CSS.escape(aktiv)}"]`)?.focus();
  }

  #felder(f: EditorFeature, hinweise: readonly string[]): HTMLElement[] {
    const oeffentlich = this.#o.klasse.attribute.filter((a) => a.klasse !== "intern");
    const gesperrt = oeffentlich.filter((a) => !(a.name in f.properties));
    const elemente: HTMLElement[] = hinweise.map((text) => element("p", { class: "ed-hinweis" }, text));
    for (const a of oeffentlich) if (a.name in f.properties) elemente.push(this.#feld(f, a));
    if (gesperrt.length > 0) {
      elemente.push(element("p", { class: "ed-klein" }, `Durch die Verwaltung gesperrt: ${gesperrt.map((a) => a.label).join(", ")}`));
    }
    const osm = element("input", { type: "checkbox", name: "osmAbgeleitet" });
    osm.checked = f.osmAbgeleitet;
    osm.addEventListener("change", () => this.#o.beiAenderung(f.id, { osmAbgeleitet: osm.checked }));
    const osmFeld = element("label", { class: "ed-haken" });
    osmFeld.append(osm, "Lage aus OpenStreetMap übernommen");
    elemente.push(osmFeld);
    return elemente;
  }

  #feld(f: EditorFeature, a: AttributBeschreibung): HTMLElement {
    const wert = f.properties[a.name] ?? null;
    const label = element("label", { class: "ed-feld" });
    label.append(element("span", {}, a.label));
    if (!a.bearbeitbar[this.#o.modus]) {
      label.append(element("output", {}, wert === null ? "–" : String(wert)));
      return label;
    }
    const feld =
      a.typ === "auswahl"
        ? element("select", { name: a.name })
        : element("input", { name: a.name, autocomplete: "off", type: { text: "text", zahl: "number", datum: "date" }[a.typ], ...(a.typ === "zahl" ? { step: "any" } : {}) });
    if (feld instanceof HTMLSelectElement) {
      // Ein Bestandswert außerhalb der Auswahl bleibt sichtbar
      const werte = new Set(["", ...a.auswahl!, ...(wert === null ? [] : [String(wert)])]);
      for (const w of werte) feld.append(element("option", { value: w }, w || "–"));
    }
    feld.value = wert === null ? "" : String(wert);
    feld.addEventListener("change", () => {
      const text = feld.value.trim();
      const neu = text === "" ? null : a.typ === "zahl" ? Number(text) : text;
      this.#o.beiAenderung(f.id, { properties: { [a.name]: neu } });
    });
    label.append(feld);
    return label;
  }
}

export function element<K extends keyof HTMLElementTagNameMap>(name: K, attribute: Record<string, string> = {}, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(name);
  for (const [n, w] of Object.entries(attribute)) e.setAttribute(n, w);
  if (text !== undefined) e.textContent = text;
  return e;
}
