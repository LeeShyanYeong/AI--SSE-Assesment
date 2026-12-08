# Inverter Monitoring: Architecture Blueprint

**What this is.** The design for the inverter monitoring app in [spec/AI - SSE Assessment.md](../spec/AI%20-%20SSE%20Assessment.md): register an inverter, ingest its power readings, show the latest reading and history, and replace its telemetry source, for two tenants.

**Who it is for.** Engineers reviewing the design, and coding agents implementing it.

**How to use it.**

- Every section ends with an *Implementation contract*. Each **MUST** is an acceptance criterion.
- The requirements are BDD scenarios in [acceptance/](../acceptance/README.md). They are automated with Cucumber and are the definition of done.
- **Status: built.** The app implements this design: milestones M0 to M7 of [docs/agents/bdd-workflow.md](../docs/agents/bdd-workflow.md) are done, and the status section of [README.md](../README.md) has the latest gate figures. A change to a decision here goes through an ADR, as [AGENTS.md](../AGENTS.md) describes.
- Anything this document does not decide is an open question to raise, not a gap to fill by guessing.
- Where this blueprint and the spec disagree, the spec wins and the blueprint is corrected.

**Files.**

| File | Read by | Purpose |
| --- | --- | --- |
| `architecture/architecture-blueprint.md` | agents, engineers | This document: the source of truth for design. |
| `architecture/adr/ADR-0nn-*.md` | agents, engineers | One decision per file. |
| `acceptance/features/**/*.feature` | agents, engineers | Requirements as BDD scenarios, ready to automate. |
| `AGENTS.md` | agents | The rules that always apply, and which document to read for each task. |
| `docs/agents/*.md` | agents | How to change it: invariants, layout, BDD workflow, run modes, the quality gate, the hand-off report. |
| `architecture/index.html` | humans only | Diagram-heavy view of this document. Agents skip it. |
| `architecture/mermaid-theme.css` | humans only | Look of the Mermaid diagrams in the VS Code preview. Agents skip it. |

## Contents

