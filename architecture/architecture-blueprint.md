# Inverter Monitoring: Architecture Blueprint

**What this is.** The design for the inverter monitoring app in [spec/AI - SSE Assessment.md](../spec/AI%20-%20SSE%20Assessment.md): register an inverter, ingest its power readings, show the latest reading and history, and replace its telemetry source, for two tenants.

**Who it is for.** Engineers reviewing the design, and coding agents implementing it.

**How to use it.**

- Every section ends with an *Implementation contract*. Each **MUST** is an acceptance criterion.
- The requirements are BDD scenarios in [acceptance/](../acceptance/README.md). They are written to be automated with Cucumber in the build phase and become the definition of done then.
- **Status: architecture phase.** Nothing is implemented; this document is under review.
- Anything this document does not decide is an open question to raise, not a gap to fill by guessing.
- Where this blueprint and the spec disagree, the spec wins and the blueprint is corrected.

**Files.**

| File | Read by | Purpose |
| --- | --- | --- |
| `blueprint/architecture-blueprint.md` | agents, engineers | This document: the source of truth for design. |
| `blueprint/adr/ADR-00n-*.md` | agents, engineers | One decision per file. |
| `acceptance/features/**/*.feature` | agents, engineers | Requirements as BDD scenarios, ready to automate. |
| `blueprint/index.html` | humans only | Diagram-heavy view of this document. Agents skip it. |
| `blueprint/mermaid-theme.css` | humans only | Look of the Mermaid diagrams in the VS Code preview. Agents skip it. |

## Contents

