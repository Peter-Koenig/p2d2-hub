-- SPDX-FileCopyrightText: 2026 p2d2 Contributors
-- SPDX-License-Identifier: EUPL-1.2
--
-- Setzt die Arbeitseinheiten von scripts/e2e/editor.mjs auf den Importstand
-- zurück. Nur für Stages mit Demodaten: Alle Sitzungen und Versionen dieser
-- Einheiten gehen verloren. Vorher den search_path auf das Schema setzen.
BEGIN;
SET LOCAL lock_timeout = '5s'; SET LOCAL statement_timeout = '30s';
CREATE TEMP TABLE weg ON COMMIT DROP AS SELECT id FROM wf_sessions WHERE einheit_id IN (319, 709);
DELETE FROM p2d2_graeber_versionen WHERE session_id IN (SELECT id FROM weg);
DELETE FROM p2d2_graeber_entwurf WHERE session_id IN (SELECT id FROM weg);
DELETE FROM p2d2_fahrradstaender_versionen WHERE session_id IN (SELECT id FROM weg);
DELETE FROM p2d2_fahrradstaender_entwurf WHERE session_id IN (SELECT id FROM weg);
DELETE FROM p2d2_beziehungen_versionen b USING wf_versionen v WHERE v.session_id IN (SELECT id FROM weg) AND b.einheit_id = v.einheit_id AND b.version_nr = v.version_nr;
DELETE FROM wf_versionen WHERE session_id IN (SELECT id FROM weg);
DELETE FROM wf_protokoll WHERE session_id IN (SELECT id FROM weg);
DELETE FROM wf_sessions WHERE id IN (SELECT id FROM weg);
UPDATE wf_arbeitseinheiten SET state = 'unbearbeitet', head_version_nr = 0, qs_version_nr = NULL, freigegeben_version_nr = NULL WHERE einheit_id IN (319, 709);
COMMIT;
SELECT einheit_id, state, head_version_nr, (SELECT count(*) FROM wf_sessions s WHERE s.einheit_id = e.einheit_id) AS sitzungen FROM wf_arbeitseinheiten e WHERE einheit_id IN (319, 709);