1. [Requirements as executable BDD](#1-requirements-as-executable-bdd)
2. [Assumptions](#2-assumptions)
3. [Key considerations](#3-key-considerations)
4. [High-level architecture](#4-high-level-architecture)
5. [Database design (LLD)](#5-database-design-lld)
6. [Business flows](#6-business-flows)
7. [Edge cases](#7-edge-cases)
8. [API contracts](#8-api-contracts)
9. [Deployment and submission](#9-deployment-and-submission)
10. [Architecture decision records](#10-architecture-decision-records)
11. [Traceability](#11-traceability)

---

## 1. Requirements as executable BDD

Requirements are Gherkin scenarios in [acceptance/features](../acceptance/features), with minimal wording and the fixture's own table shapes. Their step vocabulary is listed in [acceptance/README.md](../acceptance/README.md). They run as below: step definitions call the app over HTTP only, so the same spec verifies any implementation stack.

```mermaid
flowchart LR
    F("<b>Feature files</b><br/>Gherkin, tables"):::step --> S("<b>Step definitions</b><br/>HTTP only"):::step
    S --> API("<b>Running app</b><br/>test profile"):::module
    S -. "PUT /_test/clock<br/>POST /_test/reset<br/>POST /_test/faults" .-> API
    API --> DB[("<b>PostgreSQL</b>")]:::store
```

*The spec owns the clock through a test-only endpoint, so the fixture replays at exact times.*

### 1.1 Functional requirements

| ID | Requirement (from the spec) | Feature file |
| --- | --- | --- |
| FR-1 | Register an inverter under a plant with an asset ID and a separate telemetry source ID. | `functional/01_register.feature` |
| FR-2 | Accept readings in watts, show kilowatts with measurement time. Latest by measurement time; history oldest first. | `02_ingest`, `03_monitor` |
| FR-3 | Fresh when at most five minutes old, stale after, a separate state for no reading. Zero watts is valid. | `03_monitor` |
| FR-4 | Same event ID from the same source: keep one entry. Late readings go into history without replacing a newer latest. | `02_ingest` |
| FR-5 | Tenant B is denied Tenant A's asset details, latest, history and replacement. A denied replacement changes nothing. | `04_tenant_access` |
| FR-6 | Replace: switch the asset to a new, unused source; keep the asset ID. Old source valid before, new source valid from the replacement instant. | `05_replace` |
| FR-7 | After replacement: history keeps both sources; latest and freshness use the active source; no reading until it reports. | `05_replace` |
| — | The spec's acceptance fixture, row for row. | `fixture/assessment_fixture.feature` |

### 1.2 Non-functional requirements

| ID | Quality | Target | Verified by |
| --- | --- | --- | --- |
| NFR-1 | UTC everywhere | Timestamps stored as UTC instants at microsecond precision and returned with `Z`. Input needs an offset; a timestamp without one is rejected. | `nfr/utc.feature` |
| NFR-2 | Authentication | Every business endpoint requires a valid bearer token of the right kind (operator or gateway). `/health` is open. | `nfr/authentication.feature` |
| NFR-3 | Consistency | Concurrent duplicates store one row. Concurrent replacements leave one active source. A failed replacement changes nothing. Ingestion racing a replacement never deadlocks and never stores a reading outside its window. | `nfr/consistency.feature`; integration test (§5.5) |
| NFR-4 | Operability | One error shape `{code, message}`. Every response has `X-Request-Id`. Logs are structured and include request ID and tenant. Every rejected reading is logged with its source, event ID and error code. | `nfr/operability.feature` (error shape, request ID); unit tests (log content) |
| NFR-5 | Performance (small scale) | Single local instance, sequential calls: p95 ingest ≤ 200 ms, latest ≤ 100 ms, history of 200 readings ≤ 200 ms. | `nfr/performance.feature` |
| NFR-6 | Testability | All time comes from an injectable clock; the test profile exposes clock, reset and fault endpoints. | ADR-007; every feature |
| NFR-7 | Deployability | From a clean checkout, with one prerequisite (Docker with Compose v2, or Node.js 22.12+ or 24+ on a machine without Docker): one command deploys app and database; one command replays the fixture and verifies every expected result through the running app. Without Docker, `npm ci` comes first. | §9; ADR-009 |
| NFR-8 | Modularity | Module boundaries in §4.3 are checked by an architecture test in the build. | Architecture test |

### 1.3 Implementation contract

1. Every scenario in `acceptance/features` **MUST** be automated with Cucumber and pass against the app started with the test profile.
2. The app **MUST** implement the test-support endpoints in §8.4, and **MUST NOT** expose them outside the test profile.
3. New behaviour **MUST** get a scenario that reuses the step vocabulary in `acceptance/README.md`.

---

## 2. Assumptions

| ID | Assumption | Design consequence |
| --- | --- | --- |
| A-1 | Ingestion is small scale: tens of readings per second at most, one instance. | Synchronous HTTP ingestion straight into PostgreSQL. No queue, no cache, no partitioning yet. |
| A-2 | All data is stored in UTC. | `TIMESTAMPTZ`, DB session time zone `UTC`, API returns `…Z`. Input must carry an offset and is normalised. |
| A-3 | Only authentication is built; every authenticated operator is authorised for everything in their own tenant. | No roles or permissions. Tenant scoping is still enforced (it is isolation, not authorisation). |
| A-4 | Telemetry arrives through the API. | `POST /telemetry/readings`, one reading per request, from a telemetry gateway with its own service token. |
| A-5 | Data retention is not considered. | Readings are kept forever. No archiving or purge jobs. |
| A-6 | Strict database isolation is not required. | One shared database and schema with `tenant_id` on every tenant-owned row (ADR-008). |
| A-7 | Tenants and plants exist already. | Seeded data: Tenant A owns plant `P-A`, Tenant B owns plant `P-B`. No API to create them. |
| A-8 | The telemetry system issues source IDs that are unique across all tenants. | A source ID names one device everywhere, so a source is assigned to at most one asset at a time, across all tenants. "Unused" means no active assignment on any asset: a retired source may be assigned again (ADR-003). |
| A-9 | Power is a non-negative whole number of watts. | `power_watts BIGINT CHECK (>= 0)`; `powerKw = watts / 1000`, not rounded. |
| A-10 | Device clocks are synchronised (NTP) to within 30 seconds. | Readings measured more than 30 s after server time are rejected as `FUTURE_MEASUREMENT`. |
| A-11 | One region, one instance, no high availability. | Correctness relies on database constraints and row locks, which also hold if instances are added later. |
| A-12 | A source's first assignment period starts when the inverter is registered. | Readings measured before registration are rejected. This is why the fixture registers "before 10:05": its earliest reading is measured at 10:05. |
| A-13 | A replacement takes effect at the moment it is recorded. | The replacement instant is the server clock, never client input. Back-dating a replacement is out of scope. |
| A-14 | One asset's history is small enough to return whole. | `GET /history` has no paging or time filter. Add both before volume grows (ADR-002 names the trigger). |
| A-15 | The evaluator's machine has Docker with Compose v2, or Node.js 22.12+ or 24+ with npm, and nothing else. | Two submission paths (§9, ADR-009). Compose mode runs app, database and acceptance runner as containers. Local mode runs them as Node processes with a PostgreSQL that `npm ci` installs. |
| A-16 | Authentication between an inverter device and this app is out of scope. The telemetry system upstream is trusted to authenticate devices. | Registering an inverter issues no device token or key. The app accepts readings from one gateway identity and matches each to an asset by `telemetrySourceId` alone, so it cannot tell which device sent a reading. Any caller holding the gateway token can post readings for any source of any tenant: that token is the whole trust boundary. Acceptable for simulated readings; ADR-008 names when to revisit. |

---

## 3. Key considerations

### K-1. Temporal source assignment

The asset is stable; the source behind it changes. A source is linked to an asset for a **half-open window** `[valid_from, valid_to)`. Replacement at instant `T` closes the old window at `T` and opens the new one at `T`, so every instant belongs to exactly one source (ADR-003).

```mermaid
gantt
    title A1 source assignments (fixture)
    dateFormat HH:mm
    axisFormat %H:%M
    section S1 window
    S1 valid from 1000 to 1021 excluded  :done, s1, 10:00, 10:21
    e2 accepted                          :milestone, 10:05, 0m
    e1 accepted                          :milestone, 10:08, 0m
    e5 accepted, arrived late            :milestone, 10:19, 0m
    e6 rejected, at replacement          :crit, milestone, 10:21, 0m
    section S4 window
    S4 valid from 1021 included          :active, s4, 10:21, 10:26
    e7 rejected, before replacement      :crit, milestone, 10:20, 0m
    e1 accepted                          :milestone, 10:21, 0m
```

*One comparison decides every boundary case: `valid_from <= measured_at < valid_to`.*

A source is in use while it has an active window. Once its window is closed the source is retired and may be assigned again, to the same asset or another, in any tenant. Each assignment is a new window, and the windows of one source never overlap. A reading belongs to the one window of its source that contains `measured_at`, so a source that returns does not reopen its earlier window: readings measured between two of its windows are rejected, and late readings measured inside an earlier window go to the asset that held the source then.

### K-2. IoT networks are inconsistent: measurement time is the truth

Readings arrive late, out of order, and more than once. So:

- **Order, latest and freshness use `measured_at`**, never arrival order. `received_at` is stored for audit and tie-breaking only.
- **Window checks use `measured_at`**: a reading measured before replacement and delivered after it is still valid (fixture row `e5`).
- **Retries are safe**: `(telemetry_source_id, event_id)` is the idempotency key (ADR-004).

```mermaid
flowchart LR
    subgraph M["Measured (device clock)"]
        direction LR
        m2("10:05 e2"):::step ~~~ m1("10:08 e1"):::step ~~~ m4("10:08 e4"):::step ~~~ m3("10:09 e3"):::step
    end
    subgraph R["Received (server clock)"]
        direction LR
        r1("10:09 e1, e2, e1, e3"):::step ~~~ r4("10:20 e4"):::step
    end
    m2 & m1 & m3 --> r1
    m4 --> r4
```

### K-3. Freshness is computed, never stored

`age = clock.now() − measured_at`. `age ≤ 5 min` → `FRESH`; `age > 5 min` → `STALE`; no reading from the active source → `NO_READING` (ADR-006).

```mermaid
stateDiagram-v2
    direction LR
    [*] --> NO_READING: registered
    NO_READING --> FRESH: active source reports
    FRESH --> STALE: age passes 5 min
    STALE --> FRESH: newer reading arrives
    FRESH --> NO_READING: source replaced
    STALE --> NO_READING: source replaced
```

### K-4. Other considerations

| ID | Consideration | Decision |
| --- | --- | --- |
| K-4.1 | Two copies of one event arrive together. | Unique constraint + `ON CONFLICT DO NOTHING`; never read-then-write (ADR-004). |
| K-4.2 | A duplicate carries different power. | First write wins; log the difference at `WARN`. |
| K-4.3 | Ingestion races a replacement. | Ingestion locks the assignment row `FOR SHARE`; replacement locks the asset row, then the assignment row, `FOR NO KEY UPDATE`, and reads the clock after locking. They serialise without deadlock (§5.5, ADR-010). |
| K-4.4 | A device clock runs ahead. | Reject readings measured > 30 s after server time. Refuse a replacement whose instant would exclude a reading already stored for the old source (`REPLACEMENT_CONFLICT`). |
| K-4.5 | Two readings share `measured_at`. | Latest tie-break: `received_at`, then `id`, both descending. |
| K-4.6 | Cross-tenant probing of IDs. | Another tenant's asset returns `404`, the same as a missing one (ADR-008). |
| K-4.7 | Clients supplying times. | `received_at`, registration time and replacement time are server-assigned from the clock. Clients supply only `measured_at`. |
| K-4.8 | A boundary instant compared at two precisions. | Every instant is truncated to microseconds, the precision PostgreSQL stores, before it is compared or saved. The value checked in memory is the value on disk. |
| K-4.9 | A tenant identity posting telemetry. | Only the gateway identity may call `/telemetry/readings`. An operator token gets `403 FORBIDDEN`, so one tenant cannot write readings into another tenant's history. |

---

## 4. High-level architecture

**In one sentence:** one deployable modular monolith; every request passes a single REST API and authentication gate, then reaches one of four modules, and all data lives in one PostgreSQL database shared by tenants and scoped by `tenant_id`.

### 4.1 Context

```mermaid
flowchart LR
    OE("<b>Operations Engineer</b><br/>Tenant A / Tenant B"):::actor
    GW("<b>Telemetry Gateway</b><br/>Simulator for now"):::actor
    QA("<b>Acceptance Spec</b><br/>Cucumber"):::actor
    APP("<b>Inverter Monitoring</b><br/>Modular monolith"):::module
    DB[("<b>PostgreSQL</b>")]:::store
    OE -- "Bearer tenant token" --> APP
    GW -- "Bearer gateway token" --> APP
    QA -- "Business API + /_test" --> APP
    APP --> DB
```

### 4.2 Component view

```mermaid
%%{init: {"flowchart": {"curve": "step", "rankSpacing": 28, "nodeSpacing": 18}}}%%
flowchart TB
    OE("<b>Operations Engineer</b><br/>Tenant A / Tenant B"):::actor
    TS("<b>Telemetry Simulator</b><br/>Synthetic readings"):::actor

    subgraph MM["MODULAR MONOLITH"]
        direction TB
        API("<b>REST API</b>"):::api
        AUTH("Authentication / Access Control"):::gate
        AM("<b>Asset Management</b><br/>Register and replace"):::module
        TI("<b>Telemetry Ingestion</b><br/>Validate and deduplicate"):::module
        MON("<b>Monitoring</b><br/>Latest, history, freshness"):::module
        CLK("<b>Clock Provider</b><br/>System / test clock"):::module
        API --- AUTH
        AUTH --- AM & TI
        AM ~~~ MON
        TI ~~~ CLK
    end

    DB[("<b>PostgreSQL</b><br/>Relational database")]:::store
    OE & TS --> MM
    MM --- DB
    class MM monolith
```

*Two callers, one gate, four modules, one database.*

### 4.3 Modules, interfaces and data ownership

| Module | Public interface (used by other modules and the API) | Writes | Reads |
| --- | --- | --- | --- |
| **Auth / Tenant Context** | `authenticate(token) → Principal{kind, tenantId}` | — (identities from config) | — |
| **Asset Management** | `register(tenant, plantId, assetId, sourceId)` · `replace(tenant, assetId, newSourceId)` · `get(tenant, assetId)` · `resolveAssignment(sourceId, measuredAt)` | `inverter_assets`, `telemetry_source_assignments` | `plants`; `telemetry_readings` (replacement conflict check only) |
| **Telemetry Ingestion** | `ingest(reading) → ACCEPTED \| DUPLICATE \| Rejected(code)` | `telemetry_readings` | via `resolveAssignment` |
| **Monitoring** | `latest(tenant, assetId)` · `history(tenant, assetId)` | — | assets, assignments, readings (read-only SQL) |
| **Clock Provider** | `now() → Instant (UTC)` | — | — |

```mermaid
flowchart LR
    AM("<b>Asset Management</b>"):::module
    TI("<b>Telemetry Ingestion</b>"):::module
    MON("<b>Monitoring</b>"):::module
    T1[("plants")]:::store
    T2[("inverter_assets")]:::store
    T3[("telemetry_source_assignments")]:::store
    T4[("telemetry_readings")]:::store
    AM ==> T2 & T3
    AM -.-> T1 & T4
    TI ==> T4
    TI -- "resolveAssignment()" --> AM
    MON -.-> T2 & T3 & T4
```

*Thick arrow: writes (owns). Dotted: reads. A module never writes a table it does not own.*

Two interface notes:

- `resolveAssignment` runs inside the caller's transaction and returns the source's assignment row locked `FOR SHARE` (§5.5). Ingestion never queries the assignment table itself.
- Reads across modules are plain read-only SQL and are limited to the "Reads" column above. Asset Management reads `telemetry_readings` for one question only: does the old source already hold a reading at or after the replacement instant?

Layout:

```text
src/
  api/          routes, DTOs, error mapping, auth filter, request ID
  modules/
    assets/     public interface + domain + repository
    ingestion/
    monitoring/
  platform/     clock, tenant context, database, logging
  testsupport/  /_test endpoints, loaded only with the test profile
db/migrations/  schema of §5
acceptance/     feature files, step definitions, runner image (§9)
compose.yaml    app, db and acceptance services (§9)
scripts/        local mode start and the quality gate (§9.2, docs/agents/gate.md)
```

### 4.4 Layered view

```mermaid
flowchart TB
    P("<b>Presentation / API</b><br/>HTTP, validation, W→kW, errors"):::api
    A("<b>Application</b><br/>one use case per flow, owns the transaction"):::gate
    D("<b>Domain modules</b><br/>windows, idempotency, freshness"):::module
    I("<b>Infrastructure</b><br/>PostgreSQL repositories, identity, clock"):::api
    DB[("<b>PostgreSQL</b>")]:::store
    P --> A --> D
    A --> I --> DB
    I -. "implements ports" .-> D
```

### 4.5 Implementation contract

1. The app **MUST** ship as one deployable process with one PostgreSQL database.
2. Each module **MUST** live in its own package, as in the layout above, and expose a public interface. Other modules call that interface, never its internals.
3. A module **MUST NOT** write another module's tables (§4.3). An architecture test **MUST** fail the build on a violation.
4. Every request except `/health` and `/_test/*` **MUST** pass authentication before reaching a module. The gate **MUST** also check the kind of identity: operator endpoints accept operator tokens only, `/telemetry/readings` accepts the gateway token only; the wrong kind is `403 FORBIDDEN`.
5. Every query on tenant-owned data **MUST** be filtered by the caller's `tenant_id` from the token, never from the request body or path.
6. Modules **MUST NOT** read the system time. All "now" values **MUST** come from the Clock Provider.
7. All timestamps **MUST** be stored and compared in UTC, truncated to microseconds before any comparison or write.
8. Each use case **MUST** run in one database transaction opened by the application layer. A call into another module joins that transaction.

### 4.6 Why this shape

| Decision | Why | Trade-off accepted | ADR |
| --- | --- | --- | --- |
| Modular monolith | One command deploys and replays the fixture. Replacement is one ACID transaction. Small volume. Seams allow extraction later. | Modules deploy and scale together. | ADR-001 |
| Shared database scoped by `tenant_id` | Two tenants, synthetic data; one schema and migration path. Isolation is proven by tests. | A missed filter could leak; mitigated by one scoping layer, composite keys, tests; RLS later. | ADR-008 |

---

## 5. Database design (LLD)

### 5.1 Entities

```mermaid
erDiagram
    tenants ||--o{ plants : owns
    plants ||--o{ inverter_assets : contains
    inverter_assets ||--|{ telemetry_source_assignments : "has windows"
    telemetry_source_assignments ||--o{ telemetry_readings : "valid readings"

    tenants {
        text tenant_id PK
        text name
    }
    plants {
        text tenant_id PK,FK
        text plant_id PK
        text name
    }
    inverter_assets {
        bigint id PK
        text tenant_id FK "UQ(tenant_id, asset_id)"
        text plant_id FK
        text asset_id "business key, per tenant"
        timestamptz registered_at
    }
    telemetry_source_assignments {
        bigint id PK
        text tenant_id FK
        bigint asset_pk FK
        text telemetry_source_id "one asset at a time"
        timestamptz valid_from "included"
        timestamptz valid_to "excluded, NULL = active"
    }
    telemetry_readings {
        bigint id PK
        text tenant_id FK
        bigint asset_pk FK
        bigint assignment_id FK
        text telemetry_source_id "UQ with event_id"
        text event_id
        timestamptz measured_at
        timestamptz received_at
        bigint power_watts "CHECK >= 0"
    }
```

### 5.2 Schema (PostgreSQL)

```sql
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
  telemetry_source_id  TEXT NOT NULL,                      -- not unique: a retired source may return
  valid_from           TIMESTAMPTZ NOT NULL,
  valid_to             TIMESTAMPTZ,                         -- NULL = active
  CHECK (valid_to IS NULL OR valid_to > valid_from),        -- no empty windows
  UNIQUE (tenant_id, id),
  UNIQUE (id, asset_pk, telemetry_source_id),               -- target of the reading's consistency FK
  FOREIGN KEY (tenant_id, asset_pk) REFERENCES inverter_assets (tenant_id, id),
  EXCLUDE USING gist (asset_pk WITH =,                      -- windows of one asset never overlap
                      tstzrange(valid_from, valid_to, '[)') WITH &&),
  CONSTRAINT ex_source_windows                              -- windows of one source never overlap
    EXCLUDE USING gist (telemetry_source_id WITH =,
                        tstzrange(valid_from, valid_to, '[)') WITH &&)
);
CREATE UNIQUE INDEX ux_one_active_assignment
  ON telemetry_source_assignments (asset_pk) WHERE valid_to IS NULL;
CREATE UNIQUE INDEX ux_one_active_source                    -- a source is active on one asset at most
  ON telemetry_source_assignments (telemetry_source_id) WHERE valid_to IS NULL;
CREATE INDEX ix_assignments_source                          -- ingestion looks windows up by source
  ON telemetry_source_assignments (telemetry_source_id, valid_from);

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
```

### 5.3 Rules the database enforces

| Business rule | Constraint |
| --- | --- |
| Asset ID unique within a tenant | `UNIQUE (tenant_id, asset_id)` |
| A source is active on one asset at most, in any tenant | `ux_one_active_source` (partial unique index) |
| Windows of one source never overlap | `ex_source_windows`: `EXCLUDE USING gist (telemetry_source_id WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)` |
| One active source per asset | `ux_one_active_assignment` (partial unique index) |
| Windows never empty | `CHECK (valid_to > valid_from)` |
| Windows of one asset never overlap | `EXCLUDE USING gist (asset_pk WITH =, tstzrange(valid_from, valid_to, '[)') WITH &&)` |
| One stored reading per (source, event) | `UNIQUE (telemetry_source_id, event_id)` |
| Zero allowed, negative not | `CHECK (power_watts >= 0)` |
| No row references another tenant's row | Composite FKs on `(tenant_id, …)` |
| A reading's asset and source are those of its assignment | Composite FK `(assignment_id, asset_pk, telemetry_source_id)` |

One rule has no constraint: a stored reading lies inside its assignment's window. A `CHECK` cannot look at another table, so the locks in §5.5 guarantee it and an integration test proves it (E-23).

### 5.4 Key queries

```sql
-- Ingestion: resolve and lock every window of the source (Flow B).
-- No row: UNKNOWN_SOURCE. The domain picks the one window that contains
-- measured_at (they never overlap); none: OUTSIDE_ASSIGNMENT_WINDOW.
SELECT id, tenant_id, asset_pk, valid_from, valid_to
FROM telemetry_source_assignments
WHERE telemetry_source_id = :source
ORDER BY valid_from, id
FOR SHARE;

-- Ingestion: insert once
INSERT INTO telemetry_readings (tenant_id, asset_pk, assignment_id, telemetry_source_id,
                                event_id, measured_at, received_at, power_watts)
VALUES (:tenant, :asset_pk, :assignment_id, :source, :event, :measured_at, :now, :watts)
ON CONFLICT (telemetry_source_id, event_id) DO NOTHING
RETURNING id;

-- Monitoring: latest from the active source (Flow C)
SELECT a.telemetry_source_id, r.power_watts, r.measured_at
FROM inverter_assets x
JOIN telemetry_source_assignments a ON a.asset_pk = x.id AND a.valid_to IS NULL
LEFT JOIN LATERAL (
  SELECT power_watts, measured_at FROM telemetry_readings
  WHERE assignment_id = a.id
  ORDER BY measured_at DESC, received_at DESC, id DESC
  LIMIT 1) r ON TRUE
WHERE x.tenant_id = :tenant AND x.asset_id = :asset;

-- Monitoring: history, oldest first
SELECT r.telemetry_source_id, r.event_id, r.power_watts, r.measured_at, r.received_at
FROM telemetry_readings r
JOIN inverter_assets x ON x.id = r.asset_pk
WHERE x.tenant_id = :tenant AND x.asset_id = :asset
ORDER BY r.measured_at, r.received_at, r.id;

-- Replacement: lock in order, then decide (Flow D)
SELECT id FROM inverter_assets
WHERE tenant_id = :tenant AND asset_id = :asset
FOR NO KEY UPDATE;

-- Registration and replacement: is the source in use, on any asset of any tenant? (Flows A and D)
SELECT EXISTS (SELECT 1 FROM telemetry_source_assignments
               WHERE telemetry_source_id = :new_source AND valid_to IS NULL);

SELECT id, telemetry_source_id, valid_from
FROM telemetry_source_assignments
WHERE asset_pk = :asset_pk AND valid_to IS NULL
FOR NO KEY UPDATE;

-- :t = clock.now(), read only after both locks are held
SELECT EXISTS (SELECT 1 FROM telemetry_readings
               WHERE assignment_id = :old_assignment AND measured_at >= :t);

UPDATE telemetry_source_assignments SET valid_to = :t WHERE id = :old_assignment;
INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
VALUES (:tenant, :asset_pk, :new_source, :t);
```

### 5.5 Concurrency control

Every transaction runs at `READ COMMITTED`, the PostgreSQL default. Ingestion and replacement can touch the same rows at the same time, so each takes its row locks in one fixed order (ADR-010).

| Use case | Locks, in order | Effect |
| --- | --- | --- |
| Ingestion | 1. The source's assignment rows, `FOR SHARE`: one per window, a single row unless the source was assigned again. 2. `INSERT` of the reading; its foreign keys take `FOR KEY SHARE` on the asset row and the assignment row. | Many readings hold the share lock together. A replacement waits for all of them. |
| Replacement | 1. The asset row, `FOR NO KEY UPDATE`. 2. The active assignment row, `FOR NO KEY UPDATE`. 3. Read `T` from the clock. | Step 1 queues replacements of one asset. Step 2 waits for ingestion in flight. Once it holds the lock, new ingestion for that source waits until commit. |
| Registration | None beyond the unique and exclusion constraints. | A race ends in a constraint violation, mapped to `409`. |

Neither registration nor replacement locks the earlier windows of the source it assigns. A closed window never changes, and it is never locked `FOR NO KEY UPDATE`, so the share locks ingestion takes on closed windows block nothing. Two requests that claim the same retired source meet at `ux_one_active_source`: the second waits for the first to commit and then fails with `409 SOURCE_IN_USE`.

**Why `FOR NO KEY UPDATE`, not `FOR UPDATE`.** Inserting a reading takes `FOR KEY SHARE` on its asset row through the foreign key. `FOR UPDATE` on the asset row blocks that insert, while the replacement holding it waits for the same ingestion's share lock on the assignment row. Each waits for the other: a deadlock. `FOR NO KEY UPDATE` does not conflict with `FOR KEY SHARE`, so ingestion never waits on the asset row and no cycle can form. It still conflicts with `FOR SHARE` and with itself, which is the serialisation the design needs.

| Held → requested | `FOR KEY SHARE` (FK check) | `FOR SHARE` (ingestion) | `FOR NO KEY UPDATE` (replacement) |
| --- | --- | --- | --- |
| `FOR KEY SHARE` | compatible | compatible | compatible |
| `FOR SHARE` | compatible | compatible | **waits** |
| `FOR NO KEY UPDATE` | compatible | **waits** | **waits** |

An ingestion that waited behind a replacement re-reads the assignment row after the replacement commits, so it always validates against the committed window.

### 5.6 Implementation contract

1. The schema **MUST** include every constraint in §5.3. Application checks may come first for clear errors, but the constraints are the guarantee.
2. Every connection **MUST** use time zone `UTC`; every time column **MUST** be `TIMESTAMPTZ`.
3. Migrations **MUST** be versioned and applied automatically on start.
4. Seed data **MUST** create Tenant A with plant `P-A` and Tenant B with plant `P-B`.
5. Transactions **MUST** run at `READ COMMITTED` and take row locks in the order and mode of §5.5. No code path may lock an asset or assignment row `FOR UPDATE`.
6. A transaction that PostgreSQL aborts with `40P01` (deadlock) or `40001` (serialisation failure) **MUST** be retried, at most three times, before it becomes `500 INTERNAL`.

---

## 6. Business flows

### Flow A: Inverter registration

```mermaid
flowchart TB
    RQ("POST /plants/{plantId}/inverters"):::step --> AU{"Token valid?"}:::decision
    AU -- No --> E401("<b>401</b> UNAUTHENTICATED"):::reject
    AU -- Yes --> PL{"Plant in caller's tenant?"}:::decision
    PL -- No --> E404("<b>404</b> NOT_FOUND"):::reject
    PL -- Yes --> AI{"Asset ID free in tenant?"}:::decision
    AI -- No --> E409a("<b>409</b> ASSET_ID_TAKEN"):::reject
    AI -- Yes --> SI{"Source not in use?"}:::decision
    SI -- No --> E409b("<b>409</b> SOURCE_IN_USE"):::reject
    SI -- Yes --> TX("Insert asset + assignment<br/>[now, open) in one transaction"):::persist
    TX --> OK("<b>201</b> Created<br/>latest shows NO_READING"):::step
```

**Contract.**

1. Registration **MUST** create the asset and its first assignment `[clock.now(), NULL)` in one transaction.
2. Asset ID **MUST** be unique within the tenant. The source **MUST NOT** be in use: it has no active assignment on any asset of any tenant. A retired source **MUST** be accepted (ADR-003).
3. A constraint violation from a race **MUST** map to the same `409` code as the pre-check: the unique constraint on the asset ID to `ASSET_ID_TAKEN`, `ux_one_active_source` and `ex_source_windows` to `SOURCE_IN_USE`.

### Flow B: Telemetry ingestion

```mermaid
flowchart TB
    RCV("POST /telemetry/readings"):::step --> V{"Gateway token and<br/>payload valid?"}:::decision
    V -- "No token" --> E401("<b>401</b> UNAUTHENTICATED"):::reject
    V -- "Operator token" --> E403("<b>403</b> FORBIDDEN"):::reject
    V -- "Bad payload" --> E400("<b>400</b> INVALID_REQUEST"):::reject
    V -- Yes --> FIND("Find the windows of the source<br/>FOR SHARE"):::step
    FIND --> K{"Source known?"}:::decision
    K -- No --> U("<b>422</b> UNKNOWN_SOURCE"):::reject
    K -- Yes --> W{"A window with valid_from ≤<br/>measured_at #lt; valid_to?"}:::decision
    W -- No --> O("<b>422</b> OUTSIDE_ASSIGNMENT_WINDOW"):::reject
    W -- Yes --> FU{"measured_at ≤ now + 30 s?"}:::decision
    FU -- No --> F("<b>422</b> FUTURE_MEASUREMENT"):::reject
    FU -- Yes --> INS("INSERT … ON CONFLICT DO NOTHING<br/>received_at = now"):::persist
    INS --> D{"Row inserted?"}:::decision
    D -- Yes --> A201("<b>201</b> ACCEPTED"):::step
    D -- No --> A200("<b>200</b> DUPLICATE, stored row unchanged"):::step
```

**Contract.**

1. Ingestion **MUST** match a reading to an asset through the assignment whose window contains `measured_at`, never through the asset's current source. A source can have several windows, on one asset or on several; a reading that no window of its source contains is `OUTSIDE_ASSIGNMENT_WINDOW`, and a reading for a source that was never assigned is `UNKNOWN_SOURCE`.
2. The window check **MUST** be half-open: `valid_from <= measured_at < valid_to`, null `valid_to` meaning open.
3. Duplicate detection **MUST** rely on the unique constraint, not a read-then-write check. The key is `(telemetry_source_id, event_id)` across every window of the source: an event ID the source used in an earlier window is a duplicate.
4. A duplicate **MUST NOT** change the stored reading, even if its payload differs.
5. A late reading **MUST** be stored and **MUST NOT** become latest unless it is the newest by `measured_at`.
6. `powerWatts = 0` **MUST** be accepted; negative **MUST** be `400`.
7. `measuredAt` without a UTC offset **MUST** be `400`; with an offset it **MUST** be stored as the same instant.
8. Checks **MUST** run in the order of the diagram, so each rejected reading gets one predictable code.
9. Every rejected reading **MUST** be logged at `WARN` with its source ID, event ID, `measuredAt` and error code. A rejected reading is not stored.
10. Only the gateway identity **MUST** be able to ingest; an operator token is `403 FORBIDDEN`.

### Flow C: Retrieve latest reading

```mermaid
flowchart TB
    RQ("GET /inverters/{assetId}/latest"):::step --> AS{"Asset in caller's tenant?"}:::decision
    AS -- No --> E404("<b>404</b> NOT_FOUND"):::reject
    AS -- Yes --> ACT("Find active assignment<br/>valid_to IS NULL"):::step
    ACT --> NEW("Newest reading of that assignment<br/>by measured_at, received_at, id"):::step
    NEW --> HAS{"Reading found?"}:::decision
    HAS -- No --> NR("<b>NO_READING</b><br/>powerKw null, measuredAt null"):::step
    HAS -- Yes --> AGE{"now − measured_at ≤ 5 min?"}:::decision
    AGE -- Yes --> FR("<b>FRESH</b>"):::persist
    AGE -- No --> ST("<b>STALE</b>"):::decision
```

**Contract.**

1. Latest **MUST** consider only readings of the active assignment (ADR-005).
2. Status **MUST** be computed per request from `clock.now()`; exactly five minutes **MUST** be `FRESH` (ADR-006).
3. `powerKw` **MUST** be `power_watts / 1000` without rounding; the response **MUST** carry `asOf` (the clock time used).
4. History **MUST** return every accepted reading of the asset from every source, ordered by `measured_at`, then `received_at`, then `id`, each with its `telemetrySourceId` and `eventId`.
5. History **MUST** first resolve the asset with `WHERE tenant_id = :tenant AND asset_id = :asset` and return `404 NOT_FOUND` when it is absent. Only then does it run the readings query of §5.4, so `200` with an empty list means an asset of the caller's tenant that has no readings.

### Flow D: Replace inverter

```mermaid
flowchart TB
    RQ("POST /inverters/{assetId}/replace"):::step --> BEG("BEGIN; lock asset FOR NO KEY UPDATE<br/>scoped to caller's tenant"):::step
    BEG --> AS{"Asset found?"}:::decision
    AS -- No --> E404("<b>404</b> NOT_FOUND<br/>nothing changed"):::reject
    AS -- Yes --> SU{"New source not in use?"}:::decision
    SU -- No --> E409("<b>409</b> SOURCE_IN_USE"):::reject
    SU -- Yes --> LK("Lock active assignment FOR NO KEY UPDATE<br/>T = clock.now()"):::step
    LK --> OK{"T > valid_from and no old reading<br/>measured at or after T?"}:::decision
    OK -- No --> E409c("<b>409</b> REPLACEMENT_CONFLICT"):::reject
    OK -- Yes --> CL("Close old: valid_to = T<br/>Open new: [T, open)"):::persist
    CL --> CM{"Commit succeeds?"}:::decision
    CM -- No --> RB("<b>Rollback</b>: old stays active"):::reject
    CM -- Yes --> R200("<b>200</b> replaced, monitoring NO_READING"):::step
```

```mermaid
sequenceDiagram
    autonumber
    actor OE as Operator (Tenant A)
    participant API as REST API + Auth
    participant AM as Asset Management
    participant CLK as Clock
    participant DB as PostgreSQL
    OE->>API: POST /inverters/A1/replace {S4}
    API->>API: token → tenant A
    API->>AM: replace(A, "A1", "S4")
    AM->>DB: BEGIN
    AM->>DB: SELECT asset WHERE tenant=A AND asset_id=A1 FOR NO KEY UPDATE
    AM->>DB: S4 has no active assignment?
    AM->>DB: SELECT active assignment FOR NO KEY UPDATE
    AM->>CLK: now()
    CLK-->>AM: T = 10:21
    AM->>DB: any S1 reading measured at or after T?
    AM->>DB: UPDATE S1 SET valid_to = T
    AM->>DB: INSERT S4 [T, NULL)
    alt any step fails
        AM->>DB: ROLLBACK
        AM-->>API: error, nothing changed
    else all succeed
        AM->>DB: COMMIT
        AM-->>API: {previous S1, now S4, replacedAt T}
    end
    API-->>OE: 200 OK
```

**Contract.**

1. Replacement **MUST** run in one transaction: lock asset, check, close old window at `T`, open new window at `T`, commit. Locks follow §5.5.
2. `T` **MUST** be read from the clock after the locks are held.
3. Replacement **MUST** be refused with `409 REPLACEMENT_CONFLICT` when `T` is not after the active window's start, or when the old source already holds a reading measured at or after `T`. For one reading the conflict is temporary: the same request succeeds once the clock has passed that instant. A source that keeps reporting ahead of the clock by more than its reporting interval keeps the conflict for as long as it reports; stop it, or wait until it stops, before replacing it (ADR-003).
4. The asset ID **MUST NOT** change; history **MUST** keep readings of both sources.
5. A denied, rejected or failed replacement **MUST** leave assets and assignments unchanged.
6. Of two concurrent replacements of one asset, at most one **MUST** succeed at a given instant; the other gets `409`. There **MUST** never be two active assignments.
7. Checks **MUST** run in the order of the diagram: asset, then new source, then `T`. A request that breaks two rules gets the code of the first, so a source already in use is `409 SOURCE_IN_USE` even when `T` would also conflict.
8. A violation of `ux_one_active_source` or `ex_source_windows` **MUST** roll back and map to `409 SOURCE_IN_USE`, the same code as the pre-check. The first happens when two requests claim the same new source at once; the second when the clock moved backwards and the new window would start inside an earlier window of that source.
9. The new source is in use when it has an active assignment on any asset of any tenant, this asset included. A retired source **MUST** be accepted, whichever asset or tenant held it before. Its new window **MUST** be a new assignment row starting at `T`; its earlier windows and their readings **MUST NOT** change (ADR-003).

---

## 7. Edge cases

| # | Scenario | Expected behaviour | Mechanism | Verified by |
| --- | --- | --- | --- | --- |
| E-1 | Power is zero | Valid reading, `0 kW`, can be FRESH | `CHECK (power_watts >= 0)` | `02_ingest` zero watts |
| E-2 | Duplicate event ID, same source | Keep one entry, first write wins; `200 DUPLICATE` | `UNIQUE (source, event)` + `ON CONFLICT DO NOTHING` | `02_ingest`, fixture |
| E-3 | Same event ID, different sources | Both accepted | Key includes source | `02_ingest`, fixture (`e1` on S1 and S4) |
| E-4 | Late reading | Inserted into chronological history; latest unchanged unless newest | Order by `measured_at` | `02_ingest`, fixture (`e2`) |
| E-5 | Reading exactly five minutes old | `FRESH` | `age <= 5 min` | `03_monitor` (10:13) |
| E-6 | Reading older than five minutes | `STALE`, value and time still shown | `age > 5 min` | `03_monitor` (10:13:01) |
| E-7 | Unauthorized (cross-tenant) replacement | `404`; no state changes | Tenant check before writes, same transaction | `04_tenant_access`, fixture |
| E-8 | Old source, measured before replacement | Accept | `measured_at < valid_to` | `05_replace`, fixture (`e5`) |
| E-9 | Old source, measured at replacement time | Reject `422 OUTSIDE_ASSIGNMENT_WINDOW` | `valid_to` excluded | `05_replace`, fixture (`e6`) |
| E-10 | New source, measured before replacement | Reject `422 OUTSIDE_ASSIGNMENT_WINDOW` | `valid_from` included, earlier excluded | `05_replace`, fixture (`e7`) |
| E-11 | New source, measured at replacement time | Accept | `valid_from` included | `05_replace`, fixture (`e1` on S4) |
| E-12 | Concurrent replacement requests | At one instant, one succeeds and the other gets `409`. With a moving clock both may succeed in turn. Always exactly one active assignment | Asset row lock + partial unique index + `CHECK` | `nfr/consistency` |
| E-13 | Replacement transaction fails | Roll back all changes | Single transaction | `nfr/consistency` (fault injection) |
| E-14 | Reading measured before registration | Reject `422 OUTSIDE_ASSIGNMENT_WINDOW` | First window starts at registration | `02_ingest` |
| E-15 | Unknown source | Reject `422 UNKNOWN_SOURCE` | No assignment row | `02_ingest`, `04_tenant_access` |
| E-16 | Measured > 30 s in the future | Reject `422 FUTURE_MEASUREMENT` | Skew tolerance | `02_ingest` (`@beyond-spec`) |
| E-17 | Timestamp with offset / without | Normalised to UTC / `400` | Strict ISO-8601 parsing | `nfr/utc` |
| E-18 | Same event sent 10 times at once | One row: 1 × `201`, 9 × `200` | Unique constraint | `nfr/consistency` |
| E-19 | Register or replace with a source that is active, on this asset or another, in any tenant | `409 SOURCE_IN_USE`; nothing changes | Check for an active window, backed by `ux_one_active_source` | `01_register`, `05_replace` |
| E-20 | Late old-source reading after replacement | History updated; latest stays `NO_READING` | Latest uses active assignment only | `05_replace`, fixture |
| E-21 | Two readings, same source, same `measured_at` | Latest is the later received | Tie-break `received_at`, `id` | Integration test |
| E-22 | Same asset ID in another tenant | Allowed | `UNIQUE (tenant_id, asset_id)` | `01_register` (`@beyond-spec`) |
| E-23 | Ingestion and replacement race, also when sources are retired and assigned again | Serialised without deadlock; stored readings always inside their window | `FOR SHARE` vs `FOR NO KEY UPDATE` in a fixed order (§5.5), `T` read after lock | Integration test |
| E-24 | Replacement while the old source holds a reading measured at or after `T` (device clock ahead) | `409 REPLACEMENT_CONFLICT`; nothing changes; the retry succeeds once the clock passes that reading | Checked under lock before the window closes | `05_replace` (`@beyond-spec`) |
| E-25 | Replacement at the instant the active window opened | `409 REPLACEMENT_CONFLICT`; nothing changes | `T > valid_from`, backed by the `CHECK` | `05_replace` (`@beyond-spec`), `nfr/consistency` |
| E-26 | Operator token posts telemetry, or gateway token calls an operator endpoint | `403 FORBIDDEN`; nothing stored | Identity kind checked at the gate | `04_tenant_access`, `nfr/authentication` |
| E-27 | PostgreSQL aborts a transaction (deadlock, serialisation failure) | Retried up to three times, then `500 INTERNAL` | Retry in the application layer | Integration test |
| E-28 | Register or replace with a retired source, on the asset that held it or another, in any tenant | Accepted. A new window opens at `T`; the source's earlier windows and their readings are unchanged | New assignment row; `ex_source_windows` | `01_register`, `05_replace` (`@beyond-spec`) |
| E-29 | Reading from a reassigned source, measured between two of its windows | Reject `422 OUTSIDE_ASSIGNMENT_WINDOW` | No window of the source contains `measured_at` | `05_replace` (`@beyond-spec`) |
| E-30 | Late reading from a reassigned source, measured inside an earlier window | Accepted into the history of the asset that held the source then | Window resolved by `(source, measured_at)` | `01_register`, `05_replace` (`@beyond-spec`) |
| E-31 | An asset gets back a source it held before | Latest is `NO_READING` until the source reports a reading measured in the new window. Readings of the earlier window stay in history and never become latest | Latest uses the active assignment row, not the source ID (ADR-005) | `05_replace` (`@beyond-spec`) |
| E-32 | A reassigned source sends an event ID it used in an earlier window | `200 DUPLICATE`; nothing stored | `UNIQUE (source, event)` spans every window of the source | `05_replace` (`@beyond-spec`) |
| E-33 | Register or replace with a retired source whose last window ends after `T` (the clock moved backwards) | `409 SOURCE_IN_USE`; nothing changes | `ex_source_windows` | Integration test |

---

## 8. API contracts

The API gives priority to correctness over UI. JSON over HTTP, UTF-8. Times in responses are ISO-8601 in UTC ending in `Z`: no fractional part when it is zero (`2026-01-15T10:08:00Z`), otherwise up to six digits with trailing zeros removed. Clients compare times as instants, not as strings.

### 8.1 Endpoints

| Method | Path | Caller | Purpose | Success |
| --- | --- | --- | --- | --- |
| `POST` | `/plants/{plantId}/inverters` | operator | Register inverter | `201` |
| `GET` | `/inverters/{assetId}` | operator | Asset details and assignment history | `200` |
| `GET` | `/inverters/{assetId}/latest` | operator | Monitoring status | `200` |
| `GET` | `/inverters/{assetId}/history` | operator | Reading history, oldest first | `200` |
| `POST` | `/inverters/{assetId}/replace` | operator | Replace telemetry source | `200` |
| `POST` | `/telemetry/readings` | gateway | Ingest one reading | `201` / `200` |
| `GET` | `/health` | anyone | Readiness: `200` once the database is reachable and migrations are applied, `503` before | `200` |

Authentication: `Authorization: Bearer <token>`. Operator tokens map to one tenant; the gateway token is a service identity with no tenant. Operator endpoints accept operator tokens only and `/telemetry/readings` accepts the gateway token only; a valid token of the wrong kind is `403 FORBIDDEN`. Local tokens: `tenant-a-token`, `tenant-b-token`, `telemetry-gateway-token` (configuration, not code). The two tenant tokens are the spec's two test identities.

### 8.2 Payloads

**Field rules.** A request that breaks one is `400 INVALID_REQUEST`. Unknown fields are ignored.

| Field | Rule |
| --- | --- |
| `assetId`, `plantId`, `telemetrySourceId`, `newTelemetrySourceId`, `eventId` | 1 to 64 characters from `A–Z a–z 0–9 . _ -`. Case-sensitive, compared exactly. |
| `measuredAt` | ISO-8601 date-time in the RFC 3339 form `YYYY-MM-DDThh:mm:ss`, with an optional fraction, ending in `Z` or an offset written `±hh:mm`. Any other form is `400`, including an offset written `+0800` or `+08` and a time without seconds. Fractions finer than a microsecond are truncated. |
| `powerWatts` | JSON integer from 0 to 1,000,000,000,000. No fractions, no strings. |
| `powerKw` (responses) | JSON number equal to `powerWatts / 1000` exactly, at most three decimals, computed in decimal arithmetic. Clients compare it as a number: `40` and `40.0` are equal. |

**Register** `POST /plants/P-A/inverters`

```json
{ "assetId": "A1", "telemetrySourceId": "S1" }
```

`201 Created`, `Location: /inverters/A1`

```json
{ "assetId": "A1", "plantId": "P-A", "telemetrySourceId": "S1", "assignedFrom": "2026-01-15T10:00:00Z" }
```

**Asset details** `GET /inverters/A1` (after replacement)

```json
{
  "assetId": "A1",
  "plantId": "P-A",
  "telemetrySourceId": "S4",
  "registeredAt": "2026-01-15T10:00:00Z",
  "assignments": [
    { "telemetrySourceId": "S1", "validFrom": "2026-01-15T10:00:00Z", "validTo": "2026-01-15T10:21:00Z" },
    { "telemetrySourceId": "S4", "validFrom": "2026-01-15T10:21:00Z", "validTo": null }
  ]
}
```

**Latest** `GET /inverters/A1/latest`

```json
{ "assetId": "A1", "telemetrySourceId": "S1", "powerKw": 40, "measuredAt": "2026-01-15T10:08:00Z",
  "status": "FRESH", "asOf": "2026-01-15T10:10:00Z" }
```

After replacement, before S4 reports:

```json
{ "assetId": "A1", "telemetrySourceId": "S4", "powerKw": null, "measuredAt": null,
  "status": "NO_READING", "asOf": "2026-01-15T10:21:00Z" }
```

`status` is one of `FRESH`, `STALE`, `NO_READING`.

**History** `GET /inverters/A1/history`

```json
{
  "assetId": "A1",
  "readings": [
    { "telemetrySourceId": "S1", "eventId": "e2", "powerKw": 38, "measuredAt": "2026-01-15T10:05:00Z", "receivedAt": "2026-01-15T10:09:00Z" },
    { "telemetrySourceId": "S1", "eventId": "e1", "powerKw": 40, "measuredAt": "2026-01-15T10:08:00Z", "receivedAt": "2026-01-15T10:09:00Z" }
  ]
}
```

**Replace** `POST /inverters/A1/replace`

```json
{ "newTelemetrySourceId": "S4" }
```

`200 OK`

```json
{ "assetId": "A1", "previousTelemetrySourceId": "S1", "telemetrySourceId": "S4", "replacedAt": "2026-01-15T10:21:00Z" }
```

**Ingest** `POST /telemetry/readings`

```json
{ "telemetrySourceId": "S1", "eventId": "e1", "measuredAt": "2026-01-15T10:08:00Z", "powerWatts": 40000 }
```

`201 Created` → `{ "result": "ACCEPTED", "telemetrySourceId": "S1", "eventId": "e1" }`
`200 OK` → `{ "result": "DUPLICATE", "telemetrySourceId": "S1", "eventId": "e1" }`

### 8.3 Errors

Every error body is `{ "code": "…", "message": "…" }`.

| HTTP | `code` | When |
| --- | --- | --- |
| 400 | `INVALID_REQUEST` | Missing or malformed field, negative power, timestamp without offset |
| 401 | `UNAUTHENTICATED` | Missing or unknown token |
| 403 | `FORBIDDEN` | Valid token of the wrong kind: an operator calling `/telemetry/readings`, or the gateway calling an operator endpoint. Never used for cross-tenant access. |
| 404 | `NOT_FOUND` | Plant or asset not in the caller's tenant (or not existing) |
| 409 | `ASSET_ID_TAKEN` | Asset ID already exists in the tenant |
| 409 | `SOURCE_IN_USE` | Source ID has an active assignment, on any asset of any tenant. A retired source is not in use |
| 409 | `REPLACEMENT_CONFLICT` | Replacement at the same instant as the current window's start, or the old source already has a reading at or after `T` |
| 422 | `UNKNOWN_SOURCE` | Reading for a source never assigned |
| 422 | `OUTSIDE_ASSIGNMENT_WINDOW` | Reading measured outside every window of its source |
| 422 | `FUTURE_MEASUREMENT` | Reading measured more than 30 s after server time |
| 500 | `INTERNAL` | Unexpected failure; transaction rolled back |
| 503 | `UNAVAILABLE` | `/health` while the database is unreachable or migrations are pending |

### 8.4 Test-support API (test profile only)

| Method | Path | Body | Effect |
| --- | --- | --- | --- |
| `POST` | `/_test/reset` | — | Truncate data, re-seed tenants and plants, clear faults, release the clock. |
| `PUT` | `/_test/clock` | `{ "now": "2026-01-15T10:21:00Z" }` | Pin the clock. It stays at that instant until pinned again or reset. |
| `POST` | `/_test/faults` | `{ "point": "replacement.after-close-old" }` | Next replacement throws after closing the old window (one shot). |

The test clock has two states. **Released** (on start and after a reset): it returns system UTC time, so a freshly deployed app behaves normally. **Pinned** (after `PUT /_test/clock`): it returns the pinned instant and does not tick. These endpoints need no token; they exist only in the test profile.

### 8.5 Implementation contract

1. Paths, fields, status codes and error codes **MUST** match this section exactly; the acceptance spec asserts them.
2. Cross-tenant access **MUST** return `404 NOT_FOUND`, never `403`.
3. Every response **MUST** carry an `X-Request-Id` header.
4. `/_test/*` **MUST** return `404` unless the test profile is active.
5. Authentication and the identity-kind check **MUST** run before payload validation, so a caller without the right token learns nothing from a `400`. After them, validation of the payload and of path fields (`400`) **MUST** run before any lookup (`404`, `409`, `422`), on every endpoint.

---

## 9. Deployment and submission

The spec asks for commands to deploy the app from a clean checkout, replay the fixture, and verify the expected results through the running app. This section fixes those commands and what runs behind them (ADR-009). There are two sets, and both are submission paths: **Compose mode** for a machine with Docker, and **local mode** for a machine with only Node.js 22.12+ or 24+. They run the same app code, migrations and feature files.

### 9.1 Deployment view

```mermaid
flowchart LR
    EV("<b>Evaluator</b><br/>Docker with Compose v2"):::actor
    subgraph DC["DOCKER COMPOSE PROJECT"]
        direction LR
        ACC("<b>acceptance</b><br/>Cucumber runner, on demand"):::step
        APP("<b>app</b><br/>Monolith, test profile, port 8080"):::module
        DB[("<b>db</b><br/>PostgreSQL 16, named volume")]:::store
        ACC -- "Business API + /_test" --> APP
        APP --> DB
    end
    EV -- "compose up" --> APP
    EV -- "compose run" --> ACC
    EV -. "curl localhost:8080" .-> APP
    class DC monolith
```

*Compose mode: three containers, one network. Only the app's port 8080 is published to the host.*

| Service | Image | Starts | Role |
| --- | --- | --- | --- |
| `db` | `postgres:16` | with `compose up` | The single database. Healthy when it accepts connections. |
| `app` | built from the repo | with `compose up`, after `db` is healthy | The monolith with `APP_PROFILE=test`. Applies migrations and seed data on start. Healthy when `GET /health` is `200`. |
| `acceptance` | built from `acceptance/Dockerfile` | only with `compose run` (Compose profile `verify`) | Cucumber runner (cucumber-js on Node.js). Plays both the operators and the telemetry gateway. It is the simulator: it sends the synthetic readings. |

**Local mode** runs the same three roles without containers: a real PostgreSQL from the `embedded-postgres` npm package on port 54329, the app as a Node process on port 8080, and cucumber-js on the host. Only the way the database and the processes start differs from Compose mode.

The local deployment runs the **test profile** on purpose, in both modes. The fixture is written at fixed times, and only the test profile lets the caller pin the clock. Until someone pins it the clock follows system time (§8.4), so the deployed app also works for manual use. A fixture run leaves the clock pinned at 10:24 on the fixture day; `POST /_test/reset` releases it and clears the data.

### 9.2 Commands

Run from the repository root. Each command passes when its exit code is 0; L2 stays in the foreground and has passed once it prints that it is ready. Use Compose mode on a machine with Docker and local mode on a machine without it.

**Compose mode.** Prerequisite: Docker with Compose v2.

| # | Purpose | Command | What it does |
| --- | --- | --- | --- |
| 1 | Deploy | `docker compose up --build --wait` | Builds the app image, starts `db` and `app`, applies migrations and seed data, and returns when both are healthy. |
| 2 | Replay the fixture and verify it | `docker compose run --rm acceptance fixture` | Runs `@fixture`: resets the app, sends the spec's rows in order at their arrival times, and asserts every expected result of both fixture tables through HTTP. |
| 3 | Verify all other requirements | `docker compose run --rm acceptance` | Runs every scenario except `@performance`. |
| 4 | Latency probe (optional) | `docker compose run --rm acceptance performance` | Runs `@performance` on its own. |
| 5 | Tear down | `docker compose down --volumes` | Stops the containers and deletes the database volume. |

**Local mode.** Prerequisite: Node.js 22.12+ or 24+ with npm (the `engines` range of `package.json`). No Docker.

| # | Purpose | Command | What it does |
| --- | --- | --- | --- |
| L1 | Install | `npm ci` | Installs the app, the acceptance runner (an npm workspace under `acceptance/`) and the embedded PostgreSQL binaries. Needs network access. |
| L2 | Deploy | `npm run start:local` | Builds the app, starts embedded PostgreSQL on a fresh data directory, starts the app with `APP_PROFILE=test`, applies migrations and seed data, and prints that it is ready once `GET /health` is `200`. It stays in the foreground: run L3 to L5 in a second terminal. |
| L3 | Replay the fixture and verify it | `npm run acceptance:local -- fixture` | The same run as command 2, against the app of L2 at `http://localhost:8080`. |
| L4 | Verify all other requirements | `npm run acceptance:local` | Runs every scenario except `@performance`. |
| L5 | Latency probe (optional) | `npm run acceptance:local -- performance` | Runs `@performance` on its own. |
| L6 | Tear down | `Ctrl+C` in the terminal of L2 | Stops the app and embedded PostgreSQL. The next start deletes the data directory. |

- **Replay and verify are one command.** The fixture's checks belong to moments: A3 has no reading at 10:10 and a stale one at 10:20. Verification must happen between replay steps, so one run does both.
- **Results can be inspected by hand.** The runner resets the app before each scenario, never after. When command 2 or L3 ends, the app still holds the fixture's final state with the clock pinned at 10:24: `curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history` returns the four readings of the spec's last table.
- **`acceptance:local` attaches or starts.** When an app already answers `GET /health` with `200` at `APP_BASE_URL`, `npm run acceptance:local` runs against it and leaves it running, as in L3 to L5. When none answers, it starts embedded PostgreSQL and the app itself, runs the suite and stops both; the final state is then gone when the command ends.
- **Ports in local mode.** The app listens on 8080 and embedded PostgreSQL on 54329 (`PORT` and `LOCAL_DB_PORT`, §9.3). A local start that finds either port taken fails at once with a message that names the port.
- **Which set was run.** The quality gate ([docs/agents/gate.md](../docs/agents/gate.md)) uses Compose mode when Docker is present and local mode otherwise. `README.md` says which set was run during the build; a set that could not be run there is marked unverified.
- **Reports.** The runner prints each step with pass or fail and writes an HTML and a JSON report to `acceptance/reports/`. `compose.yaml` bind-mounts that folder into the runner, so the reports remain on the host after the container is removed. In local mode the runner writes there directly.

### 9.3 Configuration

All configuration is environment variables: set in `compose.yaml` in Compose mode, defaulted by the start script in local mode. Nothing is hard-coded; a value set in the environment wins over the default.

| Variable | Local value | Meaning |
| --- | --- | --- |
| `APP_PROFILE` | `test` | `test` enables `/_test/*` and the settable clock. Any other value uses the system clock and `/_test/*` returns `404`. The app logs the active profile at start. |
| `DATABASE_URL` | the `db` service; in local mode, the embedded PostgreSQL on `LOCAL_DB_PORT` | PostgreSQL connection. |
| `PORT` | `8080` | Port the app listens on. |
| `LOCAL_DB_PORT` (local mode only) | `54329` | Port of the embedded PostgreSQL. |
| `TENANT_A_TOKEN`, `TENANT_B_TOKEN`, `GATEWAY_TOKEN` | `tenant-a-token`, `tenant-b-token`, `telemetry-gateway-token` | The three identities of §8.1. |
| `FRESHNESS_WINDOW` | `PT5M` | Freshness threshold (ADR-006). |
| `MAX_FUTURE_SKEW` | `PT30S` | Device clock tolerance (A-10). |
| `APP_BASE_URL` (acceptance only) | `http://app:8080`; in local mode, `http://localhost:8080` | Where the runner finds the app. |

### 9.4 Implementation stack

The app is built in **TypeScript on Node.js 22** (ADR-011): Fastify for HTTP, `pg` with hand-written SQL, versioned SQL migrations applied on start, Vitest, StrykerJS and dependency-cruiser. The stack was the last open decision of the architecture phase.

Nothing else in this document depends on the stack: the acceptance suite sees only HTTP. How to change the app, and the quality gate every change must pass, are in [AGENTS.md](../AGENTS.md) and the documents it indexes under [docs/agents/](../docs/agents).

### 9.5 Implementation contract

1. The repository **MUST** contain a `compose.yaml` with exactly the services `db`, `app` and `acceptance` of §9.1.
2. The commands of §9.2 **MUST** work as written from a clean checkout: the Compose-mode set on a machine with only Docker and Compose v2, the local-mode set on a machine with only Node.js 22.12+ or 24+ and npm. The top-level `README.md` **MUST** list both sets and **MUST** say which were run during the build and which were not.
3. `docker compose up --build --wait` **MUST NOT** return before `GET /health` is `200`, and `npm run start:local` **MUST NOT** print that it is ready before then.
4. The acceptance runner, in both modes, **MUST** reach the app only over HTTP and **MUST** exit non-zero when any step fails.
5. The runner **MUST** reset the app before each scenario and **MUST NOT** reset it after the last one.
6. Scenarios **MUST** run one at a time, in file order; they share one app and one clock.
7. One `npm ci` at the repository root **MUST** install everything the local-mode commands need, the acceptance runner included.
8. `npm run acceptance:local` **MUST** run against an app that already answers `GET /health` with `200` at `APP_BASE_URL` and **MUST** leave that app running. When none answers, it **MUST** start embedded PostgreSQL and the app itself and stop both when the run ends.
9. A local start **MUST** use a fresh database, and **MUST** fail with a message naming the port when the app's or the database's port is already taken.

---

## 10. Architecture decision records

| ADR | Decision | One-line reason |
| --- | --- | --- |
| [ADR-001](adr/ADR-001-modular-monolith.md) | Adopt a modular monolith | Simple to deploy, atomic replacement, seams for later extraction. |
| [ADR-002](adr/ADR-002-relational-database.md) | Use a relational database (PostgreSQL) | The rules are constraints; let the database guarantee them. |
| [ADR-003](adr/ADR-003-temporal-source-assignment.md) | Model temporal source assignments | Half-open windows decide every boundary case. |
| [ADR-004](adr/ADR-004-idempotency-by-constraint.md) | Enforce idempotency with a DB constraint | Correct under concurrent retries without locks. |
| [ADR-005](adr/ADR-005-latest-from-active-source.md) | Derive latest from the active source | Replacement resets monitoring with no extra step. |
| [ADR-006](adr/ADR-006-freshness-at-query-time.md) | Calculate freshness at query time | Status depends on now; storing it would go stale. |
| [ADR-007](adr/ADR-007-injectable-clock.md) | Use an injectable clock | Deterministic fixture replay over HTTP. |
| [ADR-008](adr/ADR-008-tenant-scoped-access.md) | Enforce tenant-scoped access | Shared DB, tenant from token, 404 across tenants. |
| [ADR-009](adr/ADR-009-compose-deployment-and-verification.md) | Deploy with Docker Compose, verify with the acceptance suite | One prerequisite, Docker or else Node.js; one source of truth for the fixture. |
| [ADR-010](adr/ADR-010-row-lock-ordering.md) | Serialise replacement and ingestion with ordered row locks | No reading outside its window, and no deadlock. |
| [ADR-011](adr/ADR-011-typescript-node-stack.md) | Build the app in TypeScript on Node.js | One toolchain with the acceptance runner; raw SQL keeps the locks visible. |

---

## 11. Traceability

| Spec requirement | FR / NFR | Flow | Edge cases | ADR | Feature |
| --- | --- | --- | --- | --- | --- |
| 1. Register | FR-1 | A | E-14, E-19, E-22, E-28, E-33 | 003, 008 | `01_register` |
| 2. Latest and history | FR-2 | B, C | E-4, E-21 | 005 | `02_ingest`, `03_monitor` |
| 3. Freshness | FR-3 | C | E-1, E-5, E-6 | 006, 007 | `03_monitor` |
| 4. Duplicates and late | FR-4 | B | E-2, E-3, E-4, E-18, E-32 | 003, 004 | `02_ingest`, `05_replace`, `nfr/consistency` |
| 5. Tenant access | FR-5 | A, C, D | E-7, E-26 | 008 | `04_tenant_access` |
| 6. Replace | FR-6 | D | E-8 to E-13, E-19, E-23 to E-25, E-27 to E-30, E-33 | 001, 003, 010 | `05_replace`, `nfr/consistency` |
| 7. Monitoring after replacement | FR-7 | C | E-20, E-31 | 005 | `05_replace` |
| Fixture, both tables | all | all | — | — | `fixture/assessment_fixture` |
| Fixture: controllable clock | NFR-6 | — | — | 007 | every feature that depends on time (`the clock is …`) |
| Intro: local app, API or screen | NFR-7 | — | — | 001, 009 | §8, §9 |
| Intro: synthetic data, simulated readings | — | B | — | 009 | `readings arrive:` steps, sent by the acceptance runner (§9.1) |
| Intro: two test identities, one per tenant | NFR-2 | — | E-26 | 008 | `04_tenant_access`, `nfr/authentication` |
| Submission: deploy, replay, verify | NFR-7 | — | — | 009 | §9.2 commands 1 and 2 (Compose mode), L1 to L3 (local mode) |
