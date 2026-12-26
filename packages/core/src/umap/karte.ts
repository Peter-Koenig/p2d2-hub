// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Ebenen einer uMap anlegen, ersetzen und löschen.
//
// Zugang ist der geheime Bearbeitungslink, den uMap für Karten ohne Konto
// ausgibt. Er gilt nur für diese eine Karte. Eine Anmeldung bei OpenStreetMap
// gibt es hier nicht: Automatisch abgeschickte Anmeldeformulare sind dort
// untersagt (https://operations.osmfoundation.org/policies/api/).
//
// uMap hat keine zugesagte Schnittstelle. Benutzt werden dieselben Aufrufe wie
// von der Seite selbst, geprüft mit 3.8.1. Der Link darf in keine Meldung.
import { randomBytes } from "node:crypto";

const ZEITLIMIT_MS = 15_000;

/** Meldungen ohne Zugangsdaten, sie stehen in Datenbank und Server-Log. */
export class UmapFehler extends Error {
  constructor(
    meldung: string,
    /** HTTP-Status der uMap, 0 ohne Antwort */
    readonly status = 0,
  ) {
    super(meldung);
  }
}

export interface UmapEbene {
  name: string;
  beschreibung: string;
  /** FeatureCollection als Text */
  geojson: string;
}

export interface UmapZugang {
  /** Geheimer Bearbeitungslink der Karte */
  link: string;
  /** User-Agent; die Betreiber verlangen eine Kennung der Anwendung */
  kennung: string;
}

/** Ohne Link oder mit einem Platzhalter ist die uMap nicht eingerichtet. */
export const istUmapLink = (link: string | undefined): link is string => /^https?:\/\/[^/\s]+\/([a-z-]+\/)?map\/anonymous-edit\/[^\s/]+$/i.test(link ?? "");

/** Kennung der Karte, aus Bearbeitungslink oder öffentlicher Adresse gleich */
export function kartenkennung(adresse: string): string | undefined {
  const [, server, nummer] = /^(https?:\/\/[^/]+)\/.*?(?:anonymous-edit\/(?=\d)|_(?=\d+$))(\d+)/.exec(adresse) ?? [];
  return nummer && `${server}/${nummer}`;
}

export class UmapKarte {
  private constructor(
    private readonly basis: string,
    private readonly nummer: string,
    /** Öffentliche Adresse */
    readonly adresse: string,
    private readonly zugang: string,
    private readonly kennung: string,
    /** Ebenen, die es auf der Karte gibt; der Papierkorb zählt nicht */
    private readonly ebenen: Set<string>,
    /** Ohne Bearbeitungslink sichtbar; neue Karten sind zuerst ein Entwurf */
    readonly oeffentlich: boolean,
  ) {}

  /** Tauscht den Link gegen das Cookie der Karte. */
  static async oeffne({ link, kennung }: UmapZugang): Promise<UmapKarte> {
    if (!istUmapLink(link)) throw new UmapFehler("Der Bearbeitungslink der uMap ist unvollständig.");
    const { origin, protocol, hostname } = new URL(link);
    if (protocol !== "https:" && hostname !== "127.0.0.1") throw new UmapFehler("Der Bearbeitungslink der uMap muss mit https:// beginnen.");
    const r = await rufe(link, { redirect: "manual", headers: { "User-Agent": kennung } });
    if (r.status === 403 || r.status === 404) throw new UmapFehler("Die uMap kennt den Bearbeitungslink nicht.", r.status);
    const ziel = r.headers.get("location");
    if (r.status < 300 || r.status > 399 || !ziel) throw new UmapFehler(`Die uMap antwortet auf den Bearbeitungslink mit HTTP ${r.status}.`, r.status);
    const cookie = r.headers.getSetCookie().find((c) => c.startsWith("anonymous_owner"));
    if (!cookie) throw new UmapFehler("Die Karte gehört einem Konto. Nötig ist eine Karte, die ohne Anmeldung angelegt wurde.");
    const karte = new URL(ziel, origin);
    const nummer = /_(\d+)$/.exec(karte.pathname)?.[1];
    if (karte.origin !== origin || !nummer) throw new UmapFehler("Der Bearbeitungslink führt nicht zu einer Karte.");
    const zugang = cookie.split(";")[0];
    const angaben = await rufe(`${origin}/de/map/${nummer}/geojson/`, { headers: { Cookie: zugang, "User-Agent": kennung } });
    const { properties } = (angaben.ok ? await angaben.json().catch(() => ({})) : {}) as { properties?: { datalayers?: { id: string }[]; permissions?: { share_status?: number } } };
    if (!Array.isArray(properties?.datalayers)) throw new UmapFehler("Die uMap nennt die Ebenen der Karte nicht.", angaben.status);
    const ebenen = new Set(properties.datalayers.map((e) => e.id));
    return new UmapKarte(origin, nummer, origin + karte.pathname, zugang, kennung, ebenen, [1, 2].includes(properties.permissions?.share_status ?? 0));
  }

