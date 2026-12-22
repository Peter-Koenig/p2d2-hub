// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Liste der zweiten Prüfung: Einheiten auswählen, Frist starten, Adressen kopieren
import { rufeApi } from "@p2d2/core/editor";
import type { Qs2Ankuendigung } from "@p2d2/core/qs";
import { fristText, zeitpunkt } from "@/lib/editor/texte";
import { hole } from "../editor/dom";
import { fehlertext } from "./helfer";

export function verbindeListe(): void {
  for (const k of document.querySelectorAll<HTMLButtonElement>("[data-kopieren]")) k.addEventListener("click", () => void kopiere(k));
  const form = document.getElementById("qs2-ankuendigung") as HTMLFormElement | null;
  if (!form) return;
  const felder = [...document.querySelectorAll<HTMLInputElement>('input[form="qs2-ankuendigung"]')];
  const gewaehlt = () => felder.filter((f) => f.isConnected && f.checked);

  /** Die erste Auswahl legt fest, ob es um echte oder um Demodaten geht. */
  const zeichne = () => {
    const auswahl = gewaehlt();
    const art = auswahl[0]?.dataset.art;
    for (const f of felder) f.disabled = art !== undefined && f.dataset.art !== art;
    for (const g of form.querySelectorAll("fieldset")) g.hidden = g.disabled = g.dataset.art !== art;
    const knopf = hole<HTMLButtonElement>("qs2-starten");
    knopf.disabled = auswahl.length === 0;
    knopf.textContent = auswahl.length > 1 ? `Frist für ${auswahl.length} Arbeitseinheiten starten` : "Frist starten";
  };
  for (const f of felder) f.addEventListener("change", zeichne);
  for (const k of form.querySelectorAll<HTMLButtonElement>("[data-alle]")) {
    k.addEventListener("click", () => {
      for (const f of felder) f.checked = f.dataset.art === k.dataset.alle;
      zeichne();
    });
  }
  // Nach „Zurück“ stellt der Browser Häkchen wieder her
  zeichne();

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const auswahl = gewaehlt();
    const werte = new FormData(form);
    const demo = auswahl[0]?.dataset.art === "demo";
    const auftrag: Qs2Ankuendigung = {
      einheiten: auswahl.map(({ dataset: d }) => ({ klasse: d.klasse!, einheit: Number(d.einheit), versionNr: Number(d.version) })),
      url: demo ? null : String(werte.get("url")).trim(),
      minuten: demo ? Number(werte.get("minuten")) : Number(werte.get("tage")) * 24 * 60,
    };
    const knopf = hole<HTMLButtonElement>("qs2-starten");
    knopf.disabled = true;
    hole("qs2-fehler").textContent = hole("qs2-erfolg").textContent = "";
    try {
      const { endet } = await rufeApi<{ endet: string }>("POST", "/api/qs/2/ankuendigung", auftrag);
      for (const f of auswahl) {
        f.closest("tr")!.querySelector("[data-frist]")!.textContent = fristText({ beginnt: "", endet, url: null });
        f.remove();
      }
      hole("qs2-erfolg").textContent = `Die Frist läuft${auswahl.length > 1 ? ` für ${auswahl.length} Arbeitseinheiten` : ""} bis ${zeitpunkt(endet)}.`;
      zeichne();
    } catch (f) {
      hole("qs2-fehler").textContent = fehlertext(f);
      knopf.disabled = false;
    }
  });
}

async function kopiere(knopf: HTMLButtonElement): Promise<void> {
  const text = knopf.textContent;
  try {
    await navigator.clipboard.writeText(knopf.dataset.kopieren!);
    knopf.textContent = "Kopiert";
    setTimeout(() => (knopf.textContent = text), 2000);
  } catch {
    // Ohne Zugriff auf die Zwischenablage: Adresse markieren
    knopf.parentElement!.querySelector("input")!.select();
  }
}
