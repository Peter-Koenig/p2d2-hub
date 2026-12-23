// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Zentrales Rechte-Modul – Permission-to-Role-Mapping
//
// Jede geschützte Aktion (permission) ist einem Set von Rollen zugeordnet,
// die sie ausführen dürfen. Die Funktion hasPermission() prüft, ob der
// Benutzer mindestens eine der benötigten Rollen besitzt.
//
// Erweiterung: Für neue Aktionen einfach einen Eintrag in PERMISSIONS
// hinzufügen – kein weiterer Code nötig.

/**
 * Mapping von Permission-Keys auf erlaubte Rollen.
 *
 * Eine Permission ist gewährt, wenn der Benutzer mindestens eine der
 * angegebenen Rollen in seinem `roles`-Array hat.
 *
 * @example
 *   hasPermission(['editor', 'verwaltung'], 'openSession') → true
 *   hasPermission(['editor'], 'openSession')              → false
 */
export const PERMISSIONS: Record<string, string[]> = {
  /** Session öffnen (POST /api/editor/sessions) */
  openSession: ["verwaltung"],

  /** Entwurf speichern (PUT /api/editor/sessions/:id/entwurf) */
  saveDraft: ["verwaltung"],

  /** Session schliessen (POST /api/editor/sessions/:id/abschluss) */
  closeSession: ["verwaltung"],

  /** Version als publikationsfähig abschliessen (POST …/abschluss) */
  markPublishable: ["verwaltung"],

  /** Erste Prüfung entscheiden, auch Rücksetzen, Entsperren und in beiden Stufen wieder öffnen (/api/qs/…) */
  decideQs1: ["qs1_reviewer"],

  /** Zweite Prüfung: Ankündigung erfassen und Frist starten (/api/qs/2/ankuendigung) */
  startQs2Period: ["export_admin"],

  /** Zweite Prüfung: Einwand erheben (/api/qs/2/…/einwand) */
  reportQs2Defect: ["qs2_reviewer", "osm"],

  /** Über Einwände entscheiden; die Verwaltung nur für die eigene Kommune */
  decideQs2Defect: ["qs1_reviewer", "verwaltung"],

  /** OSM-Export: Datei erzeugen, bestätigen, verwerfen (/api/export) */
  exportOsm: ["export_admin"],

  /** Freigabe der Daten durch die Kommune, nur für die eigene (/api/veroeffentlichung) */
  setPublicationRelease: ["verwaltung"],

  /** Zustimmung der lokalen OSM-Gruppe erfassen, Demodaten in echte Daten umstellen (/api/veroeffentlichung) */
  setOsmRelease: ["export_admin"],

  /** Sperrvermerk setzen und aufheben, nur für die eigene Kommune (/api/sperrvermerke) */
  setBlockNote: ["verwaltung"],
};

/**
 * Prüft, ob ein Benutzer für eine bestimmte Aktion berechtigt ist.
 *
 * @param userRoles  – Rollen-Array des Benutzers (z. B. ['editor', 'verwaltung'])
 * @param permission – Name der Aktion (z. B. 'openSession', 'closeSession')
 * @returns `true` wenn mindestens eine benötigte Rolle vorhanden ist
 */
export function hasPermission(
  userRoles: string[],
  permission: string,
): boolean {
  const requiredRoles = PERMISSIONS[permission];
  if (!requiredRoles || requiredRoles.length === 0) return false;
  return requiredRoles.some((role) => userRoles.includes(role));
}
