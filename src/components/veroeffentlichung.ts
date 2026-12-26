// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Freigaben speichern, Objekte suchen, Sperrvermerke setzen und aufheben
import { rufeApi } from "@p2d2/core/editor";
import type { Freigabe, SperrObjekt, Sperrvermerk } from "@p2d2/core/veroeffentlichung";
import { zeitpunkt } from "@/lib/editor/texte";
import { element, frage, hole } from "./editor/dom";
import { osmLink } from "./export/osm";
import { absatz, fehlertext, knopf, verbindeKopieren } from "./qs/helfer";

interface Daten {
  kommune: string;
  klassen: { featureType: string; label: string; attribute: { name: string; label: string }[] }[];
}
const lies = (): Daten => JSON.parse(hole("vf-daten").textContent!);

export function verbindeFreigaben(): void {
  verbindeKopieren();
  const { kommune } = lies();
  const aendere = (artikel: HTMLElement, teil: object) =>
    rufeApi<Freigabe>("PUT", `/api/veroeffentlichung/${encodeURIComponent(kommune)}/${artikel.dataset.klasse}`, { stand: artikel.dataset.stand || null, ...teil });

  for (const zeile of document.querySelectorAll<HTMLElement>("[data-demodaten]")) {
    const artikel = zeile.closest<HTMLElement>("[data-klasse]")!;
    const umstellen = zeile.querySelector("button")!;
    umstellen.addEventListener("click", async () => {
      const demodaten = zeile.dataset.demodaten !== "true";
      if (!demodaten && (await frage("vf-echt")) !== "ja") return;
      umstellen.disabled = true;
      try {
        await aendere(artikel, { demodaten });
        location.reload(); // Die Felder für die Zustimmung kommen hinzu oder entfallen
      } catch (f) {
        artikel.querySelector("[data-fehler]")!.textContent = fehlertext(f);
        umstellen.disabled = false;
      }
    });
  }

  for (const form of document.querySelectorAll<HTMLFormElement>("form[data-teil]")) {
    const artikel = form.closest<HTMLElement>("[data-klasse]")!;
    const meldung = (art: "erfolg" | "fehler", text: string) => (artikel.querySelector(`[data-${art}]`)!.textContent = text);
    const feld = (name: string, teil = form) => teil.querySelector<HTMLInputElement>(`input[name="${name}"]`)!;
    let warFrei = feld("frei").checked;
    // Ein Beleg ist nur für eine erteilte Freigabe nötig
    const zeichne = () => (feld("beleg").required = feld("frei").checked);
    form.addEventListener("change", zeichne);
    zeichne();

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const teil = form.dataset.teil as "kommune" | "osm";
      const frei = feld("frei").checked;
      if (teil === "kommune" && warFrei && !frei && (await frage("vf-ende")) !== "ja") return;
      const werte = new FormData(form);
      const text = (name: string) => String(werte.get(name) ?? "").trim() || null;
      const inhalt =
        teil === "kommune"
          ? { frei, beleg: text("beleg"), datenlizenz: text("datenlizenz"), beschwerdestelle: text("beschwerdestelle") ?? "" }
          : { frei, beleg: text("beleg"), attribute: werte.getAll("attribute") };
      const senden = form.querySelector<HTMLButtonElement>("button")!;
      senden.disabled = true;
      meldung("erfolg", "");
      meldung("fehler", "");
      try {
        const f = await aendere(artikel, { [teil]: inhalt });
        artikel.dataset.stand = f.stand ?? "";
        warFrei = f[teil].frei;
        artikel.querySelector<HTMLElement>("[data-feed]")!.hidden = !f.kommune.frei;
        const osm = artikel.querySelector<HTMLFormElement>('form[data-teil="osm"]');
        if (osm) feld("frei", osm).checked = f.osm.frei;
        meldung("erfolg", teil === "kommune" ? (f.kommune.frei ? "Gespeichert. Die Daten sind freigegeben." : "Gespeichert. Die Daten sind nicht freigegeben.") : f.osm.frei ? "Gespeichert. Der Export nach OpenStreetMap ist möglich." : "Gespeichert. Es gibt keinen Export nach OpenStreetMap.");
      } catch (f) {
        meldung("fehler", fehlertext(f));
      } finally {
        senden.disabled = false;
      }
    });
  }
}

