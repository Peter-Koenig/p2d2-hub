// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
//
// Ende-zu-Ende-Test des Editors im Browser gegen eine Stage mit Demodaten:
//   node scripts/e2e/editor.mjs
//
// Der Test schließt zwei Arbeitseinheiten mit einer Version ab. Danach
// scripts/e2e/aufraeumen.sql mit der Eigentümerrolle ausführen, sonst
// schlägt der nächste Lauf fehl.
//
// Umgebung: P2D2_TEST_URL (Dev-Server mit P2D2_STAGE), P2D2_TEST_USER und
// P2D2_TEST_PASSWORD (Konto mit Rolle verwaltung in der Kommune der Einheiten),
// PLAYWRIGHT_CORE (Pfad zum Paket playwright-core), CHROMIUM (Programmdatei),
// E2E_BILDER (Ordner für Bildschirmfotos, optional).
// Der Dev-Server stellt dafür window.p2d2Editor bereit.
import { pathToFileURL } from "node:url";
const { P2D2_TEST_URL: BASIS = "http://localhost:4321", P2D2_TEST_USER, P2D2_TEST_PASSWORD, PLAYWRIGHT_CORE = "playwright-core", CHROMIUM = "/usr/bin/chromium", E2E_BILDER } = process.env;
if (!P2D2_TEST_USER || !P2D2_TEST_PASSWORD) throw new Error("P2D2_TEST_USER und P2D2_TEST_PASSWORD fehlen");
const { chromium } = await import(PLAYWRIGHT_CORE.startsWith("/") ? pathToFileURL(`${PLAYWRIGHT_CORE}/index.mjs`).href : PLAYWRIGHT_CORE);

/** Einheiten mit Demodaten; siehe auch aufraeumen.sql */
const GRAEBER = "/editor/friedhoefe/grab/319";
const RAEDER = "/editor/fahrradstaender/fahrradstaender/709";
const GRABFLURE = "/editor/friedhoefe/grabflur/4";
const foto = (p, name) => E2E_BILDER && p.screenshot({ path: `${E2E_BILDER}/${name}.png` });

let ok = 0, fehler = 0;
const pruefe = (name, wahr, info = "") => { wahr ? ok++ : fehler++; console.log(wahr ? "ok    " : "FEHLER", name, wahr ? "" : info); };
const b = await chromium.launch({ executablePath: CHROMIUM, args: ["--no-sandbox"] });

async function seite(ctx, pfad) {
  const p = await ctx.newPage();
  p.rufe = [];
  p.on("pageerror", (e) => !/WebSocket/.test(e.message) && pruefe("Seitenfehler", false, e.message));
  p.on("response", (r) => r.url().includes("/api/editor") && p.rufe.push(`${r.request().method()} ${r.url().split("/sessions")[1] || "/"} ${r.status()}`));
  await p.goto(BASIS + pfad, { waitUntil: "load" });
  await p.waitForSelector("#ed-start[open]");
  const erklaerung = p.locator("#ed-start [name=erklaerung]");
  if (await erklaerung.count()) await erklaerung.check();
  return p;
}
const starte = async (p) => { await p.click("#ed-start-knopf"); await p.waitForSelector("#ed-arbeitsbereich[data-offen]", { timeout: 30000 }); await p.waitForTimeout(400); };
/** Ausgewähltes (sonst erstes) Feature als Bildschirmkoordinate */
const pixel = (p) => p.evaluate(() => {
  const m = window.p2d2Editor.karte.olMap, wahl = m.getInteractions().getArray().find((i) => typeof i.getFeatures === "function").getFeatures().item(0);
  const q = wahl ?? m.getLayers().getArray().at(-1).getSource().getFeatures()[0];
  const g = q.getGeometry(), punkt = g.getType() === "Point";
  const k = punkt ? g.getCoordinates() : g.getInteriorPoints().getCoordinates()[0].slice(0, 2);
  m.getView().setCenter(k); m.renderSync();
  const r = m.getTargetElement().getBoundingClientRect(), px = (c) => { const [x, y] = m.getPixelFromCoordinate(c); return [r.x + x, r.y + y]; };
  const [x, y] = px(k), ring = punkt ? null : g.getCoordinates()[0][0];
  return { id: q.getId(), titel: document.getElementById("ed-auswahl").textContent, x, y, k, ecke: ring && px(ring[0]), kante: ring && px([(ring[0][0] + ring[1][0]) / 2, (ring[0][1] + ring[1][1]) / 2]), punkte: ring?.length };
});
const ziehe = async (p, x, y, dx, dy) => { await p.mouse.move(x, y); await p.mouse.down(); await p.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 }); await p.mouse.move(x + dx, y + dy, { steps: 4 }); await p.mouse.up(); await p.waitForTimeout(150); };
const text = (p, id) => p.textContent("#" + id);

