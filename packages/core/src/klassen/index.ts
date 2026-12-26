// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// @p2d2/core — Verzeichnis aller Feature-Klassen. Eine neue Klasse wird hier
// eingetragen; weiterer Code ist dafür nicht nötig.
import { fahnenmasten } from "./fahnenmasten";
import { fahrradstaender } from "./fahrradstaender";
import { grab } from "./grab";
import { grabflur } from "./grabflur";
import type { FeatureKlasse } from "./types";

export * from "./types";
export * from "./sql";

export const KLASSEN: readonly FeatureKlasse[] = [grabflur, grab, fahrradstaender, fahnenmasten];

export function findeKlasse(featureType: string): FeatureKlasse | undefined {
  return KLASSEN.find((k) => k.featureType === featureType);
}
