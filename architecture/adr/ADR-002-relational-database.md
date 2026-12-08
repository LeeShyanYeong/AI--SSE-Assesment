# ADR-002: Use a relational database (PostgreSQL)

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §5 Database design

## Context

The core rules are relational and must hold under concurrency: a source is assigned to one asset at a time, an asset has one active source, an event is stored once per source, and replacement is all-or-nothing. Telemetry volume is small.

## Decision

Use **PostgreSQL** as the single store, and let it enforce the invariants:

| Rule | Enforced by |
| --- | --- |
| A telemetry source is assigned to one asset at a time; a retired source may be assigned again (ADR-003) | Partial unique index `ON (telemetry_source_id) WHERE valid_to IS NULL`, and `EXCLUDE USING gist (telemetry_source_id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)` on `telemetry_source_assignments` |
| One active source per asset | Partial unique index `ON (asset_pk) WHERE valid_to IS NULL` |
| Windows are not empty | `CHECK (valid_to IS NULL OR valid_to > valid_from)` |
| Windows of one asset never overlap | `EXCLUDE USING gist (asset_pk WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)` (needs the bundled `btree_gist` extension) |
| An event is stored once per source | `UNIQUE (telemetry_source_id, event_id)` on `telemetry_readings` |
| Power is not negative | `CHECK (power_watts >= 0)` |
| Rows never point across tenants | Composite foreign keys that include `tenant_id` |
| A reading's asset and source are those of its assignment | Composite foreign key `(assignment_id, asset_pk, telemetry_source_id)` |
| Replacement is atomic | One transaction with `SELECT … FOR NO KEY UPDATE` (ADR-010) |

Timestamps use `TIMESTAMPTZ` and the session time zone is `UTC` (ADR-007, assumption A-2). Transactions run at `READ COMMITTED`, the default.

## Alternatives considered

| Option | Why not now |
| --- | --- |
| Time-series database (InfluxDB, TimescaleDB as a separate store) | Strong for high-volume reads by time, weak at the transactional rules above. TimescaleDB stays an option because it is a PostgreSQL extension. |
| Document store | Uniqueness across documents and multi-row atomic updates need application code. |

## Consequences

- **Good:** invariants hold even if application code has a bug or two requests race.
- **Good:** one engine for local runs and tests (Docker Compose, ADR-009).
- **Cost:** readings history grows without bound; acceptable because retention is out of scope (A-5). Partition `telemetry_readings` by month when volume grows.
- **Cost:** `GET /history` returns an asset's whole history (A-14). Add paging and a time filter before partitioning.

## Revisit when

Readings exceed what one indexed table serves within the NFR latency targets, or one asset's history no longer fits one response.
