-- Up Migration
-- A retired source may be assigned again (ADR-003, amended 2026-12-08; blueprint §5.2, §5.3).
-- "A source is assigned once, ever" becomes "a source is active on one asset at
-- most, and its windows never overlap".

ALTER TABLE telemetry_source_assignments
  DROP CONSTRAINT telemetry_source_assignments_telemetry_source_id_key;

-- Created before the exclusion constraint on purpose: PostgreSQL checks the
-- indexes of an INSERT in creation order, so two requests that claim the same
-- source at once meet here, where the second waits for the first and then fails,
-- and not at the exclusion constraint, where both would wait on each other.
CREATE UNIQUE INDEX ux_one_active_source                    -- a source is active on one asset at most
  ON telemetry_source_assignments (telemetry_source_id) WHERE valid_to IS NULL;

ALTER TABLE telemetry_source_assignments
  ADD CONSTRAINT ex_source_windows                          -- windows of one source never overlap
    EXCLUDE USING gist (telemetry_source_id WITH =,
                        tstzrange(valid_from, valid_to, '[)') WITH &&);

CREATE INDEX ix_assignments_source                          -- ingestion looks windows up by source
  ON telemetry_source_assignments (telemetry_source_id, valid_from);

-- Down Migration

DROP INDEX ix_assignments_source;
ALTER TABLE telemetry_source_assignments DROP CONSTRAINT ex_source_windows;
DROP INDEX ux_one_active_source;
ALTER TABLE telemetry_source_assignments
  ADD CONSTRAINT telemetry_source_assignments_telemetry_source_id_key UNIQUE (telemetry_source_id);