async function gruppe(name, fn) { try { await fn(); } catch (e) { pruefe(name, false, e.message.split("\n").slice(0, 3).join(" ")); } }

// ------------------------------------------------------ offener Modus, Gräber
const offen = gruppe("offener Modus", async () => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  let p = await seite(ctx, GRAEBER);
  await p.uncheck("#ed-start [name=erklaerung]"); await p.click("#ed-start-knopf"); await p.waitForTimeout(500);
  pruefe("Ohne Beitragserklärung beginnt keine Sitzung", p.rufe.length === 0 && await p.locator("#ed-start[open]").count() === 1, p.rufe.join(" "));
  await p.check("#ed-start [name=erklaerung]");
  await starte(p);
  let f = await pixel(p);
  await p.mouse.click(f.x, f.y); await p.waitForTimeout(350);
  const erstes = await text(p, "ed-auswahl");
  await p.mouse.click(f.x, f.y); await p.waitForTimeout(350);
  const zweites = await text(p, "ed-auswahl");
  await p.keyboard.press("n"); await p.waitForTimeout(150);
  const drittes = await text(p, "ed-auswahl");
  pruefe("Klicks und N blättern im Stapel nach Grabnummer", [erstes, zweites, drittes].join("|") === "Grab 1-10|Grab 11/12|Grab 13/14", [erstes, zweites, drittes].join("|"));
  pruefe("Stapelhöhe wird genannt", /mit 6 weiteren im Stapel/.test(await text(p, "ed-flaeche")), await text(p, "ed-flaeche"));
  await p.click("#ed-objekte summary"); await p.fill("#ed-suche", "17/18"); await p.click("#ed-liste button"); await p.waitForTimeout(200);
  pruefe("Auswahl über die Liste", (await text(p, "ed-auswahl")) === "Grab 17/18/19", await text(p, "ed-auswahl"));
  await p.click("#ed-objekte summary"); await p.locator("#ed-auswahl").click();
  pruefe("Verwaltungsfeld ist nur lesbar", (await p.locator("#ed-formular [name=grabnummer]").count()) === 1 && (await p.locator("#ed-formular [name=grabart]").count()) === 0);
  await p.selectOption("#ed-ueber", "friedhofsplan-koeln");
  pruefe("Überlagerung mit Deckkraft", await p.evaluate(() => p2d2Editor.karte.olMap.getLayers().getArray().filter((l) => l.getVisible() && l.getOpacity() === 0.5).length === 1));
  await p.uncheck("#ed-fangen"); await p.keyboard.press("m");
  f = await pixel(p); await ziehe(p, f.x, f.y, 90, 40);
  let g = await pixel(p);
  pruefe("Verschieben legt das Grab aus dem Stapel", (await text(p, "ed-zaehler")).startsWith("1 von 7") && Math.hypot(g.k[0] - f.k[0], g.k[1] - f.k[1]) > 1 && !/Stapel/.test(await text(p, "ed-flaeche")), JSON.stringify([f.k, g.k]));
  await p.keyboard.press("Control+z"); await p.waitForTimeout(200); g = await pixel(p);
  pruefe("Rückgängig stellt die Lage her", Math.hypot(g.k[0] - f.k[0], g.k[1] - f.k[1]) < 0.001 && await p.locator("#ed-zurueck").isDisabled(), JSON.stringify([f.k, g.k]));
  await p.keyboard.press("Control+y"); await p.waitForTimeout(200);

  // Stützpunkt einfügen, wieder löschen
  await p.keyboard.press("e"); f = await pixel(p); await p.waitForTimeout(250);
  await ziehe(p, f.kante[0], f.kante[1], 12, 12); g = await pixel(p);
  pruefe("Stützpunkt eingefügt", g.punkte === f.punkte + 1, `${f.punkte} → ${g.punkte}`);
  await p.click("#ed-punkt-loeschen"); await p.waitForTimeout(200); g = await pixel(p);
  pruefe("Stützpunkt gelöscht", g.punkte === f.punkte, `${g.punkte}`);

  // Drehen
  await p.keyboard.press("r"); await p.waitForTimeout(200); f = await pixel(p);
  await ziehe(p, f.ecke[0], f.ecke[1], 20, 30); g = await pixel(p);
  pruefe("Drehen um die Mitte", Math.hypot(g.k[0] - f.k[0], g.k[1] - f.k[1]) < 0.05 && Math.hypot(g.ecke[0] - f.ecke[0], g.ecke[1] - f.ecke[1]) > 10, JSON.stringify([f, g]));
  await p.fill("#ed-formular [name=nachname]", "Test Müller"); await p.press("#ed-formular [name=nachname]", "Tab");
  await p.fill("#ed-formular [name=geburtsdatum]", "1500-01-01"); await p.press("#ed-formular [name=geburtsdatum]", "Tab");
  await p.click("#ed-sichern"); await p.waitForTimeout(1500);
  pruefe("Unzulässiges Datum wird abgelehnt und erklärt", /Geburtsdatum/.test(await text(p, "ed-formular")) && /nicht gesichert/.test(await text(p, "ed-status")), await text(p, "ed-status"));
  await p.fill("#ed-formular [name=geburtsdatum]", "1931-05-04"); await p.press("#ed-formular [name=geburtsdatum]", "Tab");
  await p.click("#ed-sichern"); await p.waitForTimeout(1500);
  pruefe("Nach der Korrektur gesichert", (await text(p, "ed-status")) === "Alles gesichert", await text(p, "ed-status"));

  // Absturz: letzte Änderung erreicht den Server nicht
  await p.keyboard.press("n"); await p.waitForTimeout(200);
  await p.route("**/entwurf", (r) => r.abort());
  await p.fill("#ed-formular [name=vorname]", "Lokal"); await p.press("#ed-formular [name=vorname]", "Tab"); await p.waitForTimeout(300);
  await Promise.race([p.goto("chrome://crash").catch(() => {}), p.waitForEvent("crash")]); // ohne pagehide
  await p.close().catch(() => {});
  p = await seite(ctx, GRAEBER);
  await p.click("#ed-start-knopf"); await p.waitForSelector("#ed-wieder[open]", { timeout: 30000 });
  pruefe("Wiederherstellung nennt 1 Objekt", (await text(p, "ed-wieder-anzahl")) === "1", await text(p, "ed-wieder-anzahl"));
  await p.click("#ed-wieder [value=uebernehmen]"); await p.waitForSelector("#ed-arbeitsbereich[data-offen]");
  pruefe("Änderung ist wieder da und offen", /1 noch nicht gesichert/.test(await text(p, "ed-status")) && /^2 von 7/.test(await text(p, "ed-zaehler")), `${await text(p, "ed-status")} ${await text(p, "ed-zaehler")}`);

  // zweiter Tab und fremder Browser
  const zwei = await seite(ctx, GRAEBER); await zwei.click("#ed-start-knopf"); await zwei.waitForTimeout(2500);
  pruefe("Zweiter Tab wird abgewiesen", /anderen Tab/.test(await text(zwei, "ed-start-meldung")), await text(zwei, "ed-start-meldung")); await zwei.close();
  const fremd = await b.newContext(); const fr = await seite(fremd, GRAEBER); await fr.click("#ed-start-knopf"); await fr.waitForTimeout(2500);
  pruefe("Fremder Browser sieht die Sperre mit Uhrzeit", /wird gerade bearbeitet.*Uhr/.test(await text(fr, "ed-start-meldung")), await text(fr, "ed-start-meldung")); await fremd.close();

  await foto(p, "grab");
  await p.click("#ed-abschliessen"); await p.waitForSelector("#ed-fertig[open]"); await p.waitForTimeout(200); await foto(p, "fertig");
  pruefe("Offener Modus ohne Prüfliste", await p.locator("#ed-pruefliste").isHidden());
  await p.click("#ed-fertig [value=freigeben]"); await p.waitForSelector("#ed-ende[open]", { timeout: 30000 });
  pruefe("Abschluss ergibt Version 1", /Version 1 .*Prüfung/.test(await text(p, "ed-ende-text")), await text(p, "ed-ende-text"));
  await ctx.close();
});

