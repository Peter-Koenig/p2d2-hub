// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Gemeinsamer Teil beider Prüfansichten: laden, vergleichen, Karte und Liste
//
// Titel, Werte und Kommentare stammen von Fremden und kommen nur über
// `textContent` in die Seite.
import type { FeatureKlasse } from "@p2d2/core/klassen";
import { rufeApi, SitzungsFehler } from "@p2d2/core/editor";
import type { QsFeature, QsVergleich } from "@p2d2/core/qs";
import { ZUSTAND_TEXT, zeitpunkt } from "@/lib/editor/texte";
import { registerUtm } from "@/utils/crs";
import { element, frage, hole } from "../editor/dom";
import { hintergrundWahl } from "../editor/hintergrund";
import { absatz, fehlertext, knopf, sperre, zahl } from "./helfer";
import { PruefKarte } from "./karte";

export interface PruefDaten {
  klasse: FeatureKlasse;
  einheitId: number;
  /** Nach `wp_name` */
  kommunen: Record<string, { titel: string; projektion: string }>;
}

type Wert = QsFeature["neu"]["attribute"][string];

const vergleiche = new Intl.Collator("de", { numeric: true }).compare;
export const versionName = (nr: number) => (nr === 0 ? "dem ursprünglichen Import" : `Version ${nr}`);

export abstract class PruefAnsicht<A extends QsVergleich & { darfOeffnen: boolean }> {
  /** Öffentlich für Browsertests */
  karte!: PruefKarte;
  protected a!: A;
  protected features = new Map<string, QsFeature>();
  /** Eingaben, die beim Verlassen der Seite verloren gingen */
  protected begonnen = false;
  readonly #d: PruefDaten;
  readonly #pfad: string;
  #auswahl: string | null = null;

  constructor(d: PruefDaten, stufe: 1 | 2) {
    this.#d = d;
    this.#pfad = `/api/qs/${stufe}/${d.klasse.featureType}/${d.einheitId}`;
  }

  /** Bedienelemente der Prüfstufe verbinden; die Daten sind geladen, Angaben und Liste folgen. */
  protected abstract richteEin(): void;
  /** Angaben der Prüfstufe unter den gemeinsamen */
  protected abstract angaben(): HTMLElement[];
  /** Knöpfe unter den Einzelheiten eines Objekts */
  protected abstract aktionen(f: QsFeature): HTMLElement[];

