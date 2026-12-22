// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Ziel nach der Anmeldung; nur Seiten der eigenen Anwendung
export function eigenesZiel(ziel: string | null, origin: string): string {
  try {
    const u = new URL(ziel ?? "/", origin);
    if (u.origin !== new URL(origin).origin) return "/";
    // "/.//fremd.example" ergäbe sonst "//fremd.example" und damit einen fremden Host
    return u.pathname.replace(/^\/+/, "/") + u.search + u.hash;
  } catch {
    return "/";
  }
}
