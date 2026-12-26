// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Menüs nach der Anmeldung: Sichtbarkeit nach Rolle, Kontoseite, Rollen aus dem Portal-Token
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hasPermission } from "../config/roles";
import { anmeldeAdresse, kontoAdresse, menuesFuer } from "../../packages/core/src/menue";
import { abmeldeAufruf, cookieWert, rollenAusToken } from "../../supplement/masterportal/addons/p2d2Selector/js/konto.js";

const pfade = (...rollen: string[]) => menuesFuer(rollen).map((m) => [m.name, m.punkte.map((p) => p.pfad)]);
const alle = ["verwaltung", "osm", "qs1_reviewer", "qs2_reviewer", "export_admin"];

describe("menuesFuer", () => {
  it("zeigt nur die Menüs der eigenen Gruppen", () => {
    expect(pfade("verwaltung")).toEqual([["Verwaltung", ["/verwaltung", "/verwaltung/kategorien"]]]);
    expect(pfade("osm")).toEqual([["OSM", ["/osm", "/qs/2"]]]);
    expect(pfade("osm", "qs1_reviewer", "qs2_reviewer", "export_admin")).toEqual([["OSM", ["/osm", "/qs/1", "/qs/2", "/verwaltung/veroeffentlichung", "/export"]]]);
    expect(pfade("osm", "verwaltung").map(([name]) => name)).toEqual(["Verwaltung", "OSM"]);
  });

  it("zeigt Zusatzrechte nicht ohne Gruppe", () => {
    for (const rollen of [[], ["editor"], ["qs1_reviewer"], ["export_admin", "qs2_reviewer"]]) expect(menuesFuer(rollen)).toEqual([]);
  });

  it("lässt im Portal nur die Übersichten weg", () => {
    const punkte = (ort?: "portal") => menuesFuer(alle, ort).flatMap((m) => m.punkte.map((p) => p.pfad));
    expect(punkte("portal")).toEqual(punkte().filter((p) => p !== "/verwaltung" && p !== "/osm"));
    expect(menuesFuer(["osm"], "portal").map((m) => m.name)).toEqual(["OSM"]);
  });

  it("führt nur auf vorhandene Seiten", () => {
    const seiten = join(__dirname, "../pages");
    for (const { pfad } of menuesFuer(alle).flatMap((m) => m.punkte)) {
      expect([`${pfad}.astro`, `${pfad}/index.astro`].some((p) => existsSync(join(seiten, p))), pfad).toBe(true);
    }
  });

  it("zeigt Prüfung und Export nur, wenn die Seite sie auch erlaubt", () => {
    const recht: Record<string, string[]> = { "/qs/1": ["decideQs1"], "/qs/2": ["reportQs2Defect", "decideQs2Defect", "startQs2Period"], "/export": ["exportOsm"], "/verwaltung/veroeffentlichung": ["setOsmRelease"] };
    for (let n = 0; n < 2 ** alle.length; n++) {
      const rollen = alle.filter((_, i) => n & (1 << i));
      for (const { pfad } of menuesFuer(rollen).flatMap((m) => m.punkte)) {
        if (recht[pfad]) expect(recht[pfad].some((r) => hasPermission(rollen, r)), `${pfad} mit ${rollen}`).toBe(true);
      }
    }
  });
});

describe("Adressen", () => {
  it("leitet die Kontoseite aus Aussteller oder Endpunkt ab", () => {
    const konto = "https://idm.example.org/realms/cc-prd/account/";
    expect(kontoAdresse("https://idm.example.org/realms/cc-prd")).toBe(konto);
    expect(kontoAdresse("https://idm.example.org/realms/cc-prd/protocol/openid-connect/auth")).toBe(konto);
    for (const a of [undefined, null, "", "https://zitadel.example.org", "javascript:alert(1)//realms/x"]) expect(kontoAdresse(a)).toBeNull();
  });

  it("beendet beim Abmelden die gemeinsame Sitzung und führt ins Portal zurück", () => {
    const login = { oidcAuthorizationEndpoint: "https://idm.example.org/realms/cc-prd/protocol/openid-connect/auth", oidcClientId: "portal", oidcRedirectUri: "https://f.example.org/masterportal/" };
    const felder = { client_id: "portal", post_logout_redirect_uri: "https://f.example.org/masterportal/" };
    const adresse = "https://idm.example.org/realms/cc-prd/protocol/openid-connect/logout";
    expect(abmeldeAufruf(login, "a.b.c")).toEqual({ adresse, felder: { ...felder, id_token_hint: "a.b.c" } });
    expect(abmeldeAufruf(login, undefined)).toEqual({ adresse, felder });
    for (const l of [undefined, {}, { ...login, oidcClientId: "" }, { ...login, oidcRedirectUri: undefined }, { ...login, oidcAuthorizationEndpoint: "https://zitadel.example.org/oauth/v2/authorize" }]) expect(abmeldeAufruf(l, "a.b.c")).toBeNull();
  });

  it("liest das ID-Token aus den Cookies des Portals", () => {
    expect(cookieWert("token=x; id_token=a.b=c; name=y", "id_token")).toBe("a.b=c");
    for (const c of ["", "token=x", "id_token=", "alt_id_token=x"]) expect(cookieWert(c, "id_token")).toBeUndefined();
  });

  it("führt über die Anmeldung zur Seite", () => {
    expect(anmeldeAdresse("/qs/1")).toBe("/api/auth/login?returnTo=%2Fqs%2F1");
  });
});

describe("rollenAusToken", () => {
  const token = (inhalt: unknown) => `kopf.${Buffer.from(JSON.stringify(inhalt)).toString("base64url")}.signatur`;

  it("liest nur die Rollen des Clients, auch mit Umlauten im Token", () => {
    const t = token({ name: "Jörg Müßig 👋", resource_access: { p2d2: { roles: ["osm", 7, "verwaltung"] }, account: { roles: ["view-profile"] } } });
    expect(rollenAusToken(t, "p2d2")).toEqual(["osm", "verwaltung"]);
    expect(rollenAusToken(t, "anderer")).toEqual([]);
  });

  it("liefert ohne lesbares Token keine Rollen", () => {
    for (const t of [undefined, "", "a.b", "a.%%%.c", token(null), token({ resource_access: { p2d2: { roles: "osm" } } })]) expect(rollenAusToken(t, "p2d2")).toEqual([]);
  });
});
