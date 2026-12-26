// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Karte und Werkzeuge des Editors
//
// Angezeigt und bearbeitet wird in der Projektion der Kommune, gespeichert in
// EPSG:4326. Der Arbeitsstand liegt außerhalb; die Karte meldet nur Änderungen.
//
// Ohne Werkzeug ("auswahl") wird angesehen: Der erste Klick zoomt auf ein
// Objekt, der zweite meldet den Wunsch, es zu bearbeiten. Mit Werkzeug wählt
// ein Klick das nächste Objekt, der Ausschnitt bleibt. Ein Klick ins Leere
// führt zurück zum Ansehen.
import { Collection, Feature, Map as OlMap, Overlay, View } from "ol";
import { altKeyOnly, click, shiftKeyOnly, singleClick } from "ol/events/condition";
import type MapBrowserEvent from "ol/MapBrowserEvent";
import { createEmpty, extend, getCenter, getWidth, isEmpty, type Extent } from "ol/extent";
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
import { element } from "./dom";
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
  istGeaendert: (f: EditorFeature) => boolean;
  /** Kennungen in sinnvoller Reihenfolge, z. B. nach Grabnummer */
  sortiere: (ids: string[]) => string[];
  beiAenderung: (geaendert: { id: string; geometry: Geometry }[]) => void;
  beiAuswahl: (ids: string[]) => void;
  /** Zweiter Klick auf ein ausgewähltes Objekt */
  beiBearbeiten: (id: string) => void;
  /** Überschrift und Angaben am Mauszeiger */
  beschreibe: (id: string) => { titel: string; angaben: [name: string, wert: string][] };
}