1. [Requirements as executable BDD](#1-requirements-as-executable-bdd)
2. [Assumptions](#2-assumptions)
3. [Key considerations](#3-key-considerations)
4. [High-level architecture](#4-high-level-architecture)
5. [Database design (LLD)](#5-database-design-lld)
6. [Business flows](#6-business-flows)
7. [Edge cases](#7-edge-cases)
8. [API contracts](#8-api-contracts)
9. [Architecture decision records](#9-architecture-decision-records)
10. [Traceability](#10-traceability)

---

## 1. Requirements as executable BDD

Requirements are Gherkin scenarios in [acceptance/features](../acceptance/features), with minimal wording and the fixture's own table shapes. Their step vocabulary is listed in [acceptance/README.md](../acceptance/README.md). In the build phase they will run as below: step definitions call the app over HTTP only, so the same spec verifies any implementation stack.

```mermaid
flowchart LR
    F("<b>Feature files</b><br/>Gherkin, tables"):::step --> S("<b>Step definitions</b><br/>build phase, HTTP only"):::step
    S --> API("<b>Running app</b><br/>test profile"):::module
    S -. "PUT /_test/clock<br/>POST /_test/reset<br/>POST /_test/faults" .-> API
    API --> DB[("<b>PostgreSQL</b>")]:::store
```

*The spec will own the clock through a test-only endpoint, so the fixture replays at exact times.*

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
| NFR-1 | UTC everywhere | Timestamps stored as UTC instants and returned with `Z`. Input needs an offset; a timestamp without one is rejected. | `nfr/utc.feature` |
| NFR-2 | Authentication | Every business endpoint requires a valid bearer token. `/health` is open. | `nfr/authentication.feature` |
| NFR-3 | Consistency | Concurrent duplicates store one row. Concurrent replacements leave one active source. A failed replacement changes nothing. | `nfr/consistency.feature` |
| NFR-4 | Operability | One error shape `{code, message}`. Every response has `X-Request-Id`. Logs are structured and include request ID and tenant. | `nfr/operability.feature` |
| NFR-5 | Performance (small scale) | Single local instance, sequential calls: p95 ingest ≤ 200 ms, latest ≤ 100 ms, history of 200 readings ≤ 200 ms. | `nfr/performance.feature` |
| NFR-6 | Testability | All time comes from an injectable clock; the test profile exposes clock, reset and fault endpoints. | ADR-007; every feature |
| NFR-7 | Deployability | From a clean checkout: one command starts app and database; one command replays the fixture. | Submission script |
| NFR-8 | Modularity | Module boundaries in §4.3 are checked by an architecture test in the build. | Architecture test |

### 1.3 Implementation contract

1. In the build phase, every scenario in `acceptance/features` **MUST** be automated with Cucumber and pass against the app started with the test profile.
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
| A-8 | The telemetry system issues source IDs that are unique across all tenants. | `telemetry_source_id` is globally unique. "Unused" means never assigned to any asset before. |
| A-9 | Power is a non-negative whole number of watts. | `power_watts BIGINT CHECK (>= 0)`; `powerKw = watts / 1000`, not rounded. |
| A-10 | Device clocks are synchronised (NTP) to within 30 seconds. | Readings measured more than 30 s after server time are rejected as `FUTURE_MEASUREMENT`. |
| A-11 | One region, one instance, no high availability. | Correctness relies on database constraints and row locks, which also hold if instances are added later. |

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
| K-4.3 | Ingestion races a replacement. | Ingestion locks the assignment row `FOR SHARE`; replacement locks it `FOR UPDATE` and reads the clock after locking. They serialise. |
| K-4.4 | A device clock runs ahead. | Reject readings measured > 30 s after server time. Refuse a replacement whose instant would exclude a reading already stored for the old source (`REPLACEMENT_CONFLICT`). |
| K-4.5 | Two readings share `measured_at`. | Latest tie-break: `received_at`, then `id`, both descending. |
| K-4.6 | Cross-tenant probing of IDs. | Another tenant's asset returns `404`, the same as a missing one (ADR-008). |
| K-4.7 | Clients supplying times. | `received_at`, registration time and replacement time are server-assigned from the clock. Clients supply only `measured_at`. |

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
| **Asset Management** | `register(tenant, plantId, assetId, sourceId)` · `replace(tenant, assetId, newSourceId)` · `get(tenant, assetId)` · `resolveAssignment(sourceId, measuredAt)` | `inverter_assets`, `telemetry_source_assignments` | `plants` |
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
    AM -.-> T1
    TI ==> T4
    TI -- "resolveAssignment()" --> AM
    MON -.-> T2 & T3 & T4
```

*Thick arrow: writes (owns). Dotted: reads. A module never writes a table it does not own.*

Suggested layout (stack-neutral):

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
2. Each module **MUST** live in its own top-level package and expose a public interface. Other modules call that interface, never its internals.
3. A module **MUST NOT** write another module's tables (§4.3). An architecture test **MUST** fail the build on a violation.
4. Every request except `/health` and `/_test/*` **MUST** pass authentication before reaching a module.
5. Every query on tenant-owned data **MUST** be filtered by the caller's `tenant_id` from the token, never from the request body or path.
6. Modules **MUST NOT** read the system time. All "now" values **MUST** come from the Clock Provider.
7. All timestamps **MUST** be stored and compared in UTC.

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
        text telemetry_source_id UK "used once, ever"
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
  FOREIGN KEY (tenant_id, asset_pk) REFERENCES inverter_assets (tenant_id, id)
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
  FOREIGN KEY (tenant_id, assignment_id) REFERENCES telemetry_source_assignments (tenant_id, id)
);
CREATE INDEX ix_readings_history ON telemetry_readings (asset_pk, measured_at, received_at, id);
CREATE INDEX ix_readings_latest  ON telemetry_readings (assignment_id, measured_at DESC, received_at DESC, id DESC);
```

### 5.3 Rules the database enforces

| Business rule | Constraint |
| --- | --- |
| Asset ID unique within a tenant | `UNIQUE (tenant_id, asset_id)` |
| Source ID new and unused | `UNIQUE (telemetry_source_id)` on assignments |
| One active source per asset | `ux_one_active_assignment` (partial unique index) |
| Windows never empty | `CHECK (valid_to > valid_from)` |
| One stored reading per (source, event) | `UNIQUE (telemetry_source_id, event_id)` |
| Zero allowed, negative not | `CHECK (power_watts >= 0)` |
| No row references another tenant's row | Composite FKs on `(tenant_id, …)` |

### 5.4 Key queries

```sql
-- Ingestion: resolve and lock the assignment (Flow B)
SELECT id, tenant_id, asset_pk, valid_from, valid_to
FROM telemetry_source_assignments
WHERE telemetry_source_id = :source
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
```

### 5.5 Implementation contract

1. The schema **MUST** include every constraint in §5.3. Application checks may come first for clear errors, but the constraints are the guarantee.
2. Every connection **MUST** use time zone `UTC`; every time column **MUST** be `TIMESTAMPTZ`.
3. Migrations **MUST** be versioned and applied automatically on start.
4. Seed data **MUST** create Tenant A with plant `P-A` and Tenant B with plant `P-B`.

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
    AI -- Yes --> SI{"Source never used?"}:::decision
    SI -- No --> E409b("<b>409</b> SOURCE_IN_USE"):::reject
    SI -- Yes --> TX("Insert asset + assignment<br/>[now, open) in one transaction"):::persist
    TX --> OK("<b>201</b> Created, status NO_READING"):::step
```

**Contract.**

1. Registration **MUST** create the asset and its first assignment `[clock.now(), NULL)` in one transaction.
2. Asset ID **MUST** be unique within the tenant; source ID **MUST** be unique across all tenants and all time.
3. A unique-constraint violation from a race **MUST** map to the same `409` code as the pre-check.

### Flow B: Telemetry ingestion

```mermaid
flowchart TB
    RCV("POST /telemetry/readings"):::step --> V{"Gateway token and<br/>payload valid?"}:::decision
    V -- "No token" --> E401("<b>401</b>"):::reject
    V -- "Bad payload" --> E400("<b>400</b> INVALID_REQUEST"):::reject
    V -- Yes --> FIND("Find assignment of source<br/>FOR SHARE"):::step
    FIND --> K{"Source known?"}:::decision
    K -- No --> U("<b>422</b> UNKNOWN_SOURCE"):::reject
    K -- Yes --> W{"valid_from ≤ measured_at<br/>#lt; valid_to?"}:::decision
    W -- No --> O("<b>422</b> OUTSIDE_ASSIGNMENT_WINDOW"):::reject
    W -- Yes --> FU{"measured_at ≤ now + 30 s?"}:::decision
    FU -- No --> F("<b>422</b> FUTURE_MEASUREMENT"):::reject
    FU -- Yes --> INS("INSERT … ON CONFLICT DO NOTHING<br/>received_at = now"):::persist
    INS --> D{"Row inserted?"}:::decision
    D -- Yes --> A201("<b>201</b> ACCEPTED"):::step
    D -- No --> A200("<b>200</b> DUPLICATE, stored row unchanged"):::step
```

**Contract.**

1. Ingestion **MUST** match a reading to an asset through the assignment whose window contains `measured_at`, never through the asset's current source.
2. The window check **MUST** be half-open: `valid_from <= measured_at < valid_to`, null `valid_to` meaning open.
3. Duplicate detection **MUST** rely on the unique constraint, not a read-then-write check.
4. A duplicate **MUST NOT** change the stored reading, even if its payload differs.
5. A late reading **MUST** be stored and **MUST NOT** become latest unless it is the newest by `measured_at`.
6. `powerWatts = 0` **MUST** be accepted; negative **MUST** be `400`.
7. `measuredAt` without a UTC offset **MUST** be `400`; with an offset it **MUST** be stored as the same instant.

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

### Flow D: Replace inverter

```mermaid
flowchart TB
    RQ("POST /inverters/{assetId}/replace"):::step --> BEG("BEGIN; lock asset FOR UPDATE<br/>scoped to caller's tenant"):::step
    BEG --> AS{"Asset found?"}:::decision
    AS -- No --> E404("<b>404</b> NOT_FOUND<br/>nothing changed"):::reject
    AS -- Yes --> SU{"New source never used?"}:::decision
    SU -- No --> E409("<b>409</b> SOURCE_IN_USE"):::reject
    SU -- Yes --> LK("Lock active assignment FOR UPDATE<br/>T = clock.now()"):::step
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
    AM->>DB: SELECT asset WHERE tenant=A AND asset_id=A1 FOR UPDATE
    AM->>DB: S4 unused?
    AM->>DB: SELECT active assignment FOR UPDATE
    AM->>CLK: now()
    CLK-->>AM: T = 10:21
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

1. Replacement **MUST** run in one transaction: lock asset, check, close old window at `T`, open new window at `T`, commit.
2. `T` **MUST** be read from the clock after the locks are held.
3. The asset ID **MUST NOT** change; history **MUST** keep readings of both sources.
4. A denied, rejected or failed replacement **MUST** leave assets and assignments unchanged.
5. Of two concurrent replacements of one asset, at most one **MUST** succeed at a given instant; the other gets `409`. There **MUST** never be two active assignments.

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
| E-12 | Concurrent replacement requests | One succeeds, the other `409`; one active assignment | Asset row lock + partial unique index + `CHECK` | `nfr/consistency` |
| E-13 | Replacement transaction fails | Roll back all changes | Single transaction | `nfr/consistency` (fault injection) |
| E-14 | Reading measured before registration | Reject `422 OUTSIDE_ASSIGNMENT_WINDOW` | First window starts at registration | `02_ingest` |
| E-15 | Unknown source | Reject `422 UNKNOWN_SOURCE` | No assignment row | `02_ingest`, `04_tenant_access` |
| E-16 | Measured > 30 s in the future | Reject `422 FUTURE_MEASUREMENT` | Skew tolerance | `02_ingest` (`@beyond-spec`) |
| E-17 | Timestamp with offset / without | Normalised to UTC / `400` | Strict ISO-8601 parsing | `nfr/utc` |
| E-18 | Same event sent 10 times at once | One row: 1 × `201`, 9 × `200` | Unique constraint | `nfr/consistency` |
| E-19 | Replace with a source in use, retired, or already active | `409 SOURCE_IN_USE`; nothing changes | `UNIQUE (telemetry_source_id)` | `05_replace` |
| E-20 | Late old-source reading after replacement | History updated; latest stays `NO_READING` | Latest uses active assignment only | `05_replace`, fixture |
| E-21 | Two readings, same source, same `measured_at` | Latest is the later received | Tie-break `received_at`, `id` | Unit test |
| E-22 | Same asset ID in another tenant | Allowed | `UNIQUE (tenant_id, asset_id)` | `01_register` (`@beyond-spec`) |
| E-23 | Ingestion and replacement race | Serialised; stored readings always inside their window | `FOR SHARE` vs `FOR UPDATE`, `T` read after lock | Integration test |

---

## 8. API contracts

The API gives priority to correctness over UI. JSON over HTTP, UTF-8. Times are ISO-8601 with `Z` in responses.

### 8.1 Endpoints

| Method | Path | Caller | Purpose | Success |
| --- | --- | --- | --- | --- |
| `POST` | `/plants/{plantId}/inverters` | operator | Register inverter | `201` |
| `GET` | `/inverters/{assetId}` | operator | Asset details and assignment history | `200` |
| `GET` | `/inverters/{assetId}/latest` | operator | Monitoring status | `200` |
| `GET` | `/inverters/{assetId}/history` | operator | Reading history, oldest first | `200` |
| `POST` | `/inverters/{assetId}/replace` | operator | Replace telemetry source | `200` |
| `POST` | `/telemetry/readings` | gateway | Ingest one reading | `201` / `200` |
| `GET` | `/health` | anyone | Liveness | `200` |

Authentication: `Authorization: Bearer <token>`. Operator tokens map to one tenant; the gateway token is a service identity with no tenant. Local tokens: `tenant-a-token`, `tenant-b-token`, `telemetry-gateway-token` (configuration, not code).

### 8.2 Payloads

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
| 401 | `UNAUTHENTICATED` | Missing, unknown or wrong-kind token |
| 404 | `NOT_FOUND` | Plant or asset not in the caller's tenant (or not existing) |
| 409 | `ASSET_ID_TAKEN` | Asset ID already exists in the tenant |
| 409 | `SOURCE_IN_USE` | Source ID was ever assigned |
| 409 | `REPLACEMENT_CONFLICT` | Replacement at the same instant as the current window's start, or the old source already has a reading at or after `T` |
| 422 | `UNKNOWN_SOURCE` | Reading for a source never assigned |
| 422 | `OUTSIDE_ASSIGNMENT_WINDOW` | Reading measured outside its source's window |
| 422 | `FUTURE_MEASUREMENT` | Reading measured more than 30 s after server time |
| 500 | `INTERNAL` | Unexpected failure; transaction rolled back |

### 8.4 Test-support API (test profile only)

| Method | Path | Body | Effect |
| --- | --- | --- | --- |
| `POST` | `/_test/reset` | — | Truncate data, re-seed tenants and plants, clear faults. |
| `PUT` | `/_test/clock` | `{ "now": "2026-01-15T10:21:00Z" }` | Set the clock; it stays fixed until set again. |
| `POST` | `/_test/faults` | `{ "point": "replacement.after-close-old" }` | Next replacement throws after closing the old window (one shot). |

### 8.5 Implementation contract

1. Paths, fields, status codes and error codes **MUST** match this section exactly; the acceptance spec asserts them.
2. Cross-tenant access **MUST** return `404 NOT_FOUND`, never `403`.
3. Every response **MUST** carry an `X-Request-Id` header.
4. `/_test/*` **MUST** return `404` unless the test profile is active.

---

## 9. Architecture decision records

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

---

## 10. Traceability

| Spec requirement | FR | Flow | Edge cases | ADR | Feature |
| --- | --- | --- | --- | --- | --- |
| 1. Register | FR-1 | A | E-14, E-19, E-22 | 003, 008 | `01_register` |
| 2. Latest and history | FR-2 | B, C | E-4, E-21 | 005 | `02_ingest`, `03_monitor` |
| 3. Freshness | FR-3 | C | E-1, E-5, E-6 | 006, 007 | `03_monitor` |
| 4. Duplicates and late | FR-4 | B | E-2, E-3, E-4, E-18 | 004 | `02_ingest`, `nfr/consistency` |
| 5. Tenant access | FR-5 | A, C, D | E-7 | 008 | `04_tenant_access` |
| 6. Replace | FR-6 | D | E-8 to E-13, E-19, E-23 | 001, 003 | `05_replace`, `nfr/consistency` |
| 7. Monitoring after replacement | FR-7 | C | E-20 | 005 | `05_replace` |
| Fixture | all | all | — | — | `fixture/assessment_fixture` |
