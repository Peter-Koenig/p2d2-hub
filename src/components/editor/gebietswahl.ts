// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Karte und Liste zur Wahl eines Teilgebiets
//
// Die Hauptkarte zoomt nur auf das Gebiet. Hier wird gewählt, was darin
// bearbeitet werden soll; danach öffnet dasselbe Fenster den Editor.
import { Feature, Map as OlMap } from "ol";
import { getArea, type Extent } from "ol/extent";
import GeoJSON from "ol/format/GeoJSON";
import { defaults as standardInteraktionen } from "ol/interaction";
import VectorLayer from "ol/layer/Vector";
import { transformExtent } from "ol/proj";
import VectorSource from "ol/source/Vector";
import type { Geometry } from "geojson";
import { MAP_CONFIG } from "@/config/map-config";
import { registerUtm } from "@/utils/crs";
import { gebietStil } from "@/utils/gebiet-stil";
import { auswahlFuer, gebietAmZeiger, kartenText, klickfolge, rolle, schritteHier, schrittText, schrittZiel } from "@p2d2/core/navigation";
import type { Gebiet, Schritt, Stufe } from "@p2d2/core/navigation";
import { element, hole } from "./dom";
import { hintergruende, hintergrundWahl } from "./hintergrund";
import { kartenAnsicht } from "./karte";

export interface GebietswahlDaten {
  stufe: Stufe;
  /** Das Gebiet selbst und seine Teilgebiete, Geometrien in EPSG:4326 */
  zeilen: { gebiet: Gebiet; geometrie: Geometry }[];
  /** West, Süd, Ost, Nord in EPSG:4326 */
  ausdehnung: [number, number, number, number];
  projektion: string;
}

const vergleiche = new Intl.Collator("de", { numeric: true }).compare;
const zahl = new Intl.NumberFormat("de-DE");

export function zeigeGebietswahl({ stufe, zeilen, ausdehnung, projektion }: GebietswahlDaten): void {
  registerUtm(projektion);
  const gebiete = new Map(zeilen.map((z) => [z.gebiet.gebietId, z.gebiet]));
  const eigenes = stufe.gebiet.gebietId;
  const knoepfe = new Map<number, HTMLButtonElement>();
  let betont: number | null = null;

  const format = new GeoJSON({ dataProjection: "EPSG:4326", featureProjection: projektion });
  const quelle = new VectorSource({
    features: zeilen.map(({ gebiet, geometrie }) => {
      const f = new Feature(format.readGeometry(geometrie));
      f.setId(gebiet.gebietId);
      return f;
    }),
  });
  const ebenen = hintergruende(ausdehnung, projektion, stufe.gebiet.thema);
  const flaechen = new VectorLayer({
    source: quelle,
    zIndex: MAP_CONFIG.Z_INDEX.GRABFLUR,
    declutter: true,
    renderOrder: (a, b) => gebiete.get(b.getId() as number)!.anzahl - gebiete.get(a.getId() as number)!.anzahl,
    style: (f) => {
      const gebiet = gebiete.get(f.getId() as number)!;
      return gebietStil(rolle(stufe, gebiet), kartenText(stufe, gebiet), gebiet.gebietId === betont);
    },
  });
  const karte = new OlMap({
    target: hole("ed-karte"),
    layers: [...ebenen.map((h) => h.layer), flaechen],
    interactions: standardInteraktionen({ altShiftDragRotate: false, pinchRotate: false, doubleClickZoom: false }),
    view: kartenAnsicht(projektion),
  });
  karte.getView().fit(transformExtent(ausdehnung, "EPSG:4326", projektion), { padding: [30, 30, 30, 30] });
  hole("ed-hintergrund").append(...hintergrundWahl(ebenen));

  /** Dasselbe Fenster führt weiter; das Teilgebiet merkt sich, woher es kam. */
  const gehe = (gebiet: Gebiet, schritt: Schritt) => {
    const { url } = schrittZiel(gebiet, schritt);
    location.assign(schritt.art === "weiter" ? url : `${url}?gebiet=${eigenes}`);
  };
  const waehle = (gebiet: Gebiet) => {
    const folge = klickfolge(stufe, gebiet);
    if (!folge) return;
    if (folge.direkt) return gehe(gebiet, folge.direkt);
    hole("gw-titel").textContent = gebiet.bezeichnung;
    hole("gw-text").textContent = folge.text;
    const schliessen = element("button", {}, "Schließen");
    hole("gw-schritte").replaceChildren(schliessen, ...folge.schritte.map((s) => schrittKnopf(gebiet, s)));
    hole<HTMLDialogElement>("gw-frage").showModal();
  };
  const schrittKnopf = (gebiet: Gebiet, schritt: Schritt) => {
    const knopf = element("button", { type: "button", class: "ed-haupt" }, schrittText(schritt));
    knopf.addEventListener("click", () => gehe(gebiet, schritt));
    return knopf;
  };

  /** Karte und Liste heben dasselbe Gebiet hervor. */
  const betone = (id: number | null) => {
    if (id === betont) return;
    for (const x of [betont, id]) knopfVon(x)?.classList.toggle("ed-betont", x === id);
    betont = id;
    flaechen.changed();
  };
  const knopfVon = (id: number | null) => (id === null ? undefined : knoepfe.get(id));

  const amZeiger = (coordinate: number[], pixel: number[]): Gebiet | undefined => {
    const id = gebietAmZeiger(
      stufe,
      quelle.getFeaturesAtCoordinate(coordinate).map((f) => ({ gebietId: f.getId() as number, groesse: getArea(f.getGeometry()!.getExtent() as Extent) })),
      karte.getFeaturesAtPixel(pixel, { hitTolerance: 4 }).map((f) => f.getId() as number),
    );
    return id === null ? undefined : gebiete.get(id);
  };
  karte.on("click", (e) => {
    const gebiet = amZeiger(e.coordinate, e.pixel);
    if (gebiet) waehle(gebiet);
  });
  karte.on("pointermove", (e) => {
    if (e.dragging) return;
    const gebiet = amZeiger(e.coordinate, e.pixel);
    const waehlbar = gebiet && gebiet.gebietId !== eigenes;
    karte.getViewport().style.cursor = waehlbar ? "pointer" : "";
    karte.getViewport().title = waehlbar ? gebiet.bezeichnung : "";
    betone(waehlbar ? gebiet.gebietId : null);
  });

  const eintrag = (text: string, anzahl: number, klick: () => void) => {
    const knopf = element("button", { type: "button" }, text);
    knopf.append(element("span", {}, zahl.format(anzahl)));
    knopf.addEventListener("click", klick);
    const zeile = element("li");
    zeile.append(knopf);
    hole("gw-liste").append(zeile);
    return knopf;
  };
  const anzahl = (g: Gebiet) => auswahlFuer(g, stufe.klasse).reduce((n, s) => n + s.anzahl, 0);
  for (const s of schritteHier(stufe)) eintrag(s.bezeichnung, s.anzahl, () => gehe(stufe.gebiet, s));
  for (const g of [...gebiete.values()].filter((x) => x.gebietId !== eigenes && anzahl(x) > 0).sort((a, b) => vergleiche(a.bezeichnung, b.bezeichnung))) {
    const knopf = eintrag(g.bezeichnung, anzahl(g), () => waehle(g));
    knoepfe.set(g.gebietId, knopf);
    knopf.addEventListener("pointerenter", () => betone(g.gebietId));
    knopf.addEventListener("pointerleave", () => betone(null));
  }
}