/** Rot wie auf der bisherigen Karte; geändert und ausgewählt auch ohne Rot-Grün-Unterscheidung erkennbar */
const FARBE = {
  normal: { linie: "#dc2626", flaeche: "rgba(234, 88, 12, 0.2)", betont: "rgba(234, 88, 12, 0.4)" },
  geaendert: { linie: "#7c3aed", flaeche: "rgba(124, 58, 237, 0.2)", betont: "rgba(124, 58, 237, 0.4)" },
  auswahl: { linie: "#2563eb", flaeche: "rgba(59, 130, 246, 0.25)", betont: "rgba(59, 130, 246, 0.25)" },
};
const GRENZE = "#334155";
/** Heller Saum um das ausgewählte Objekt: Er trennt die Linie von dunklem Luftbild und Plan */
const SAUM = "rgba(255, 255, 255, 0.95)";
/** Finger treffen ungenauer als eine Maus. */
const FINGER = globalThis.matchMedia?.("(pointer: coarse)").matches ?? false;
const TOLERANZ = FINGER ? 14 : 6;
/** Zeit bis zu den Angaben am Mauszeiger */
const HINWEIS_NACH_MS = 300;
const ZOOM_MS = 300;
/** Ab dieser Auflösung (Meter je Pixel) stehen Bezeichnungen in der Karte. */
const BESCHRIFTUNG_AB = 0.15;
export const GRENZE_STIL = new Style({ stroke: new Stroke({ color: GRENZE, width: 2, lineDash: [8, 6] }) });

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
  /** Zuletzt vom Stapel geholt; danach geht es weiter, wenn nichts ausgewählt ist. */
  #geholt: string | null = null;
  /** Hier lag zuletzt ein Stapel; auch das letzte Objekt dort gehört noch dazu. */
  #stapelplatz = "";
  /** Objekt, das der laufende Klick auswählt */
  #ziel: string | null = null;
  /** Der laufende Klick soll auf das Objekt zoomen. */
  #zoome = false;
  /** So lange läuft der Zoom nach einem Klick (`performance.now()`). */
  #zoomBis = 0;
  /** Objekt unter dem Mauszeiger */
  #unterMaus: Feature<OlGeometrie> | null = null;
  #hinweisUhr = 0;
  readonly #hinweis = new Overlay({ element: element("div", { class: "ed-hover" }), positioning: "bottom-center", offset: [0, -12], stopEvent: false });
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
      hitTolerance: TOLERANZ,
      layers: (l) => l.getSource() === this.#quelle,
      style: (f, aufloesung) => this.#stil(f as Feature<OlGeometrie>, true, aufloesung),
    });
    this.#auswahl.on("select", () => {
      if (this.#zoome) {
        this.#passeEin(this.#ausgewaehlt(), ZOOM_MS);
        this.#zoomBis = performance.now() + ZOOM_MS;
      }
      this.#zoome = false;
      this.#nachAuswahl();
    });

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
      overlays: [this.#hinweis],
      // Ein Tippen mit dem Finger verrutscht leicht und soll trotzdem ein Klick sein
      moveTolerance: FINGER ? 8 : 1,
    });
    this.olMap.addInteraction(this.#auswahl);
    this.olMap.on("pointermove", (e) => {
      if (!e.dragging && (e.originalEvent as PointerEvent).pointerType !== "touch") this.#zeigeUnterMaus(e);
    });
    this.olMap.getViewport().addEventListener("pointerleave", () => this.#zeigeUnterMaus(null));
    this.olMap.getView().fit(transformExtent(o.ausdehnung, "EPSG:4326", o.projektion), { padding: [40, 40, 40, 40] });
  }

  lade(features: Iterable<EditorFeature>): void {
    this.#zeigeUnterMaus(null);
    this.#quelle.clear();
    this.#auswahl.getFeatures().clear();
    this.#geometrien.clear();
    this.#stapel.clear();
    this.#stapelVon.clear();
    this.#stapelplatz = "";
    const neu: Feature<OlGeometrie>[] = [];
    for (const f of features) {
      const feature = new Feature(this.#format.readGeometry(f.geometry));
      feature.setId(f.id);
      feature.set("geaendert", this.#o.istGeaendert(f));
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
    feature.set("geaendert", this.#o.istGeaendert(f));
  }

  waehle(ids: readonly string[], zoom = false): void {
    const auswahl = this.#auswahl.getFeatures();
    auswahl.clear();
    for (const id of ids) {
      const f = this.#quelle.getFeatureById(id);
      if (f) auswahl.push(f as Feature<OlGeometrie>);
    }
    this.#nachAuswahl();
    if (zoom) this.#passeEin(this.#ausgewaehlt(), 300);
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
    this.#zeigeUnterMaus(null);
    this.#baueWerkzeug();
  }
  setzeFangen(an: boolean): void {
    this.#fangen = an;
    this.#baueWerkzeug();
  }

  /** Zuletzt berührten Stützpunkt löschen; für Tastatur und Geräte ohne Alt-Taste. */
  loescheStuetzpunkt(): boolean {
    if (!this.#modify?.removePoint()) return false;
    this.#melde(this.#ausgewaehlt());
    return true;
  }

  /** Anzahl der Objekte am selben Platz, das Objekt eingeschlossen */
  imStapel(id: string): number {
    return this.#stapel.get(this.#stapelVon.get(id) ?? "")?.size ?? 1;
  }

  get hatStapel(): boolean {
    return this.#groessterStapel() !== undefined;
  }

  #groessterStapel(): Set<string> | undefined {
    let groesster: Set<string> | undefined;
    for (const s of this.#stapel.values()) if (s.size > (groesster?.size ?? 1)) groesster = s;
    return groesster ?? this.#stapel.get(this.#stapelplatz);
  }

  /**
   * Holt ein Objekt vom Stapel in die Mitte des Ausschnitts und wählt es zum
   * Verschieben aus: `id`, wenn es selbst im Stapel liegt, sonst das nächste
   * danach aus dem größten Stapel. So muss niemand zum Stapel zurück.
   */
  holeVomStapel(id: string | null): void {
    const letztes = id ?? this.#geholt;
    let naechstes = id !== null && this.imStapel(id) > 1 ? id : null;
    if (naechstes === null) {
      const stapel = this.#groessterStapel();
      if (!stapel) return;
      naechstes = nachfolger(this.#o.sortiere([...new Set([...stapel, ...(letztes === null ? [] : [letztes])])]), letztes)!;
    }
    const f = this.#quelle.getFeatureById(naechstes) as Feature<OlGeometrie>;
    const g = f.getGeometry()!;
    const [x, y] = getCenter(g.getExtent());
    const ziel = [...this.olMap.getView().getCenter()!];
    // Dort liegt schon eines: daneben, sonst entstünde ein neuer Stapel
    const breite = getWidth(g.getExtent()) || 1;
    while (this.#stapel.has(platz(ziel))) ziel[0] += breite;
    g.translate(ziel[0] - x, ziel[1] - y);
    this.#geholt = naechstes;
    this.#werkzeug = "verschieben";
    this.#melde([f]);
    this.waehle([naechstes]);
  }

  flaecheM2(id: string): number | null {
    const g = this.#quelle.getFeatureById(id)?.getGeometry();
    return g instanceof Polygon || g instanceof MultiPolygon ? getArea(g, { projection: this.#o.projektion }) : null;
  }

  #passeEin(features: readonly Feature<OlGeometrie>[], duration: number): void {
    const e = createEmpty();
    for (const f of features) extend(e, f.getGeometry()!.getExtent());
    // Ein Punkt hat keine Ausdehnung: So weit heran, dass die Umgebung erkennbar bleibt
    const minResolution = this.#o.klasse.geometrie === "Point" ? 0.15 : 0.03;
    if (!isEmpty(e) || features.length > 0) this.olMap.getView().fit(e, { padding: [60, 60, 60, 60], duration, minResolution });
  }

  #ausgewaehlt(): Feature<OlGeometrie>[] {
    return [...this.#auswahl.getFeatures().getArray()] as Feature<OlGeometrie>[];
  }

  #trefferBei(e: MapBrowserEvent): string[] {
    const ids = new Set<string>();
    this.olMap.forEachFeatureAtPixel(e.pixel, (f) => void ids.add(String(f.getId())), {
      hitTolerance: TOLERANZ,
      layerFilter: (l) => l.getSource() === this.#quelle,
    });
    return [...ids];
  }

  /**
   * Folge eines Klicks. Ergebnis `false`: Die Auswahl bleibt, wie sie ist.
   * Mit Werkzeug wählt bei Objekten übereinander jeder Klick das nächste.
   */
  #bestimmeZiel(e: MapBrowserEvent): boolean {
    const treffer = this.#trefferBei(e);
    const ansehen = this.#werkzeug === "auswahl" && !shiftKeyOnly(e);
    const ausgewaehlt = this.#ausgewaehlt().map((f) => String(f.getId()));
    const gewaehlt = ausgewaehlt.filter((id) => treffer.includes(id));
    // Bei einem Doppelklick läuft noch der Zoom, das Objekt liegt dann nicht mehr unter dem Zeiger
    const zweiter = gewaehlt.at(-1) ?? (performance.now() < this.#zoomBis ? ausgewaehlt.at(-1) : undefined);
    if (ansehen && zweiter !== undefined) {
      this.#o.beiBearbeiten(zweiter);
      return false;
    }
    this.#ziel = treffer.length > 0 ? nachfolger(this.#o.sortiere(treffer), gewaehlt.at(-1) ?? null) : null;
    this.#zoome = ansehen && this.#ziel !== null;
    return true;
  }

  /** Hebt beim Ansehen das Objekt unter dem Mauszeiger hervor und zeigt nach kurzer Zeit seine Angaben. */
  #zeigeUnterMaus(e: MapBrowserEvent | null): void {
    const id = e && this.#werkzeug === "auswahl" ? this.#o.sortiere(this.#trefferBei(e))[0] : undefined;
    const f = id === undefined ? null : (this.#quelle.getFeatureById(id) as Feature<OlGeometrie>);
    if (f === this.#unterMaus) return;
    const vorher = this.#unterMaus;
    this.#unterMaus = f;
    vorher?.changed();
    f?.changed();
    this.olMap.getViewport().style.cursor = f ? "pointer" : "";
    clearTimeout(this.#hinweisUhr);
    this.#hinweis.setPosition(undefined);
    if (!f || !e) return;
    this.#hinweisUhr = window.setTimeout(() => {
      const { titel, angaben } = this.#o.beschreibe(id!);
      const liste = element("dl");
      for (const [name, wert] of angaben) liste.append(element("dt", {}, name), element("dd", {}, wert));
      this.#hinweis.getElement()!.replaceChildren(element("strong", {}, titel), liste);
      this.#hinweis.setPosition(e.coordinate);
    }, HINWEIS_NACH_MS);
  }

  #stapele(f: Feature<OlGeometrie>): void {
    const id = String(f.getId());
    const alt = this.#stapelVon.get(id);
    if (alt !== undefined) {
      const rest = this.#stapel.get(alt)!;
      rest.delete(id);
      if (rest.size === 0) this.#stapel.delete(alt);
      else this.#stapelplatz = alt;
      // Die Beschriftung mit der Anzahl steht am ersten verbliebenen Objekt
      for (const erstes of [...rest].slice(0, 1)) this.#quelle.getFeatureById(erstes)?.changed();
    }
    const neu = platz(getCenter(f.getGeometry()!.getExtent()));
    this.#stapelVon.set(id, neu);
    const stapel = this.#stapel.get(neu) ?? new Set<string>();
    this.#stapel.set(neu, stapel.add(id));
  }

  #nachAuswahl(): void {
    const ids = this.#ausgewaehlt().map((f) => String(f.getId()));
    if (ids.length === 0) this.#werkzeug = "auswahl";
    this.#baueWerkzeug();
    this.#o.beiAuswahl(ids);
  }

  /** Interaktionen frisch aufbauen: Fangen muss zuletzt kommen, Drehen kennt sonst den alten Mittelpunkt. */
  #baueWerkzeug(): void {
    for (const i of this.#aktiv) this.olMap.removeInteraction(i);
    this.#aktiv = [];
    this.#modify = null;
    // Kopie: Drehen meldet sich dauerhaft an der übergebenen Sammlung an
    const features = new Collection(this.#ausgewaehlt());
    this.#quelle.changed(); // Stützpunkte und die Füllung der Nachbarn hängen am Werkzeug
    if (this.#gesperrt || features.getLength() === 0 || this.#werkzeug === "auswahl") return;

    const melde = () => this.#melde(features.getArray());
    if (this.#werkzeug === "verschieben") {
      const t = new Translate({ features, hitTolerance: TOLERANZ });
      t.on("translateend", melde);
      this.#aktiv.push(t);
    } else if (this.#werkzeug === "drehen") {
      const r = new RotateFeatureInteraction({ features, allowAnchorMovement: true });
      r.on("rotateend", melde);
      this.#aktiv.push(r);
    } else {
      this.#modify = new Modify({ features, pixelTolerance: TOLERANZ * 2, deleteCondition: (e) => altKeyOnly(e) && singleClick(e) });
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
    const betont = ausgewaehlt || f === this.#unterMaus;
    const { linie, flaeche, betont: kraeftig } = ausgewaehlt ? FARBE.auswahl : f.get("geaendert") ? FARBE.geaendert : FARBE.normal;
    const stroke = new Stroke({ color: linie, width: ausgewaehlt ? 4 : betont ? 3 : 2, ...(this.#zuKlein(f) ? { lineDash: ausgewaehlt ? [8, 8] : [4, 4] } : {}) });
    // Beim Bearbeiten ist nur das ausgewählte Objekt gefüllt, die Nachbarn bleiben als Umriss zum Anlegen
    const nurUmriss = !ausgewaehlt && this.#werkzeug !== "auswahl";
    const stile = [
      ...(ausgewaehlt ? [new Style({ stroke: new Stroke({ color: SAUM, width: 9 }), zIndex: 1 })] : []),
      new Style({
        stroke,
        fill: new Fill({ color: nurUmriss ? "transparent" : betont ? kraeftig : flaeche }),
        image: new Circle({ radius: betont ? 8 : 6, fill: new Fill({ color: linie }), stroke: new Stroke({ color: "#fff", width: 2 }) }),
        text: new Text({
          text: this.#beschriftung(String(f.getId()), ausgewaehlt, aufloesung),
          font: "600 13px Inter, sans-serif",
          fill: new Fill({ color: "#0f172a" }),
          stroke: new Stroke({ color: "#fff", width: 4 }),
          offsetY: ausgewaehlt || this.#o.klasse.geometrie === "Point" ? -18 : 0,
          overflow: true,
        }),
        zIndex: betont ? 1 : 0,
      }),
    ];
    if (ausgewaehlt && this.#werkzeug === "stuetzpunkte" && !this.#gesperrt) {
      stile.push(
        new Style({
          image: new Circle({ radius: FINGER ? 9 : 5, fill: new Fill({ color: "#fff" }), stroke: new Stroke({ color: linie, width: 2 }) }),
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

/** Schlüssel eines Mittelpunkts, auf den Zentimeter genau */
const platz = (mitte: number[]) => mitte.map((x) => x.toFixed(2)).join(" ");

/** Nächste Kennung nach `id`, reihum; ohne `id` die erste */
export function nachfolger(ids: readonly string[], id: string | null): string | null {
  return ids[(id === null ? 0 : ids.indexOf(id) + 1) % ids.length] ?? null;
}

function stuetzpunkte(g: OlGeometrie): MultiPoint | undefined {
  if (g instanceof Polygon) return new MultiPoint(g.getCoordinates().flat());
  if (g instanceof MultiPolygon) return new MultiPoint(g.getCoordinates().flat(2));
  return undefined;
}

