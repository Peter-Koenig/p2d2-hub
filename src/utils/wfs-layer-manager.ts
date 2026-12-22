// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: WFS-Layer-Manager: dynamische Layer aus GeoServer für Hauptkarte
//
// Zeigt zur Auswahl aus Kommune und Kategorie die oberste Gliederung aus dem
// Layer `gebiete`, z. B. die Friedhöfe (Logik in @p2d2/core/navigation). Tiefere
// Teilgebiete wählt man im Editor. Themen ohne Einträge dort zeigen wie bisher
// die Container aus `geo-containers`. Gelesen wird anonym.

import { Map as OLMap } from "ol";
import type Feature from "ol/Feature";
import type { FeatureLike } from "ol/Feature";
import { distance, type Coordinate } from "ol/coordinate";
import Geometry from "ol/geom/Geometry";
import type { Pixel } from "ol/pixel";
import { getArea } from "ol/extent";
import VectorLayer from "ol/layer/Vector";
import VectorSource from "ol/source/Vector";
import { Style } from "ol/style";
import GeoJSON from "ol/format/GeoJSON";
import { getOsmAdminLevel } from "@p2d2/core";
import {
  EINSTIEG_FELDER,
  ebeneCql,
  ebenenHinweis,
  einstiegCql,
  gebietAmZeiger,
  kartenText,
  layerFehlt,
  parseGebiet,
  rolle,
} from "@p2d2/core/navigation";
import type { Gebiet, Stufe } from "@p2d2/core/navigation";
import { wfsAuthClient } from "./wfs-auth";
import { dispatchCrossWindowEvent } from "./cross-window-events";
import { P2D2EventType } from "./events";
import { mapState } from "./map-state";
import { FLAECHE, gebietStil } from "./gebiet-stil";
import type { KommuneData } from "./kommune-utils";

/** Was die Karte zeigt; Grundlage für die Leiste darüber und für Klicks. */
export interface Kartenansicht {
  status: "leer" | "laden" | "bereit" | "fehler";
  /** null ohne Auswahl und bei Themen ohne Gebiete. */
  stufe: Stufe | null;
  hinweis: string;
}

type FeatureCollection = { features: { properties: unknown }[] };

/** WFS-Layer der Sicht v_gebiete im Workspace der Stage. */
const GEBIETE_LAYER = "gebiete";
/** Feature-Eigenschaft mit dem geprüften Gebiet. */
const GEBIET = "gebiet";
const LEER: Kartenansicht = { status: "leer", stufe: null, hinweis: "" };
/** Rand um das angezeigte Gebiet: oben die Leiste (schmal tiefer, siehe feature-popup.css), unten Schaltflächen. */
const rand = (breite: number) => [breite < 640 ? 124 : 64, 24, 84, 24];

/** Gebiet eines Features; null bei Features aus geo-containers. */
export function gebietVon(feature: FeatureLike): Gebiet | null {
  return feature.get(GEBIET) ?? null;
}

export class WFSLayerManager {
  private readonly map: OLMap;
  private readonly source = new VectorSource();
  private readonly format = new GeoJSON({ dataProjection: "EPSG:4326" });
  private readonly beobachter = new Set<(ansicht: Kartenansicht) => void>();
  private ansicht: Kartenansicht = LEER;
  /** Zuletzt gezeigte Daten in EPSG:4326, für den Wechsel der Kartenprojektion. */
  private daten: FeatureCollection | null = null;
  private projektion: string;
  private signatur = "";
  private abfrage: AbortController | null = null;

  constructor(map: OLMap) {
    this.map = map;
    this.projektion = this.kartenprojektion();
    map.addLayer(
      new VectorLayer({
        source: this.source,
        style: new Style(FLAECHE),
        // Ist kein Platz für alle Texte, bleiben die Gebiete mit den meisten Objekten beschriftet.
        declutter: true,
        renderOrder: (a, b) => (gebietVon(b)?.anzahl ?? 0) - (gebietVon(a)?.anzahl ?? 0),
      }),
    );
    map.on("change:view", () => {
      if (this.kartenprojektion() !== this.projektion) {
        this.zeichne();
      }
    });
    mapState.subscribe((state) =>
      this.uebernehmeAuswahl(state.selectedKommune, state.selectedCategory),
    );
  }

