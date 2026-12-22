// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Karte und Werkzeuge des Editors
//
// Angezeigt und bearbeitet wird in der Projektion der Kommune, gespeichert in
// EPSG:4326. Der Arbeitsstand liegt außerhalb; die Karte meldet nur Änderungen.
import { Collection, Feature, Map as OlMap, View } from "ol";
import { altKeyOnly, click, singleClick } from "ol/events/condition";
import type MapBrowserEvent from "ol/MapBrowserEvent";
import { createEmpty, extend, getCenter, isEmpty, type Extent } from "ol/extent";
import GeoJSON from "ol/format/GeoJSON";
import type OlGeometrie from "ol/geom/Geometry";
import MultiPoint from "ol/geom/MultiPoint";
import { MultiPolygon, Polygon } from "ol/geom";
import type Interaction from "ol/interaction/Interaction";
import { defaults as standardInteraktionen, Modify, Select, Snap, Translate } from "ol/interaction";
import VectorLayer from "ol/layer/Vector";
import { transformExtent } from "ol/proj";
import VectorSource from "ol/source/Vector";
import { getArea } from "ol/sphere";
import { Circle, Fill, Stroke, Style, Text } from "ol/style";
// @ts-expect-error ohne Typdefinitionen
import RotateFeatureInteraction from "ol-rotate-feature";
import type { Geometry } from "geojson";
import { MAP_CONFIG } from "@/config/map-config";
import { calculateUtmResolutions, isUtmProjection } from "@/utils/utm-resolutions";
import type { FeatureKlasse } from "@p2d2/core/klassen";
import { ohneRundung, type EditorFeature } from "@p2d2/core/editor";
import { hintergruende, type Hintergrund } from "./hintergrund";

export type Werkzeug = "auswahl" | "verschieben" | "drehen" | "stuetzpunkte";

export interface KartenOptionen {
  ziel: HTMLElement;
  projektion: string;
  klasse: FeatureKlasse;
  /** Gebiet der Arbeitseinheit, EPSG:4326 */
  grenze: Geometry | null;
  /** Ausschnitt, solange keine Features geladen sind, EPSG:4326 */
  ausdehnung: Extent;
  /** Kurze Bezeichnung für die Beschriftung, z. B. die Grabnummer */
  titel: (id: string) => string;
  /** Kennungen in sinnvoller Reihenfolge, z. B. nach Grabnummer */
  sortiere: (ids: string[]) => string[];
  beiAenderung: (geaendert: { id: string; geometry: Geometry }[]) => void;
  beiAuswahl: (ids: string[]) => void;
}

export const FARBE = { normal: "#1d4ed8", geaendert: "#c2410c", auswahl: "#be185d", pruefen: "#b91c1c", grenze: "#334155" };
/** Ab dieser Auflösung (Meter je Pixel) stehen Bezeichnungen in der Karte. */
const BESCHRIFTUNG_AB = 0.15;
export const GRENZE_STIL = new Style({ stroke: new Stroke({ color: FARBE.grenze, width: 2, lineDash: [8, 6] }) });

export const kartenAnsicht = (projektion: string) =>
  new View({ projection: projektion, ...(isUtmProjection(projektion) ? { resolutions: calculateUtmResolutions() } : { maxZoom: 24 }) });

export class EditorKarte {
  readonly olMap: OlMap;
  readonly hintergruende: Hintergrund[];
  readonly #o: KartenOptionen;
  readonly #format: GeoJSON;
  readonly #quelle = new VectorSource<Feature<OlGeometrie>>();
  readonly #auswahl: Select;
  readonly #grenze = new VectorSource<Feature<OlGeometrie>>();
  /** Zuletzt gemeldete oder gesetzte Geometrie in EPSG:4326 */
  readonly #geometrien = new Map<string, Geometry>();
  /**
   * Objekte mit demselben Mittelpunkt. Kommunen liefern Objekte ohne genaue
   * Lage so: als Stapel in der Mitte ihres Gebiets, von dem jedes einzeln an
   * seinen Platz gelegt wird.
   */
  readonly #stapel = new Map<string, Set<string>>();
  readonly #stapelVon = new Map<string, string>();
  /** Objekt, das der laufende Klick auswählt */
  #ziel: string | null = null;
  #aktiv: Interaction[] = [];
  #modify: Modify | null = null;
  #werkzeug: Werkzeug = "auswahl";
  #fangen: boolean;
  #gesperrt = true;