  hat = (ebene: string): boolean => this.ebenen.has(ebene);

  /** Legt die Ebene an oder ersetzt sie. Es gilt immer der Stand aus p2d2, auch nach Änderungen von Hand. */
  async speichere(ebene: string, inhalt: UmapEbene): Promise<void> {
    await this.#speichere(this.hat(ebene) ? "update" : "create", ebene, inhalt);
    this.ebenen.add(ebene);
  }

  /** uMap legt Gelöschtes nur in den Papierkorb und gibt es dort weiter heraus, deshalb wird die Ebene vorher leer. */
  async loesche(ebene: string): Promise<void> {
    if (!this.hat(ebene)) return;
    await this.#speichere("update", ebene, { name: "Entfernt", beschreibung: "", geojson: '{"type":"FeatureCollection","features":[]}' });
    await this.#sende(`delete/${ebene}`, new FormData());
    this.ebenen.delete(ebene);
  }

  async #speichere(art: "create" | "update", ebene: string, { name, beschreibung, geojson }: UmapEbene): Promise<void> {
    const felder = new FormData();
    felder.set("name", name);
    felder.set("display_on_load", "true");
    felder.set("rank", "0");
    felder.set("settings", JSON.stringify({ name, description: beschreibung, displayOnLoad: true, browsable: true, inCaption: true, labelKey: "name", remoteData: {} }));
    felder.set("geojson", new Blob([geojson], { type: "application/json" }), "ebene.geojson");
    await this.#sende(`${art}/${ebene}`, felder);
  }

  async #sende(pfad: string, felder: FormData): Promise<void> {
    const token = randomBytes(16).toString("hex");
    const r = await rufe(`${this.basis}/de/map/${this.nummer}/datalayer/${pfad}/`, {
      method: "POST",
      body: felder,
      redirect: "manual",
      headers: { Cookie: `${this.zugang}; csrftoken=${token}`, "X-CSRFToken": token, Referer: `${this.basis}/`, "User-Agent": this.kennung },
    });
    if (r.status !== 200) throw new UmapFehler(`Die uMap antwortet mit HTTP ${r.status}.`, r.status);
    // Abgelehnte Eingaben und fehlende Rechte kommen auch mit HTTP 200
    const antwort = (await r.json().catch(() => null)) as Record<string, unknown> | null;
    if (!antwort || antwort.error || antwort.errors || antwort.login_required) throw new UmapFehler("Die uMap hat die Ebene nicht angenommen.", 422);
  }
}

async function rufe(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(ZEITLIMIT_MS) });
  } catch (e) {
    // Die Ursache kann die Adresse enthalten
    throw new UmapFehler(e instanceof Error && e.name === "TimeoutError" ? "Die uMap antwortet nicht rechtzeitig." : "Die uMap ist nicht erreichbar.");
  }
}
