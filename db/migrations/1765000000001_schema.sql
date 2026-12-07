-- Up Migration
-- The schema of blueprint §5.2 with every constraint of §5.3.

SET TIME ZONE 'UTC';
CREATE EXTENSION IF NOT EXISTS btree_gist;                  -- for the no-overlap constraint

CREATE TABLE tenants (
  tenant_id  TEXT PRIMARY KEY,
  name       TEXT NOT NULL
);

CREATE TABLE plants (
  tenant_id  TEXT NOT NULL REFERENCES tenants (tenant_id),
  plant_id   TEXT NOT NULL,
  name       TEXT NOT NULL,
  PRIMARY KEY (tenant_id, plant_id)
);

CREATE TABLE inverter_assets (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id      TEXT NOT NULL,
  plant_id       TEXT NOT NULL,
  asset_id       TEXT NOT NULL,
  registered_at  TIMESTAMPTZ NOT NULL,
  UNIQUE (tenant_id, asset_id),
  UNIQUE (tenant_id, id),                                   -- target of tenant-safe FKs
  FOREIGN KEY (tenant_id, plant_id) REFERENCES plants (tenant_id, plant_id)
);

CREATE TABLE telemetry_source_assignments (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id            TEXT NOT NULL,
  asset_pk             BIGINT NOT NULL,
  telemetry_source_id  TEXT NOT NULL UNIQUE,               -- a source is assigned once, ever
  valid_from           TIMESTAMPTZ NOT NULL,
  valid_to             TIMESTAMPTZ,                         -- NULL = active
  CHECK (valid_to IS NULL OR valid_to > valid_from),        -- no empty windows
  UNIQUE (tenant_id, id),
  UNIQUE (id, asset_pk, telemetry_source_id),               -- target of the reading's consistency FK
  FOREIGN KEY (tenant_id, asset_pk) REFERENCES inverter_assets (tenant_id, id),
  EXCLUDE USING gist (asset_pk WITH =,                      -- windows of one asset never overlap
                      tstzrange(valid_from, valid_to, '[)') WITH &&)
);
CREATE UNIQUE INDEX ux_one_active_assignment
  ON telemetry_source_assignments (asset_pk) WHERE valid_to IS NULL;

CREATE TABLE telemetry_readings (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id            TEXT NOT NULL,
  asset_pk             BIGINT NOT NULL,
  assignment_id        BIGINT NOT NULL,
  telemetry_source_id  TEXT NOT NULL,
  event_id             TEXT NOT NULL,
  measured_at          TIMESTAMPTZ NOT NULL,
  received_at          TIMESTAMPTZ NOT NULL,
  power_watts          BIGINT NOT NULL CHECK (power_watts >= 0),
  UNIQUE (telemetry_source_id, event_id),                   -- idempotency key
  FOREIGN KEY (tenant_id, asset_pk) REFERENCES inverter_assets (tenant_id, id),
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES telemetry_source_assignments (tenant_id, id),
  FOREIGN KEY (assignment_id, asset_pk, telemetry_source_id)  -- asset and source match the assignment
    REFERENCES telemetry_source_assignments (id, asset_pk, telemetry_source_id)
);
CREATE INDEX ix_readings_history ON telemetry_readings (asset_pk, measured_at, received_at, id);
CREATE INDEX ix_readings_latest  ON telemetry_readings (assignment_id, measured_at DESC, received_at DESC, id DESC);

-- Down Migration

DROP TABLE telemetry_readings;
DROP TABLE telemetry_source_assignments;
DROP TABLE inverter_assets;
DROP TABLE plants;
DROP TABLE tenants;
