// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Karte der Prüfansicht: Vergleichsstand, neuer Stand und Umgebung
import { Feature, Map as OlMap } from "ol";
import { createEmpty, extend, getCenter, isEmpty } from "ol/extent";
import GeoJSON from "ol/format/GeoJSON";
import type OlGeometrie from "ol/geom/Geometry";
import LineString from "ol/geom/LineString";
import { defaults as standardInteraktionen } from "ol/interaction";
import VectorLayer from "ol/layer/Vector";
import { transformExtent } from "ol/proj";
import VectorSource from "ol/source/Vector";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";
import { MAP_CONFIG } from "@/config/map-config";
import type { FeatureKlasse } from "@p2d2/core/klassen";
import type { QsVergleich } from "@p2d2/core/qs";
import { FARBE, GRENZE_STIL, kartenAnsicht, nachfolger } from "../editor/karte";
import { hintergruende, type Hintergrund } from "../editor/hintergrund";

export interface PruefKartenOptionen {
  ziel: HTMLElement;
  projektion: string;
  klasse: FeatureKlasse;
  vergleich: QsVergleich;
  beiAuswahl: (id: string | null) => void;
}

const ALT = "#475569";
/** Ab dieser Auflösung (Meter je Pixel) stehen Bezeichnungen in der Karte. */
const BESCHRIFTUNG_AB = 0.3;

export class PruefKarte {
  readonly olMap: OlMap;
  readonly hintergruende: Hintergrund[];
  readonly #neu = new VectorSource<Feature<OlGeometrie>>();
  readonly #alt = new VectorSource<Feature<OlGeometrie>>();
  /** Verbindet alte und neue Lage des ausgewählten Objekts */
  readonly #weg = new VectorSource<Feature<OlGeometrie>>();
  readonly #umgebung = new VectorSource<Feature<OlGeometrie>>();
  readonly #grenze = new VectorSource<Feature<OlGeometrie>>();
  #auswahl: string | null = null;

