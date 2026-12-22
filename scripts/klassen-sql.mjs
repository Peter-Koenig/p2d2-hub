// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// Gibt das SQL für wf_klassen aus: npm run klassen:sql -- [featureType …]
import { KLASSEN, klassenSql } from "@p2d2/core/klassen";

const namen = process.argv.slice(2);
const unbekannt = namen.filter((n) => !KLASSEN.some((k) => k.featureType === n));
if (unbekannt.length > 0) {
  console.error(`Unbekannte Klasse: ${unbekannt.join(", ")}`);
  process.exit(1);
}
process.stdout.write(
  klassenSql(KLASSEN.filter((k) => namen.length === 0 || namen.includes(k.featureType))),
);
