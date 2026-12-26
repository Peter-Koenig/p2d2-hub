// SPDX-FileCopyrightText: 2024-2026 Peter König <peter.koenig@data-dna.eu>
// SPDX-License-Identifier: EUPL-1.2
import { defineConfig, envField } from "astro/config";
import node from "@astrojs/node";
import tailwindcss from "@tailwindcss/vite";
import mdx from "@astrojs/mdx";
import vue from "@astrojs/vue";
import { polygonSyncPlugin } from "./src/integrations/polygon-sync-plugin.mjs";
import { fileURLToPath } from "url";

const site = process.env.PUBLIC_SITE_URL || "http://localhost:4321";

export default defineConfig({
  // Performance: Telemetrie deaktivieren (spart ~560ms)
  telemetry: false,

  site,

  env: {
    schema: {
      // Datenbank
      DB_HOST: envField.string({ context: "server", access: "secret" }),
      DB_PORT: envField.number({ context: "server", access: "secret" }),
      DB_NAME: envField.string({ context: "server", access: "secret" }),
      DB_USER: envField.string({ context: "server", access: "secret" }),
      DB_PASSWORD: envField.string({ context: "server", access: "secret" }),

      // GIS / WFS-T
      WFST_WORKSPACE: envField.string({ context: "server", access: "secret" }),
      WFST_NAMESPACE: envField.string({ context: "server", access: "secret" }),

      // Stage der Sitzungs-API (/api/editor, /api/workflow/jobs); ohne Wert antwortet sie mit 503
      P2D2_STAGE: envField.string({ context: "server", access: "secret", optional: true }),
      // Service-Token für POST /api/workflow/jobs/tick; ohne Wert antwortet die Route mit 503
      // Nur lesender Zugang zu OpenStreetMap für den Export
      OVERPASS_URL: envField.string({ context: "server", access: "secret", default: "https://overpass-api.de/api/interpreter" }),
      OSM_API_URL: envField.string({ context: "server", access: "secret", default: "https://api.openstreetmap.org" }),
      P2D2_JOB_TOKEN: envField.string({ context: "server", access: "secret", optional: true }),
      P2D2_UMAP_LINK: envField.string({ context: "server", access: "secret", optional: true }),

      // WFS-T-Credentials stage-spezifisch: process.env[WFST_ENDPOINT_<STAGE>] zur Laufzeit

      DEFAULT_CATEGORY_ICON: envField.string({
        context: "server",
        access: "public",
      }),

      // Kontakt-Formular
      ALTCHA_HMAC_KEY: envField.string({ context: "server", access: "secret" }),

      // SMTP
      SMTP_HOST: envField.string({ context: "server", access: "secret" }),
      SMTP_PORT: envField.number({ context: "server", access: "secret" }),
      SMTP_SECURE: envField.boolean({ context: "server", access: "secret" }),
      SMTP_USER: envField.string({ context: "server", access: "secret" }),
      SMTP_PASS: envField.string({ context: "server", access: "secret" }),

      // Email Empfänger/Absender
      CONTACT_EMAIL_TO: envField.string({
        context: "server",
        access: "secret",
      }),
      CONTACT_EMAIL_FROM: envField.string({
        context: "server",
        access: "secret",
      }),

      // Debugging
      APP_DEBUG: envField.boolean({
        context: "server",
        access: "public",
        default: false,
      }),

      // OIDC (Keycloak)
      OIDC_ISSUER: envField.string({ context: "server", access: "secret" }),
      OIDC_CLIENT_ID: envField.string({
        context: "server",
        access: "secret",
      }),
      OIDC_CLIENT_SECRET: envField.string({
        context: "server",
        access: "secret",
      }),
      // Optional: Zitadel-Projekt-ID (nur p2d2-Standalone). Wenn gesetzt, wird der
      // Zitadel-Zweig aktiviert (Zitadel-Scopes + Rollen-/Metadaten-Claims als Fallback).
      OIDC_ZITADEL_PROJECT_ID: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),

      // Session-Verschlüsselung
      SESSION_SECRET: envField.string({ context: "server", access: "secret" }),
    },
  },

  output: "server",
  adapter: node({ mode: "standalone" }),

  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    optimizeDeps: {
      include: ["ol", "proj4", "vue"], // Pre-bundle GIS-Dependencies
    },
    css: { transformer: "lightningcss" },
    build: { cssMinify: "lightningcss" },
    server: {
      hmr: {
        host: "localhost",
        port: 4325,
        protocol: "ws",
      },
    },
  },

  server: {
    host: "0.0.0.0",
    port: 4321,
  },

  integrations: [
    mdx(),
    vue(),
    polygonSyncPlugin({
      watchDir: "src/content/kommunen",
      autoSync: true,
      followSymlinks: true,
      debounceMs: 5000,
      debug: process.env.APP_DEBUG === "true",
    }),
  ],
});
