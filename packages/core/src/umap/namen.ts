// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Namen und Verweise der uMap-Ebenen
import { tab, type Kontext } from "../sitzungen/sitzung";

export interface EbenenAngaben {
  kommune: string;
  bezeichnung: string;
  /** Gliederungsebene, z. B. „Friedhof“ oder „Stadtteil“ */
  ebene: string | null;
  /** `admin_level` in OpenStreetMap; `null` bei Gebieten, die keine Verwaltungsgrenze sind */
  adminLevel: number | null;
  klasse: string;
  demodaten: boolean;
}

/** Ort ohne Kommune und Klasse, z. B. „Friedhof Deutz“ oder „Stadtteil Deutz (admin_level 10)“ */
export function ortsname({ bezeichnung, ebene, adminLevel }: Pick<EbenenAngaben, "bezeichnung" | "ebene" | "adminLevel">): string {
  // „Friedhof Nordfriedhof“ und Ähnliches vermeiden
  const doppelt = ebene !== null && bezeichnung.toLowerCase().includes(ebene.toLowerCase());
  return `${ebene && !doppelt ? `${ebene} ` : ""}${bezeichnung}${adminLevel === null ? "" : ` (admin_level ${adminLevel})`}`;
}

/** Name der Ebene, z. B. „Köln · Friedhof Deutz · Grabflure“ */
export const ebenenname = (a: EbenenAngaben): string => `${a.demodaten ? "Demodaten · " : ""}${a.kommune} · ${ortsname(a)} · ${a.klasse}`;

/** Gliederungsebene einer Einheit `e` der Klasse `c`: Spalten `gliederung` und `admin_level` */
export const gliederungSql = (k: Kontext) => ({
  spalten: "gb.bezeichnung AS gliederung, CASE WHEN gc.container_type = 'administrative' THEN gc.osm_admin_level END AS admin_level",
  verbunden: `LEFT JOIN ${tab(k, "p2d2_containers")} gc ON gc.id = e.quelle_container_id
    LEFT JOIN ${tab(k, "wf_ebenen")} gb ON gb.kommune_id = e.kommune_id AND gb.thema = c.thema AND gb.container_type = gc.container_type AND gb.level = gc.osm_admin_level`,
});

/** Verweis, der beim Öffnen nur diese Ebene zeigt */
export const ebenenverweis = (karte: string, ebene: string): string => `${karte}?datalayers=${ebene}`;
