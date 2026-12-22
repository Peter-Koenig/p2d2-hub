// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Generator für supplement/masterportal/addons/p2d2Selector/js/navigation.js
//
// Übersetzt packages/core/src/navigation/navigation.ts in ein eigenständiges
// ES-Modul. Masterportal-Add-ons können @p2d2/core nicht importieren; so nutzen
// Standalone und Masterportal trotzdem dieselbe Logik. Die Quelle importiert
// deshalb nichts, das prüft der Generator.
//
// Aufruf:
//   npm run generate:masterportal-navigation             Datei schreiben
//   npm run generate:masterportal-navigation -- --check  Abweichung -> Exit 1

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
export const SOURCE_FILE = join(ROOT, "packages/core/src/navigation/navigation.ts");
export const OUTPUT_FILE = join(
  ROOT,
  "supplement/masterportal/addons/p2d2Selector/js/navigation.js",
);

const HEADER = `// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
/* eslint-disable */
// ERZEUGT, nicht ändern. Quelle: packages/core/src/navigation/navigation.ts
// Neu erzeugen: npm run generate:masterportal-navigation
`;

/**
 * Übersetzt die Quelle; Typen entfallen, Kommentare an Funktionen bleiben.
 * @param {string} source TypeScript.
 * @returns {string} Inhalt des Moduls.
 * @throws {Error} Wenn die Quelle etwas importiert oder nicht übersetzbar ist.
 */
export function buildModule(source) {
  if (ts.preProcessFile(source).importedFiles.length > 0) {
    throw new Error(`${relative(ROOT, SOURCE_FILE)} darf nichts importieren`);
  }
  // Der Dateikopf der Quelle wird durch HEADER ersetzt.
  const { outputText, diagnostics } = ts.transpileModule(source.replace(/^(?:\/\/.*\n)+/, ""), {
    reportDiagnostics: true,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  });
  if (diagnostics?.length) {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostics[0].messageText, "\n"));
  }
  return `${HEADER}\n${outputText}`;
}

function main(argv) {
  const expected = buildModule(readFileSync(SOURCE_FILE, "utf8"));
  const file = relative(ROOT, OUTPUT_FILE);
  if (!argv.includes("--check")) {
    writeFileSync(OUTPUT_FILE, expected);
    console.log(`${file} geschrieben.`);
    return 0;
  }
  if (existsSync(OUTPUT_FILE) && readFileSync(OUTPUT_FILE, "utf8") === expected) {
    console.log(`${file} ist aktuell.`);
    return 0;
  }
  console.error(`${file} weicht ab. Neu erzeugen: npm run generate:masterportal-navigation`);
  return 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`Fehler: ${err.message}`);
    process.exitCode = 1;
  }
}
