// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Generator für navigation.js und menue.js des Masterportal-Add-ons p2d2Selector
//
// Übersetzt Quellen aus packages/core/src in eigenständige ES-Module.
// Masterportal-Add-ons können @p2d2/core nicht importieren; so nutzen Standalone
// und Masterportal trotzdem dieselbe Logik. Die Quellen importieren deshalb
// nichts, das prüft der Generator.
//
// Aufruf:
//   npm run generate:masterportal-navigation             Dateien schreiben
//   npm run generate:masterportal-navigation -- --check  Abweichung -> Exit 1

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const modul = (quelle, ziel) => ({
  quelle: join(ROOT, "packages/core/src", quelle),
  ziel: join(ROOT, "supplement/masterportal/addons/p2d2Selector/js", ziel),
});
export const MODULE = [modul("navigation/navigation.ts", "navigation.js"), modul("menue/menue.ts", "menue.js")];

const kopf = (quelle) => `// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
/* eslint-disable */
// ERZEUGT, nicht ändern. Quelle: ${relative(ROOT, quelle)}
// Neu erzeugen: npm run generate:masterportal-navigation
`;

/**
 * Übersetzt die Quelle; Typen entfallen, Kommentare an Funktionen bleiben.
 * @param {string} quelle Pfad der TypeScript-Datei.
 * @returns {string} Inhalt des Moduls.
 * @throws {Error} Wenn die Quelle etwas importiert oder nicht übersetzbar ist.
 */
export function buildModule(quelle) {
  const source = readFileSync(quelle, "utf8");
  if (ts.preProcessFile(source).importedFiles.length > 0) {
    throw new Error(`${relative(ROOT, quelle)} darf nichts importieren`);
  }
  // Der Dateikopf der Quelle wird ersetzt.
  const { outputText, diagnostics } = ts.transpileModule(source.replace(/^(?:\/\/.*\n)+/, ""), {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  if (diagnostics?.length) {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, "\n"));
  }
  return `${kopf(quelle)}\n${outputText}`;
}

function main(argv) {
  let abweichungen = 0;
  for (const { quelle, ziel } of MODULE) {
    const erwartet = buildModule(quelle);
    const file = relative(ROOT, ziel);
    if (!argv.includes("--check")) {
      writeFileSync(ziel, erwartet);
      console.log(`${file} geschrieben.`);
    } else if (existsSync(ziel) && readFileSync(ziel, "utf8") === erwartet) {
      console.log(`${file} ist aktuell.`);
    } else {
      console.error(`${file} weicht ab. Neu erzeugen: npm run generate:masterportal-navigation`);
      abweichungen++;
    }
  }
  return abweichungen ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`Fehler: ${err.message}`);
    process.exitCode = 1;
  }
}
