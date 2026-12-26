// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
import { afterEach, describe, expect, it, vi } from "vitest";
import { geometrieZuGml, type Geometrie } from "@p2d2/core/wfst/gml";
import { bytes, inPortionen, insertZuXml, wfstInsert, zeileZuXml } from "@p2d2/core/wfst/transaktion";
import { workspacePasstZuStage } from "@p2d2/core";
import { ApiFehler, beiBelegtWiederholen, fehlerAusDb, fehlerAusWfst } from "@p2d2/core/sitzungen";

const CRS = 'srsName="urn:ogc:def:crs:EPSG::4326" srsDimension="2"';

describe("geometrieZuGml", () => {
  it("setzt die Breite zuerst und rundet nicht", () => {
    expect(geometrieZuGml({ type: "Point", coordinates: [6.900000000000001, 50.123456789012344] })).toBe(
      `<gml:Point ${CRS}><gml:pos>50.123456789012344 6.900000000000001</gml:pos></gml:Point>`,
    );
  });

  it("schreibt Löcher als interior", () => {
    const g: Geometrie = {
      type: "MultiPolygon",
      coordinates: [
        [[[0, 10], [4, 10], [4, 14], [0, 10]], [[1, 11], [2, 11], [2, 12], [1, 11]]],
        [[[5, 10], [6, 10], [6, 11], [5, 10]]],
      ],
    };
    expect(geometrieZuGml(g)).toBe(
      `<gml:MultiSurface ${CRS}>` +
        "<gml:surfaceMember><gml:Polygon>" +
        "<gml:exterior><gml:LinearRing><gml:posList>10 0 10 4 14 4 10 0</gml:posList></gml:LinearRing></gml:exterior>" +
        "<gml:interior><gml:LinearRing><gml:posList>11 1 11 2 12 2 11 1</gml:posList></gml:LinearRing></gml:interior>" +
        "</gml:Polygon></gml:surfaceMember>" +
        "<gml:surfaceMember><gml:Polygon>" +
        "<gml:exterior><gml:LinearRing><gml:posList>10 5 10 6 11 6 10 5</gml:posList></gml:LinearRing></gml:exterior>" +
        "</gml:Polygon></gml:surfaceMember></gml:MultiSurface>",
    );
  });

  it.each([
    [{ type: "LineString", coordinates: [[1, 2], [3, 4]] }, `<gml:LineString ${CRS}><gml:posList>2 1 4 3</gml:posList></gml:LineString>`],
    [{ type: "MultiLineString", coordinates: [[[1, 2], [3, 4]]] }, `<gml:MultiCurve ${CRS}><gml:curveMember><gml:LineString><gml:posList>2 1 4 3</gml:posList></gml:LineString></gml:curveMember></gml:MultiCurve>`],
  ] as [Geometrie, string][])("schreibt %o", (g, gml) => expect(geometrieZuGml(g)).toBe(gml));
});

describe("WFS-T-Vorgang", () => {
  const geometrie: Geometrie = { type: "Point", coordinates: [1, 2] };

  it("maskiert Werte und lässt NULL weg", () => {
    const xml = zeileZuXml("k_entwurf", { werte: { a: `<&>"\r`, b: null, c: 0, d: false, e: "" }, geometrie });
    expect(xml).toMatch(/^<f:k_entwurf><f:a>&lt;&amp;&gt;"&#13;<\/f:a><f:c>0<\/f:c><f:d>false<\/f:d><f:e><\/f:e><f:geom>.*<\/f:geom><\/f:k_entwurf>$/);
  });

  it("nimmt den Namensraum des Workspace, außer ein anderer ist eingestellt", () => {
    expect(insertZuXml({ workspace: "fv" }, [])).toContain('xmlns:f="urn:data-dna:govdata:fv"');
    expect(insertZuXml({ workspace: "Verwaltungsdaten_fv", namensraum: 'urn:x"&' }, [])).toContain('xmlns:f="urn:x&quot;&amp;"');
  });

  it.each([
    ["fv", "fv", true],
    ["Verwaltungsdaten_fv", "fv", true],
    ["dev", "develop", true],
    ["Verwaltungsdaten_develop", "develop", true],
    ["Verwaltungsdaten", "main", true],
    ["main", "main", true],
    ["Verwaltungsdaten", "fv", false],
    ["Verwaltungsdaten_de1", "fv", false],
    ["fv", "main", false],
  ])("Workspace %s zur Stage %s: %s", (workspace, stage, passt) => {
    expect(workspacePasstZuStage(workspace, stage)).toBe(passt);
  });

  it("teilt nach Bytes auf, ohne die Reihenfolge zu ändern", () => {
    const zeilen = Array.from({ length: 50 }, (_, i) => `${i}${"ä".repeat(300)}`);
    const portionen = inPortionen(zeilen, 5000);
    expect(portionen.length).toBeGreaterThan(5);
    expect(portionen.flat()).toEqual(zeilen);
    for (const p of portionen) expect(bytes(insertZuXml({ workspace: "fv" }, p))).toBeLessThan(5000);
    expect(inPortionen(["x".repeat(9000), "y"], 5000)).toHaveLength(2);
    expect(inPortionen([])).toEqual([]);
  });

  describe("Antwort des GeoServers", () => {
    afterEach(() => vi.unstubAllGlobals());
    const ziel = { endpoint: "http://gs.example/ows", username: "u", password: "geheim", workspace: "fv" };
    const antworte = (status: number, text: string) => vi.stubGlobal("fetch", vi.fn(async () => new Response(text, { status })));

    it("gilt nur als Erfolg, wenn alle Features eingefügt sind", async () => {
      antworte(200, "<wfs:totalInserted>2</wfs:totalInserted>");
      await expect(wfstInsert(ziel, ["a", "b"])).resolves.toBeUndefined();
      await expect(wfstInsert(ziel, ["a"])).rejects.toMatchObject({ code: "GEOSERVER" });
      antworte(200, "<ows:ExceptionReport/>");
      await expect(wfstInsert(ziel, ["a"])).rejects.toMatchObject({ status: 502, code: "GEOSERVER" });
    });

    it("unterscheidet einen offenen Ausgang", async () => {
      vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("fetch failed"))));
      await expect(wfstInsert(ziel, ["a"])).rejects.toMatchObject({ status: 503, code: "AUSGANG_OFFEN" });
      antworte(504, "Gateway Time-out");
      await expect(wfstInsert(ziel, ["a"])).rejects.toMatchObject({ code: "AUSGANG_OFFEN" });
    });
  });
});