export async function verbindeSperrvermerke(): Promise<void> {
  const suche = document.getElementById("sv-suche") as HTMLFormElement | null;
  if (!suche) return;
  const { kommune, klassen } = lies();
  const auswahl = suche.querySelector("select")!;
  const klasse = () => klassen.find((k) => k.featureType === auswahl.value)!;
  const adresse = (rest = "") => `/api/sperrvermerke/${encodeURIComponent(kommune)}/${klasse().featureType}${rest}`;
  const stand = (text: string) => (hole("sv-stand").textContent = text);
  const fehler = (text: string) => (hole("sv-fehler").textContent = text);

  const zeile = (o: SperrObjekt, zusatz: string[], ...knoepfe: HTMLElement[]) => {
    const li = element("li");
    const text = element("div");
    text.append(absatz([o.titel ?? "ohne Bezeichnung", o.einheit].filter(Boolean).join(", "), "font-semibold"));
    for (const t of [o.angaben.join(" · "), ...zusatz].filter(Boolean)) text.append(absatz(t, "text-sm text-gray-700"));
    if (o.osm) {
      const p = absatz("Schon in OpenStreetMap: ", "text-sm text-gray-700");
      p.append(osmLink(...(o.osm.split("/") as [string, string])));
      text.append(p);
    }
    const rechts = element("div", { class: "flex gap-2" });
    rechts.append(...knoepfe);
    li.append(text, rechts);
    return li;
  };

  async function ladeListe(): Promise<void> {
    const k = klasse();
    try {
      const { sperrvermerke } = await rufeApi<{ sperrvermerke: Sperrvermerk[] }>("GET", adresse());
      if (k !== klasse()) return;
      hole("sv-liste-titel").textContent = sperrvermerke.length === 0 ? `Keine Sperrvermerke für ${k.label}` : `Sperrvermerke für ${k.label} (${sperrvermerke.length})`;
      hole("sv-liste").replaceChildren(
        ...sperrvermerke.map((s) =>
          zeile(
            s,
            [`Gesperrt: ${s.attribute === null ? "ganzes Objekt" : s.attribute.map((n) => k.attribute.find((a) => a.name === n)?.label ?? n).join(", ")}, seit ${zeitpunkt(s.erfasst)}`, s.grund ? `Grund: ${s.grund}` : ""],
            knopf("Ändern", () => void sperre(s, s), { "aria-label": `Sperrvermerk für ${s.titel ?? "Objekt"} ändern` }),
            knopf("Aufheben", () => void hebeAuf(s), { "aria-label": `Sperrvermerk für ${s.titel ?? "Objekt"} aufheben` }),
          ),
        ),
      );
    } catch (e) {
      fehler(fehlertext(e));
    }
  }

  async function hebeAuf(o: SperrObjekt): Promise<void> {
    fehler("");
    try {
      await rufeApi("DELETE", adresse(`/${o.feature}`));
      stand(`Der Sperrvermerk für ${o.titel ?? "das Objekt"} ist aufgehoben.`);
      hole("sv-treffer").replaceChildren();
      await ladeListe();
      hole("sv-liste-titel").focus();
    } catch (e) {
      fehler(fehlertext(e));
    }
  }

  const form = hole<HTMLFormElement>("sv-form");
  const umfang = () => (form.elements.namedItem("umfang") as RadioNodeList).value;
  form.addEventListener("change", () => {
    hole("sv-attribute").hidden = umfang() === "alles";
    hole("sv-dialog-fehler").textContent = "";
  });
  form.addEventListener("submit", (e) => {
    if ((e.submitter as HTMLButtonElement).value !== "ja" || umfang() === "alles" || form.querySelector('[name="attribute"]:checked')) return;
    e.preventDefault();
    hole("sv-dialog-fehler").textContent = "Bitte mindestens eine Angabe auswählen.";
  });

  async function sperre(o: SperrObjekt, bisher?: Sperrvermerk): Promise<void> {
    form.reset();
    hole("sv-dialog-titel").textContent = `Sperrvermerk für ${o.titel ?? "Objekt ohne Bezeichnung"}`;
    hole("sv-dialog-fehler").textContent = "";
    hole("sv-attribute").replaceChildren(
      ...klasse().attribute.map((a) => {
        const l = element("label", { class: "flex items-center gap-2" });
        const kasten = element("input", { type: "checkbox", name: "attribute", value: a.name, class: "size-5" });
        kasten.checked = bisher?.attribute?.includes(a.name) ?? false;
        l.append(kasten, a.label);
        return l;
      }),
    );
    form.querySelector<HTMLInputElement>(`[name="umfang"][value="${bisher?.attribute ? "teil" : "alles"}"]`)!.checked = true;
    form.querySelector<HTMLInputElement>('[name="grund"]')!.value = bisher?.grund ?? "";
    hole("sv-attribute").hidden = umfang() === "alles";
    if ((await frage("sv-dialog")) !== "ja") return;

    const werte = new FormData(form);
    fehler("");
    try {
      const { offenerExport } = await rufeApi<{ offenerExport: number | null }>("PUT", adresse(`/${o.feature}`), {
        attribute: umfang() === "alles" ? null : werte.getAll("attribute"),
        grund: String(werte.get("grund")).trim() || null,
      });
      stand(`Der Sperrvermerk für ${o.titel ?? "das Objekt"} gilt ab sofort.`);
      if (o.osm) fehler("Achtung: Das Objekt steht schon in OpenStreetMap. Dort wirkt der Sperrvermerk nicht.");
      if (offenerExport !== null) fehler(`Achtung: Das Objekt steht schon in der Datei von Export ${offenerExport}. Dieser Export muss verworfen werden, bevor jemand die Datei hochlädt.`);
      hole("sv-treffer").replaceChildren();
      await ladeListe();
      hole("sv-liste-titel").focus();
    } catch (e) {
      fehler(fehlertext(e));
    }
  }

  suche.addEventListener("submit", async (e) => {
    e.preventDefault();
    fehler("");
    stand("Suche läuft …");
    try {
      const text = String(new FormData(suche).get("text"));
      const { objekte } = await rufeApi<{ objekte: SperrObjekt[] }>("GET", adresse(`/suche?text=${encodeURIComponent(text)}`));
      stand(objekte.length === 0 ? "Nichts gefunden." : objekte.length === 50 ? "Die ersten 50 Treffer. Bitte genauer suchen, wenn das Objekt fehlt." : objekte.length === 1 ? "1 Treffer" : `${objekte.length} Treffer`);
      hole("sv-treffer").replaceChildren(
        ...objekte.map((o) =>
          o.gesperrt
            ? zeile(o, ["Schon gesperrt, ganz oder teilweise"], knopf("Aufheben", () => void hebeAuf(o), { "aria-label": `Sperrvermerk für ${o.titel ?? "Objekt"} aufheben` }))
            : zeile(o, [], knopf("Sperren", () => void sperre(o), { "aria-label": `${o.titel ?? "Objekt"} sperren` })),
        ),
      );
    } catch (f) {
      stand("");
      fehler(fehlertext(f));
    }
  });
  auswahl.addEventListener("change", () => {
    hole("sv-treffer").replaceChildren();
    stand("");
    fehler("");
    void ladeListe();
  });
  await ladeListe();
}