  async starte(): Promise<void> {
    try {
      this.a = await rufeApi<A>("GET", this.#pfad);
    } catch (e) {
      return this.#nichtGeladen(e);
    }
    const a = this.a;
    const kommune = this.#d.kommunen[a.kommune.normalize("NFC")];
    this.features = new Map([...a.geaendert].sort((x, y) => vergleiche(x.titel ?? "", y.titel ?? "")).map((f) => [f.id, f]));

    const titel = `${this.#d.klasse.label}: ${[...new Set([a.bezeichnung, kommune?.titel ?? a.kommune])].join(", ")}`;
    hole("qs-titel").textContent = titel;
    document.title = `${titel} prüfen | p2d2`;
    hole("qs-laden").remove();
    hole("qs-bereich").hidden = false;
    hole("qs-bereich").dataset.offen = "true";

    const projektion = kommune?.projektion ?? "EPSG:3857";
    registerUtm(projektion);
    this.karte = new PruefKarte({ ziel: hole("qs-karte"), projektion, klasse: this.#d.klasse, vergleich: a, beiAuswahl: (id) => this.#zeigeAuswahl(id) });
    hole("qs-hintergrund").append(...hintergrundWahl(this.karte.hintergruende));
    hole("qs-alles").addEventListener("click", () => this.karte.zeigeAlles());
    addEventListener("beforeunload", (e) => {
      if (this.begonnen) e.preventDefault();
    });

    hole("qs-oeffnen").hidden = !a.darfOeffnen;
    hole("qs-oeffnen").addEventListener("click", () => void this.#oeffneWieder());
    this.richteEin();
    this.zeichneAngaben();
    this.#zeichneListe();
  }

  #nichtGeladen(e: unknown): void {
    const abgemeldet = e instanceof SitzungsFehler && e.status === 401;
    const text = element("h1", {}, abgemeldet ? "Ihre Anmeldung ist abgelaufen." : fehlertext(e));
    const wege = element("p");
    wege.append(
      abgemeldet
        ? element("a", { href: `/api/auth/login?returnTo=${encodeURIComponent(location.pathname)}` }, "Anmelden")
        : element("a", { href: "" }, "Erneut versuchen"),
    );
    hole("qs-laden").setAttribute("role", "alert");
    hole("qs-laden").replaceChildren(text, wege);
  }

  protected zeichneAngaben(): void {
    const a = this.a;
    const angaben: HTMLElement[] = [
      absatz(`${a.geaendert.length} von ${a.anzahl} Objekten geändert`),
      absatz(`Version ${a.versionNr} vom ${zeitpunkt(a.eingereicht)}, verglichen mit ${versionName(a.vergleichVersionNr)}`, "ed-klein"),
    ];
    if (a.imStapel > 0) angaben.push(absatz(a.imStapel === 1 ? "1 Objekt liegt noch im Stapel, also ohne genaue Lage." : `${a.imStapel} Objekte liegen noch im Stapel, also ohne genaue Lage.`));
    if (a.kommentar) {
      const zitat = element("figure", { class: "qs-kommentar" });
      zitat.append(element("figcaption", { class: "ed-klein" }, "Kommentar zur Bearbeitung"), element("blockquote", {}, a.kommentar));
      angaben.push(zitat);
    }
    hole("qs-angaben").replaceChildren(...angaben, ...this.angaben());
  }

  #zeichneListe(): void {
    hole("qs-liste").replaceChildren(
      ...[...this.features.values()].map((f) => {
        const was = [f.geaendert.geometrie ? "Lage" : "", ...f.geaendert.attribute.map((n) => this.#label(n))].filter(Boolean).join(", ");
        const zeile = element("li", { "data-id": f.id });
        const k = knopf("", () => {
          this.waehle(this.#auswahl === f.id ? null : f.id);
        }, { "aria-expanded": "false" });
        k.append(element("span", {}, f.titel || "ohne Nummer"), element("span", { class: "ed-klein" }, was));
        if (f.hinweise.length > 0) k.append(element("span", { class: "qs-marke" }, "Hinweis"));
        zeile.append(k);
        return zeile;
      }),
    );
    hole("qs-objekte-titel").textContent = `Geänderte Objekte (${this.features.size})`;
  }

  protected waehle(id: string | null): void {
    this.karte.waehle(id, true);
    this.#zeigeAuswahl(id);
  }

  /** Zeile des ausgewählten Objekts aufklappen, alle anderen schließen */
  #zeigeAuswahl(id: string | null): void {
    this.#auswahl = id;
    for (const zeile of hole("qs-liste").children as HTMLCollectionOf<HTMLElement>) {
      const offen = zeile.dataset.id === id;
      zeile.firstElementChild!.setAttribute("aria-expanded", String(offen));
      zeile.querySelector(".qs-einzelheiten")?.remove();
      if (!offen) continue;
      zeile.append(this.#einzelheiten(this.features.get(id!)!));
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
    box.append(...this.aktionen(f));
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
  protected name(id: string | null): string {
    if (id === null) return "Ganze Arbeitseinheit";
    const f = this.features.get(id);
    return f ? `${this.#d.klasse.label} ${f.titel || "ohne Nummer"}` : `${this.#d.klasse.label} (hier unverändert)`;
  }

  /** Name des Objekts; führt zu ihm, wenn es in der Liste steht */
  protected verweis(id: string | null): HTMLElement {
    const name = this.name(id);
    return id !== null && this.features.has(id) ? knopf(name, () => this.waehle(id), { class: "ed-link" }) : element("strong", {}, name);
  }

  async #oeffneWieder(): Promise<void> {
    if ((await frage("qs-oeffnen-frage")) !== "ja") return;
    const r = await this.sende<{ zustand: string }>("/oeffnen", { versionNr: this.a.versionNr });
    if (r) this.ende("Wieder zur Bearbeitung offen", `Die Änderungen bleiben erhalten. Zustand der Arbeitseinheit: ${ZUSTAND_TEXT[r.zustand] ?? r.zustand}.`, false);
  }

  // ------------------------------------------------------------------- Senden

  /** Sperrt die Knöpfe während des Aufrufs und zeigt Fehler an; `undefined` bei einem Fehler. */
  protected async sende<T>(pfad: string, body: unknown): Promise<T | undefined> {
    hole("qs-meldung").textContent = "";
    return sperre(document.querySelectorAll<HTMLButtonElement>("#qs-bereich :is(.ed-seite, .ed-fuss) button"), async () => {
      try {
        return await rufeApi<T>("POST", `${this.#pfad}${pfad}`, body);
      } catch (e) {
        if (e instanceof SitzungsFehler && e.code === "ZUSTAND_UNZULAESSIG") {
          this.ende("Inzwischen hat sich der Stand geändert", "Über diese Version ist bereits entschieden oder es gibt eine neue. Ihre Eingabe wurde nicht gespeichert.", true);
        } else {
          hole("qs-meldung").textContent = fehlertext(e);
        }
        return undefined;
      }
    });
  }

  protected ende(titel: string, text: string, neuLaden: boolean): void {
    this.begonnen = false;
    hole("qs-ende-titel").textContent = titel;
    hole("qs-ende-text").textContent = text;
    hole("qs-neu-laden").hidden = !neuLaden;
    hole<HTMLDialogElement>("qs-ende").showModal();
  }
}

/** Startet die Ansicht mit den Gerüstdaten der Seite; ohne Anmeldung gibt es keine. */
export function starteAnsicht(App: new (d: PruefDaten) => PruefAnsicht<any>): void {
  const daten = document.getElementById("qs-daten");
  if (!daten) return;
  hole("qs-ende").addEventListener("cancel", (e) => e.preventDefault());
  const app = new App(JSON.parse(daten.textContent!));
  if (import.meta.env.DEV) Object.assign(window, { p2d2Pruefung: app });
  void app.starte();
}
