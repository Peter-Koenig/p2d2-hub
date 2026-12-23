// SPDX-FileCopyrightText: 2026 p2d2 Contributors
// SPDX-License-Identifier: EUPL-1.2
// p2d2: Rollen der angemeldeten Person aus dem Token der Portal-Anmeldung, Adresse zum Abmelden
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
 * Adresse, die die Sitzung bei Keycloak für alle Anwendungen beendet und ins Portal zurückführt.
 * @param {{oidcAuthorizationEndpoint?: string, oidcClientId?: string, oidcRedirectUri?: string}|undefined} login Login-Block aus config.js.
 * @returns {string|null} Adresse; null ohne Keycloak oder bei unvollständigem Login-Block.
 */
export function abmeldeAdresse (login) {
    const {oidcAuthorizationEndpoint: endpunkt, oidcClientId: client, oidcRedirectUri: ziel} = login ?? {};

    if (!(/^https?:\/\/[^\s?#]+\/protocol\/openid-connect\/auth$/).test(endpunkt ?? "") || !client || !ziel) {
        return null;
    }
    return `${endpunkt.replace(/auth$/, "logout")}?${new URLSearchParams({client_id: client, post_logout_redirect_uri: ziel})}`;
}