describe("Fehlerabbildung", () => {
  const gs = (text: string) =>
    `<ows:ExceptionReport><ows:Exception exceptionCode="OperationProcessingFailed" locator="Transaction">\n<ows:ExceptionText>org.geoserver.wfs.WFSTransactionException: Insert error: Error inserting features\n${text}\n  Where: PL/pgSQL function wf_entwurf_ersetzen() line 10 at RAISE</ows:ExceptionText></ows:Exception></ows:ExceptionReport>`;

  it.each([
    ["WF001", 503, "BELEGT"], ["WF002", 410, "SITZUNG_BEENDET"], ["WF003", 422, "NICHT_MITGLIED"], ["WF004", 422, "BEZIEHUNG_UNBEKANNT"],
    ["WF005", 503, "VERSION_UNVOLLSTAENDIG"], ["WF006", 422, "GEOMETRIE_UNGUELTIG"], ["WF007", 500, "INTERN"], ["WF008", 409, "ZUSTAND_UNZULAESSIG"],
    ["WF009", 409, "FREIGABE_FEHLT"], ["WF010", 409, "EINHEIT_BELEGT"], ["WF011", 409, "EINTEILUNG_IN_BENUTZUNG"], ["WF012", 422, "MODUS_ODER_BASIS"],
    ["WF013", 422, "CHANGESET_FEHLT"], ["WF014", 409, "ENTWUERFE_VORHANDEN"],
  ])("%s wird HTTP %i %s, aus Datenbank und GeoServer", (wf, status, code) => {
    expect(fehlerAusDb({ code: wf, message: `${wf} intern` })).toMatchObject({ status, code });
    expect(fehlerAusWfst(500, gs(`ERROR: ${wf} Sitzung 73 …`))).toMatchObject({ status, code });
  });

  it("erkennt Sperren und Zeitgrenzen als vorübergehend", () => {
    for (const code of ["55P03", "40P01", "40001", "57014"]) expect(fehlerAusDb({ code }).code).toBe("BELEGT");
    expect(fehlerAusWfst(500, gs("ERROR: canceling statement due to lock timeout")).code).toBe("BELEGT");
  });

  it("nennt dem Client keine technischen Texte", () => {
    const db = fehlerAusDb(Object.assign(new Error('relation "p2d2_fv.geheim" does not exist'), { code: "42P01" }));
    const wfst = fehlerAusWfst(500, gs("ERROR: value too long for type character varying(50)"));
    for (const f of [db, wfst]) expect(JSON.stringify([f.message, f.details])).not.toMatch(/p2d2_fv|relation|ERROR|varying|geoserver\.wfs/);
    expect(db.code).toBe("INTERN");
    expect(wfst.code).toBe("GEOSERVER");
  });

  it("lässt sich nicht durch Attributwerte täuschen", () => {
    expect(fehlerAusWfst(400, "<ows:ExceptionText>For input string: \"WF002 beendet\"</ows:ExceptionText>").code).toBe("GEOSERVER");
  });

  it("wiederholt nur bei belegter Sitzung und höchstens dreimal", async () => {
    const belegt = fehlerAusDb({ code: "WF001" });
    const warten = vi.fn(async () => {});
    const immer = vi.fn(async () => Promise.reject(belegt));
    await expect(beiBelegtWiederholen(immer, warten)).rejects.toBe(belegt);
    expect(immer).toHaveBeenCalledTimes(4);
    expect(warten.mock.calls).toEqual([[1], [2], [3]]);

    const einmal = vi.fn().mockRejectedValueOnce(belegt).mockResolvedValue("ok");
    await expect(beiBelegtWiederholen(einmal, warten)).resolves.toBe("ok");
    const anders = vi.fn(async () => Promise.reject(new ApiFehler(410, "SITZUNG_BEENDET", "")));
    await expect(beiBelegtWiederholen(anders, warten)).rejects.toMatchObject({ status: 410 });
    expect(anders).toHaveBeenCalledTimes(1);
  });
});