  constructor({ ziel, projektion, klasse, vergleich, beiAuswahl }: PruefKartenOptionen) {
    const format = new GeoJSON({ dataProjection: "EPSG:4326", featureProjection: projektion });
    const feature = (geometrie: unknown, eigenschaften: Record<string, unknown> = {}) => new Feature({ ...eigenschaften, geometry: format.readGeometry(geometrie) });
    for (const f of vergleich.geaendert) {
      const neu = feature(f.neu.geometrie, { titel: f.titel });
      neu.setId(f.id);
      this.#neu.addFeature(neu);
      if (!f.geaendert.geometrie) continue;
      const alt = feature(f.alt.geometrie);
      alt.setId(f.id);
      this.#alt.addFeature(alt);
    }
    // Im Stapel liegen Objekte verschiedener Form um denselben Mittelpunkt; die Summe steht am ersten
    const stapel = new Map<string, Feature<OlGeometrie>>();
    for (const u of vergleich.unveraendert) {
      const f = feature(u.geometrie, { anzahl: u.anzahl });
      const mitte = getCenter(f.getGeometry()!.getExtent()).map((x) => x.toFixed(2)).join(" ");
      const erstes = stapel.get(mitte);
      if (erstes) {
        erstes.set("anzahl", erstes.get("anzahl") + u.anzahl);
        f.set("anzahl", 0);
      } else stapel.set(mitte, f);
      this.#umgebung.addFeature(f);
    }
    if (vergleich.grenze) this.#grenze.addFeature(feature(vergleich.grenze));

    this.hintergruende = hintergruende(vergleich.ausdehnung, projektion, klasse.thema);
    const zIndex = MAP_CONFIG.Z_INDEX.GRAVES;
    const neu = new VectorLayer({
      source: this.#neu,
      zIndex,
      style: (f, aufloesung) => {
        const gewaehlt = f.getId() === this.#auswahl;
        return stil(gewaehlt ? FARBE.auswahl : FARBE.geaendert, { gewaehlt, text: gewaehlt || aufloesung <= BESCHRIFTUNG_AB ? f.get("titel") : null });
      },
    });
    this.olMap = new OlMap({
      target: ziel,
      layers: [
        ...this.hintergruende.map((h) => h.layer),
        new VectorLayer({ source: this.#grenze, style: GRENZE_STIL, zIndex: MAP_CONFIG.Z_INDEX.GRABFLUR }),
        new VectorLayer({
          source: this.#umgebung,
          zIndex,
          style: (f) => stil(FARBE.normal, { blass: true, text: f.get("anzahl") > 1 ? `Stapel: ${f.get("anzahl")}` : null }),
        }),
        new VectorLayer({ source: this.#alt, zIndex, style: (f) => stil(ALT, { gestrichelt: true, gewaehlt: f.getId() === this.#auswahl }) }),
        new VectorLayer({ source: this.#weg, zIndex, style: stil(ALT, { gestrichelt: true }) }),
        neu,
      ],
      interactions: standardInteraktionen({ altShiftDragRotate: false, pinchRotate: false }),
      view: kartenAnsicht(projektion),
    });
    this.olMap.getView().fit(transformExtent(vergleich.ausdehnung, "EPSG:4326", projektion), { padding: [40, 40, 40, 40] });
    if (vergleich.geaendert.length > 0) this.zeigeAlles(0);

    // Liegen Objekte übereinander, wählt jeder Klick das nächste
    this.olMap.on("singleclick", (e) => {
      const ids = new Set<string>();
      this.olMap.forEachFeatureAtPixel(e.pixel, (f) => void ids.add(String(f.getId())), { hitTolerance: 6, layerFilter: (l) => l === neu });
      const id = nachfolger([...ids], this.#auswahl);
      this.waehle(id);
      beiAuswahl(id);
    });
  }

  waehle(id: string | null, zoom = false): void {
    this.#auswahl = id;
    this.#weg.clear();
    this.#neu.changed();
    this.#alt.changed();
    const neu = id === null ? null : this.#neu.getFeatureById(id)?.getGeometry()?.getExtent();
    const alt = id === null ? null : this.#alt.getFeatureById(id)?.getGeometry()?.getExtent();
    if (neu && alt) this.#weg.addFeature(new Feature(new LineString([getCenter(alt), getCenter(neu)])));
    // Nur die neue Lage: Die alte kann als Teil eines Stapels weit entfernt sein
    if (neu && zoom) this.olMap.getView().fit(neu, { padding: [60, 60, 60, 60], duration: 300, minResolution: 0.05 });
  }

  /** Alle geänderten Objekte in ihrer neuen Lage und die Grenze der Arbeitseinheit */
  zeigeAlles(duration = 300): void {
    const e = createEmpty();
    for (const quelle of [this.#neu, this.#grenze]) extend(e, quelle.getExtent());
    if (!isEmpty(e)) this.olMap.getView().fit(e, { padding: [40, 40, 40, 40], duration, minResolution: 0.05 });
  }

  setzeHintergrund(id: string): void {
    for (const h of this.hintergruende) h.layer.setVisible(h.id === id);
  }
}

function stil(farbe: string, o: { gewaehlt?: boolean; blass?: boolean; gestrichelt?: boolean; text?: string | null }): Style[] {
  const deckend = o.blass ? `${farbe}a6` : farbe;
  const stil = new Style({
    stroke: new Stroke({ color: deckend, width: o.gewaehlt ? 3 : o.blass ? 1 : 2, ...(o.gestrichelt ? { lineDash: [6, 4] } : {}) }),
    fill: new Fill({ color: `${farbe}${o.blass ? "14" : "2e"}` }),
    image: new Circle({ radius: o.gewaehlt ? 8 : o.blass ? 4 : 6, fill: new Fill({ color: deckend }), stroke: new Stroke({ color: "#fff", width: o.blass ? 1 : 2 }) }),
    text: new Text({
      text: o.text ?? "",
      font: "600 13px Inter, sans-serif",
      fill: new Fill({ color: "#0f172a" }),
      stroke: new Stroke({ color: "#fff", width: 4 }),
      offsetY: -18,
      overflow: true,
    }),
    zIndex: o.gewaehlt ? 1 : 0,
  });
  // Heller Saum: Sonst verschwinden dünne und gestrichelte Linien im dunklen Luftbild
  return o.blass || o.gestrichelt ? [new Style({ stroke: new Stroke({ color: "#ffffff99", width: 4 }) }), stil] : [stil];
}