  /** Meldet jede Änderung der Ansicht, sofort auch die aktuelle. */
  beobachte(melde: (ansicht: Kartenansicht) => void): void {
    this.beobachter.add(melde);
    melde(this.ansicht);
  }

  getAnsicht(): Kartenansicht {
    return this.ansicht;
  }

  /** Feature des Gebiets am Zeiger; null ohne Gebiete oder Treffer. */
  gebietBei(coordinate: Coordinate, pixel: Pixel): FeatureLike | null {
    const { stufe } = this.ansicht;
    if (!stufe) return null;
    const flaechen = this.source.getFeaturesAtCoordinate(coordinate);
    const abstand = (f: FeatureLike) => {
      const g = f.getGeometry();
      return g instanceof Geometry ? distance(g.getClosestPoint(coordinate), coordinate) : Infinity;
    };
    const beschriftet = this.map
      .getFeaturesAtPixel(pixel, { hitTolerance: 4 })
      .sort((a, b) => abstand(a) - abstand(b));
    const id = gebietAmZeiger(
      stufe,
      flaechen.flatMap((f) => {
        const gebietId = gebietVon(f)?.gebietId;
        const extent = f.getGeometry()?.getExtent();
        return gebietId && extent ? [{ gebietId, groesse: getArea(extent) }] : [];
      }),
      beschriftet.flatMap((f) => gebietVon(f)?.gebietId ?? []),
    );
    return [...flaechen, ...beschriftet].find((f) => gebietVon(f)?.gebietId === id) ?? null;
  }

  private uebernehmeAuswahl(kommune: KommuneData | null, thema: string | null): void {
    if (!kommune || !thema) {
      if (this.signatur !== "") {
        this.signatur = "";
        this.abfrage?.abort();
        this.daten = null;
        this.zeichne();
        this.melde(LEER);
      }
      return;
    }
    const signatur = `${kommune.slug}|${thema}`;
    if (signatur !== this.signatur) {
      this.signatur = signatur;
      void this.ladeAuswahl(kommune, thema);
    }
  }