// ------------------------------------- geschützter Modus, Punkte (Fahrradständer)
const geschuetzt = gruppe("geschützter Modus", async () => {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  const l = await ctx.newPage();
  await l.goto(`${BASIS}/api/auth/login?returnTo=${RAEDER}`); await l.fill("#username", P2D2_TEST_USER); await l.fill("#password", P2D2_TEST_PASSWORD); await l.locator("#kc-login, [type=submit]").first().click();
  await l.waitForURL((u) => u.href.startsWith(BASIS), { timeout: 25000 });
  const pfad = new URL(l.url()).pathname; await l.close();
  const p = await seite(ctx, pfad);
  pruefe("Verwaltung ist vorausgewählt", await p.locator("[name=modus][value=geschuetzt]").isChecked());
  await starte(p);
  let f = await pixel(p); await p.waitForTimeout(300); await p.mouse.click(f.x, f.y); await p.waitForTimeout(400);
  pruefe("Punkte: kein Drehen, keine Stützpunkte", (await p.locator("[data-werkzeug=drehen], [data-werkzeug=stuetzpunkte]").count()) === 0);
  await p.keyboard.press("m"); await p.uncheck("#ed-fangen"); await ziehe(p, f.x, f.y, 30, 0);
  await p.selectOption("#ed-hintergrund", "osm"); f = await pixel(p); await p.waitForTimeout(200); await ziehe(p, f.x, f.y, 0, 25);
  pruefe("Zeichnen über OSM setzt die Kennzeichnung", await p.locator("[name=osmAbgeleitet]").isChecked());
  await foto(p, "rad");
  await p.click("#ed-abschliessen"); await p.waitForSelector("#ed-fertig[open]");
  await p.click("#ed-fertig [value=freigeben]"); await p.waitForTimeout(2500);
  pruefe("Fehlende Prüfliste wird abgelehnt, Dialog bleibt", /Prüfliste/.test(await text(p, "ed-fertig-meldung")) && await p.locator("#ed-fertig").isVisible(), await text(p, "ed-fertig-meldung"));
  for (const h of await p.locator("[name=pruefpunkt]").all()) await h.check();
  await p.click("#ed-fertig [value=freigeben]"); await p.waitForSelector("#ed-ende[open]", { timeout: 30000 });
  pruefe("Zweiter Versuch gelingt", /Version 1 /.test(await text(p, "ed-ende-text")), await text(p, "ed-ende-text"));
  await p.close();

  // Grabflur: Stützpunkte im geschützten Modus, danach Abbruch ohne Version
  const g = await seite(ctx, GRABFLURE);
  await starte(g);
  await g.click("#ed-objekte summary"); await g.locator("#ed-liste button").first().click(); await g.waitForTimeout(500);
  pruefe("Grabflur: Verwaltungsfeld ist bearbeitbar", (await g.locator("#ed-formular [name=fh_name]").count()) === 1);
  await g.keyboard.press("e"); const vorher = await pixel(g); await g.waitForTimeout(250);
  await g.uncheck("#ed-fangen"); await ziehe(g, vorher.kante[0], vorher.kante[1], 15, 15);
  pruefe("Grabflur: Stützpunkt eingefügt", (await pixel(g)).punkte === vorher.punkte + 1, `${vorher.punkte} → ${(await pixel(g)).punkte}`);
  await foto(g, "grabflur");
  await g.click("#ed-abbrechen"); await g.click("#ed-abbruch [value=verwerfen]"); await g.waitForSelector("#ed-ende[open]");
  pruefe("Grabflur: Abbruch ohne Version", /nichts geändert/.test(await text(g, "ed-ende-text")), await text(g, "ed-ende-text"));
  await ctx.close();
});
await Promise.all([offen, geschuetzt]);
await b.close();
console.log(`${ok} ok, ${fehler} Fehler`);
process.exitCode = fehler ? 1 : 0;
