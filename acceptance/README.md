# Acceptance spec (BDD)

Functional and non-functional requirements as Gherkin scenarios. They are automated with Cucumber (cucumber-js on Node.js): the step definitions are in `steps/`, their helpers in `support/`, and `run.mjs` is the runner.

```text
features/
  fixture/      the assessment fixture, row for row
  functional/   FR-1 … FR-7, one file per requirement area
  nfr/          NFR-1 … NFR-5
steps/          step definitions, one file per group of step phrases
support/        the world, hooks and helpers (HTTP, tables, times)
run.mjs         the runner: nothing, `fixture`, `performance` or feature file paths
```

## Running

The suite runs against the deployed app, over HTTP only, in either of two modes (blueprint §9, ADR-009). Both are submission paths. In Compose mode it is the `acceptance` service of the Compose project. In local mode, on a machine without Docker, it is cucumber-js on the host.

| Compose mode | Local mode | Runs |
| --- | --- | --- |
| `docker compose run --rm acceptance fixture` | `npm run acceptance:local -- fixture` | `@fixture`: replays the spec's fixture and verifies every expected result. |
| `docker compose run --rm acceptance` | `npm run acceptance:local` | Everything except `@performance`. |
| `docker compose run --rm acceptance performance` | `npm run acceptance:local -- performance` | `@performance` on its own. |

Deploy first: `docker compose up --build --wait`, or `npm ci` and then `npm run start:local` in another terminal. `npm run acceptance:local` runs against an app that already answers `GET /health` at `APP_BASE_URL` and leaves it running; when none answers it starts its own app and database and stops them at the end.

Scenarios run one at a time, in file order. The runner resets the app before each scenario and never after, so the last scenario's state can be inspected by hand. Reports go to `acceptance/reports/`.

## Tags

| Tag | Meaning |
| --- | --- |
| `@functional` / `@nfr` | Functional requirement / non-functional requirement. Every feature has one of the two. |
| `@fixture` | The spec's acceptance fixture, verbatim. |
| `@FR-1` … `@FR-7` | Spec requirements 1–7. |
| `@NFR-1` … `@NFR-5` | Blueprint §1.2. |
| `@beyond-spec` | Behaviour this design adds on top of the spec. |
| `@performance` | Latency probe; run on its own. |

## Conventions

- **Times.** `10:08` and `10:13:01` are UTC on the fixture day, **2026-01-15**. Step definitions send full instants (`2026-01-15T10:08:00Z`) and compare times as parsed instants, not as strings.
- **Start state.** Before each scenario the runner calls `POST /_test/reset`: Tenant A owns plant `P-A`, Tenant B owns plant `P-B`, no inverters, clock released.
- **Identities.** `Tenant A` and `Tenant B` use `tenant-a-token` and `tenant-b-token`. Readings are sent with `telemetry-gateway-token` unless a step names another caller.
- **Reading state.** State is read as Tenant A unless a table has a `tenant` column.
- **Power.** `kW` is compared as a number: `40` matches `40` and `40.0`.
- **Tables.** A column left out of a table is not checked. A blank cell in `kW`, `measured` or `to` means null. A blank `code` cell means no error code is expected.

## Step vocabulary

Every scenario uses only these phrases.

### Clock, registration, replacement

| Phrase | Meaning |
| --- | --- |
| `the clock is 10:21` | Pin the app's test clock (blueprint §8.4). |
| `Tenant A registered A1 with source S1` / `Tenant A registered:` | Register under the tenant's seeded plant; must succeed (`201`). |
| `Tenant A registers A1 with source S1` | The action under test, under the tenant's seeded plant. The next step asserts the outcome. |
| `Tenant A registers A1 under plant P-B with source S1` | The same, under the named plant. |
| `Tenant A replaces the source of A1 with S4` | The action under test. The next step asserts the outcome. |
| `Tenant A replaced the source of A1 with S4 at 10:21` | Pin the clock to 10:21, then replace; must succeed (`200`). |
| `Tenant A replaces the source of A1 with S4 and S5 at once` | Two replacement requests sent concurrently. |
| `the next replacement fails after closing the old assignment` | Arm the fault `replacement.after-close-old` (blueprint §8.4). |

### Readings

| Phrase | Meaning |
| --- | --- |
| `readings arrive:` | Post each row in order. `arrival` pins the clock first. Optional `expect`: `accepted` (201), `duplicate` (200), `rejected` (422) or `invalid` (400). Without `expect` the row must be accepted or a duplicate. Optional `code` is the error code. |
| `S1 reports e1 measured "18:08:00+08:00" with 40000 W` | Post one reading whose `measuredAt` is the fixture day followed by `T` and the quoted text, sent as written. |
| `S1 sends e1 measured 10:08 with 40000 W 10 times at once` | The same reading in concurrent requests. |
| `200 readings from S1 arrive one after another` | Sequential readings with event IDs `p1` … `p200`, 1000 W, measured one second apart and ending at the clock time. |
| `Tenant B sends a reading for S1 as e9 measured 10:09 with 99000 W` | Post one reading with that tenant's operator token instead of the gateway token. |
| `the latest of A1 is read 100 times` / `the history of A1 is read 50 times` | Sequential reads, timed. |

### Raw requests

| Phrase | Meaning |
| --- | --- |
| `an anonymous caller sends GET /health` | The request with no `Authorization` header. A `POST` carries an empty JSON object. |
| `a caller with token "forged" sends GET /inverters/A1` | The request with that bearer token. A `POST` carries an empty JSON object. |
| `Tenant B requests the details of A1` | `GET /inverters/A1`, `/latest` or `/history` for `details`, `latest` or `history`. |

### Outcomes

| Phrase | Meaning |
| --- | --- |
| `the response is 201` | HTTP status of the last request. |
| `the request is denied` | `404 NOT_FOUND` (cross-tenant, ADR-008). |
| `it is rejected with 409 SOURCE_IN_USE` | Status and error code of the last request. |
| `the reading is accepted` / `the reading is invalid` | `201 ACCEPTED` / `400 INVALID_REQUEST`. |
| `1 accepted and 9 duplicates` | Count of `201` and `200` among the concurrent requests. |
| `exactly one replacement succeeds` | One `200`; every other response is `409`. |
| `the error has a code and a message` | The body is `{ code, message }`. |
| `the response has header X-Request-Id` | The header is present and not empty. |
| `p95 response time is at most 200 ms` | 95th percentile of the timed requests in the previous step. |

### State

| Phrase | Meaning |
| --- | --- |
| `latest readings are:` | Check `/latest` per row. Optional `at` pins the clock first. Optional `source` is the active source. |
| `history of A1 is:` | The exact history, oldest first: these rows and no others. |
| `A1 has no history` | The history is empty. |
| `A1 has assignments:` | The asset's source windows in order, exactly. A blank `to` means still active. |
| `A1 has one active source S4` | The asset's active source is S4 and no other window is open. |
| `A1 has exactly one active source` | Exactly one window is open, whichever source won. |
| `Tenant B is denied the details, latest and history of A1` | All three requests return `404 NOT_FOUND`. |