  private async ladeAuswahl(kommune: KommuneData, thema: string): Promise<void> {
    const signal = this.neueAbfrage();
    const ereignis = () => ({
      layerName: `${kommune.wpName}-${thema}`,
      kommuneSlug: kommune.slug,
      categorySlug: thema,
      timestamp: Date.now(),
    });

    this.daten = null;
    this.zeichne();
    this.melde({ status: "laden", stufe: null, hinweis: "Gebiete werden geladen …" });
    dispatchCrossWindowEvent(P2D2EventType.WFS_LOAD_START, ereignis());
    try {
      const einstieg = await this.ladeEinstieg(thema, kommune.wpName, signal);
      if (einstieg) {
        await this.zeigeEbene({ gebiet: einstieg, klasse: null }, signal);
      } else {
        await this.zeigeContainer(kommune, thema, signal);
      }
      dispatchCrossWindowEvent(P2D2EventType.WFS_LOAD_COMPLETE, {
        ...ereignis(),
        featureCount: this.source.getFeatures().length,
        success: true,
      });
    } catch (error) {
      // Abbruch: Eine neuere Auswahl ist schon unterwegs.
      if (signal.aborted) return;
      console.error("[WFS] Auswahl nicht ladbar:", error);
      this.signatur = "";
      this.melde({ status: "fehler", stufe: null, hinweis: "Laden fehlgeschlagen. Bitte erneut auswählen." });
      dispatchCrossWindowEvent(P2D2EventType.WFS_LOAD_ERROR, {
        ...ereignis(),
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Kommune des Themas aus dem Layer `gebiete`; null, wenn es dort keine Gebiete hat. */
  private async ladeEinstieg(
    thema: string,
    wpName: string,
    signal: AbortSignal,
  ): Promise<Gebiet | null> {
    const response = await this.frage(
      GEBIETE_LAYER,
      { CQL_FILTER: einstiegCql(thema, wpName), propertyName: EINSTIEG_FELDER },
      signal,
    );
    if (layerFehlt(response.status)) return null;
    const { features } = await this.lies(response, signal);
    return features.length > 0 ? parseGebiet(features[0].properties) : null;
  }

  private async zeigeEbene(stufe: Stufe, signal: AbortSignal): Promise<void> {
    const { gebiet } = stufe;
    const daten = await this.lies(
      await this.frage(
        GEBIETE_LAYER,
        { CQL_FILTER: ebeneCql(gebiet.thema, gebiet.gebietId) },
        signal,
      ),
      signal,
    );
    const kinder = daten.features
      .map((f) => parseGebiet(f.properties))
      .filter((g) => g.gebietId !== gebiet.gebietId);

    this.daten = daten;
    this.zeichne(stufe);
    this.zoomeAuf(gebiet);
    this.melde({ status: "bereit", stufe, hinweis: ebenenHinweis(stufe, kinder) });
  }

  /** Bisherige Anzeige: Container einer festen Ebene. */
  private async zeigeContainer(
    kommune: KommuneData,
    thema: string,
    signal: AbortSignal,
  ): Promise<void> {
    const containerType = this.getContainerType(thema);
    const level = getOsmAdminLevel(kommune.osmAdminLevels, containerType);
    const wpName = kommune.wpName.replace(/'/g, "''");

    this.daten = await this.lies(
      await this.frage(
        "geo-containers",
        {
          CQL_FILTER: `wp_name='${wpName}' AND container_type='${containerType}' AND osm_admin_level=${level}`,
        },
        signal,
      ),
      signal,
    );
    this.zeichne();
    this.melde({
      status: "bereit",
      stufe: null,
      hinweis: this.daten.features.length > 0 ? "" : "Für diese Auswahl gibt es noch keine Gebiete.",
    });
  }

  private frage(
    typeName: string,
    params: Record<string, string>,
    signal: AbortSignal,
  ): Promise<Response> {
    return fetch(wfsAuthClient.resolveReadURL(wfsAuthClient.buildWFSURL(typeName, params)), {
      signal,
    });
  }

  private async lies(response: Response, signal: AbortSignal): Promise<FeatureCollection> {
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    signal.throwIfAborted();
    if (!Array.isArray(json?.features)) throw new Error("Antwort ist keine FeatureCollection");
    return json;
  }

  private neueAbfrage(): AbortSignal {
    this.abfrage?.abort();
    this.abfrage = new AbortController();
    return this.abfrage.signal;
  }

  private kartenprojektion(): string {
    return this.map.getView().getProjection().getCode();
  }

  /** Zeichnet `daten` in der aktuellen Kartenprojektion. */
  private zeichne(stufe: Stufe | null = this.ansicht.stufe): void {
    this.projektion = this.kartenprojektion();
    this.source.clear();
    if (!this.daten) return;
    const features = this.format.readFeatures(this.daten, {
      featureProjection: this.projektion,
    }) as Feature[];
    if (stufe) {
      for (const feature of features) {
        const gebiet = parseGebiet(feature.getProperties());
        feature.set(GEBIET, gebiet, true);
        feature.setStyle(gebietStil(rolle(stufe, gebiet), kartenText(stufe, gebiet)));
      }
    }
    this.source.addFeatures(features);
  }

  /** Zoomt auf ein gezeigtes Gebiet. */
  zoomeAuf(gebiet: Gebiet): void {
    const extent = this.source
      .getFeatures()
      .find((f) => gebietVon(f)?.gebietId === gebiet.gebietId)
      ?.getGeometry()
      ?.getExtent();
    if (extent) {
      const view = this.map.getView();
      // Die Animation der Kommunenwahl liefe sonst daneben weiter.
      view.cancelAnimations();
      view.fit(extent, {
        padding: rand(this.map.getSize()?.[0] ?? 0),
        duration: 300,
        maxZoom: 18,
      });
    }
  }

  private melde(ansicht: Kartenansicht): void {
    this.ansicht = ansicht;
    this.beobachter.forEach((melde) => melde(ansicht));
  }

  /** Containertyp einer Kategorie aus den eingebetteten Daten (index.astro). */
  private getContainerType(thema: string): string {
    const daten = document.getElementById("category-data")?.dataset.categoryMap;
    const containerType = daten ? JSON.parse(daten)[thema]?.containerType : undefined;
    if (!containerType) {
      throw new Error(`Kategorie '${thema}' hat keinen containerType (src/content/kategorien)`);
    }
    return containerType;
  }
}

export default WFSLayerManager;