  constructor(o: KartenOptionen) {
    this.#o = o;
    this.#fangen = o.klasse.werkzeuge.fangen;
    this.#format = new GeoJSON({ dataProjection: "EPSG:4326", featureProjection: o.projektion });
    this.hintergruende = hintergruende(o.ausdehnung, o.projektion, o.klasse.thema);
    this.#auswahl = new Select({
      condition: (e) => click(e) && !altKeyOnly(e) && this.#bestimmeZiel(e),
      filter: (f) => f.getId() === this.#ziel,
      hitTolerance: 6,
      layers: (l) => l.getSource() === this.#quelle,
      style: (f, aufloesung) => this.#stil(f as Feature<OlGeometrie>, true, aufloesung),
    });
    this.#auswahl.on("select", () => this.#nachAuswahl());

    if (o.grenze) this.#grenze.addFeature(new Feature(this.#format.readGeometry(o.grenze)));
    this.olMap = new OlMap({
      target: o.ziel,
      layers: [
        ...this.hintergruende.map((h) => h.layer),
        new VectorLayer({ source: this.#grenze, style: GRENZE_STIL, zIndex: MAP_CONFIG.Z_INDEX.GRABFLUR }),
        new VectorLayer({
          source: this.#quelle,
          zIndex: MAP_CONFIG.Z_INDEX.GRAVES,
          style: (f, aufloesung) => this.#stil(f as Feature<OlGeometrie>, false, aufloesung),
        }),
      ],
      interactions: standardInteraktionen({ altShiftDragRotate: false, pinchRotate: false, doubleClickZoom: false }),
      view: kartenAnsicht(o.projektion),
    });
    this.olMap.addInteraction(this.#auswahl);
    this.olMap.getView().fit(transformExtent(o.ausdehnung, "EPSG:4326", o.projektion), { padding: [40, 40, 40, 40] });
  }

  lade(features: Iterable<EditorFeature>): void {
    this.#quelle.clear();
    this.#auswahl.getFeatures().clear();
    this.#geometrien.clear();
    this.#stapel.clear();
    this.#stapelVon.clear();
    const neu: Feature<OlGeometrie>[] = [];
    for (const f of features) {
      const feature = new Feature(this.#format.readGeometry(f.geometry));
      feature.setId(f.id);
      feature.set("geaendert", f.seq !== null);
      this.#geometrien.set(f.id, f.geometry);
      this.#stapele(feature);
      neu.push(feature);
    }
    this.#quelle.addFeatures(neu);
    this.#passeEin(neu, 0);
  }

  /** Stand eines Features übernehmen, z. B. nach Rückgängig. */
  setze(f: EditorFeature): void {
    const feature = this.#quelle.getFeatureById(f.id) as Feature<OlGeometrie> | null;
    if (!feature) return;
    if (this.#geometrien.get(f.id) !== f.geometry) {
      feature.setGeometry(this.#format.readGeometry(f.geometry));
      this.#geometrien.set(f.id, f.geometry);
      this.#stapele(feature);
      this.#baueWerkzeug(); // Drehpunkt und Stützpunkte gehören zur alten Geometrie
    }
    feature.set("geaendert", f.seq !== null);
  }

  waehle(ids: readonly string[], zoom = false): void {
    const auswahl = this.#auswahl.getFeatures();
    auswahl.clear();
    for (const id of ids) {
      const f = this.#quelle.getFeatureById(id);
      if (f) auswahl.push(f as Feature<OlGeometrie>);
    }
    this.#nachAuswahl();
    if (zoom) this.#passeEin(auswahl.getArray() as Feature<OlGeometrie>[], 300);
  }

  zeigeAlles(dauer = 300): void {
    this.#passeEin([...this.#quelle.getFeatures(), ...this.#grenze.getFeatures()], dauer);
  }

  /** Ohne laufende Sitzung lässt sich nichts verändern. */
  sperre(gesperrt: boolean): void {
    this.#gesperrt = gesperrt;
    this.#baueWerkzeug();
  }

  get werkzeug(): Werkzeug {
    return this.#werkzeug;
  }
  setzeWerkzeug(w: Werkzeug): void {
    this.#werkzeug = w;
    this.#baueWerkzeug();
  }
  setzeFangen(an: boolean): void {
    this.#fangen = an;
    this.#baueWerkzeug();
  }
  /** `ueber` liegt mit der angegebenen Deckkraft (0 bis 1) über `id`. */
  setzeHintergrund(id: string, ueber: string | null, deckkraft: number): void {
    for (const h of this.hintergruende) {
      const oben = h.id === ueber && ueber !== id;
      h.layer.setVisible(h.id === id || oben);
      h.layer.setOpacity(oben ? deckkraft : 1);
      h.layer.setZIndex(MAP_CONFIG.Z_INDEX.BASE + (oben ? 1 : 0));
    }
  }
  get osmSichtbar(): boolean {
    return this.hintergruende.some((h) => h.istOsm && h.layer.getVisible());
  }

  /** Zuletzt berührten Stützpunkt löschen; für Tastatur und Geräte ohne Alt-Taste. */
  loescheStuetzpunkt(): boolean {
    if (!this.#modify?.removePoint()) return false;
    this.#melde(this.#auswahl.getFeatures().getArray() as Feature<OlGeometrie>[]);
    return true;
  }

  /** Anzahl der Objekte am selben Platz, das Objekt eingeschlossen */
  imStapel(id: string): number {
    return this.#stapel.get(this.#stapelVon.get(id) ?? "")?.size ?? 1;
  }

  get hatStapel(): boolean {
    for (const s of this.#stapel.values()) if (s.size > 1) return true;
    return false;
  }

  /** Nächstes Objekt im Stapel: im Stapel von `id`, sonst im nächstbesten */
  naechstesImStapel(id: string | null): string | null {
    const eigener = id && this.#stapel.get(this.#stapelVon.get(id) ?? "");
    const stapel = eigener && eigener.size > 1 ? eigener : [...this.#stapel.values()].reduce((a, b) => (b.size > a.size ? b : a), new Set<string>());
    return stapel.size > 1 ? nachfolger(this.#o.sortiere([...stapel]), id) : null;
  }

  flaecheM2(id: string): number | null {
    const g = this.#quelle.getFeatureById(id)?.getGeometry();
    return g instanceof Polygon || g instanceof MultiPolygon ? getArea(g, { projection: this.#o.projektion }) : null;
  }

  #passeEin(features: readonly Feature<OlGeometrie>[], duration: number): void {
    const e = createEmpty();
    for (const f of features) extend(e, f.getGeometry()!.getExtent());
    if (!isEmpty(e) || features.length > 0) this.olMap.getView().fit(e, { padding: [60, 60, 60, 60], duration, minResolution: 0.03 });
  }

  /** Liegen Objekte übereinander, wählt jeder Klick das nächste. */
  #bestimmeZiel(e: MapBrowserEvent): boolean {
    const ids = new Set<string>();
    this.olMap.forEachFeatureAtPixel(e.pixel, (f) => void ids.add(String(f.getId())), {
      hitTolerance: 6,
      layerFilter: (l) => l.getSource() === this.#quelle,
    });
    const gewaehlt = this.#auswahl.getFeatures().getArray().map((f) => String(f.getId())).filter((id) => ids.has(id));
    this.#ziel = ids.size > 0 ? nachfolger(this.#o.sortiere([...ids]), gewaehlt.at(-1) ?? null) : null;
    return true;
  }

  #stapele(f: Feature<OlGeometrie>): void {
    const id = String(f.getId());
    const alt = this.#stapelVon.get(id);
    if (alt !== undefined) {
      const rest = this.#stapel.get(alt)!;
      rest.delete(id);
      if (rest.size === 0) this.#stapel.delete(alt);
      // Die Beschriftung mit der Anzahl steht am ersten verbliebenen Objekt
      for (const erstes of [...rest].slice(0, 1)) this.#quelle.getFeatureById(erstes)?.changed();
    }
    const neu = getCenter(f.getGeometry()!.getExtent()).map((x) => x.toFixed(2)).join(" ");
    this.#stapelVon.set(id, neu);
    const stapel = this.#stapel.get(neu) ?? new Set<string>();
    this.#stapel.set(neu, stapel.add(id));
  }

  #nachAuswahl(): void {
    this.#baueWerkzeug();
    this.#o.beiAuswahl(this.#auswahl.getFeatures().getArray().map((f) => String(f.getId())));
  }

  /** Interaktionen frisch aufbauen: Fangen muss zuletzt kommen, Drehen kennt sonst den alten Mittelpunkt. */
  #baueWerkzeug(): void {
    for (const i of this.#aktiv) this.olMap.removeInteraction(i);
    this.#aktiv = [];
    this.#modify = null;
    // Kopie: Drehen meldet sich dauerhaft an der übergebenen Sammlung an
    const features = new Collection(this.#auswahl.getFeatures().getArray() as Feature<OlGeometrie>[]);
    features.forEach((f) => f.changed()); // Stützpunkte ein- oder ausblenden
    if (this.#gesperrt || features.getLength() === 0 || this.#werkzeug === "auswahl") return;

    const melde = () => this.#melde(features.getArray());
    if (this.#werkzeug === "verschieben") {
      const t = new Translate({ features, hitTolerance: 6 });
      t.on("translateend", melde);
      this.#aktiv.push(t);
    } else if (this.#werkzeug === "drehen") {
      const r = new RotateFeatureInteraction({ features, allowAnchorMovement: true });
      r.on("rotateend", melde);
      this.#aktiv.push(r);
    } else {
      this.#modify = new Modify({ features, pixelTolerance: 12, deleteCondition: (e) => altKeyOnly(e) && singleClick(e) });
      this.#modify.on("modifyend", melde);
      this.#aktiv.push(this.#modify);
    }
    if (this.#fangen && this.#werkzeug !== "drehen") {
      // Nicht an der Gebietsgrenze: Sie stammt aus OpenStreetMap, die Fachdaten bleiben davon frei
      this.#aktiv.push(new Snap({ source: this.#quelle }));
    }
    for (const i of this.#aktiv) this.olMap.addInteraction(i);
  }

  #melde(features: readonly Feature<OlGeometrie>[]): void {
    const geaendert: { id: string; geometry: Geometry }[] = [];
    for (const f of features) {
      const id = String(f.getId());
      const vorher = this.#geometrien.get(id)!;
      const geometry = ohneRundung(vorher, this.#format.writeGeometryObject(f.getGeometry()!) as Geometry);
      if (JSON.stringify(geometry) === JSON.stringify(vorher)) continue;
      this.#geometrien.set(id, geometry);
      this.#stapele(f);
      geaendert.push({ id, geometry });
    }
    if (geaendert.length > 0) this.#o.beiAenderung(geaendert);
  }

  #beschriftung(id: string, ausgewaehlt: boolean, aufloesung: number): string {
    const stapel = this.#stapel.get(this.#stapelVon.get(id)!)!;
    if (ausgewaehlt) return this.#o.titel(id);
    if (stapel.size > 1) return stapel.values().next().value === id ? `Stapel: ${stapel.size}` : "";
    return aufloesung <= BESCHRIFTUNG_AB ? this.#o.titel(id) : "";
  }

  #stil(f: Feature<OlGeometrie>, ausgewaehlt: boolean, aufloesung: number): Style[] {
    const zuKlein = this.#zuKlein(f);
    const farbe = ausgewaehlt ? FARBE.auswahl : zuKlein ? FARBE.pruefen : f.get("geaendert") ? FARBE.geaendert : FARBE.normal;
    const stroke = new Stroke({ color: farbe, width: ausgewaehlt ? 3 : 2, ...(zuKlein ? { lineDash: [4, 4] } : {}) });
    const stile = [
      new Style({
        stroke,
        fill: new Fill({ color: `${farbe}2e` }),
        image: new Circle({ radius: ausgewaehlt ? 8 : 6, fill: new Fill({ color: farbe }), stroke: new Stroke({ color: "#fff", width: 2 }) }),
        text: new Text({
          text: this.#beschriftung(String(f.getId()), ausgewaehlt, aufloesung),
          font: "600 13px Inter, sans-serif",
          fill: new Fill({ color: "#0f172a" }),
          stroke: new Stroke({ color: "#fff", width: 4 }),
          offsetY: ausgewaehlt || this.#o.klasse.geometrie === "Point" ? -18 : 0,
          overflow: true,
        }),
        zIndex: ausgewaehlt ? 1 : 0,
      }),
    ];
    if (ausgewaehlt && this.#werkzeug === "stuetzpunkte" && !this.#gesperrt) {
      stile.push(
        new Style({
          image: new Circle({ radius: 5, fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: farbe, width: 2 }) }),
          geometry: (x) => stuetzpunkte(x.getGeometry() as OlGeometrie),
          zIndex: 1,
        }),
      );
    }
    return stile;
  }

  /** Kleiner als die Schwelle der Klasse: Hinweis „Geometrie prüfen“ */
  #zuKlein(f: Feature<OlGeometrie>): boolean {
    const min = this.#o.klasse.pruefung.minFlaecheM2;
    if (min === undefined) return false;
    const g = f.getGeometry()!;
    const stand = g.getRevision();
    if (f.get("flaecheStand") !== stand || f.get("flaecheVon") !== g) {
      f.set("flaeche", this.flaecheM2(String(f.getId())), true);
      f.set("flaecheStand", stand, true);
      f.set("flaecheVon", g, true);
    }
    const flaeche = f.get("flaeche") as number | null;
    return flaeche !== null && flaeche < min;
  }

  istZuKlein(id: string): boolean {
    const f = this.#quelle.getFeatureById(id) as Feature<OlGeometrie> | null;
    return f !== null && this.#zuKlein(f);
  }
}

/** Nächste Kennung nach `id`, reihum; ohne `id` die erste */
export function nachfolger(ids: readonly string[], id: string | null): string | null {
  return ids[(id === null ? 0 : ids.indexOf(id) + 1) % ids.length] ?? null;
}

function stuetzpunkte(g: OlGeometrie): MultiPoint | undefined {
  if (g instanceof Polygon) return new MultiPoint(g.getCoordinates().flat());
  if (g instanceof MultiPolygon) return new MultiPoint(g.getCoordinates().flat(2));
  return undefined;
}

