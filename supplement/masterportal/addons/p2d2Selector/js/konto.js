// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Rollen der angemeldeten Person aus dem Token der Portal-Anmeldung, Aufruf zum Abmelden
//
// Rollen nur für die Anzeige der Menüs: Die Signatur wird hier nicht geprüft, Rechte
// prüft die Anwendung hinter jedem Menüpunkt. Rein, ohne Zugriff auf das Portal.

/**
 * Rollen eines Clients aus dem Access-Token (resource_access.<client>.roles).
 * @param {string|undefined} token JWT der Anmeldung (Store Modules/Login).
 * @param {string} client Client-ID, deren Rollen gelten.
 * @returns {string[]} Rollen; leer ohne oder bei unlesbarem Token.
 */
export function rollenAusToken (token, client) {
    try {
        const teil = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"),
            bytes = Uint8Array.from(atob(teil), zeichen => zeichen.charCodeAt(0)),
            rollen = JSON.parse(new TextDecoder().decode(bytes)).resource_access?.[client]?.roles;

        return Array.isArray(rollen) ? rollen.filter(rolle => typeof rolle === "string") : [];
    }
    catch {
        return [];
    }
}

/**
 * Aufruf, der die Sitzung bei Keycloak für alle Anwendungen beendet und ins Portal zurückführt.
 * @param {{oidcAuthorizationEndpoint?: string, oidcClientId?: string, oidcRedirectUri?: string}|undefined} login Login-Block aus config.js.
 * @param {string|undefined} idToken ID-Token der Portal-Anmeldung. Ohne ihn fragt Keycloak nach, ob wirklich abgemeldet werden soll.
 * @returns {{adresse: string, felder: Object<string, string>}|null} Ziel und Formularfelder; null ohne Keycloak oder bei unvollständigem Login-Block.
 */
export function abmeldeAufruf (login, idToken) {
    const {oidcAuthorizationEndpoint: endpunkt, oidcClientId: client, oidcRedirectUri: ziel} = login ?? {};

    if (!(/^https?:\/\/[^\s?#]+\/protocol\/openid-connect\/auth$/).test(endpunkt ?? "") || !client || !ziel) {
        return null;
    }
    return {
        adresse: endpunkt.replace(/auth$/, "logout"),
        felder: {"client_id": client, "post_logout_redirect_uri": ziel, ...idToken ? {"id_token_hint": idToken} : {}}
    };
}

/**
 * Liest ein Cookie.
 * @param {string} cookies Inhalt von document.cookie.
 * @param {string} name Name des Cookies.
 * @returns {string|undefined} Wert.
 */
export function cookieWert (cookies, name) {
    return cookies.split("; ").find(eintrag => eintrag.startsWith(`${name}=`))?.slice(name.length + 1) || undefined;
}
