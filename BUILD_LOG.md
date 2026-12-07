# Build log

## Result

Written at the end of the unattended overnight run on 2026-12-08, for the owner. It sits at the top so it is read first. Everything below it was already in this log and is unchanged.

> **Update after exploratory testing (later on 2026-12-08). The numbers in this section are from before it; these are the current ones.**
>
> Five exploratory testers then probed the running app (see "Exploratory testing" near the end of this log). They found no tenant isolation breach, no corrupted data and no 500 from a business endpoint. They did find seven issues, X-1 to X-7. Four were fixed, each with a failing test first (X-1 to X-4), one was partly fixed (X-7, test profile only), and two are open questions for the owner (X-5 and X-6). Details are in "Exploratory testing - fixes".
>
> `npm run gate -- --local` was run again on the fixed code by the coordinating session: exit 0, "GATE PASSED: all five stages are green. Stage 5 mode: local."
>
> | Stage | Result on the fixed code |
> | --- | --- |
> | 1 Build | Passed. |
> | 2 Unit tests | Passed. 28 files, 797 tests. |
> | 3 Coverage of critical code | Passed at 100%: statements 288/288, branches 226/226, functions 69/69, lines 283/283. |
> | 4 Mutation testing | Passed with a score of 100.00%: 895 killed, 0 survived, 0 timeouts, 0 uncovered, 9 runtime errors (the same 9 as before). |
> | 5a Integration tests | Passed. 10 files, 270 tests. |
> | 5b Acceptance | Passed. 56 of 56 scenarios, 336 of 336 steps. |
>
> Also on the fixed code, against a separate instance: an independent re-check of X-1 to X-4 over raw sockets passed 50 of 50 checks; the fixture passed (2 of 2 scenarios, 28 of 28 steps); the `@performance` probe passed (2 of 2 scenarios; p95 1.5 ms for latest and 4.1 ms for history).
>
> **Open for the owner:**
> - **X-5:** asset IDs `.` and `..` are valid under blueprint §8.2 but unreachable from clients that normalise paths. Recommended: refuse an identifier made only of dots (a blueprint change).
> - **X-6:** a source whose clock runs ahead by more than its reporting interval keeps its own replacement refused while it reports. The app follows the blueprint; ADR-003 now states this cost. Changing it means changing Flow D contract 1 and one `@beyond-spec` scenario.
> - **X-7, remaining part:** `POST /_test/reset` can still fail with a deadlock when it races ingestion (test profile only; the acceptance runner never does this).
> - The `measuredAt` offset question in point 5 below.
> - Compose mode is still unrun.

**In short: the app is built (milestones M0 to M7 of AGENTS.md), and the full quality gate passes in local mode. Compose mode (Docker) was never run, because Docker is not installed on this machine.** Nothing was committed. All work is uncommitted in the working tree.

### 1. Quality gate: green in local mode

At the end of the night I ran `npm run gate -- --local` once more on the final code. It exited 0 and printed "GATE PASSED: all five stages are green. Stage 5 mode: local." My numbers match the latest entries in this log ("Final fix 2" and "M7 - independent verification, attempt final-3").

| Stage | Result of the final run |
| --- | --- |
| 1 Build (`npm run build`) | Passed. ESLint and `tsc` report no errors. The architecture test reports "no dependency violations found (48 modules, 124 dependencies cruised)" and "SQL ownership check passed (39 source files)". The app compiles. |
| 2 Unit tests (`npm run test:unit`) | Passed. 25 files, 598 tests, none skipped or focused. |
| 3 Coverage of critical code (`npm run coverage`) | Passed at 100% on every measure: statements 228/228, branches 180/180, functions 61/61, lines 223/223. |
| 4 Mutation testing (`npm run mutation`) | Passed with a score of 100.00% (break threshold 85). Of 747 mutants, 738 were killed and 0 survived, with 0 timeouts and 0 uncovered. The other 9 are runtime errors, which Stryker leaves out of the score. Each one crashes on test-file import, so it can never go unnoticed: 8 are in `createTokenTable` (`src/api/auth/auth.ts:40`) and 1 is `MIN_INSTANT` (`src/platform/time/instant.ts:21`). |
| 5a Integration tests (`npm run test:integration`) | Passed. 8 files, 186 tests: the tie-break (E-21), ingestion racing a replacement (E-23), the deadlock and serialization retry (E-27), every constraint of blueprint §5.3, and `/_test/*` answering 404 outside the test profile. |
| 5b Acceptance (Cucumber, every scenario except `@performance`) | Passed. 56 of 56 scenarios and 336 of 336 steps, with no undefined, pending or skipped step. |

After the run, nothing was listening on ports 8080 or 54329 and no postgres process was left.

I also ran local commands L2 to L6 of blueprint §9.2 on the final code, with L3 to L5 attached to the running app of L2:
- L3 (fixture): 2 of 2 scenarios.
- L4 (everything except `@performance`): 56 of 56 scenarios.
- L5 (`@performance`): 2 of 2 scenarios. The p95 response times were 2.1 ms for ingestion (limit 200 ms), 1.3 ms for latest (limit 100 ms) and 3.2 ms for history (limit 200 ms). M7 measured 2.1, 1.2 and 2.5 ms.
- L6: `npm run stop:local` stopped both processes.

### 2. The spec fixture passes row for row

Both scenarios of `acceptance/features/fixture/assessment_fixture.feature` pass ("Monitoring" and "Replacement": 2 of 2 scenarios, 28 of 28 steps). The steps check every row of both tables of the spec, through HTTP only. The full step-by-step output is under "M7 - green", "Green run: fixture, step by step (L3)".

I reran the fixture on the final code and it passed again. Afterwards `GET /inverters/A1/latest` answered with source S4, 41 kW, measured 10:21, status `FRESH`, as of 10:24. That matches the spec's final state.

### 3. BDD: each red run is recorded before its green run

For every milestone this log holds the red run before the green run:
- "M0b - red baseline": 52 of 56 scenarios failed and none were undefined. The 4 that passed were explained there.
- "M1 - red" to "M7 - red": one section per milestone.

Where a red run already passed because an earlier milestone had built the behaviour, the section says so, as AGENTS.md BDD rule 3 allows, and records "removal probes". A removal probe breaks the behaviour on purpose and shows that the scenario then fails on an assertion. This applies to M3, M6, M7 and most of M4.

The three scenarios that once passed for the wrong reason were each re-checked for the right reason, in "M1 - green", "M4 - red" (the removal probes) and "M5 - red". The two audit fixes after M7 ("Final fix 1" and "Final fix 2") also record failing unit tests before the fix.

### 4. What was NOT verified

- **Compose mode, commands 1 to 5 of blueprint §9.2, was never run.** Docker is not installed on this machine, and installing it needs administrator rights. `compose.yaml`, `Dockerfile` and `acceptance/Dockerfile` are written to blueprint §9. They were checked only without Docker: by parse tests (`scripts/compose.test.mjs`) and by running each image's install command outside Docker. `npm run acceptance` (`scripts/acceptance-compose.mjs`, the Compose path of gate stage 5) has never been executed.
- **L1 (`npm ci`)** last ran in M7, in this working tree (504 packages). It was not run from a fresh clone of the repository.
- **L6 as written (Ctrl+C)** was not tried, because there is no interactive terminal. `npm run stop:local` was used instead; it has the same effect.

On a machine with Docker and Compose v2, run these from the repository root. Each must exit 0:

```text
docker compose up --build --wait
docker compose run --rm acceptance fixture
docker compose run --rm acceptance
docker compose run --rm acceptance performance
docker compose down --volumes
```

To check the gate's Compose path as well (this needs Node.js 22 too), run `npm ci`, then `npm run gate`. Without `--local`, the gate uses Compose mode when `docker` is on the PATH.

### 5. Failures, open audit findings and open questions

- **Failures:** none. Every gate stage, the fixture, L3 to L5 and `@performance` passed in the final run.
- **Audit finding, medium, fixed but not independently re-audited.** Blueprint §6 Flow B contract 9 says every rejected reading must be logged at WARN. Before the fix, readings refused by the framework (bad JSON, empty or oversized body, wrong content type) and 401 and 403 were logged only at INFO. "Final fix 2" added an `onError` hook at `src/api/routes/readings.ts:65-71`, with tests in `src/api/routes/readings.test.ts` and `test/integration/ingestion.test.ts:325-327`. The gate and verification attempt final-3 passed after the fix, but the auditor that raised the finding did not audit it again.
- **Audit finding, low, open question.** At `src/platform/time/instant.ts:26-27`, `measuredAt` accepts only `Z` or `±hh:mm`. Blueprint §8.2 says "a numeric offset", so `+08` and `+0800` are refused with 400 INVALID_REQUEST. This was a deliberate decision (decision 2 under "M0a", "Decisions taken without a human"), but it is a narrower reading of the blueprint. The owner should confirm it or widen the pattern. No scenario and no fixture row is affected.
- **Audit finding, low, already resolved.** The finding said the README status line quoted stale numbers. `README.md` line 15 already quoted the final numbers (598 unit tests, 738 killed, 186 integration tests) when I checked. The finding was written before "Final fix 2".
- **Open, dev-only:** `npm audit` reports 5 moderate advisories in `qs`, pulled in via `typed-rest-client` by `@stryker-mutator/core` (see `package-lock.json`). Only the mutation-testing tool uses it. Not fixed.
- **Test-strength note:** the free-running race test for E-23 in `test/integration/concurrency.test.ts` does not reliably catch the removal of ingestion's `FOR SHARE` (`src/modules/assets/repository.ts:185`), because the race window is narrow. A deterministic test with a held interleaving in the same file does catch it (see "M6 - green").
- **Design dependencies to keep in mind:**
  - A registration or replacement that loses a race is mapped to its 409 code by PostgreSQL's generated constraint names (`uniqueConflictOf`, `src/modules/assets/domain/registration.ts:60`). Renaming those constraints in the schema would break that mapping.
  - Transaction retries are counted (`transactionRetries`, `src/platform/db/transaction.ts:37`) but not logged.
- **Open questions in this log:** apart from the `measuredAt` offset question above, none remain open. Every question recorded under an "Open questions" heading was closed by a later milestone. These were the scenarios that passed for the wrong reason, and the integration tests for E-23 and E-27.
- **Working tree:** `git status` shows `architecture/`, `acceptance/README.md` and five files under `acceptance/features/` as modified against the last commit (`a6c1054`). The milestone records say these changes predate the build. The verifiers compared `acceptance/features` with the baseline snapshot and found no difference. Nothing under `spec/` was changed.

### 6. Commands to rerun everything (local mode, no Docker needed)

Run from the repository root with Node.js 22:

```text
npm ci                                                  # L1 install
npm run gate -- --local                                 # all five stages; stops at the first failure
npm run start:local                                     # L2, terminal 1; stays in the foreground
npm run acceptance:local -- fixture                     # L3, terminal 2, attaches to L2
npm run acceptance:local                                # L4, every scenario except @performance
npm run acceptance:local -- performance                 # L5, latency probe
npm run stop:local                                      # L6 (or Ctrl+C in terminal 1)
```

`npm run gate -- --local` refuses to run stage 5 while an app is already answering on port 8080, so stop L2 before you run the gate. You can also run single stages: `npm run build`, `npm run test:unit`, `npm run coverage`, `npm run mutation` and `npm run test:integration`.

---

The record of the build (AGENTS.md "BDD: red before green"). One section per milestone: the red run, the green run and the gate numbers. Append only.

## M0a

App skeleton, database and gate tooling. Unattended run on Windows 11, Node.js 22.20.0, npm 10.9.3. No Docker on this machine: local mode only.

**Red run.** M0a has no feature of its own, so there is no red run. The acceptance runner, its step definitions and `npm run acceptance:local` belong to a later part of M0; `features/` was not run.

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Root package | `package.json`, `tsconfig.json`, `tsconfig.build.json` | ESM, TypeScript strict (`noUncheckedIndexedAccess`, `verbatimModuleSyntax`). Pinned: fastify 5.12.8, pg 8.23.1, node-pg-migrate 9.0.1, vitest 5.1.2, StrykerJS 10.1.1, dependency-cruiser 18.9.0, typescript ~6.0.3, typescript-eslint 8.74.0, eslint 10. |
| Lint | `eslint.config.js` | `strictTypeChecked`. `no-restricted-syntax` forbids `new Date`, `Date.now`, `performance.now`, `process.hrtime` everywhere in `src/` except `platform/clock` (AGENTS.md rule 1). |
| Architecture test | `.dependency-cruiser.cjs`, `scripts/check-sql-ownership.mjs`, `scripts/lib/sql-ownership.mjs` | Rules: module only through `index.ts` (from modules and from outside), `domain/` imports only its own module and `platform/time`, `testsupport/` imported only by `src/server.ts`, modules never import `api/`, `platform/` imports no app code, no cycles, nothing unresolvable. Checked by hand that each rule fires on a temporary violating file (5 violations reported, files deleted). The SQL check fails on `INSERT INTO`/`UPDATE`/`DELETE FROM`/`TRUNCATE`/`MERGE INTO` of a table another module owns (blueprint §4.3) and on any `FOR UPDATE` in `src/` (§5.6 contract 5). |
| Unit tests | `vitest.config.ts` | `src/**/*.test.ts` and `scripts/**/*.test.mjs`. Coverage: V8, `include` = the six critical-path globs, threshold 100 for lines, branches, functions and statements per glob. |
| Mutation | `stryker.config.mjs` | Vitest runner, `perTest` coverage, mutates the critical paths only (minus `*.test.ts` and `index.ts` re-export barrels), break 85. Reports in `reports/mutation/`. |
| Schema | `db/migrations/1765000000001_schema.sql` | Blueprint §5.2 verbatim, every constraint of §5.3. node-pg-migrate SQL format. |
| Seed | `db/migrations/1765000000002_seed.sql` | `tenant-a` "Tenant A" owns `P-A`; `tenant-b` "Tenant B" owns `P-B`. `POST /_test/reset` runs the Up section of this same file again. |
| `platform/time` (critical) | `src/platform/time/instant.ts` | Instant = `bigint` microseconds since the epoch. `parseInstant` (ISO-8601, `T`, `Z` or `±hh:mm` required, fraction truncated to µs, invalid calendar dates refused, range 0001 to 9999), `parseDatabaseInstant` (PostgreSQL `timestamptz` text of a UTC session, throws on anything else), `formatInstant` (`Z`, no fraction when zero, trailing zeros trimmed), `fromEpochMilliseconds`, `fromEpochNanoseconds` (floor), `parseDuration` (`PT5M`, `PT30S`). No `Date`. |
| `platform/clock` (critical) | `src/platform/clock/clock.ts` | `systemClock(source = Date.now)`; `TestClock`: released on creation, `pin`, `release`, `pinnedAt`. |
| `platform/db` | `pool.ts`, `transaction.ts`, `retry.ts`, `migrate.ts` | Every connection: `-c TimeZone=UTC -c DateStyle=ISO`; `timestamptz`, `timestamp` and `date` returned as text. `withTransaction`: `BEGIN ISOLATION LEVEL READ COMMITTED`, commit or rollback, retry on `40P01`/`40001` at most 3 times (4 attempts) then rethrow; a client whose rollback failed is destroyed. `migrate()`: node-pg-migrate, all pending migrations in one transaction, advisory lock in wait mode. |
| `platform/logging` | `src/platform/logging/index.ts` | pino JSON lines, ISO time, `message` key, `authorization` header redacted. |
| `platform/faults` | `src/platform/faults/index.ts` | `FaultSwitch` (one-shot, `replacement.after-close-old`), `noFaults` outside the test profile. |
| `api/errors` (critical) | `src/api/errors/errors.ts` | The table of §8.3, `AppError`, `toErrorResponse`: AppError keeps its code; framework 404 is `NOT_FOUND`; any other framework 4xx (bad JSON, 413, 415, bad URL) is `INVALID_REQUEST`; everything else `INTERNAL` with its detail hidden. |
| `api/auth` (critical) | `src/api/auth/auth.ts` | Token table from three configured tokens (refuses empty or shared tokens), `Bearer` parsing (scheme case-insensitive, token exact), `decideAccess`: unknown/missing is `UNAUTHENTICATED`, wrong kind is `FORBIDDEN`. |
| `api/validation` (critical) | `src/api/validation/validation.ts` | §8.2 rules: `identifier` (`^[A-Za-z0-9._-]{1,64}$`), `isoInstant`, `powerWatts` (JSON integer 0 to 10^12), `validateFields` (object body, rules in order, first failure wins, missing or null is "required", own properties only, unknown fields ignored), `requireValid` (throws 400). |
| App | `src/api/app.ts`, `src/api/routes/health.ts` | Fastify. `X-Request-Id` on every response, including 404s, errors and malformed URLs (incoming value reused only if `^[A-Za-z0-9._:-]{1,128}$`). Auth gate in `onRequest`, so it runs before body parsing and validation; a route declares `config.auth = 'operator' | 'gateway'`. Request logs carry `reqId`, and after auth `principal` and `tenantId`. 401 carries `WWW-Authenticate: Bearer`. `GET /health`: 200 `{"status":"UP"}` when migrations are applied and `SELECT 1` works, else 503 `UNAVAILABLE`. |
| Test support | `src/testsupport/index.ts` | `POST /_test/reset` (TRUNCATE all five tables `RESTART IDENTITY`, re-seed, clear faults, release clock; 204), `PUT /_test/clock` (`{now}` with offset; 200 `{now}` normalised), `POST /_test/faults` (`{point}`; 204, unknown point 400). |
| Start-up | `src/config.ts`, `src/server.ts`, `src/main.ts` | Config from environment (§9.3). The app listens first, then applies migrations (retry 30 × 1 s); `/health` is 503 until done. Logs the active profile; warns in the test profile. Stops on SIGINT/SIGTERM/SIGBREAK and when a launcher's IPC channel closes. |
| Local mode | `scripts/start-local.mjs`, `scripts/stop-local.mjs`, `scripts/lib/*.mjs` | `npm run start:local`: checks `PORT` and `LOCAL_DB_PORT` first and fails naming the taken port, compiles, deletes `.local/pgdata`, starts embedded PostgreSQL 16 (`embedded-postgres@16.16.0-beta.19`, a 16.x release exists so it is pinned), creates database `inverter_monitoring`, starts `dist/main.js` with `APP_PROFILE=test`, prints "Ready" once `GET /health` is 200, stays in the foreground. Logs go to `.local/app.log` and `.local/postgres.log`. `npm run stop:local` asks the launcher to stop (for terminals where Ctrl+C is not available). |
| Gate | `scripts/build.mjs`, `scripts/gate.mjs` | `npm run build` = lint, typecheck, architecture test, compile. `npm run gate` runs the five stages, stops at the first failure, prints the stage 5 mode (compose if `docker` is on the PATH, else local; `--local` forces local) and, in local mode, refuses to attach to an app already answering at `APP_BASE_URL`. |
| Integration tests | `vitest.integration.config.ts`, `test/integration/` | Global setup starts its own embedded PostgreSQL on a free port (`.local/pgdata-integration`, `fsync=off`); each file creates its own database. |
| `.gitignore` | | Added `node_modules/`, `dist/`, `coverage/`, `reports/`, `.stryker-tmp/`, `.local/`. |

### Decisions taken without a human (unattended run)

1. **Tenant IDs.** The blueprint names tenants "Tenant A" and "Tenant B" but not their `tenant_id` values. Chose `tenant-a` and `tenant-b` (names "Tenant A", "Tenant B"; plants named "Plant A", "Plant B"). Tenant IDs never appear in the API. Set aside: `A`/`B`, the token strings.
2. **`measuredAt` syntax.** §8.2 says "ending in `Z` or a numeric offset". Accepted: `Z` and `±hh:mm` with offset hours 00–23 and minutes 00–59, upper-case `T` and `Z` only. Refused: `+0800`, `+08`, lower-case `z`/`t`, space separator, leap second `:60`, hour 24. Years 0001–9999 only. Set aside: accepting every RFC 3339 / ISO-8601 variant.
3. **Framework client errors.** §8.3 has no code for 413 or 415. Malformed JSON, a body too large, a wrong content type and a malformed URL all map to `400 INVALID_REQUEST`. Unknown routes and methods are `404 NOT_FOUND`. Set aside: passing 413/415 through, which would add codes outside the table.
4. **Unknown routes are not authenticated.** The gate applies to routes that declare an identity kind. A request to a path that does not exist gets `404` without a token check. All business endpoints of §8.1 will declare their kind. Set aside: requiring a token on every unknown path.
5. **`/_test/reset` and `/_test/faults` return `204`; `PUT /_test/clock` returns `200 {"now": …}`.** §8.4 gives no status. `GET /health` returns `{"status":"UP"}`.
6. **Configuration defaults.** The app requires `DATABASE_URL` and the three tokens (secrets have no default in code); `PORT` (8080), `HOST` (0.0.0.0), `FRESHNESS_WINDOW` (PT5M), `MAX_FUTURE_SKEW` (PT30S), `LOG_LEVEL` (info) and `APP_PROFILE` (`default`, i.e. not test) have defaults. The local start script supplies the §9.3 local values, and an environment value wins over its default, except `DATABASE_URL`, which in local mode is always the embedded PostgreSQL. Local mode binds `HOST=localhost` (IPv4 and IPv6 loopback).
7. **Migrations run after `listen`.** So `/health` can answer 503 while they run (§8.1), as the blueprint describes.
8. **`npm run stop:local`.** Added as a second way to stop local mode (AGENTS.md layout lists "local mode start and stop" scripts). It writes `.local/stop-request`; the launcher stops the app and PostgreSQL. If the launcher is gone it stops the recorded PIDs only. Ctrl+C remains the documented L6.
9. **Workspace.** `acceptance/` is not yet declared as an npm workspace, because `acceptance/package.json` does not exist yet. The milestone that writes the runner must add `"workspaces": ["acceptance"]` and regenerate `package-lock.json`.

### Open questions

- None that block M0a. Two observations for later milestones:
  - PostgreSQL **rounds** a seventh fractional digit on input (`.1234567` becomes `.123457`), while §8.2 says fractions are **truncated**. The app truncates before it sends any instant, so stored values are truncated; any code that sends client text straight to SQL would round. Integration test `migrations.test.ts` documents the rounding.
  - The constraint names are PostgreSQL's generated names (the blueprint's DDL is used verbatim). The composite FK of §5.3's last row is named `telemetry_readings_assignment_id_asset_pk_telemetry_source_fkey` (truncated to 63 characters). Later milestones that map constraint violations to error codes (Flow A contract 3, Flow D contract 8) should match on these names or on the SQLSTATE plus table.

### Known noise

- `embedded-postgres` prints "SYNCHRONOUS TERMINATION NOTICE" when a script that used it exits. It comes from the package's exit hook; our scripts stop PostgreSQL explicitly before exiting, and no postgres process was left behind in any run.

## M0a - gate

All commands below were run in this session on 2026-12-08 (local time) and their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint 0 problems; `tsc --noEmit` 0 errors; dependency-cruiser "no dependency violations found (32 modules, 60 dependencies cruised)"; SQL ownership check passed (23 source files); `tsc -p tsconfig.build.json` compiled. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 13 files, 352 tests, 0 skipped, 0 focused (`allowOnly: false`). |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (144/144), branches 100% (103/103), functions 100% (39/39), lines 100% (141/141). `src/modules/*/domain/**` has no files yet. Checked that the per-path threshold fails a run: a temporary uncovered file under `platform/clock` made it exit 1 ("Coverage for branches (60%) does not meet src/platform/clock/**/*.ts threshold (100%)"); the file was removed. |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Mutation score **100.00%** (443 killed, 0 survived, 0 timeout, 0 no coverage). 9 mutants are RuntimeErrors, not scored by Stryker: 8 in `createTokenTable` (`auth.ts` lines 42–50) and 1 in the `MIN_INSTANT` constant (`instant.ts` line 21). Each one breaks code that runs when a test file is imported, so the test run crashes and the mutant is detected; Stryker files that as an error, not a kill. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 3 files, 45 tests: migrations on an empty database (both applied in order, every table, btree_gist, all time columns TIMESTAMPTZ, seed rows, second run applies nothing), connections (UTC, timestamptz as text, READ COMMITTED, real `40P01` retried then committed, `40001` given up after 4 attempts), every constraint of §5.3 refusing a bad row (checked by SQLSTATE and constraint name, with the good row on the other side of each boundary), `/_test/*` 404 for profiles `default`, `production`, `TEST` and empty, and the test profile's reset, clock, faults and `/health` 503-then-200. |
| 5 Acceptance | `npm run gate` | **Not available yet** (expected for M0a). The gate ran stages 1–4 green, printed "Stage 5 mode: local (docker not found on the PATH)", ran the integration tests (45 passed), then stopped: `npm error Missing script: "acceptance:local"`. The acceptance runner is outside M0a's scope. |

Surviving mutants: none. An earlier run in this session scored 96.53% with 17 survivors; all were equivalent mutants caused by redundant checks (for example `typeof x === 'string'` before a regex that already fails on non-strings, `?? '0'` where `Number('')` is also 0, and year/month/day comparisons where any two imply the third). The code was simplified to remove the redundancy, and tests were added for two-digit hours in `parseDuration` and an array holding a valid instant in `isoInstant`. No `Stryker disable` comment is used.

Local mode check: `npm run start:local` compiled, started embedded PostgreSQL 16 on 54329 and the app on 8080, and printed "Ready: the app answers GET http://localhost:8080/health with 200." `curl` then returned `200 {"status":"UP"}` with an `x-request-id` header, `POST /_test/reset` returned 204, `PUT /_test/clock` returned the normalised instant. `npm run stop:local` stopped both; afterwards nothing listened on 8080 or 54329 and no postgres process remained. With 54329 held by another socket, `start:local` exited 1 at once with "Port 54329 (LOCAL_DB_PORT) is already in use."

Compose mode: not run and not written in M0a (no Docker on this machine; `compose.yaml` and the Dockerfiles are outside M0a's scope).

## M0a - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (32 modules, 60 dependencies cruised)", SQL ownership check passed (23 files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 13 files, 352 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (144/144), branches (103/103), functions (39/39), lines (141/141). `src/modules/*/domain/**` has no files yet. |
| `npm run mutation` | Passed (exit 0): score 100.00%, 443 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`). |
| `npm run test:integration` | Passed (exit 0): 3 files, 45 tests. |
| `npm run start:local` | Printed "Ready"; `GET /health` returned `200 {"status":"UP"}` with `x-request-id`. Stopped with `npm run stop:local`; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`/`todo`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock`, no `FOR UPDATE`. No step definitions exist yet (none in M0a's scope). |

## M0b

Acceptance runner, every step definition, `acceptance:local`, `compose.yaml` and both Dockerfiles. Unattended run on Windows 11, Node.js 22.20.0, npm 10.9.3, 2026-12-08. No Docker on this machine: local mode only. M0a left no open failures (its only gap, stage 5 having no `acceptance:local` script, is closed here).

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Workspace | `package.json`, `package-lock.json`, `acceptance/package.json` | `"workspaces": ["acceptance"]` added (M0a decision 9); lock regenerated with `npm install`. `@cucumber/cucumber` 13.3.0 (engines Node 22, 24, 26+) is the workspace's only dependency. `yaml` 2.9.1 added as a root dev dependency for the Compose contract test. One `npm ci` at the root installs both. |
| Runner entry | `acceptance/run.mjs`, `acceptance/support/lib/args.mjs` | Programmatic Cucumber API. Argument: nothing = `features/**/*.feature` with `not @performance`; `fixture` = `@fixture`; `performance` = `@performance`; otherwise feature paths (relative to `acceptance/` or to the invoking directory, `:line` allowed, no tag filter). A keyword must be the only argument; unknown arguments and missing files exit 2. `strict` (undefined or pending steps fail), `order: defined`, `parallel: 0` (one at a time, file order), `retry: 0`. Formatters: `pretty` on the console (each step with pass or fail, §9.2), `html:reports/cucumber-report.html`, `json:reports/cucumber-report.json`. Exit code 1 when any step fails. |
| World and hooks | `acceptance/support/world.mjs`, `acceptance/support/hooks.mjs` | One World per scenario: HTTP client, the last single exchange, the exchanges of the last concurrent step, the durations of the last timed step, the pinned clock. `BeforeAll`: `GET /health` must be 200. `Before`: `POST /_test/reset` must be 2xx. No `After` hook (never reset after the last scenario, §9.5 contract 5). Default step timeout 120 s. |
| HTTP client | `acceptance/support/lib/http.mjs` | Global `fetch` only (HTTP only, §9.5 contract 4). Records method, path, status, headers, parsed JSON body, raw text and duration. Every assertion message shows the request and the response. |
| Time helpers | `acceptance/support/lib/time.mjs` | `10:08` -> `2026-01-15T10:08:00Z`. Response instants are parsed to bigint microseconds (no millisecond rounding) and must end in `Z`; compared as instants, never as strings. |
| Table helpers | `acceptance/support/lib/tables.mjs` | Header check (unknown or missing column fails the step), blank cell = null for `kW`, `measured`, `from`, `to`; `kW` compared as a number; columns left out are not checked. |
| Step definitions | `acceptance/steps/*.steps.mjs` | The whole vocabulary of `acceptance/README.md`: clock, registration, replacement (incl. concurrent replacement and the fault), readings table, single/offset/concurrent/sequential readings, operator-token reading, timed reads, raw requests, outcomes, state. Dry run over all 58 scenarios (351 steps): 0 undefined, 0 ambiguous. |
| Local mode | `scripts/acceptance-local.mjs`, `npm run acceptance:local` | Attaches when `GET $APP_BASE_URL/health` is 200 (default `http://localhost:8080`) and leaves the app running; otherwise starts embedded PostgreSQL and the app with `startLocalStack()` (port checks, fresh data directory), runs the suite and stops both. Forwards the runner argument. Exits non-zero on any failure. |
| Compose mode | `compose.yaml`, `Dockerfile`, `acceptance/Dockerfile`, `.dockerignore`, `scripts/acceptance-compose.mjs` (`npm run acceptance`) | Exactly `db` (`postgres:16`, named volume `db-data`, `pg_isready` healthcheck, not published), `app` (built from the root, `APP_PROFILE=test` and every §9.3 variable, `depends_on db: service_healthy`, healthy when `GET /health` is 200, `8080:8080`), `acceptance` (built from `acceptance/Dockerfile` with the root as context, profile `verify`, `APP_BASE_URL=http://app:8080`, `depends_on app: service_healthy`, `./acceptance/reports` bind-mounted). App image: two stages; runtime `npm ci --omit=dev --workspaces=false --ignore-scripts`, ships `dist/` and `db/`, runs as `node`. Runner image: `npm ci --workspace acceptance`, `ENTRYPOINT ["node", "run.mjs"]`. `npm run acceptance` = `up --build --wait`, `run --rm acceptance [arg]`, `down --volumes` (`--keep` to skip the tear-down). |
| Unit tests | `acceptance/support/lib/*.test.mjs`, `scripts/compose.test.mjs`, `vitest.config.ts` | 24 tests of the runner helpers (time parsing and boundaries, table rules, argument mapping, p95, settings) and 7 tests that parse `compose.yaml`, both Dockerfiles and `.dockerignore` against §9. Vitest `include` now also covers `acceptance/support/lib/**/*.test.mjs`. No threshold applies to them (not critical paths). |
| README | `README.md` | Status line updated to M0b; both command sets listed; Compose mode marked unverified (no Docker), local mode marked as run but not yet passing. |

### Compose mode: not run

Docker is not installed on this machine (not on the PATH, no WSL Docker); installing it needs administrator rights, so Compose mode was **not run** in this build. What was checked without Docker:

- `scripts/compose.test.mjs` parses `compose.yaml` with `yaml` and asserts the §9.1 services, profile, health checks, ports, environment and bind mount (7 tests, pass).
- In a scratch copy of the three manifests, `npm ci --omit=dev --workspaces=false --ignore-scripts` (the app image's runtime install) installed fastify, pg, node-pg-migrate and pino and no cucumber; the compiled `dist/` and `db/` run from that copy against embedded PostgreSQL answered `GET /health` 200 and `POST /_test/reset` 204.
- In another scratch copy, `npm ci --workspace acceptance --ignore-scripts` (the runner image's install) installed `@cucumber/cucumber` and not fastify, typescript or embedded-postgres.
- A whole-tree `npm ci --ignore-scripts` on a copy of the manifests succeeded after the `yaml` addition (lock file in sync).

### Decisions taken without a human (unattended run)

1. **Runner language.** The runner is plain JavaScript ES modules (`.mjs`), not TypeScript: the runner image needs no compile step or loader, ESLint lints it, and its pure helpers are unit-tested. Set aside: TypeScript through a `tsx` loader.
2. **Console output.** `pretty` (each step with pass or fail, as §9.2 "Reports" says) rather than `progress` (dots only), plus the HTML and JSON reports.
3. **Response times must end in `Z`.** Blueprint §8: "Times in responses are ISO-8601 in UTC ending in `Z`". The steps compare instants after parsing (README), and a response instant that is not UTC `Z` never matches. This is what makes `nfr/utc` "returned in UTC" observable. Set aside: accepting any offset in responses.
4. **Readings table.** With `expect` `accepted`/`duplicate` the step also checks the body's `result` (`ACCEPTED`/`DUPLICATE`, §8.2); without `expect` the row must be `201 ACCEPTED` or `200 DUPLICATE`. A blank `code` cell asserts that the body has no `code` field.
5. **`the error has a code and a message`.** The body has exactly the keys `code` and `message`, both non-empty strings (§8.3 "Every error body is `{ code, message }`").
6. **Active source.** `A1 has one active source S4`: exactly one assignment with `validTo: null`, for S4, and the details' top-level `telemetrySourceId` is S4. `A1 has exactly one active source`: exactly one open window, and the top-level `telemetrySourceId` is that window's source.
7. **Table headers are checked.** An unknown or missing column fails the step, so a typo cannot silently check nothing.
8. **Sequential and timed steps.** `200 readings from S1 arrive one after another` needs a pinned clock (the performance Background pins 10:30); every reading must be `201 ACCEPTED`. Timed reads must each be `200`. p95 is the nearest-rank 95th percentile; the value is printed and attached to the report.
9. **Fault and reset status.** `POST /_test/reset` and `POST /_test/faults` are checked for any 2xx and `PUT /_test/clock` for 200 (§8.4 gives no status; M0a returns 204/204/200).
10. **Feature path arguments carry no tag filter**, so `npm run acceptance:local -- features/nfr/performance.feature` runs the performance feature.
11. **Compose details.** PostgreSQL credentials `postgres`/`postgres` and database `inverter_monitoring` (local assessment only, same as local mode). The app health check uses `node -e fetch(...)` because the slim image has no curl. The runner container runs as root so it can write the bind-mounted `acceptance/reports` on Linux hosts. `npm run acceptance` tears the project down after the run so each gate run starts from a fresh volume.

### Open questions

- **`functional/01_register` "Another tenant's plant" passes before Flow A exists.** `POST /plants/P-A/inverters` as Tenant B returns `404 NOT_FOUND` today because the route does not exist (framework not-found, mapped by M0a's error handler). The step asserts exactly what the README says (`404 NOT_FOUND`) and cannot tell the two causes apart over HTTP without asserting more than the README. M1 must keep it green for the right reason; the M1 agent should check it with the route in place (for example by watching it fail with the tenant filter removed).
- **`nfr/operability` "Errors share one shape"** passes today for the same reason (unknown route, `404 NOT_FOUND`). Its subject, the uniform `{ code, message }` error body, was built in M0a, so this pass is legitimate; after M1 the 404 will come from the plant lookup.
- `npm audit` reports 5 moderate advisories in `qs` via `typed-rest-client` via `@stryker-mutator/core` (dev-only, mutation testing). Not introduced by this milestone; not fixed (`npm audit fix` would change Stryker's dependency tree).

## M0b - red baseline

Run before any business endpoint exists. Command, from the repository root with nothing listening on 8080 or 54329:

```text
npm run acceptance:local
```

It printed "No app answers GET http://localhost:8080/health with 200: starting embedded PostgreSQL and the app for this run.", ran the suite, stopped both, and exited 1:

```text
56 scenarios (4 passed, 52 failed)
336 steps (121 passed, 163 skipped, 52 failed)
```

0 undefined, 0 pending, 0 ambiguous steps. A dry run of all 58 scenarios (including `@performance`) found 351 steps and none undefined.

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `fixture/assessment_fixture` | 2 | 2 | 0 | 0 |
| `functional/01_register` | 7 | 6 | 1 | 0 |
| `functional/02_ingest` | 8 | 8 | 0 | 0 |
| `functional/03_monitor` | 3 | 3 | 0 | 0 |
| `functional/04_tenant_access` | 5 | 5 | 0 | 0 |
| `functional/05_replace` | 12 | 12 | 0 | 0 |
| `nfr/authentication` | 12 | 11 | 1 | 0 |
| `nfr/consistency` | 3 | 3 | 0 | 0 |
| `nfr/operability` | 2 | 0 | 2 | 0 |
| `nfr/utc` | 2 | 2 | 0 | 0 |
| `nfr/performance` (separate run, `npm run acceptance:local -- performance`, exit 1) | 2 | 2 | 0 | 0 |

Failure lines (every failure is a failed assertion on a missing endpoint, not a runner crash):

```text
features/functional/02_ingest.feature (Background) And Tenant A registered:
  Error: Expected Tenant A registering A1 with source S1 to return 201, got POST /plants/P-A/inverters -> 404 {"code":"NOT_FOUND","message":"Not found."}
features/nfr/authentication.feature No credentials (GET /inverters/A1/latest) Then the response is 401
  Error: Expected the last request to return 401, got GET /inverters/A1/latest -> 404 {"code":"NOT_FOUND","message":"Not found."}
features/functional/01_register.feature An invalid body is refused before the plant is looked up
  Error: Expected the last request to return 400, got POST /plants/NOPE/inverters -> 404 {"code":"NOT_FOUND","message":"Not found."}
```

Scenarios that pass already, and why:

| Scenario | Passes because |
| --- | --- |
| `nfr/authentication` "Health is open" | `GET /health` without a token is 200: built in M0a. Legitimate. |
| `nfr/operability` "Every response carries a request ID" | `X-Request-Id` on every response: built in M0a. Legitimate. |
| `nfr/operability` "Errors share one shape" | The unknown route answers `404 {"code":"NOT_FOUND","message":"Not found."}`: the uniform error shape and the framework-404 mapping were built in M0a. The subject of the scenario exists; the 404 will come from the plant lookup after M1. |
| `functional/01_register` "Another tenant's plant" | The unknown route answers `404 NOT_FOUND`. **Passes for the wrong reason** (no route, not tenant scoping). Not a step-definition defect: the step asserts what the README says. See "Open questions" above. |

Other runner checks in this session:

- `npm run acceptance:local -- features/nfr/operability.feature` (self-started): 2 scenarios, 2 passed, exit 0, stack stopped afterwards.
- Attach mode: with `npm run start:local` running, `npm run acceptance:local -- fixture` printed "attaching to it. It stays running after the suite.", ran 2 scenarios (2 failed, exit 1), and `GET /health` was still 200 afterwards. Stopped with `npm run stop:local`.
- `npm run gate` (local mode, docker not on the PATH): stages 1 to 4 passed, integration tests 45 passed, then `acceptance:local` started its own stack, ran 56 scenarios (4 passed, 52 failed) and the gate stopped at stage 5 with exit 1, as expected before M1.
- After every run, nothing listened on 8080 or 54329 and no postgres or app process was left.

## M0b - gate

All commands below were run in this session on 2026-12-08 and their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint 0 problems (now also linting `acceptance/**/*.mjs` and the new scripts; two lint errors found on the first run were fixed: `preserve-caught-error`, `no-useless-assignment`); `tsc --noEmit` 0 errors; dependency-cruiser "no dependency violations found (32 modules, 60 dependencies cruised)"; SQL ownership check passed (23 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 17 files, 383 tests (352 from M0a + 24 runner-helper tests + 7 Compose contract tests), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (144/144), branches 100% (103/103), functions 100% (39/39), lines 100% (141/141). `src/modules/*/domain/**` has no files yet. |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Mutation score **100.00%**: 443 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `createTokenTable`, `auth.ts`; 1 in the `MIN_INSTANT` constant, `instant.ts`; same as M0a: each crashes test-file import, so Stryker files it as an error, not a kill). |
| Integration | `npm run test:integration` | **Passed** (exit 0). 3 files, 45 tests. |
| 5 Acceptance | `npm run gate` (local mode) | **Failed, as expected for M0b**: 56 scenarios, 4 passed, 52 failed (the red baseline above). No business endpoint exists yet. |

Surviving mutants: none.

## M0b - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (32 modules, 60 dependencies cruised)", SQL ownership check passed (23 files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 17 files, 383 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (144/144), branches (103/103), functions (39/39), lines (141/141). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 443 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors. |
| `npm run test:integration` | Passed (exit 0): 3 files, 45 tests. |
| `npm run start:local` | Printed "Ready"; `GET /health` returned `200 {"status":"UP"}` with `x-request-id`. Stopped with `npm run stop:local`; ports 8080 and 54329 free afterwards. |
| `npm run acceptance:local` | Red baseline as expected (exit 1): 56 scenarios, 4 passed, 52 failed; 336 steps, 121 passed, 163 skipped, 52 failed; 0 undefined, pending or ambiguous. Every failure is an assertion on a missing business endpoint (404). Per feature identical to the M0b red record. A strict dry run over all 58 scenarios (351 steps, incl. `@performance`) found no undefined step. Stack stopped, ports free. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock` in `src/`, no `FOR UPDATE`. Step definitions read against `acceptance/README.md`: none asserts less, none sleeps, polls or retries. |

## M1 - red

Register an inverter and asset details (Flow A). Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M0a/M0b left no open failures; the open question carried from M0b ("Another tenant's plant" passing for the wrong reason) is addressed below and in "M1 - green".

Run before any M1 code was written, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/functional/01_register.feature
```

It started its own embedded PostgreSQL and app, ran the feature, stopped both, and exited 1:

```text
7 scenarios (1 passed, 6 failed)
34 steps (18 passed, 10 skipped, 6 failed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/01_register` | 7 | 6 | 1 | 0 |

Failure lines (failed assertions on a missing endpoint, no runner crash, no undefined step):

```text
01_register.feature:7  A new inverter starts with no reading -> Then the response is 201
  Error: Expected the last request to return 201, got POST /plants/P-A/inverters -> 404 {"code":"NOT_FOUND","message":"Not found."}
01_register.feature:39 An invalid body is refused before the plant is looked up -> Then it is rejected with 400 INVALID_REQUEST
  Error: Expected the last request to return 400, got POST /plants/NOPE/inverters -> 404 {"code":"NOT_FOUND","message":"Not found."}
```

The three "Registration conflicts" rows (lines 24-26) and "Asset IDs are unique per tenant only" (line 29) fail in their `Given Tenant A registered A1 with source S1` precondition with the same 404.

Scenario that passes before M1: "Another tenant's plant" (line 34). It expects `404 NOT_FOUND`, and the route does not exist yet, so the framework 404 (mapped to `NOT_FOUND` in M0a) satisfies it. This is the case M0b recorded under "Open questions": the step asserts exactly what `acceptance/README.md` says ("the request is denied" = `404 NOT_FOUND`) and is not too weak; no earlier milestone built tenant-scoped plant lookup. With the route in place the 404 must come from the tenant-scoped plant lookup; that is checked in "M1 - green" by removing the tenant filter and watching the scenario fail.

## M1 - green

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Assets domain (critical) | `src/modules/assets/domain/registration.ts`, `assignment.ts` (+ `*.test.ts`) | `decideRegistration`: Flow A order, plant (`NOT_FOUND`), then asset ID (`ASSET_ID_TAKEN`), then source (`SOURCE_IN_USE`). `uniqueConflictOf(sqlState, constraint)`: `23505` on `inverter_assets_tenant_id_asset_id_key` maps to `ASSET_ID_TAKEN`, and `23505` on `telemetry_source_assignments_telemetry_source_id_key` maps to `SOURCE_IN_USE` (Flow A contract 3; reusable for Flow D contract 8); anything else maps to nothing. `firstAssignment(source, now)` = `[now, open)`. `activeAssignmentOf(windows)` = the window with `validTo === null`. 20 unit tests: every refusal, every order between two broken rules, and every SQLSTATE/constraint combination, including inherited object keys. |
| Assets use cases | `src/modules/assets/application.ts`, `repository.ts`, `index.ts` | `register`: one `READ COMMITTED` transaction (`withTransaction`) runs the three pre-checks, asks the domain, reads `clock.now()` once, inserts the asset (`registered_at = now`) and its assignment `[now, NULL)`. A unique violation from a lost race is caught after rollback and mapped by `uniqueConflictOf`. `get`: the asset by `tenant_id` and `asset_id`, then its windows ordered by `valid_from, id`; top-level `telemetrySourceId` is the active window's. Public interface `createAssetsModule({pool, clock})` returns `{ register, get }`. |
| Monitoring (thin) | `src/modules/monitoring/index.ts`, `repository.ts` | `latest`: one read-only query (the asset in the caller's tenant joined to its `valid_to IS NULL` assignment). Answers `NO_READING`, `powerKw: null`, `measuredAt: null`, `asOf = clock.now()`. Readings are not queried yet: no reading can exist before M2. The newest-reading query of §5.4 and the freshness rule (K-3) are left to M2/M3. No monitoring `domain/` yet. |
| Routes | `src/api/routes/inverters.ts`, wired in `src/server.ts` | `POST /plants/:plantId/inverters` (201, `Location: /inverters/{assetId}`, body `{assetId, plantId, telemetrySourceId, assignedFrom}`), `GET /inverters/:assetId` (`{assetId, plantId, telemetrySourceId, registeredAt, assignments[]}`), `GET /inverters/:assetId/latest`. All `config.auth = 'operator'`, so auth and identity kind run in `onRequest`, before validation. Path field and body validation (400) come before any lookup. The tenant comes only from the principal. |
| Router | `src/api/app.ts` | `routerOptions.maxParamLength = 8192`. Fastify's default of 100 would turn a path ID of 101+ characters into a router 404 instead of the 400 of §8.2 and §8.5 contract 5. |
| Integration tests | `test/integration/registration.test.ts` | 25 tests. 201 and stored rows (microsecond instant kept), unknown fields ignored, each 409 with nothing changed, global source IDs, same asset ID in another tenant, 404 for another tenant's or an unknown plant, plant checked before asset/source, 400 before lookup (body and path, including 65- and 150-character IDs), 401/403 before validation. **Contract 3, deterministic:** a second connection inserts the conflicting row and holds it uncommitted, so the pre-check passes and the INSERT blocks; after the rival commits, the response is 409 `SOURCE_IN_USE` / `ASSET_ID_TAKEN` and nothing of the registration remains. Plus 5 concurrent registrations of one source: exactly one 201 and four 409 `SOURCE_IN_USE`. Details (open and closed windows, 404 cross-tenant, 400 malformed ID) and thin latest (`NO_READING`, `asOf`, 404/403/401). |
| Stryker | `stryker.config.mjs` | `ignorePatterns: ['.local', 'dist', 'coverage', 'acceptance/reports']`. A run started while the integration tests were running crashed copying live files from `.local/pgdata-integration` into the sandbox (`ENOENT ... copyfile`). This changes which files are copied, not what is mutated or the thresholds. |

### Green run

```text
npm run acceptance:local -- features/functional/01_register.feature
```

Self-started (nothing on 8080/54329), exit 0, stack stopped, ports free afterwards:

```text
7 scenarios (7 passed)
34 steps (34 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/01_register` | 7 | 0 | 7 | 0 |

**"Another tenant's plant" now passes for the right reason.** With the route in place, the tenant filter of the plant lookup was removed temporarily (`WHERE $1::text IS NOT NULL AND plant_id = $2`). `npm run acceptance:local -- features/functional/01_register.feature:34` then failed with `Expected the last request to return 404, got POST /plants/P-A/inverters -> 500 {"code":"INTERNAL",...}` (the composite FK refused the row). The filter was restored at once (file copied back, checked with grep). The 404 comes from the tenant-scoped plant lookup. This closes M0b's open question for this scenario.

**Regression, full suite** (`npm run acceptance:local`, every scenario except `@performance`; run before the last refactor of `uniqueConflictOf`, which does not change behaviour): exit 1, `56 scenarios (16 passed, 40 failed)`, `336 steps (191 passed, 105 skipped, 40 failed)`, 0 undefined. Before M1: 4 passed. All 4 earlier passes still pass.

| Feature | Failed | Passed | Undefined |
| --- | --- | --- | --- |
| `fixture/assessment_fixture` | 2 | 0 | 0 |
| `functional/01_register` | 0 | 7 | 0 |
| `functional/02_ingest` | 8 | 0 | 0 |
| `functional/03_monitor` | 3 | 0 | 0 |
| `functional/04_tenant_access` | 5 | 0 | 0 |
| `functional/05_replace` | 12 | 0 | 0 |
| `nfr/authentication` | 5 | 7 | 0 |
| `nfr/consistency` | 3 | 0 | 0 |
| `nfr/operability` | 0 | 2 | 0 |
| `nfr/utc` | 2 | 0 | 0 |

Every one of the 40 failures is a 404 from an endpoint of a later milestone: `POST /telemetry/readings` (35, M2), `POST /inverters/{id}/replace` (4, M5), `GET /inverters/{id}/history` (1, M2). The 6 newly passing `nfr/authentication` scenarios are the 401/403 rows on the three M1 endpoints. They pass because those routes now exist behind the M0a gate, which is the behaviour they test. `nfr/operability` "Errors share one shape" now gets its 404 from the plant lookup (`NOPE`), as M0b expected.

### Decisions taken without a human (unattended run)

1. **Thin latest.** `GET /inverters/{id}/latest` resolves asset and active source and always answers `NO_READING`. It does not query readings, because none can exist before M2. Building the full Flow C now would make M3's red run pass before M3. Set aside: the full latest query and freshness domain in M1.
2. **Race mapping by constraint name.** The 409 for a lost race is chosen by SQLSTATE `23505` plus PostgreSQL's generated constraint name, which M0a's constraint tests pin. Set aside: by table name only (cannot tell asset ID from the other unique keys), or naming the constraints in the migration (would edit the verbatim §5.2 DDL).
3. **`Location` header** is `/inverters/{assetId}` with the ID URL-encoded (identifiers are already URL-safe).
4. **Details ordering** is `valid_from, id`. Windows of one asset never overlap, so `valid_from` alone decides; `id` only makes it total.
5. **Path parameter length.** Raised the router's limit to 8192 so that over-long IDs are 400, not 404 (see table above).
6. **No monitoring `domain/` in M1.** The thin form makes no decision. The freshness and W-to-kW rules arrive with M2/M3.

### Open questions

- None blocking. Note for M2/M3: `LatestReading.reading` is typed `null` in M1 and must widen when the newest-reading query is added. The route maps `powerKw` and `measuredAt` from it.

## M1 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint clean; `tsc --noEmit` clean; dependency-cruiser "no dependency violations found (40 modules, 89 dependencies cruised)"; SQL ownership check passed (31 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 19 files, 403 tests (383 + 20 new assets-domain tests), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (159/159), branches 100% (111/111), functions 100% (44/44), lines 100% (155/155). `src/modules/assets/domain/registration.ts` and `assignment.ts` are both 100%. |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 484 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a/M0b: 8 in `createTokenTable`, 1 in `MIN_INSTANT`). The new domain files: `registration.ts` 34/34 killed, `assignment.ts` 7/7 killed. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 4 files, 70 tests (45 + 25 new in `registration.test.ts`). |
| 5 Acceptance | `npm run acceptance:local -- features/functional/01_register.feature` | **Passed** (exit 0), 7/7. The full suite is still red by design (16/56) until M2-M5. |

Surviving mutants: none. An earlier run in this session scored 99.80% with one survivor: `constraint === undefined` replaced by `false` in `uniqueConflictOf`. It was equivalent, because `Map.get(undefined)` already returns `undefined`. The redundant check was removed, and the rerun above scored 100%. No `Stryker disable` comment is used.

Process hygiene: one integration run in this session hung (a test polled `pg_stat_activity` from inside the rival's open transaction, where PostgreSQL serves a per-transaction snapshot, so the wait was never seen). It was stopped. The test now polls from the pool with a bounded wait that fails with a dump instead of hanging. No node or postgres process of this repository was left; ports 8080 and 54329 were free at the end.

## M1 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (40 modules, 89 dependencies cruised)", SQL ownership check passed (31 files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 19 files, 403 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (159/159), branches (111/111), functions (44/44), lines (155/155). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 484 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`); `registration.ts` 34/34, `assignment.ts` 7/7. |
| `npm run test:integration` | Passed (exit 0): 4 files, 70 tests. |
| `npm run acceptance:local -- features/functional/01_register.feature` | Passed (exit 0), self-started: 7 scenarios (7 passed), 34 steps (34 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, critical-path globs unchanged, `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock` in `src/` (tests only), no `FOR UPDATE`. Step definitions used by `01_register` read against `acceptance/README.md`: none asserts less, none sleeps, polls or retries. Red run recorded in "M1 - red" before "M1 - green", 6 of 7 failing. |
| Note (not a shortcut) | The thin `/latest` returns a constant `NO_READING` from `src/modules/monitoring/index.ts`, recorded as M1 decision 1; the K-3 freshness rule must move into `modules/monitoring/domain` in M2/M3. |

## M2 - red

Ingest readings and history (Flow B). Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M1 left no open failures (its note: `LatestReading.reading` must widen in M2/M3; done in "M2 - green").

Run before any M2 code was written, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/functional/02_ingest.feature features/nfr/utc.feature
```

It started its own embedded PostgreSQL and app, ran both features, stopped both, and exited 1:

```text
10 scenarios (10 failed)
55 steps (34 passed, 11 skipped, 10 failed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/02_ingest` | 8 | 8 | 0 | 0 |
| `nfr/utc` | 2 | 2 | 0 | 0 |

Every failure is a failed assertion on the missing endpoint `POST /telemetry/readings` (framework 404); no undefined step, no runner crash. Failure lines:

```text
02_ingest.feature:11 Zero watts is a valid reading -> When readings arrive:
  Error: Expected row 1 (S2 e3 measured 10:09) (expect accepted) to return 201, got POST /telemetry/readings -> 404 {"code":"NOT_FOUND","message":"Not found."}
utc.feature:16 A timestamp without an offset is rejected -> Then the reading is invalid
  Error: Expected the reading to return 400, got POST /telemetry/readings -> 404 {"code":"NOT_FOUND","message":"Not found."}
```

No scenario passed before M2.

## M2 - green

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Assets domain (critical) | `src/modules/assets/domain/assignment.ts` (+ test) | `windowContains(window, instant)` = `validFrom <= instant && (validTo === null || instant < validTo)` (K-1, Flow B contract 2). Tests at `T`, `T - 1 µs`, `T + 1 µs` on both ends, the replacement instant in exactly one of two adjacent windows, and an end at epoch 0 treated as an end. |
| Assets `resolveAssignment` | `src/modules/assets/repository.ts`, `application.ts`, `index.ts` | `lockAssignmentOfSource`: the §5.4 query `... WHERE telemetry_source_id = $1 FOR SHARE`. `resolveAssignment(tx, sourceId, measuredAt)` runs in the caller's transaction and returns the assignment (id, tenant, asset pk) plus `containsMeasuredAt` from the domain. New public type `AssignmentResolver`. Ingestion never queries the assignment table itself (§4.3). |
| Ingestion domain (critical) | `src/modules/ingestion/domain/ingestion.ts` (+ test) | `decideIngestion`: Flow B order, `UNKNOWN_SOURCE`, then `OUTSIDE_ASSIGNMENT_WINDOW`, then `FUTURE_MEASUREMENT`. `isFutureMeasurement`: `measuredAt > now + skew` (exactly 30 s allowed, 30 s + 1 µs refused). `duplicateDifferences(stored, incoming)` for the K-4.2 WARN log. 20 unit tests, every pair of broken rules. |
| Ingestion use case | `src/modules/ingestion/application.ts`, `repository.ts`, `index.ts` | One `READ COMMITTED` transaction (`withTransaction`, retry on 40P01/40001): resolve and lock the assignment `FOR SHARE`, read `clock.now()` once after the lock, decide, `INSERT ... ON CONFLICT (telemetry_source_id, event_id) DO NOTHING RETURNING id` (`received_at = now`). No row returned = `DUPLICATE`; the stored row is then read only to compute the logged difference, never changed. |
| Monitoring domain (critical) | `src/modules/monitoring/domain/monitoring.ts` (+ test) | `freshnessOf(measuredAt, now, window)`: null = `NO_READING`, `now - measuredAt <= window` = `FRESH`, else `STALE` (exactly 5 min FRESH, + 1 µs STALE). `kilowattsOf(watts: bigint)`: decimal text `whole.mmm` in integer arithmetic, then `Number` (exact up to 10^12 W; `12345` -> `12.345`, `999999999999` -> `999999999.999`). |
| Monitoring module | `src/modules/monitoring/index.ts`, `repository.ts` | `latest`: the §5.4 query (active assignment, newest by `measured_at DESC, received_at DESC, id DESC`), status from `freshnessOf`, `asOf = clock.now()`. `history`: resolves the asset in the tenant first (404), then the §5.4 history query, oldest first by `measured_at, received_at, id`, every source. |
| Routes | `src/api/routes/readings.ts` (new), `src/api/routes/inverters.ts`, `src/server.ts` | `POST /telemetry/readings` with `config.auth = 'gateway'` (401/403 in `onRequest`, before the body). Validation (`telemetrySourceId`, `eventId`, `measuredAt`, `powerWatts`) before any lookup. `201 {result: ACCEPTED, ...}`, `200 {result: DUPLICATE, ...}`, `422` with the domain code. Every rejected reading (400 and 422) is logged at `WARN` with `telemetrySourceId`, `eventId`, `measuredAt`, `code` (Flow B contract 9); a duplicate whose payload differs is logged at `WARN` with the differing fields (K-4.2). `GET /inverters/{assetId}/history` (operator). `/latest` now maps the real reading. `FRESHNESS_WINDOW` and `MAX_FUTURE_SKEW` come from config. |
| Integration tests | `test/integration/ingestion.test.ts` (new, 35 tests) | Stored row (tenant, asset, assignment, `received_at = now`); offset input and 7-digit fractions truncated to µs; 0 W and 10^12 W; same event on two sources; duplicate keeps the first row unchanged even with another payload; WARN only for a differing duplicate; 10 concurrent copies = 1 x 201 + 9 x 200, one row; a duplicate waiting on an uncommitted copy: 200 if it commits, 201 if it rolls back. 422 codes and boundaries (registration instant in, 1 µs before out; 30 s skew in, + 1 µs out; half-open windows after a source switch on both sources); order of codes; WARN log lines for 422 and 400. Auth before validation (401, 403 with a bad body) and validation before lookup (bad payload with unknown source = 400); ten 400 cases. **Lock mode**: ingestion does not wait on a rival `FOR SHARE` (so it does not use `FOR UPDATE`), and does wait on a rival `FOR NO KEY UPDATE` and then validates against the committed, shortened window (422 `OUTSIDE_ASSIGNMENT_WINDOW`, nothing stored), so it does lock `FOR SHARE` (§5.5). History order and tie-break, empty history 200, 404/403/401/400. Latest: late reading not latest, **E-21 tie-break** (later `received_at`, then higher `id`), FRESH at exactly 5 min and STALE 1 µs later, only the active assignment after a source switch. |

### Green run

```text
npm run acceptance:local -- features/functional/02_ingest.feature features/nfr/utc.feature
```

Self-started (nothing on 8080/54329), exit 0, stack stopped, ports free afterwards:

```text
10 scenarios (10 passed)
55 steps (55 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/02_ingest` | 8 | 0 | 8 | 0 |
| `nfr/utc` | 2 | 0 | 2 | 0 |

`.local/app.log` of that run holds one `"level":"warn"` line `"reading rejected"` per rejected reading, e.g. `{"level":"warn",...,"principal":"gateway","telemetrySourceId":"S9","eventId":"e9","measuredAt":"2026-01-15T10:08:00Z","code":"UNKNOWN_SOURCE","message":"reading rejected"}`.

**Earlier feature:** `npm run acceptance:local -- features/functional/01_register.feature`: exit 0, 7 scenarios (7 passed), 34 steps (34 passed).

**Regression, full suite** (`npm run acceptance:local`, every scenario except `@performance`, on the final code): exit 1, `56 scenarios (39 passed, 17 failed)`, `336 steps (268 passed, 51 skipped, 17 failed)`, 0 undefined. Before M2: 16 passed. No scenario that passed before fails.

| Feature | Failed | Passed | Undefined |
| --- | --- | --- | --- |
| `fixture/assessment_fixture` | 1 | 1 | 0 |
| `functional/01_register` | 0 | 7 | 0 |
| `functional/02_ingest` | 0 | 8 | 0 |
| `functional/03_monitor` | 0 | 3 | 0 |
| `functional/04_tenant_access` | 0 | 5 | 0 |
| `functional/05_replace` | 12 | 0 | 0 |
| `nfr/authentication` | 2 | 10 | 0 |
| `nfr/consistency` | 2 | 1 | 0 |
| `nfr/operability` | 0 | 2 | 0 |
| `nfr/utc` | 0 | 2 | 0 |

All 17 failures are `POST /inverters/{assetId}/replace -> 404` (Flow D, M5).

### Decisions taken without a human (unattended run)

1. **Latest and freshness are built in full in M2, not in thin form.** `02_ingest` asserts `/latest` as `FRESH` with `kW` and `measured` ("Zero watts", "A late reading joins history but not latest"), which needs the newest-reading query, the freshness rule and W-to-kW. A thin form that answers `FRESH` whenever a reading exists would be a deliberately wrong rule. Consequence for later red runs: **`functional/03_monitor` (M3) and `functional/04_tenant_access` (M4) already pass**, because M2 built the behaviour they test (Flow C; tenant-scoped history, gateway-only ingestion and `UNKNOWN_SOURCE`, on top of M0a's gate and M1's tenant-scoped lookups). Under AGENTS.md "BDD" rule 3 this is "an earlier milestone already built that behaviour", not a weak step. The M3/M4 agents should record their red runs as passing for that reason. Set aside: a thin `/latest` to keep M3 red.
2. **`windowContains` lives in `modules/assets/domain`** (AGENTS.md table, K-1) and is applied by asset management's `resolveAssignment`, which returns `containsMeasuredAt`. The ingestion domain takes that boolean, because `domain/` may not import another module. Set aside: duplicating the window rule in the ingestion domain.
3. **Clock read once, after the `FOR SHARE` lock**, used for both the future check and `received_at`. A retried transaction reads it again.
4. **400 readings are logged at WARN too** ("every rejected reading", Flow B contract 9), with the raw `telemetrySourceId`, `eventId`, `measuredAt` when they are strings (cut to 128 characters) and `code: INVALID_REQUEST`. A body that is not JSON fails in the framework before the route and is logged by the error handler at `info`, like any other 400. 401/403 on the endpoint are not logged as rejected readings (no identity to accept a reading from).
5. **Duplicate differences.** After `ON CONFLICT DO NOTHING` returns no row, the stored row is read (never written) only to log which of `measuredAt` / `powerWatts` differ (K-4.2). This read is after the insert, not a read-then-write.
6. **History query.** The §5.4 query verbatim (join to `inverter_assets` filtered by `tenant_id`), run only after the asset was found in the tenant (Flow C contract 5), so every query stays tenant-filtered.
7. **Integration test name.** `registration.test.ts` describe "latest (thin form)" renamed to "latest (no reading yet)"; its assertions are unchanged.

### Open questions

- None blocking. E-23 (ingestion racing a real replacement) and E-27 belong to M6; M2's lock-mode tests above use a rival transaction in place of the replacement endpoint, which does not exist yet.

## M2 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint clean (4 `no-unsafe-return` errors in the new integration test fixed by typing its rows); `tsc --noEmit` clean; dependency-cruiser "no dependency violations found (46 modules, 115 dependencies cruised)"; SQL ownership check passed (37 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 21 files, 458 tests (403 + 55 new: 8 `windowContains`, 20 ingestion domain, 27 monitoring domain), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (180/180), branches 100% (130/130), functions 100% (50/50), lines 100% (176/176). |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 563 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M1: 8 in `createTokenTable`, 1 in `MIN_INSTANT`). New/changed files: `ingestion.ts` 41/41, `monitoring.ts` 24/24, `assignment.ts` 21/21. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 5 files, 105 tests (70 + 35 new in `ingestion.test.ts`). |
| 5 Acceptance | `npm run acceptance:local -- features/functional/02_ingest.feature features/nfr/utc.feature` and `... 01_register.feature` | **Passed** (exit 0): 10/10 and 7/7. The full suite is still red by design (39/56) until M5. |

Surviving mutants: none. No `Stryker disable` comment is used. After every run nothing listened on 8080 or 54329 and no postgres process remained.

## M2 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (46 modules, 115 dependencies cruised)", SQL ownership check passed (37 files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 21 files, 458 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (180/180), branches (130/130), functions (50/50), lines (176/176). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 563 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`); `ingestion.ts` 41/41, `monitoring.ts` 24/24, `assignment.ts` 21/21, `registration.ts` 34/34. |
| `npm run test:integration` | Passed (exit 0): 5 files, 105 tests. |
| `npm run acceptance:local -- features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature` | Passed (exit 0), self-started: 17 scenarios (17 passed), 89 steps (89 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, critical-path globs unchanged (only `index.ts` re-export barrels and tests excluded from mutation), `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock` in `src/`, no `FOR UPDATE` (ingestion locks `FOR SHARE`), duplicates by `INSERT ... ON CONFLICT DO NOTHING RETURNING id` (the stored row is read only afterwards, for the WARN log). Ingestion order, window rule, skew, freshness and W-to-kW decided in `domain/`; routes and repositories hold no rules. Step definitions used by `01_register`, `02_ingest` and `nfr/utc` read against `acceptance/README.md`: none asserts less, none sleeps, polls or retries. Red run recorded in "M2 - red" before "M2 - green", 10 of 10 failing. |

## M3 - red

Latest reading and freshness (Flow C). Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M2 left no open failures and no open question that blocks M3.

Run before any M3 work, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/functional/03_monitor.feature
```

It started its own embedded PostgreSQL and app, ran the feature, stopped both, and exited **0**:

```text
3 scenarios (3 passed)
16 steps (16 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/03_monitor` | 3 | 0 | 3 | 0 |

**Why it is not red.** M2 built Flow C in full (M2 "Decisions" 1): the §5.4 newest-reading query of the active assignment, `freshnessOf` (K-3) and `kilowattsOf` (§8.2) in `modules/monitoring/domain`, `asOf = clock.now()`, and history. `02_ingest` asserts `/latest` as `FRESH` with `kW` and `measured`, so M2 could not use a thin form. Under AGENTS.md "BDD" rule 3 this is "an earlier milestone already built that behaviour" (M2), not a weak step definition.

**Proof that the step definitions are not too weak.** The behaviour was removed temporarily, the feature run, and the source restored byte for byte from a scratch copy (checked with `cmp`; `<= freshnessWindow`, `padStart(3, '0')` and `ORDER BY r.measured_at, r.received_at, r.id` checked with grep afterwards).

Probe 1, Flow C absent (the M1 thin form: `/latest` always `NO_READING`, history always empty), exit 1, `3 scenarios (3 failed)`, `16 steps (13 passed, 3 failed)`, 0 undefined:

```text
03_monitor.feature:15 Fresh up to and including five minutes -> Then latest readings are:
  Error: row 1 (A1 at 10:10): status: expected "FRESH", got "NO_READING"; kW: expected "40", got null; measured: expected "10:08", got null. Response: GET /inverters/A1/latest -> 200 {"assetId":"A1","telemetrySourceId":"S1","powerKw":null,"measuredAt":null,"status":"NO_READING","asOf":"2026-01-15T10:10:00Z"}
03_monitor.feature:23 History is oldest first -> Then history of A1 is:
  Error: Expected the history of A1 to have exactly 2 reading(s), got 0: GET /inverters/A1/history -> 200 {"assetId":"A1","readings":[]}
```

Probe 2, each rule broken at its boundary (freshness `<` instead of `<=`; kW as integer division; history `measured_at DESC`), exit 1, `3 scenarios (3 failed)`, each at the row that tests the rule:

```text
Error: row 2 (A1 at 10:13): status: expected "FRESH", got "STALE". ...
Error: History of A1, reading 1: measured: expected "10:05", got "2026-01-15T10:08:00Z"; event: expected "e2", got "e1"; kW: expected "38", got 40. ...
Error: row 1 (A2): kW: expected "12.345", got 12. ...
```

So every scenario fails for the right reason (a failed assertion) when its behaviour is missing or wrong.

## M3 - green

### What was built

Nothing new in `src/`: Flow C was complete after M2, and the review below found no gap against Flow C's contract. M3 checked it against the blueprint instead:

| Flow C contract (blueprint) | Where it holds | Tested by |
| --- | --- | --- |
| 1. Only readings of the active assignment | `findLatest`: `JOIN ... a.valid_to IS NULL`, `LATERAL ... WHERE assignment_id = a.id ORDER BY measured_at DESC, received_at DESC, id DESC LIMIT 1` (the §5.4 query, plus `x.asset_id`) | integration `ingestion.test.ts` "only the active assignment after a source switch", E-21 tie-break, late reading not latest; acceptance `02_ingest` |
| 2. Status per request from `clock.now()`; exactly 5 min is `FRESH` | `freshnessOf` in `modules/monitoring/domain` (critical), clock read once per request after the query | unit: `NO_READING`, age 0, 5 min - 1 µs, exactly 5 min, 5 min + 1 µs, window 0, negative age, epoch 0; integration: `FRESH` at exactly 5 min, `STALE` 1 µs later; acceptance 10:13 / 10:13:01 |
| 3. `powerKw = power_watts / 1000` without rounding; `asOf` | `kilowattsOf` (integer decimal arithmetic, exact to 10^12 W); route returns `asOf` from the same clock reading as the status | unit: 15 values incl. 1 W, 999 W, 12345 W, 999999999999 W, JSON serialisation; integration `asOf` with µs; acceptance 12.345 |
| `NO_READING`: `powerKw` and `measuredAt` null | route maps a null reading to both nulls | integration "latest (no reading yet)"; acceptance `A2 NO_READING` |
| 404 outside the tenant, 400 before lookup, 401/403 before validation | M1 route and `onRequest` gate | integration `registration.test.ts`; acceptance `04_tenant_access`, `nfr/authentication` |

Unit tests for the domain rules already covered every boundary on both sides and at the boundary itself (M2); no test was added because none was missing, and the mutation run below kills every mutant of `monitoring.ts`.

### Green run

```text
npm run acceptance:local -- features/functional/03_monitor.feature
```

Self-started, exit 0, stack stopped, ports free afterwards:

```text
3 scenarios (3 passed)
16 steps (16 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/03_monitor` | 3 | 0 | 3 | 0 |

**Earlier features** (`npm run acceptance:local -- features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature`): exit 0, `17 scenarios (17 passed)`, `89 steps (89 passed)`, 0 undefined.

### Decisions taken without a human (unattended run)

1. **No code change for M3.** Re-implementing or moving working code only to produce a red run would be churn. The red run is recorded as passing because of M2, and two removal probes show the steps fail without the behaviour. Set aside: reverting Flow C to a thin form and rebuilding it.
2. **The latest composition stays in `modules/monitoring/index.ts`.** It maps the row to `reading` and passes `measuredAt ?? null` to `freshnessOf`; it makes no decision of its own (the null check that decides `NO_READING` is inside `freshnessOf`). Set aside: a domain wrapper that would only repeat that mapping.

### Open questions

- None blocking.

## M3 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code (identical to M2's `src/`), with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint clean; `tsc --noEmit` clean; dependency-cruiser "no dependency violations found (46 modules, 115 dependencies cruised)"; SQL ownership check passed (37 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 21 files, 458 tests, 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (180/180), branches 100% (130/130), functions 100% (50/50), lines 100% (176/176). |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 563 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M2: 8 in `createTokenTable`, 1 in `MIN_INSTANT`). `monitoring.ts` 24/24 killed. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 5 files, 105 tests. |
| 5 Acceptance | `npm run acceptance:local -- features/functional/03_monitor.feature`; earlier features `01_register`, `02_ingest`, `nfr/utc` | **Passed** (exit 0): 3/3 and 17/17. The full suite stays red by design until M5 (`05_replace` and the scenarios that replace). |

Surviving mutants: none. No `Stryker disable` comment is used. After every run nothing listened on 8080 or 54329.

## M3 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (46 modules, 115 dependencies cruised)", SQL ownership check passed (37 source files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 21 files, 458 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (180/180), branches (130/130), functions (50/50), lines (176/176). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 563 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`); `monitoring.ts` 24/24. |
| `npm run test:integration` | Passed (exit 0): 5 files, 105 tests. |
| `npm run acceptance:local -- features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature features/functional/03_monitor.feature` | Passed (exit 0), self-started: 20 scenarios (20 passed), 105 steps (105 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, critical-path globs unchanged (mutation excludes only re-export `index.ts` barrels and tests), `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock` in `src/`, no `FOR UPDATE`, duplicates by `INSERT ... ON CONFLICT DO NOTHING`. Freshness and W-to-kW decided in `modules/monitoring/domain`; the latest/history routes and repository only fetch and map. Step definitions used by `03_monitor` (`latest readings are:`, `history of A1 is:`, `readings arrive:`, `the clock is`) read against `acceptance/README.md`: none asserts less, none sleeps, polls or retries. |
| Red record | "M3 - red" precedes "M3 - green". The plain red run passed 3/3 because M2 built Flow C (allowed by AGENTS.md "BDD" rule 3, and the log names M2); the log records two removal probes in which all 3 scenarios fail on assertions. Accepted as a red record. |

## M4 - red

Tenant isolation and authentication. Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M3 left no open failures and no open question that blocks M4.

Run before any M4 code was written, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/functional/04_tenant_access.feature features/nfr/authentication.feature features/nfr/operability.feature
```

It started its own embedded PostgreSQL and app, ran the three features, stopped both, and exited 1:

```text
19 scenarios (17 passed, 2 failed)
79 steps (77 passed, 2 failed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/04_tenant_access` | 5 | 0 | 5 | 0 |
| `nfr/authentication` | 12 | 2 | 10 | 0 |
| `nfr/operability` | 2 | 0 | 2 | 0 |

Failure lines (failed assertions on the missing endpoint `POST /inverters/{assetId}/replace`; no undefined step, no runner crash):

```text
authentication.feature:14 No credentials (POST /inverters/A1/replace) -> Then the response is 401
  Error: Expected the last request to return 401, got POST /inverters/A1/replace -> 404 {"code":"NOT_FOUND","message":"Not found."}
authentication.feature:29 A valid token of the wrong kind (telemetry-gateway-token, POST /inverters/A1/replace) -> Then it is rejected with 403 FORBIDDEN
  Error: Expected the last request to return 403, got POST /inverters/A1/replace -> 404 {"code":"NOT_FOUND","message":"Not found."}
```

Scenarios that pass before M4, and why (AGENTS.md "BDD" rule 3):

| Scenario | Passes because |
| --- | --- |
| `04_tenant_access` "Another tenant cannot read the asset" (details, latest, history) | Tenant-scoped lookups built in M1 (details) and M2 (latest, history), on M0a's gate. Earlier milestone. |
| `04_tenant_access` "A tenant identity cannot post readings" | Identity-kind gate (M0a) on `POST /telemetry/readings` declared for the gateway (M2). Earlier milestone. |
| `04_tenant_access` "A denied replacement changes nothing" | **Passes for the wrong reason**: the route does not exist, so the framework 404 (`NOT_FOUND`) satisfies "the request is denied". The step asserts what `acceptance/README.md` says; not a weak step. Checked below with the route in place. |
| `nfr/authentication`, the 10 rows on the five endpoints that exist | M0a's gate (401 missing/unknown, 403 wrong kind) on the routes of M1/M2; recorded as turning green in "M1 - green" and "M2 - green". Earlier milestone. |
| `nfr/operability` (2) | Error shape and request ID built in M0a; the 404 comes from M1's plant lookup. Earlier milestone. |

**Proof that the passing steps are not too weak (removal probes, after the M4 code was in place).** Each source file was copied to the scratch directory, the behaviour broken, the features run, and the file copied back and checked with `cmp` (and with grep that no probe text remained).

Probe 1: tenant filter removed from `findAsset` and `lockAsset` (assets) and from `findLatest` and `listHistory` (monitoring) (`WHERE $1::text IS NOT NULL AND asset_id = $2`), and the identity-kind check removed from `decideAccess`. Same command as above, exit 1, `19 scenarios (11 passed, 8 failed)`, 0 undefined:

```text
04_tenant_access.feature:17 Then the request is denied
  Error: Expected the last request to return 404, got GET /inverters/A1 -> 500 {"code":"INTERNAL","message":"Internal error."}
04_tenant_access.feature:18 Then the request is denied
  Error: Expected the last request to return 404, got GET /inverters/A1/latest -> 200 {"assetId":"A1","telemetrySourceId":"S1","powerKw":40,...,"status":"FRESH",...}
04_tenant_access.feature:21 A denied replacement changes nothing -> Then the request is denied
  Error: Expected the last request to return 404, got POST /inverters/A1/replace -> 500 {"code":"INTERNAL","message":"Internal error."}
04_tenant_access.feature:34 Then it is rejected with 403 FORBIDDEN
  Error: Expected the last request to return 403, got POST /telemetry/readings -> 201 {"result":"ACCEPTED","telemetrySourceId":"S1","eventId":"e9"}
authentication.feature:27-30 (all four wrong-kind rows) -> 400, 500, 500, 500 instead of 403
```

The history row (line 19) still passed in probe 1 because monitoring's `findAssetId` (the asset lookup that runs before the history query) was still tenant-filtered. Probe 2 removed that filter too: `npm run acceptance:local -- features/functional/04_tenant_access.feature:19`, exit 1, `1 scenario (1 failed)`: `Expected the last request to return 404, got GET /inverters/A1/history -> 200 {"assetId":"A1","readings":[]}`.

So every scenario of the three features fails on an assertion when its behaviour is missing, and "A denied replacement changes nothing" now gets its 404 from the tenant-scoped asset lock, not from a missing route.

## M4 - green

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Identity kind per endpoint (critical) | `src/api/auth/endpoints.ts` (+ `endpoints.test.ts`, 42 tests), `src/api/auth/index.ts` | `ENDPOINT_IDENTITY`: the six endpoints of §8.1 with the kind each accepts (five `operator`, `POST /telemetry/readings` `gateway`). `isOpenPath`: exactly `/health` and the `/_test/` prefix. `routeAccess(methods, url, declared, table = ENDPOINT_IDENTITY)`: a §8.1 route takes the table's kind (HEAD gated like GET on the same path; a route declaration that contradicts the table throws); an open path is `open` (a declaration on it throws); any other route needs its own declaration or start-up fails (**fail closed**, §4.5 contract 4); a multi-method route must need one kind of access. Tests on both sides of every rule: `/health` vs `/healthz`, `/health/`, `/Health`; `/_test/` vs `/_test`, `/_testing/`, `/x/_test/`; another method on a listed path; mixed kinds through an injected table. |
| Gate wiring | `src/api/app.ts` (+ 5 tests in `app.test.ts`) | An `onRoute` hook sets every route's `config.auth` from `routeAccess`, so the existing `onRequest` gate (401/403 before body parsing and validation) applies to every route the table names even if the route itself declares nothing. Tests: start-up refused for an undeclared route and for a business route declared for the wrong kind; a §8.1 route gated by the table alone; HEAD gated like GET (401/403/200); `/health` and `HEAD /health` open. The two error-probe routes of `app.test.ts` now declare `operator` and send a token (assertions unchanged). |
| Replacement, thin form | `src/api/routes/inverters.ts`, `src/modules/assets/application.ts`, `repository.ts`, `index.ts` | `POST /inverters/:assetId/replace` (operator): path `assetId` and body `newTelemetrySourceId` validated (400) before any lookup; `assets.replace` opens one `READ COMMITTED` transaction, locks the asset `FOR NO KEY UPDATE` **filtered by the caller's tenant** (Flow D step 1, §5.5) and answers `NOT_FOUND` when absent (404, nothing changed). For an asset in the tenant the rest of Flow D is M5: the use case throws, the transaction rolls back and the answer is `500 INTERNAL`. The module interface, `ReplacementResult`/`ReplacementRefusal` types and the 200 response mapping of §8.2 are in place for M5. `findAsset`/`lockAsset` share one row mapper. |
| Integration tests | `test/integration/tenant-access.test.ts` (41 tests) | Cross-tenant GET of details/latest/history is 404 and Tenant A gets 200; another tenant's asset answers byte-identical to a missing asset; Tenant B's replacement and a replacement of an unknown asset are 404 with every row of the three asset/assignment/reading tables unchanged (E-7); registering under another tenant's plant is 404 and stores nothing; Tenant B's own `A1` under `P-B` is isolated from Tenant A's. Identity matrix over all six endpoints of §8.1: no token 401 with `WWW-Authenticate: Bearer`, forged token 401, gateway on each operator endpoint 403, each operator token on readings 403 with nothing stored (E-26); HEAD gated like GET; `/health` open. Replace: 401/403 before a malformed body or path; seven malformed bodies are 400 for own, other-tenant and unknown asset alike; malformed and 65-character asset IDs 400 before lookup; non-JSON body 400 for an operator. |

Tenant filtering was audited in every operator query: `plants`, `inverter_assets`, `telemetry_source_assignments` (`listAssignments`) and the latest/history queries all filter by the token's `tenant_id`. The only unscoped queries are the deliberately global ones: `sourceEverAssigned` (source IDs are global, A-8) and ingestion's lookups by source (the gateway has no tenant). No change was needed there.

### Green run

```text
npm run acceptance:local -- features/functional/04_tenant_access.feature features/nfr/authentication.feature features/nfr/operability.feature
```

Self-started (nothing on 8080/54329), exit 0, stack stopped, ports free afterwards:

```text
19 scenarios (19 passed)
79 steps (79 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/04_tenant_access` | 5 | 0 | 5 | 0 |
| `nfr/authentication` | 12 | 0 | 12 | 0 |
| `nfr/operability` | 2 | 0 | 2 | 0 |

**Earlier features** (`npm run acceptance:local -- features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature features/functional/03_monitor.feature`): exit 0, `20 scenarios (20 passed)`, `105 steps (105 passed)`, 0 undefined.

**Regression, full suite** (`npm run acceptance:local`, every scenario except `@performance`): exit 1, `56 scenarios (42 passed, 14 failed)`, `336 steps (273 passed, 49 skipped, 14 failed)`, 0 undefined. Before M4: 39 passed. No scenario that passed before fails.

| Feature | Failed | Passed | Undefined |
| --- | --- | --- | --- |
| `fixture/assessment_fixture` | 1 | 1 | 0 |
| `functional/01_register` | 0 | 7 | 0 |
| `functional/02_ingest` | 0 | 8 | 0 |
| `functional/03_monitor` | 0 | 3 | 0 |
| `functional/04_tenant_access` | 0 | 5 | 0 |
| `functional/05_replace` | 12 | 0 | 0 |
| `nfr/authentication` | 0 | 12 | 0 |
| `nfr/consistency` | 1 | 2 | 0 |
| `nfr/operability` | 0 | 2 | 0 |
| `nfr/utc` | 0 | 2 | 0 |

All 14 failures are `POST /inverters/{assetId}/replace -> 500` from the thin form (Flow D, M5). The three new passes are the two replace rows of `nfr/authentication` and `nfr/consistency` "A failed replacement rolls back completely", which passes **for the wrong reason** (see "Open questions").

### Decisions taken without a human (unattended run)

1. **Thin replacement answers `500 INTERNAL` for an asset in the tenant.** The use case throws inside the transaction after the tenant-scoped lock, so it rolls back and nothing changes. Set aside: building Flow D in full now (M5's red run would then pass before M5, as happened to M3); a 4xx placeholder such as `409 REPLACEMENT_CONFLICT` (a deliberately wrong rule); a `501` (not in the §8.3 error table).
2. **The identity kind of every endpoint is a table in `api/auth`** (critical path, unit- and mutation-tested), applied at route registration. A route that is neither in §8.1, nor open, nor declares a kind fails start-up instead of being served without authentication. The routes keep their own `config.auth` declarations, which the hook checks against the table. Set aside: per-route declarations only (a forgotten declaration silently made a route open); a table without per-route declarations (less readable at the route).
3. **HEAD is gated like GET.** Fastify exposes a HEAD route for every GET route; `routeAccess` maps HEAD to GET's entry, so `HEAD /inverters/A1` without a token is 401, not an open probe for asset existence.
4. **Unknown paths stay unauthenticated 404s** (M0a decision 4, unchanged): the 404 of a path that does not exist reveals nothing about any tenant's data.
5. **Replace validates path, then body, both before the lookup**, the same order as registration (§8.5 contract 5 orders validation before lookup, not path versus body).
6. **The thin form already locks the asset `FOR NO KEY UPDATE`** (Flow D step 1, §5.5), so M5 extends the transaction instead of replacing it.

### Open questions

- **`nfr/consistency` "A failed replacement rolls back completely" (line 22) passes for the wrong reason.** It expects `500` and an unchanged state; the thin form always answers `500` and rolls back, whether or not the fault `replacement.after-close-old` is armed. The step asserts exactly what `acceptance/README.md` says; it is not a weak step. **M5 must check it for the right reason** once Flow D exists, for example by making the fault switch a no-op temporarily and watching the scenario fail with `200`.
- None blocking.

## M4 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint clean; `tsc --noEmit` clean; dependency-cruiser "no dependency violations found (47 modules, 118 dependencies cruised)"; SQL ownership check passed (38 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 22 files, 505 tests (458 + 42 in `endpoints.test.ts` + 5 in `app.test.ts`), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (203/203), branches 100% (153/153), functions 100% (54/54), lines 100% (198/198). |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 644 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M3: 8 in `createTokenTable`, `auth.ts`; 1 in `MIN_INSTANT`, `instant.ts`; each crashes test-file import, so Stryker files it as an error, not a kill). New file `endpoints.ts`: 81/81 killed. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 6 files, 146 tests (105 + 41 new in `tenant-access.test.ts`). |
| 5 Acceptance | `npm run acceptance:local -- <the three M4 features>`; earlier features `01_register`, `02_ingest`, `nfr/utc`, `03_monitor` | **Passed** (exit 0): 19/19 and 20/20. The full suite stays red by design until M5 (42/56; every failure is the thin `POST /inverters/{assetId}/replace`). |

Surviving mutants: none. No `Stryker disable` comment, no coverage-ignore comment, no `.skip`/`.only`/`@wip`. `acceptance/features/` and `spec/` were not touched. After every run nothing listened on 8080 or 54329.

## M4 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (47 modules, 118 dependencies cruised)", SQL ownership check passed (38 source files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 22 files, 505 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (203/203), branches (153/153), functions (54/54), lines (198/198). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 644 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`); `endpoints.ts` 81/81. |
| `npm run test:integration` | Passed (exit 0): 6 files, 146 tests. |
| `npm run acceptance:local -- 01_register 02_ingest nfr/utc 03_monitor 04_tenant_access nfr/authentication nfr/operability` | Passed (exit 0), self-started: 39 scenarios (39 passed), 184 steps (184 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, critical-path globs unchanged (mutation excludes only re-export `index.ts` barrels and tests), `acceptance/features` identical to the baseline snapshot, no change under `spec/`, no `Date` outside `platform/clock` in `src/` (tests aside), no `FOR UPDATE` (asset lock is `FOR NO KEY UPDATE`, assignment `FOR SHARE`), duplicates by `INSERT ... ON CONFLICT DO NOTHING`. Identity kind per endpoint decided in `api/auth/endpoints.ts`; routes and repositories only fetch and map. Step definitions used by the M4 features (`the request is denied`, `the response is N`, `it is rejected with N CODE`, raw requests, `A1 has assignments:`, `history of A1 is:`, `the error has a code and a message`, `the response has header`) read against `acceptance/README.md`: none asserts less, none sleeps, polls or retries. |
| Red record | "M4 - red" precedes "M4 - green": 19 scenarios, 2 failed (the replace rows of `nfr/authentication`, on assertions), 0 undefined; passes before M4 attributed to earlier milestones, plus removal probes in which the passing scenarios fail on assertions. Accepted as a red record. |

## M5 - red

Replace the telemetry source (Flow D). Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M4 left no open failures; its open question (`nfr/consistency` "A failed replacement rolls back completely" passing for the wrong reason) is checked in "M5 - green".

Run before any M5 code was written, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/functional/05_replace.feature
```

It started its own embedded PostgreSQL and app, ran the feature, stopped both, and exited 1:

```text
12 scenarios (12 failed)
99 steps (48 passed, 39 skipped, 12 failed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/05_replace` | 12 | 12 | 0 | 0 |

0 undefined, pending or ambiguous steps; no runner crash. Every scenario fails in the Background step `Tenant A replaced the source of A1 with S4 at 10:21`, on a failed assertion against M4's thin replacement (the asset is found and locked, then the use case throws and the transaction rolls back):

```text
05_replace.feature:12 Same asset, new source, monitoring restarts -> And Tenant A replaced the source of A1 with S4 at 10:21
  Error: Expected Tenant A replacing the source of A1 with S4 at 10:21 to return 200, got POST /inverters/A1/replace -> 500 {"code":"INTERNAL","message":"Internal error."}
```

No scenario passed before M5. "An invalid body is refused before the asset is looked up" (line 91) tests validation that M4 already built (400 before lookup), but it shares the Background and so fails there too; it turns green only when the Background replacement succeeds.

## M5 - green

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Replacement domain (critical) | `src/modules/assets/domain/replacement.ts` (+ `replacement.test.ts`, 22 tests) | `decideReplacementTarget`: Flow D stage 1 in diagram order, asset (`NOT_FOUND`) then new source ever assigned (`SOURCE_IN_USE`, E-19). `decideReplacementInstant`: stage 2, `T <= activeValidFrom` or `newestOldMeasuredAt >= T` is `REPLACEMENT_CONFLICT` (contract 3, E-24, E-25). `replaceWindows`: old `[from, T)`, new `[T, open)` (K-1). `replacementConflictOf(sqlState, constraint)`: `23505` on `telemetry_source_assignments_telemetry_source_id_key` is `SOURCE_IN_USE` (contract 8), anything else nothing. Boundary tests on both sides and at each boundary: `T` = window start, start + 1 µs, start - 1 µs; old reading at `T`, `T + 1 µs`, `T - 1 µs`; no reading at and before the epoch, a reading at the epoch; the conflict turning into a success once the clock passes the reading. |
| Replacement use case | `src/modules/assets/application.ts`, `repository.ts` | `replaceSource`: one `READ COMMITTED` transaction (`withTransaction`, retry on 40P01/40001, `T` re-read on retry). Order of §5.5 and the diagram: `lockAsset` (asset row `FOR NO KEY UPDATE`, tenant-scoped), `sourceEverAssigned`, `decideReplacementTarget`; `lockActiveAssignment` (active row `FOR NO KEY UPDATE`); `T = clock.now()` after both locks; `newestMeasuredAtOfAssignment` (`max(measured_at)` of the old assignment's readings, the only read of `telemetry_readings`, §4.3); `decideReplacementInstant`; `closeAssignment` (`valid_to = T`); fault point `replacement.after-close-old`; `insertAssignment` (`[T, NULL)`). Every refusal returns before any write; any thrown error rolls back. A unique violation is mapped after rollback by `replacementConflictOf`. Response `{assetId, previousTelemetrySourceId, telemetrySourceId, replacedAt}` (route from M4, unchanged). |
| Fault wiring | `src/server.ts`, `AssetsDependencies.faults` | The test profile's `FaultSwitch` is passed to the assets module; outside it `noFaults` (the default). |
| Integration tests | `test/integration/replacement.test.ts` (25 tests) | Success: rows closed/opened at `T`, asset row untouched, `T` kept to the µs, details/latest/history after replacement, the split at `T` to the µs for both sources, a chain of replacements. Refusals with a before/after snapshot of assets and assignments: `SOURCE_IN_USE` for another asset's source, the asset's own active source, a retired source, another tenant's source; `REPLACEMENT_CONFLICT` at the window start (1 µs later succeeds), an old reading at `T` (1 µs later succeeds) and after `T`; readings of other assignments ignored; order: source before `T`, asset before source (cross-tenant and unknown asset with a used source = 404). Fault: 500, nothing changed, old source still accepted, new source still `UNKNOWN_SOURCE`, the next replacement succeeds (one shot). **Contract 8, deterministic:** a rival transaction claims `S9` uncommitted, the replacement passes its pre-check and blocks on the unique index; rival commits = 409 `SOURCE_IN_USE` and A1 unchanged; rival rolls back = 200. Two assets claiming one source at once: one 200, one 409 `SOURCE_IN_USE`. **Contract 6:** five concurrent replacements of A1 at one instant: one 200, four 409 `REPLACEMENT_CONFLICT`, one active window; the same source twice: 200 + `SOURCE_IN_USE`. **Locks (§5.5):** waits for a `FOR SHARE` holder on the assignment and reads `T` after it got the lock (clock moved while it waited; `replacedAt` is the later value); a reading committed by the waited-for ingestion is seen (409, nothing changed); does not wait on `FOR KEY SHARE` on the asset or assignment row (so not `FOR UPDATE`); while queued on the asset lock it holds no lock on the assignment (`FOR SHARE NOWAIT` succeeds), so the asset is locked first. |

Probe of the clock-after-lock test: with `T = clock.now()` moved before `lockAsset` (file copied to the scratch directory, edited, restored and checked with `cmp`), "reads T only after it got the lock" failed: `expected { assetId: 'A1', ... } to match object { replacedAt: '2026-01-15T10:22:00Z' }`.

### Green run

```text
npm run acceptance:local -- features/functional/05_replace.feature
```

Self-started (nothing on 8080/54329), exit 0, stack stopped, ports free afterwards:

```text
12 scenarios (12 passed)
99 steps (99 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `functional/05_replace` | 12 | 0 | 12 | 0 |

**M4's open question closed: `nfr/consistency` "A failed replacement rolls back completely" now passes for the right reason.** With Flow D in place, `faults.check('replacement.after-close-old')` was replaced by a no-op temporarily (file copied to the scratch directory and back, checked with `cmp` and grep). `npm run acceptance:local -- features/nfr/consistency.feature:22` then failed, exit 1: `Expected the last request to return 500, got POST /inverters/A1/replace -> 200 {"assetId":"A1","previousTelemetrySourceId":"S1","telemetrySourceId":"S4","replacedAt":"2026-01-15T10:21:00Z"}`. Restored, the scenario passes: the 500 now comes from the injected fault after the old window was closed, and the unchanged state from the rollback.

**Earlier features**, one self-started run with `05_replace` (`npm run acceptance:local -- features/functional/05_replace.feature features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature features/functional/03_monitor.feature features/functional/04_tenant_access.feature features/nfr/authentication.feature features/nfr/operability.feature`): exit 0, `51 scenarios (51 passed)`, `283 steps (283 passed)`, 0 undefined.

**Regression, full suite** (`npm run acceptance:local`, every scenario except `@performance`): exit 0, `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined. Before M5: 42 passed.

| Feature | Failed | Passed | Undefined |
| --- | --- | --- | --- |
| `fixture/assessment_fixture` | 0 | 2 | 0 |
| `functional/01_register` | 0 | 7 | 0 |
| `functional/02_ingest` | 0 | 8 | 0 |
| `functional/03_monitor` | 0 | 3 | 0 |
| `functional/04_tenant_access` | 0 | 5 | 0 |
| `functional/05_replace` | 0 | 12 | 0 |
| `nfr/authentication` | 0 | 12 | 0 |
| `nfr/consistency` | 0 | 3 | 0 |
| `nfr/operability` | 0 | 2 | 0 |
| `nfr/utc` | 0 | 2 | 0 |

Consequence for later red runs: `nfr/consistency` (M6) and `fixture/assessment_fixture` (M7) now pass, because M5 built the behaviour they need (Flow D's locks, the fault point, the rollback). The M6/M7 agents should record their red runs as passing for that reason (AGENTS.md "BDD" rule 3) and probe them as M3/M4 did.

### Decisions taken without a human (unattended run)

1. **Two-stage domain decision.** The Flow D diagram reads the clock between the source check and the instant check (`T` only after the assignment lock, contract 2), so the domain has `decideReplacementTarget` (before the lock) and `decideReplacementInstant` (after). The application runs them in that order, which gives contract 7's order. Set aside: one decision function with optional facts (would need `T` before it may be read).
2. **The conflict query returns `max(measured_at)`; the comparison with `T` is in the domain.** §5.4 writes it as `EXISTS (... measured_at >= :t)`. Both answer the same question; moving `>=` into `domain/` puts the boundary under unit and mutation tests (AGENTS.md "Put every decision in critical code"). It uses `ix_readings_latest (assignment_id, measured_at DESC, ...)`. Set aside: the `EXISTS` query verbatim, with the boundary in SQL.
3. **Tenant filter on every replacement query** (AGENTS.md rule 4): the active-assignment lock, the readings `max`, and the `UPDATE` also filter by `tenant_id`, on top of the `asset_pk` / `id` filters of §5.4.
4. **The fault point is between closing the old window and opening the new one** (§8.4 "throws after closing the old window").
5. **Contract 8 maps only the source's unique constraint.** The other constraints a replacement could hit (`ux_one_active_assignment`, the no-overlap exclusion, the `valid_to > valid_from` CHECK) cannot fire while the asset row is locked and the instant check runs first; if one ever did, it stays `500 INTERNAL` with a rollback rather than a guessed 409. Set aside: mapping them to `REPLACEMENT_CONFLICT`.
6. **The new-source query is skipped for an asset outside the tenant** (the answer is `NOT_FOUND` either way), so a caller cannot probe source IDs through another tenant's asset ID.
7. **`AssetsDependencies.faults` is optional** and defaults to `noFaults`, so only the start-up code decides whether faults exist.

### Open questions

- None blocking.
- Note for M6: E-23 (ingestion racing a real replacement end to end, many readings) and E-27 (retry on a real `40P01`/`40001` in the replacement path) are not yet integration-tested through the endpoint; M5's lock tests use rival transactions. `nfr/consistency` already passes.

## M5 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint clean (two lint errors in the new integration test, `no-unsafe-return` and `no-unnecessary-type-assertion`, fixed by typing the query and `json<T>()`); `tsc --noEmit` clean; dependency-cruiser "no dependency violations found (48 modules, 124 dependencies cruised)"; SQL ownership check passed (39 source files); compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 23 files, 527 tests (505 + 22 in `replacement.test.ts`), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (216/216), branches 100% (167/167), functions 100% (58/58), lines 100% (211/211). |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M4: 8 in `createTokenTable`, `auth.ts`; 1 in `MIN_INSTANT`, `instant.ts`). New file `replacement.ts`: 52/52 killed. |
| Integration | `npm run test:integration` | **Passed** (exit 0). 7 files, 171 tests (146 + 25 in `replacement.test.ts`). |
| 5 Acceptance | `npm run gate -- --local` (whole gate) | **Passed** (exit 0): "GATE PASSED: all five stages are green. Stage 5 mode: local." Stages 1-4 as above, integration 171 passed, then `acceptance:local` self-started: `56 scenarios (56 passed)`, `336 steps (336 passed)`. |

Surviving mutants: none. No `Stryker disable` comment, no coverage-ignore comment, no `.skip`/`.only`/`@wip`. `acceptance/features/` and `spec/` were not touched. After every run nothing listened on 8080 or 54329 and no postgres process remained. `@performance` was not run (M7).

## M5 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (48 modules, 124 dependencies cruised)", SQL ownership check passed (39 source files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 23 files, 527 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (216/216), branches (167/167), functions (58/58), lines (211/211). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`); `replacement.ts` 52/52. |
| `npm run test:integration` | Passed (exit 0): 7 files, 171 tests. |
| `npm run acceptance:local -- 01_register 02_ingest nfr/utc 03_monitor 04_tenant_access nfr/authentication nfr/operability 05_replace` | Passed (exit 0), self-started: 51 scenarios (51 passed), 283 steps (283 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`/`.todo`, no coverage-ignore or `Stryker disable` comments, thresholds 100% per critical glob and break 85, critical-path globs unchanged (mutation excludes only re-export `index.ts` barrels and tests), `acceptance/features` identical to the baseline snapshot (`diff -r` empty), no change under `spec/`, `Date.now` only in `platform/clock`, no `FOR UPDATE` (asset and active assignment `FOR NO KEY UPDATE`, ingestion `FOR SHARE`), `T` read after both locks, transactions `READ COMMITTED`, duplicates by `INSERT ... ON CONFLICT DO NOTHING`. Replacement decisions (`NOT_FOUND`/`SOURCE_IN_USE` order, `T <= validFrom`, old reading `>= T`, contract 8 mapping) in `modules/assets/domain/replacement.ts`; route and repository only validate, fetch, store and map. Step definitions used by `05_replace` (`Tenant A replaced/replaces the source ...`, `A1 has assignments:`, `A1 has one active source`, `latest readings are:`, `history of A1 is:`, `readings arrive:` with `expect`, `it is rejected with`, `the response is`, raw POST) read against `acceptance/README.md`: none asserts less; no sleep, poll or retry in `acceptance/steps` or `acceptance/support`. |
| Red record | "M5 - red" precedes "M5 - green": `05_replace` 12 scenarios, 12 failed, 0 passed, 0 undefined, failing on an assertion (`POST /inverters/A1/replace -> 500`). Accepted. |

## M6 - red

Concurrency and failure. Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M5 left no open failures; its note for M6 (E-23 and E-27 not yet integration-tested through the endpoints) is the scope of this milestone.

Run before any M6 code was written, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/nfr/consistency.feature
```

It started its own embedded PostgreSQL and app, ran the feature, stopped both, and exited 0:

```text
3 scenarios (3 passed)
25 steps (25 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `nfr/consistency` | 3 | 0 | 3 | 0 |

Every scenario passes before M6 because an earlier milestone built its behaviour (AGENTS.md "BDD" rule 3), as "M5 - green" predicted:

| Scenario | Built in |
| --- | --- |
| "The same event sent concurrently is stored once" | M2: `INSERT ... ON CONFLICT (telemetry_source_id, event_id) DO NOTHING RETURNING id`. |
| "Concurrent replacements leave one active source" | M5: Flow D, asset lock, `REPLACEMENT_CONFLICT` when `T <= validFrom`. |
| "A failed replacement rolls back completely" | M0a: fault switch; M5: the fault point inside the single transaction (already probed in "M5 - green"). |

**Removal probes, so the passes are not from weak steps.** Each source file was copied to the scratch directory, the behaviour broken, the feature run, and the file copied back and checked with `cmp`.

Probe 1, three changes at once: `ON CONFLICT ... DO NOTHING` removed from `insertReading`; both `FOR NO KEY UPDATE` clauses removed (`lockAsset`, `lockActiveAssignment`); `faults.check('replacement.after-close-old')` replaced by a no-op. Same command, exit 1, `3 scenarios (1 passed, 2 failed)`, 0 undefined:

```text
consistency.feature:9  Then 1 accepted and 9 duplicates
  Error: Expected 1 x 201 and 9 x 200, got statuses 201, 500, 500, 500, 500, 500, 500, 500, 500, 500; first: POST /telemetry/readings -> 201 {"result":"ACCEPTED",...}
consistency.feature:22 Then the response is 500
  Error: Expected the last request to return 500, got POST /inverters/A1/replace -> 200 {"assetId":"A1","previousTelemetrySourceId":"S1","telemetrySourceId":"S4","replacedAt":"2026-01-15T10:21:00Z"}
```

"Concurrent replacements leave one active source" still passed without the row locks: the two requests did not overlap in the database in this run, and the second one was refused `409 REPLACEMENT_CONFLICT` by the domain rule `T <= validFrom` (both pinned at 10:21). So that scenario rests on the conflict rule; the lock order itself is proven by M5's deterministic lock tests and by M6's E-23 test.

Probe 2: the `REPLACEMENT_CONFLICT` refusal disabled (`if (!instant.ok && assetId === '')`), locks intact. `npm run acceptance:local -- features/nfr/consistency.feature:16`, exit 1, `1 scenario (1 failed)`:

```text
consistency.feature:16 Then exactly one replacement succeeds
  Error: Expected one 200 and only 409 otherwise, got statuses 200, 500: ... -> 200 {..."telemetrySourceId":"S4"...} | POST /inverters/A1/replace -> 500 {"code":"INTERNAL","message":"Internal error."}
```

All files restored (`cmp` identical). So each scenario of `nfr/consistency` fails on an assertion when its behaviour is missing.

## M6 - green

### What was built

| Area | Files | Notes |
| --- | --- | --- |
| Retry counter | `src/platform/db/transaction.ts`, `index.ts` (+ 3 tests in `transaction.test.ts`) | `transactionRetries(pool)`: how many times `withTransaction` retried a transaction on this pool, by SQLSTATE (`40P01`, `40001`); a failure that is given up is not counted; per pool (WeakMap); returns a copy. A retry hides a deadlock from the HTTP caller, so this is what lets a test prove "without deadlock" (E-23) and count retries (E-27). No behaviour change. |
| Integration tests | `test/integration/concurrency.test.ts` (14 tests) | Through the HTTP endpoints of a real app on embedded PostgreSQL. **E-21:** four readings, three tied on `measured_at`: latest is the later `received_at`, then the higher `id`; history orders `measured_at`, `received_at`, `id` ascending; a 1 µs difference in `received_at` beats the id. **E-23, free race:** 12 rounds, each one replacement of A1 sent together with 48 readings (active and retired sources, measured inside and outside their windows; odd rounds also at and after `T`): every reading is `201` or `422 OUTSIDE_ASSIGNMENT_WINDOW`, every replacement `200` or `409 REPLACEMENT_CONFLICT` (even rounds always `200`), **no transaction retried** (`transactionRetries` unchanged: no `40P01`, no `40001`), no stored reading outside its window (SQL join on the assignment, also source/asset/tenant match), the windows form one chain with one open window, and a reading was accepted exactly when it lies in its source's final window. **E-23, held interleaving:** 5 rounds; a rival transaction claims the new source uncommitted, so the replacement has locked asset and assignment, read `T`, closed the old window and waits on the unique index; 8 readings sent then wait (`FOR SHARE`) or finish; after the rival rolls back the replacement is `200`, readings at or after `T` on the old source are `422`, before `T` `201`. **E-27:** a trigger makes PostgreSQL abort the first N attempts with a given SQLSTATE (a sequence counts attempts, as `nextval` is not rolled back): replacement, ingestion and registration each succeed after three retries (4 attempts, 3 retries counted) and give up on the fourth failure with `500 INTERNAL` and nothing changed (4 attempts); a class-40 code that is not retryable (`40002`) is not retried; a **real deadlock** (a rival holds S1's assignment `FOR SHARE`, the replacement locks the asset and waits, the rival asks for the asset row) is detected by PostgreSQL in the replacement (`deadlock_timeout` 2 s on the test database, 60 s for the rival), retried once and answers `200`. |

No new domain rule: M6's rules (window containment K-1, `REPLACEMENT_CONFLICT`, lock order, retry policy) were built in M0a-M5. The free-race E-23 test is deliberately not timing-asserted; the held-interleaving test is deterministic.

**Probes of the new tests** (file copied to the scratch directory, behaviour broken, test run, file restored and checked with `cmp`):

| Probe | Result |
| --- | --- |
| Asset lock `FOR UPDATE` instead of `FOR NO KEY UPDATE` (the deadlock §5.5 warns about) | E-23 free race failed: `expected { '40P01': 7 } to deeply equal {}`; seven real deadlocks, every one hidden from the HTTP responses by the retry. |
| `FOR SHARE` removed from ingestion's assignment lock | E-23 held interleaving failed: `expected { source: 'S1', event: 'w1-2', ... } to match object { status: 422, ... }` (a reading at `T` stored in the closed window). The free-race test passed twice with this probe: the window between an ingestion's read and its insert is too narrow to hit reliably, which is why the held-interleaving test exists. |
| `MAX_TRANSACTION_RETRIES = 2` | 8 of 10 E-27 tests failed. |
| `MAX_TRANSACTION_RETRIES = 4` | The 4 "gives up after the third retry" tests failed. |

The concurrency file passed 5 times in a row in this session (no flakiness seen).

### Green run

```text
npm run acceptance:local -- features/nfr/consistency.feature features/functional/01_register.feature features/functional/02_ingest.feature features/nfr/utc.feature features/functional/03_monitor.feature features/functional/04_tenant_access.feature features/nfr/authentication.feature features/nfr/operability.feature features/functional/05_replace.feature
```

Self-started (nothing on 8080/54329), exit 0, stack stopped, ports free afterwards:

```text
54 scenarios (54 passed)
308 steps (308 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `nfr/consistency` | 3 | 0 | 3 | 0 |
| earlier features (`01_register`, `02_ingest`, `nfr/utc`, `03_monitor`, `04_tenant_access`, `nfr/authentication`, `nfr/operability`, `05_replace`) | 51 | 0 | 51 | 0 |

The full suite (every scenario except `@performance`, stage 5 of the gate below) also passed: `56 scenarios (56 passed)`, `336 steps (336 passed)`.

### Decisions taken without a human (unattended run)

1. **Retries are counted per pool in `platform/db`** (`transactionRetries`), not logged. A counter is deterministic to assert; PostgreSQL's own `pg_stat_database.deadlocks` is flushed asynchronously and would need waiting. Set aside: a test-only hook in the modules; a WARN log line per retry (could be added later for operators; not required by the blueprint).
2. **E-27 fault injection lives in the integration test's database (a trigger), not in the app.** §8.4 defines exactly one fault point; adding app-level fault points for 40P01/40001 would add test-profile surface the blueprint does not name. The trigger makes PostgreSQL itself abort the transaction with the SQLSTATE, so the retry path under test is the real one.
3. **E-21 tested again here** although `ingestion.test.ts` (M2/M3) covers the latest tie-break; the new test adds the history order of tied readings and the microsecond boundary on `received_at`.

### Open questions

- None blocking.

## M6 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked.

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0) after one fix (ESLint `no-unsafe-return` in the new integration test, fixed by typing the query). dependency-cruiser "no dependency violations found (48 modules, 124 dependencies cruised)"; SQL ownership check passed (39 source files). |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 23 files, 530 tests (527 + 3 in `transaction.test.ts`), 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (216/216), branches 100% (167/167), functions 100% (58/58), lines 100% (211/211). Unchanged: M6 added no critical-path code. |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). Score **100.00%**: 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M5: 8 in `createTokenTable`, `auth.ts`; 1 in `MIN_INSTANT`, `instant.ts`; each crashes test-file import, so Stryker files it as an error, not a kill). |
| Integration | `npm run test:integration` | **Passed** (exit 0). 8 files, 185 tests (171 + 14 in `concurrency.test.ts`). |
| 5 Acceptance | `npm run gate -- --local` (whole gate) | **Passed** (exit 0): "GATE PASSED: all five stages are green. Stage 5 mode: local." Stages 1-4 as above, integration 185 passed, `acceptance:local` self-started: `56 scenarios (56 passed)`, `336 steps (336 passed)`. |

Surviving mutants: none. No `Stryker disable` comment, no coverage-ignore comment, no `.skip`/`.only`/`@wip`. `acceptance/features/`, `architecture/` and `spec/` were not touched. After every run nothing listened on 8080 or 54329 and no postgres process remained. `@performance` was not run (M7).

## M6 - independent verification, attempt 1

Run by a verifier that did not write the code, 2026-12-08, local mode (no Docker). Nothing was changed except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc --noEmit` clean, dependency-cruiser "no dependency violations found (48 modules, 124 dependencies cruised)", SQL ownership check passed (39 source files), compile clean. |
| `npm run test:unit` | Passed (exit 0): 23 files, 530 tests. |
| `npm run coverage` | Passed (exit 0): critical paths 100% statements (216/216), branches (167/167), functions (58/58), lines (211/211). |
| `npm run mutation` | Passed (exit 0): score 100.00%, 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`). |
| `npm run test:integration` | Passed (exit 0): 8 files, 185 tests (includes the 14 of `concurrency.test.ts`: E-21, E-23 free race and held interleaving, E-27). |
| `npm run acceptance:local -- 01_register 02_ingest nfr/utc 03_monitor 04_tenant_access nfr/authentication nfr/operability 05_replace nfr/consistency` | Passed (exit 0), self-started: 54 scenarios (54 passed), 308 steps (308 passed), 0 undefined, pending or skipped. Stack stopped; ports 8080 and 54329 free afterwards, no postgres process left. |
| Shortcut scan | None found: no `.skip`/`.only`/`.todo`/`skipIf`/`@wip`, no coverage-ignore or `Stryker disable` comments; thresholds 100% per critical glob and mutation break 85; critical globs as in AGENTS.md (mutation excludes only `index.ts` barrels and tests); `acceptance/features` identical to the baseline snapshot (`diff -r` empty); no change under `spec/`; `Date.now` only in `platform/clock`; no `FOR UPDATE` (asset and active assignment `FOR NO KEY UPDATE`, ingestion `FOR SHARE`); `BEGIN ISOLATION LEVEL READ COMMITTED`; duplicates by `INSERT ... ON CONFLICT DO NOTHING`. Step definitions used by `nfr/consistency` (`... 10 times at once`, `1 accepted and 9 duplicates`, `... with S4 and S5 at once`, `exactly one replacement succeeds`, `A1 has exactly one active source`, fault arming, `the response is 500`, `A1 has assignments:`, `readings arrive:`) read against `acceptance/README.md`: none asserts less; no sleep, poll or retry in `acceptance/steps` or `acceptance/support`. |
| Red record | "M6 - red" precedes "M6 - green". The plain red run had 3/3 passing, justified under AGENTS.md BDD rule 3 (behaviour built in M0a/M2/M5, each named); the record includes removal probes in which 2 of 3 and then the third scenario fail on assertions. Accepted. |

Observation (not a shortcut): the retry policy (`shouldRetryTransaction`, `MAX_TRANSACTION_RETRIES`) lives in `src/platform/db/retry.ts`, outside the AGENTS.md critical paths, so stages 3 and 4 do not cover it; it is exercised by `transaction.test.ts` and the E-27 integration tests. AGENTS.md's rule table does not list it as a critical rule.

## M7 - red

Fixture and submission. Unattended run on Windows 11, Node.js 22, 2026-12-08, local mode (no Docker). M6 left no open failures and no open questions.

Run before any M7 change, with nothing listening on 8080 or 54329:

```text
npm run acceptance:local -- features/fixture/assessment_fixture.feature
```

It started its own embedded PostgreSQL and app, ran the feature, stopped both, and exited 0:

```text
2 scenarios (2 passed)
28 steps (28 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `fixture/assessment_fixture` | 2 | 0 | 2 | 0 |

Both scenarios pass before M7 because earlier milestones built every behaviour the fixture replays (AGENTS.md "BDD" rule 3); M7 adds no app behaviour. As "M1 - green" to "M6 - gate" record, the full suite (which includes `@fixture`) already passed in M5 and M6.

| Scenario | Behaviour it checks | Built in |
| --- | --- | --- |
| "Monitoring" | registration of A1-A3 (M1); ingestion, duplicates, history across sources, kW conversion (M2); latest with `FRESH` at exactly 5 min, `STALE`, `NO_READING` (M3); Tenant B denied details, latest and history (M4) | M1-M4 |
| "Replacement" | Tenant B denied the replacement (M4); Flow D, half-open windows, latest of the active assignment only, readings of the retired source before `T` accepted and at `T` refused, new source before `T` refused (M2, M5) | M2, M4, M5 |

**Removal probes, so the passes are not from weak steps.** Each source file was copied to the scratch directory, one behaviour broken, the same command run (it compiles the working tree), and the file copied back and checked with `cmp` (identical each time).

| Probe | Result (exit 1 each time, 0 undefined) |
| --- | --- |
| 1. Freshness `now - measuredAt <= window` changed to `<` (`modules/monitoring/domain/monitoring.ts`) | `2 scenarios (1 passed, 1 failed)`, `28 steps (23 passed, 4 skipped, 1 failed)`. "Monitoring" failed: `Error: row 4 (A1 at 10:13): status: expected "FRESH", got "STALE". Response: GET /inverters/A1/latest -> 200 {"assetId":"A1","telemetrySourceId":"S1","powerKw":40,"measuredAt":"2026-01-15T10:08:00Z","status":"STALE","asOf":"2026-01-15T10:13:00Z"}` |
| 2. Latest reads every reading of the asset (`WHERE asset_pk = x.id`) instead of the active assignment's (`WHERE assignment_id = a.id`, `modules/monitoring/repository.ts`) | `2 scenarios (1 passed, 1 failed)`, `28 steps (21 passed, 6 skipped, 1 failed)`. "Replacement" failed: `Error: row 1 (A1): status: expected "NO_READING", got "STALE". Response: GET /inverters/A1/latest -> 200 {"assetId":"A1","telemetrySourceId":"S4","powerKw":40,...}` |
| 3. Window end made inclusive (`instant <= window.validTo`, `modules/assets/domain/assignment.ts`) | `2 scenarios (1 passed, 1 failed)`, `28 steps (25 passed, 2 skipped, 1 failed)`. "Replacement" failed: `Error: Expected row 1 (S1 e6 measured 10:21) (expect rejected) to return 422, got POST /telemetry/readings -> 201 {"result":"ACCEPTED","telemetrySourceId":"S1","eventId":"e6"}` |

So each fixture scenario fails on an assertion when the behaviour it checks is missing.

## M7 - green

### What was built

No app behaviour: every behaviour the fixture checks was built in M1-M5 (see "M7 - red"). No domain rule was added, so no unit test was added; the boundaries the fixture touches (freshness at exactly 5 min and 1 µs more, `T` and 1 µs before `T` on the half-open window, 30 s skew and 1 µs more) are unit-tested since M2, M3 and M5 and killed every mutant in stage 4 below.

| Area | Files | Notes |
| --- | --- | --- |
| README | `README.md` | Status line: M7, gate green in local mode, Compose mode written but not run (no Docker). Both command sets of blueprint §9.2 numbered 1-5 and L1-L6, each marked: Compose mode unverified, local mode verified in this build. The gate command and the manual inspection after L3 are described. |

### Local command set L1 to L6 (blueprint §9.2), run in this session

| # | Command | Result |
| --- | --- | --- |
| L1 | `npm ci` | Exit 0: "added 504 packages, and audited 506 packages in 11s" (5 moderate advisories, the known `qs` via Stryker, see M0b). |
| L2 | `npm run start:local` (in the background, as a second terminal would) | Compiled, started embedded PostgreSQL on 54329 (fresh `.local\pgdata`) and the app on 8080 with `APP_PROFILE=test`, printed "Ready: the app answers GET http://localhost:8080/health with 200." |
| L3 | `npm run acceptance:local -- fixture` | Attached ("An app answers GET http://localhost:8080/health with 200: attaching to it."), exit 0, `2 scenarios (2 passed)`, `28 steps (28 passed)`. Full output below. |
| (check) | `curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history` | After L3, the four readings of the spec's last table: S1 e2 10:05 38 kW, S1 e1 10:08 40 kW, S1 e5 10:19 36 kW, S4 e1 10:21 41 kW. `/latest`: `{"assetId":"A1","telemetrySourceId":"S4","powerKw":41,"measuredAt":"2026-01-15T10:21:00Z","status":"FRESH","asOf":"2026-01-15T10:24:00Z"}` (clock still pinned at 10:24, §9.2). |
| L4 | `npm run acceptance:local` | Attached, exit 0, `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |
| L5 | `npm run acceptance:local -- performance` | Attached, exit 0, `2 scenarios (2 passed)`, `15 steps (15 passed)`. p95 figures below. |
| L6 | `npm run stop:local` (no interactive terminal for `Ctrl+C`; same effect) | "Local stack stopped."; L2 printed "Stopped the app and embedded PostgreSQL." and exited 0. Nothing listened on 8080 or 54329 afterwards; no postgres process left. |

Compose commands 1 to 5: **not run** (Docker is not installed on this machine; installing it needs administrator rights).

### Green run: fixture, step by step (L3)

```text
npm run acceptance:local -- fixture
An app answers GET http://localhost:8080/health with 200: attaching to it. It stays running after the suite.
Acceptance runner: @fixture, against http://localhost:8080

Feature: Assessment acceptance fixture

  @fixture @functional
  Scenario: Monitoring                                             # features\fixture\assessment_fixture.feature:13
    ✔ Given the clock is 10:00                                     # steps\clock_registration_replacement.steps.mjs:11
    ✔ And Tenant A registered:                                     # steps\clock_registration_replacement.steps.mjs:21
        | asset | source |
        | A1    | S1     |
        | A2    | S2     |
        | A3    | S3     |
    ✔ When readings arrive:                                        # steps\readings.steps.mjs:35
        | arrival | source | event | measured | watts | expect    |
        | 10:09   | S1     | e1    | 10:08    | 40000 | accepted  |
        | 10:09   | S1     | e2    | 10:05    | 38000 | accepted  |
        | 10:09   | S1     | e1    | 10:08    | 40000 | duplicate |
        | 10:09   | S2     | e3    | 10:09    | 0     | accepted  |
    ✔ Then latest readings are:                                    # steps\state.steps.mjs:55
        | at    | asset | status     | kW | measured |
        | 10:10 | A1    | FRESH      | 40 | 10:08    |
        | 10:10 | A2    | FRESH      | 0  | 10:09    |
        | 10:10 | A3    | NO_READING |    |          |
        | 10:13 | A1    | FRESH      | 40 | 10:08    |
        | 10:20 | A1    | STALE      | 40 | 10:08    |
    ✔ And history of A1 is:                                        # steps\state.steps.mjs:70
        | measured | source | kW |
        | 10:05    | S1     | 38 |
        | 10:08    | S1     | 40 |
    ✔ When readings arrive:                                        # steps\readings.steps.mjs:35
        | arrival | source | event | measured | watts | expect   |
        | 10:20   | S3     | e4    | 10:08    | 20000 | accepted |
    ✔ Then latest readings are:                                    # steps\state.steps.mjs:55
        | at    | asset | status | kW | measured |
        | 10:20 | A3    | STALE  | 20 | 10:08    |
    ✔ And Tenant B is denied the details, latest and history of A1 # steps\state.steps.mjs:128

  @fixture @functional
  Scenario: Replacement                               # features\fixture\assessment_fixture.feature:39
    ✔ Given the clock is 10:00                        # steps\clock_registration_replacement.steps.mjs:11
    ✔ And Tenant A registered:                        # steps\clock_registration_replacement.steps.mjs:21
        | asset | source |
        | A1    | S1     |
        | A2    | S2     |
        | A3    | S3     |
    ✔ Given readings arrive:                          # steps\readings.steps.mjs:35
        | arrival | source | event | measured | watts |
        | 10:09   | S1     | e1    | 10:08    | 40000 |
        | 10:09   | S1     | e2    | 10:05    | 38000 |
        | 10:09   | S1     | e1    | 10:08    | 40000 |
        | 10:09   | S2     | e3    | 10:09    | 0     |
        | 10:20   | S3     | e4    | 10:08    | 20000 |
    ✔ And the clock is 10:21                          # steps\clock_registration_replacement.steps.mjs:11
    ✔ When Tenant B replaces the source of A1 with S4 # steps\clock_registration_replacement.steps.mjs:41
    ✔ Then the request is denied                      # steps\outcomes.steps.mjs:17
    ✔ And A1 has one active source S1                 # steps\state.steps.mjs:106
    ✔ When Tenant A replaces the source of A1 with S4 # steps\clock_registration_replacement.steps.mjs:41
    ✔ Then the response is 200                        # steps\outcomes.steps.mjs:12
    ✔ And A1 has one active source S4                 # steps\state.steps.mjs:106
    ✔ And A1 has assignments:                         # steps\state.steps.mjs:92
        | source | from  | to    |
        | S1     | 10:00 | 10:21 |
        | S4     | 10:21 |       |
    ✔ And latest readings are:                        # steps\state.steps.mjs:55
        | asset | status     | source |
        | A1    | NO_READING | S4     |
    ✔ And history of A1 is:                           # steps\state.steps.mjs:70
        | measured | source | kW |
        | 10:05    | S1     | 38 |
        | 10:08    | S1     | 40 |
    ✔ When readings arrive:                           # steps\readings.steps.mjs:35
        | arrival | source | event | measured | watts | expect   |
        | 10:22   | S1     | e5    | 10:19    | 36000 | accepted |
    ✔ Then latest readings are:                       # steps\state.steps.mjs:55
        | asset | status     | source |
        | A1    | NO_READING | S4     |
    ✔ When readings arrive:                           # steps\readings.steps.mjs:35
        | arrival | source | event | measured | watts | expect   | code                      |
        | 10:23   | S1     | e6    | 10:21    | 35000 | rejected | OUTSIDE_ASSIGNMENT_WINDOW |
        | 10:23   | S4     | e7    | 10:20    | 42000 | rejected | OUTSIDE_ASSIGNMENT_WINDOW |
        | 10:24   | S4     | e1    | 10:21    | 41000 | accepted |                           |
    ✔ Then latest readings are:                       # steps\state.steps.mjs:55
        | asset | status | kW | measured | source |
        | A1    | FRESH  | 41 | 10:21    | S4     |
    ✔ And history of A1 is:                           # steps\state.steps.mjs:70
        | measured | source | event | kW |
        | 10:05    | S1     | e2    | 38 |
        | 10:08    | S1     | e1    | 40 |
        | 10:19    | S1     | e5    | 36 |
        | 10:21    | S4     | e1    | 41 |

1 hook (1 passed)
2 scenarios (2 passed)
28 steps (28 passed)
```

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `fixture/assessment_fixture` | 2 | 0 | 2 | 0 |

### Earlier features (L4, attached), per feature from `acceptance/reports/cucumber-report.json`

| Feature | Scenarios | Failed | Passed | Undefined |
| --- | --- | --- | --- | --- |
| `fixture/assessment_fixture` | 2 | 0 | 2 | 0 |
| `functional/01_register` | 7 | 0 | 7 | 0 |
| `functional/02_ingest` | 8 | 0 | 8 | 0 |
| `functional/03_monitor` | 3 | 0 | 3 | 0 |
| `functional/04_tenant_access` | 5 | 0 | 5 | 0 |
| `functional/05_replace` | 12 | 0 | 12 | 0 |
| `nfr/authentication` | 12 | 0 | 12 | 0 |
| `nfr/consistency` | 3 | 0 | 3 | 0 |
| `nfr/operability` | 2 | 0 | 2 | 0 |
| `nfr/utc` | 2 | 0 | 2 | 0 |
| **Total** | **56** | **0** | **56** | **0** |

### `@performance` probe (L5, attached to the L2 app, local mode, one run)

| Scenario | Measured | p95 | Limit |
| --- | --- | --- | --- |
| Ingestion | 200 readings from S1 one after another | **2.1 ms** | 200 ms |
| Monitoring queries | `GET /inverters/A1/latest` 100 times (after 200 readings) | **1.2 ms** | 100 ms |
| Monitoring queries | `GET /inverters/A1/history` 50 times (200 readings each) | **2.5 ms** | 200 ms |

Times are measured by the runner around each HTTP request (nearest-rank p95), on the build machine's loopback, embedded PostgreSQL 16, one app process. Not part of the gate.

### Decisions taken without a human (unattended run)

1. **L6 ran as `npm run stop:local`.** The build has no interactive terminal to press `Ctrl+C` in. `stop:local` (M0a decision 8) asks the L2 launcher to stop both processes, as `Ctrl+C` does; the README lists both.
2. **No new code for M7.** The fixture passed before M7 because M1-M5 built it; the removal probes in "M7 - red" show it fails on assertions when that behaviour is broken. Adding code only to have something to turn green would have been change without purpose.

### Open questions

- None blocking. Compose mode remains unverified on this machine (no Docker); it should be run once (commands 1 to 5) on a machine with Docker before submission is called complete in Compose mode.

## M7 - gate

All commands were run in this session on 2026-12-08, local mode (no Docker), on the final code, with their exit codes checked. One run of `npm run gate -- --local` covers every stage:

| Stage | Command | Result |
| --- | --- | --- |
| 1 Build | `npm run build` | **Passed** (exit 0). ESLint 0 problems; `tsc --noEmit` 0 errors; dependency-cruiser "no dependency violations found (48 modules, 124 dependencies cruised)"; "SQL ownership check passed (39 source files)."; compile clean. |
| 2 Unit test | `npm run test:unit` | **Passed** (exit 0). 23 files, 530 tests, 0 skipped, 0 focused. |
| 3 Coverage | `npm run coverage` | **Passed** (exit 0). Critical paths: statements 100% (216/216), branches 100% (167/167), functions 100% (58/58), lines 100% (211/211). |
| 4 Mutation | `npm run mutation` | **Passed** (exit 0). "Final mutation score of 100.00 is greater than or equal to break threshold 85": 705 mutants, 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (the same 9 as M0a-M6: 8 in `createTokenTable`, `auth.ts`; 1 in `MIN_INSTANT`, `instant.ts`; each crashes test-file import, so Stryker files it as an error, not a kill). |
| Integration | `npm run test:integration` (first part of stage 5) | **Passed**. 8 files, 185 tests (E-21, E-23, E-27, every §5.3 constraint, `/_test/*` 404 outside the test profile). |
| 5 Acceptance | `npm run gate -- --local` | **Passed** (exit 0): "Quality gate. Stage 5 mode: local (forced with --local)." ... "GATE PASSED: all five stages are green. Stage 5 mode: local." `acceptance:local` self-started (nothing was listening on 8080): `56 scenarios (56 passed)`, `336 steps (336 passed)`, then stopped the stack. |

Surviving mutants: none. No `Stryker disable` comment, no coverage-ignore comment, no `.skip`/`.only`/`@wip`. `acceptance/features/`, `architecture/` and `spec/` were not touched in M7. After every run nothing listened on 8080 or 54329 and no postgres process remained.

Command sets of blueprint §9.2: local mode L1 to L6 **run and passed** in this session (above); Compose mode 1 to 5 **not run** (no Docker).

## M7 - independent verification, attempt 1

Independent verifier, 2026-12-08, local mode (no Docker). Every command below was run by the verifier in its own session; nothing was edited except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed: ESLint clean, `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| `npm run test:unit` | Passed: 23 files, 530 tests. |
| `npm run coverage` | Passed: critical paths statements 100% (216/216), branches 100% (167/167), functions 100% (58/58), lines 100% (211/211). |
| `npm run mutation` | Passed: "Final mutation score of 100.00": 705 mutants, 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors. |
| `npm run test:integration` | Passed: 8 files, 185 tests. |
| `npm run acceptance:local -- <the ten feature files of M1-M7>` | Passed (self-started stack, then stopped it): `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |
| `npm run gate -- --local` | Passed: "GATE PASSED: all five stages are green. Stage 5 mode: local." Same numbers as above in every stage. |
| Shortcut scan | None found: no `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments; thresholds 100% per critical glob, mutation break 85; Stryker excludes only `index.ts` barrels (re-exports only) and tests; `diff -r` of `acceptance/features` against the baseline snapshot is empty; no change under `spec/`; `Date.now` only in `platform/clock`; no `FOR UPDATE` (asset and active assignment `FOR NO KEY UPDATE`, ingestion `FOR SHARE`); duplicates by `INSERT ... ON CONFLICT DO NOTHING`; routes and application files hold no rules (decisions in `domain/`). Step definitions read against `acceptance/README.md`: none asserts less; no sleep, poll or retry (cucumber `retry: 0`). |
| Red record | "M7 - red" precedes "M7 - green". The fixture passed before M7, justified under AGENTS.md BDD rule 3 (behaviour built in M1-M5, each named), with three removal probes that each fail a fixture scenario on an assertion. Accepted. |

After the runs nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker).

## M7 - independent verification, attempt final-1

Independent verifier, 2026-12-08, local mode (no Docker). The verifier ran every command below in its own session. It edited nothing except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed: ESLint clean, `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| `npm run test:unit` | Passed: 23 files, 530 tests. |
| `npm run coverage` | Passed: critical paths statements 100% (216/216), branches 100% (167/167), functions 100% (58/58), lines 100% (211/211). |
| `npm run mutation` | Passed: "Final mutation score of 100.00": 696 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`). |
| `npm run test:integration` | Passed: 8 files, 185 tests. |
| `npm run acceptance:local -- <the ten feature files of M1-M7>` | Passed. The command started its own stack, ran the suite and then stopped the stack. Result: `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, 0 pending, 0 skipped. |
| `npm run gate -- --local` | Passed (exit 0): "GATE PASSED: all five stages are green. Stage 5 mode: local." Every stage gave the same numbers as above. |
| Shortcut scan | None found. There are no `.skip`, `.only` or `@wip` markers and no coverage-ignore or `Stryker disable` comments. Coverage thresholds are 100% for each critical glob, and the Stryker break threshold is 85. Stryker excludes only tests and `index.ts` barrels, which hold re-exports only. `diff -r` of `acceptance/features` against the baseline is empty, and nothing under `spec/` has changed. `Date.now` appears only in `platform/clock`, and `pg` returns `timestamptz` as text. No query uses `FOR UPDATE`: replacement locks rows `FOR NO KEY UPDATE`, ingestion locks `FOR SHARE`, and duplicates use `INSERT ... ON CONFLICT DO NOTHING`. Decisions live in `domain/`, while routes and application files only fetch and map. Step definitions do not assert less than `acceptance/README.md` says, and they have no sleep, poll or retry (cucumber `retry: 0`). |
| Red record | "M7 - red" comes before "M7 - green". The fixture already passed before M7, which AGENTS.md BDD rule 3 allows because M1-M5 built the behaviour (each milestone is named). Three removal probes each fail a fixture scenario on an assertion. Accepted. |

After the runs, nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run because this machine has no Docker.

## Final fix 1

Fixes for the two medium audit findings after the final verification. Local mode (no Docker). No change to `acceptance/features/`, `architecture/` or `spec/`.

### Finding 1 (medium, real): a path the router refuses skipped the authentication gate

Fastify rejects a path it cannot decode (`/inverters/%ZZ`) or a path parameter longer than `maxParamLength` before any route or `onRequest` hook runs, so `frameworkErrors` answered 400 INVALID_REQUEST to a caller without a token. Reproduced before the fix with `app.inject` against `dist`: `GET /inverters/%ZZ`, `GET /inverters/<9000 x>` and `POST /telemetry/%ZZ` without a token were all 400. This broke blueprint §8.5 contract 5 ("a caller without the right token learns nothing from a 400").

- `src/api/auth/endpoints.ts`: new pure function `endpointIdentity(method, url, table = ENDPOINT_IDENTITY)`. It strips the query, matches the raw path segment by segment against the §8.1 table (a `:param` matches any non-empty segment), treats HEAD like GET, and returns the identity kind of the endpoint the request would reach, or undefined. It lives in `api/auth` (critical path: coverage and mutation apply).
- `src/api/app.ts` `frameworkErrors`: when `endpointIdentity` names a kind, `decideAccess` runs first; a missing or unknown token is 401 UNAUTHENTICATED with `WWW-Authenticate: Bearer`, a valid token of the wrong kind is 403 FORBIDDEN, and only an allowed caller gets the 400. `X-Request-Id` is on every answer.
- Decision taken instead of asking: a malformed path that names no endpoint of §8.1 for that method (`/foo/%ZZ`, `DELETE /inverters/%ZZ`, `/health%`, `/_test/%ZZ`) stays 400 without an auth check. A well-formed request to such a path is a 404 that also runs no auth check, so the 400 tells the caller nothing about a resource. Option set aside: the audit's prefix rule (`/telemetry/` means gateway, anything else operator), which would answer 401/403 on paths that do not exist and differ from what the well-formed path gets. A malformed static segment (`/inver%ZZters/A1`) never matches, because it cannot decode to the static segment.
- Tests: `src/api/auth/endpoints.test.ts` (34 new cases: every endpoint, HEAD, query strings, wrong method, wrong segment count, empty parameter, case, trailing slash, open paths, custom table). `src/api/app.test.ts` (12 new cases): `GET /inverters/%ZZ`, `/inverters/%ZZ/latest` and a 9000-character ID without a token are 401 with the Bearer challenge and a request ID; an unknown token is 401; the gateway token is 403 without a challenge; an operator token is 400 INVALID_REQUEST; a query string does not change the match; malformed paths that name no endpoint stay 400. These app tests fail against the old `frameworkErrors` (it answered 400 to all of them, see the reproduction above).

### Finding 2 (medium, real): monitoring use cases did not run in one transaction

Blueprint §4.5 contract 8: each use case MUST run in one transaction opened by the application layer. `history` ran two `pool.query` calls that could use two connections; `latest` ran one statement on the pool.

- `src/modules/monitoring/index.ts`: `MonitoringDependencies.db: Queryable` became `pool: PoolLike`; `latest` and `history` now run inside `withTransaction(deps.pool, async (tx) => ...)` (READ COMMITTED, as every other use case), and both queries of `history` run on `tx`. The SQL did not change. `src/server.ts` passes `{ pool, ... }`.
- Tests: new `src/modules/monitoring/index.test.ts` (4 cases, fake pool, no database): `history` runs `BEGIN ISOLATION LEVEL READ COMMITTED`, the asset lookup, the history query and `COMMIT` on one connection and releases it; an asset outside the tenant commits and never reads readings; `latest` runs its one query between `BEGIN` and `COMMIT` and computes freshness at the clock time; `latest` outside the tenant commits. The integration tests and the acceptance suite exercise the same code against PostgreSQL.

### Gate

`npm run gate -- --local`, run in this session, exit 0: "GATE PASSED: all five stages are green. Stage 5 mode: local (forced with --local)."

| Stage | Result |
| --- | --- |
| 1 Build | Passed: ESLint and `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| 2 Unit test | Passed: 24 files, 580 tests (was 23 files, 530 tests). |
| 3 Coverage of critical code | Passed: statements 100% (228/228), branches 100% (180/180), functions 100% (61/61), lines 100% (223/223). |
| 4 Mutation | Passed: "Final mutation score of 100.00": 738 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts` `createTokenTable`, 1 in `instant.ts` `MIN_INSTANT`, as before). `endpoints.ts`: 123 killed, 0 survived. |
| 5 Acceptance (local mode) | Passed: integration tests 8 files, 185 tests; Cucumber `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |

Surviving mutants: none. After the run nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker).

## M7 - independent verification, attempt final-2

Independent verifier, 2026-12-08, local mode (no Docker). The verifier ran every command below in its own session. It edited nothing except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| `npm run test:unit` | Passed (exit 0): 24 files, 580 tests. |
| `npm run coverage` | Passed (exit 0): critical paths statements 100% (228/228), branches 100% (180/180), functions 100% (61/61), lines 100% (223/223). |
| `npm run mutation` | Passed (exit 0): "Final mutation score of 100.00": 738 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`). |
| `npm run test:integration` | Passed (exit 0): 8 files, 185 tests. |
| `npm run acceptance:local -- <the ten feature files of M1-M7>` | Passed (exit 0; self-started stack, then stopped it): `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |
| `npm run gate -- --local` | Passed (exit 0): "GATE PASSED: all five stages are green. Stage 5 mode: local." Same numbers as above in every stage. |
| Shortcut scan | None found. No `.skip`/`.only`/`@wip`/todo, no coverage-ignore or `Stryker disable` comments; thresholds 100% per critical glob, Stryker break 85, Stryker excludes only tests and re-export-only `index.ts` barrels. `diff -r` of `acceptance/features` against the baseline snapshot is empty; nothing under `spec/` changed. `Date.now` only in `platform/clock`; no `FOR UPDATE` (replacement `FOR NO KEY UPDATE` on asset then active assignment, clock read after both; ingestion `FOR SHARE`); duplicates via `INSERT ... ON CONFLICT DO NOTHING RETURNING id`. Domain files import only `platform/time` and their own module. Step definitions match `acceptance/README.md` and have no sleep, poll or retry (`retry: 0`). |
| Red record | "M7 - red" precedes "M7 - green"; the fixture passed before M7 under AGENTS.md BDD rule 3 (behaviour built in M1-M5, each named), backed by three removal probes that each fail a fixture scenario on an assertion. Accepted. |

Observation (not a gate failure): the README status line still quotes the M7 numbers before "Final fix 1" (530 unit tests, 696 killed); the current figures are 580 tests and 738 killed.

After the runs nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker).

## Final fix 2

Fix for the one medium audit finding of round 2. Local mode (no Docker). No change to `acceptance/features/`, `architecture/` or `spec/`.

### Finding (medium, real): not every rejected reading was logged at WARN (Flow B contract 9)

Blueprint §6 Flow B contract 9: "Every rejected reading MUST be logged at WARN with its source ID, event ID, measuredAt and error code." The route logged 'reading rejected' at WARN only for field-rule failures (400) and the 422 refusals. A reading the framework refused before the handler ran (malformed JSON, an empty JSON body, JSON cut short, a body over the size limit, an unsupported content type such as `application/xml`) and the 401 and 403 of the Flow B diagram were logged only at INFO by the shared error handler.

- `src/api/routes/readings.ts`: the WARN line now comes from one `onError` hook registered inside the reading routes plugin, so it is scoped to `POST /telemetry/readings` and fires for every error of that route, including those thrown by the root `onRequest` gate and by the body parser. It logs `{ telemetrySourceId, eventId, measuredAt, code }` with message `reading rejected` for every 4xx outcome. Fields come from the use case's validated reading for a 422 (measuredAt as the UTC instant, as before), otherwise from the raw body (strings only, at most 128 characters), and are absent when no body was parsed (401, 403, malformed or oversized body). The handler no longer logs on its own, so each rejection is logged exactly once. A 5xx is a failure of the service, not a rejected reading: the hook skips it and the shared error handler logs it at ERROR (INTERNAL) or WARN (UNAVAILABLE) as before. The shared INFO line from `app.ts` stays; it is not a rejection log.
- Decision taken instead of asking: 401 and 403 count as rejected readings because the Flow B diagram draws them as rejections of the reading. Option set aside: a check in `app.ts` `setErrorHandler` keyed on `request.routeOptions.url`, which would put route knowledge into the shared handler.
- Tests (red before green): new `src/api/routes/readings.test.ts` (18 cases; `buildApp` plus the real route plugin and a fake ingestion module, no database). Before the change, 8 failed on the assertion "expected [] to deeply equal [ObjectContaining { code, level: 'warn' }]": malformed JSON, an empty JSON body, JSON cut short, a body over 1 MiB, `application/xml`, no token, an unknown token, an operator token. The red run (`npx vitest run src/api/routes/readings.test.ts`) had 17 cases: 8 failed, 9 passed. The 9 cover behaviour that already existed: field-rule failure with fields, client text shortened, the three 422 refusals with UTC measuredAt, a `text/plain` body (Fastify parses it as a string and the handler rejected it), accepted and identical duplicates not logged, a differing duplicate logged as a duplicate and not as a rejection, and a 500 logged at ERROR and not as a rejection. One case was added with the fix: a 403 on another route is not logged as a rejected reading, which checks that the hook is scoped to the reading route. After the change all 18 pass. `test/integration/ingestion.test.ts`: a new case sends malformed JSON from the gateway, a reading without a token and one with an operator token to the real server, and asserts exactly three WARN `reading rejected` lines with codes INVALID_REQUEST, UNAUTHENTICATED and FORBIDDEN, with nothing stored.

### Gate

`npm run gate -- --local`, run in this session, exit 0: "GATE PASSED: all five stages are green. Stage 5 mode: local."

| Stage | Result |
| --- | --- |
| 1 Build | Passed: ESLint and `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| 2 Unit test | Passed: 25 files, 598 tests (was 24 files, 580 tests). |
| 3 Coverage of critical code | Passed: statements 100% (228/228), branches 100% (180/180), functions 100% (61/61), lines 100% (223/223). The changed file is outside the critical paths. |
| 4 Mutation | Passed: "Final mutation score of 100.00": 738 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts` `createTokenTable`, 1 in `instant.ts` `MIN_INSTANT`, as before). |
| 5 Acceptance (local mode) | Passed: integration tests 8 files, 186 tests (was 185); Cucumber `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |

Surviving mutants: none. The README status line now quotes these numbers. After the run nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker).

## M7 - independent verification, attempt final-3

Independent verifier, 2026-12-08, local mode (no Docker). The verifier ran every command below in its own session. It edited nothing except this section.

| Check | Result |
| --- | --- |
| `npm run build` | Passed (exit 0): ESLint clean, `tsc` clean, "no dependency violations found (48 modules, 124 dependencies cruised)", "SQL ownership check passed (39 source files).", compile clean. |
| `npm run test:unit` | Passed (exit 0): 25 files, 598 tests. |
| `npm run coverage` | Passed (exit 0): critical paths statements 100% (228/228), branches 100% (180/180), functions 100% (61/61), lines 100% (223/223). |
| `npm run mutation` | Passed (exit 0): "Final mutation score of 100.00": 738 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts`, 1 in `instant.ts`). |
| `npm run test:integration` | Passed (exit 0): 8 files, 186 tests. |
| `npm run acceptance:local -- <the ten feature files of M1-M7>` | Passed (exit 0; self-started stack, then stopped it): `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |
| `npm run gate -- --local` | Passed (exit 0): "GATE PASSED: all five stages are green. Stage 5 mode: local." Same numbers as above in every stage. |
| Shortcut scan | None found. No `.skip`/`.only`/`@wip`, no coverage-ignore or `Stryker disable` comments; coverage thresholds 100% per critical glob, Stryker break 85, Stryker excludes only tests and re-export-only `index.ts` barrels. `diff -r` of `acceptance/features` against the baseline snapshot is empty; nothing under `spec/` changed. `Date.now` only in `platform/clock`; no `FOR UPDATE` (replacement `FOR NO KEY UPDATE` on asset then active assignment, clock read after both; ingestion `FOR SHARE`); duplicates via `INSERT ... ON CONFLICT DO NOTHING`. Routes and application files fetch, call `domain/` and map. Step definitions match `acceptance/README.md`; no sleep, poll or retry (`retry: 0`). |
| Red record | "M7 - red" precedes "M7 - green"; the fixture passed before M7 under AGENTS.md BDD rule 3 (behaviour built in M1-M5, each named), backed by three removal probes that each fail a fixture scenario on an assertion. Accepted. |

After the runs nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker).

## Exploratory testing

Run on 2026-12-08 after the final gate, on the code of "Final fix 2". Before it started, the coordinating session re-ran `npm run gate -- --local` itself: exit 0, "GATE PASSED: all five stages are green. Stage 5 mode: local." (598 unit tests, critical coverage 100%, mutation score 100.00% with 738 killed and 0 survived, 186 integration tests, 56 of 56 scenarios).

Five testers (Opus 5.5, high effort) worked in parallel. Each had its own copy of the app and its own embedded PostgreSQL (ports 8181 to 8185 and 54331 to 54335), tested over HTTP, read the database with `SELECT` only, and changed no file in the repository. Their oracle was the spec first, then the blueprint. Their scripts are in the session scratchpad (`explore/agent-*`), not in the repository.

| Charter | Distinct probes | Result |
| --- | --- | --- |
| Time, freshness, ordering, watts to kW | about 3,750 (3,607 in two differential fuzz runs) | 1 low finding (X-3) |
| Replacement, windows, late readings; hand replay of the spec fixture from the spec text | about 265 | No defect. Fixture: 32 of 32 expected results matched. |
| Concurrency, races, load | 36 scenarios (about 175,000 ingests and 4,300 replacements in the race runs) | 1 design limitation (X-6), 1 low finding (X-7) |
| Tenant isolation, authentication, leakage | about 700, plus 3,000 timing samples | No isolation breach. 1 medium (X-1), 2 low (X-2, X-4) |
| Input validation, error shape, spec read literally | about 420 | 1 medium (X-2), 2 low (X-3, X-5) |

Across all five: no 500 from a business endpoint, no crash, no corrupted row, no reading stored outside its window, no overlapping window, no deadlock between ingestion and replacement, no hung request.

### Findings

| ID | Severity | Finding | Decision |
| --- | --- | --- | --- |
| X-1 | Medium | A malformed path that names an endpoint answers 400 before the token check when the request target has a `#fragment` or is in absolute form. | Fix. |
| X-2 | Medium | Requests that Node's HTTP parser refuses get a response with no `X-Request-Id` and not in the `{code, message}` shape. | Fix. |
| X-3 | Low | A `powerWatts` literal with a fraction or a tiny negative value is accepted when JSON number parsing rounds it to an integer; another value is stored. | Fix. |
| X-4 | Low | A body with a `__proto__` or `constructor.prototype` key is refused as "not valid JSON". | Fix. |
| X-5 | Low | Asset IDs `.` and `..` are valid under §8.2 but cannot be reached by clients that normalise dot segments; `Location` points elsewhere. | Open: needs a blueprint decision. Not fixed. |
| X-6 | Design | A source whose clock runs ahead by more than its reporting interval blocks replacement for as long as it reports. | Open: design limitation, recorded in ADR-003. Not changed. |
| X-7 | Low | `POST /_test/reset` can fail with 500 "deadlock detected" when it races other traffic. Test profile only. | Fix if small and verifiable. |

**X-1. Auth check skipped for two malformed-path forms** (blueprint §8.5 contract 5; a leftover of "Final fix 1").
- Requests, sent over a raw socket: `GET /inverters/%zz/latest#x` with no token; `GET http://localhost:8184/inverters/%zz` with no token, with `Bearer nope`, and with the gateway token. The same for `/history`, `POST …/replace`, `POST http://…/plants/%zz/inverters`, `HEAD`.
- Actual: `400 INVALID_REQUEST`, no `WWW-Authenticate`.
- Expected: 401 `UNAUTHENTICATED` without a valid token, 403 `FORBIDDEN` for a token of the wrong kind. Both forms do reach the endpoint when well-formed (`GET /inverters/A1/latest#x` with Tenant A's token is 200).
- Cause: `endpointIdentity` (`src/api/auth/endpoints.ts`) strips only `?query`; it keeps a `#fragment` and does not understand an absolute-form target.

**X-2. Parser-level errors bypass the error shape and the request ID** (blueprint §8.3 "Every error body is { code, message }", §8.5 contract 3, NFR-4).
- Requests, raw socket: a 20,000-character header; the request line `GARBAGE`; `Content-Length` together with `Transfer-Encoding: chunked`; a `Content-Length` shorter than the body; no `Host` header; a NUL byte in a header value; a control character in the request target.
- Actual: 431 or 400 with Fastify's default body (`{"error":…,"statusCode":…}`) or an empty body, and no `X-Request-Id`. Nothing is logged.
- Expected: `400 INVALID_REQUEST` in the one shape with `X-Request-Id`, as the build already does for 413 and 415.
- Cause: no `clientErrorHandler` is configured in `src/api/app.ts`.

**X-3. `powerWatts` is checked after JSON parsing has rounded it** (blueprint §8.2 "JSON integer from 0 to 1,000,000,000,000. No fractions"; Flow B contract 6 "negative MUST be 400").

| Sent `powerWatts` | Response | Stored |
| --- | --- | --- |
| `4000.0000000000001` | 201 | 4000 |
| `999999999999.99999` | 201 | 1000000000000 |
| `1000000000000.0000001` | 201 | 1000000000000 |
| `1e-400` | 201 | 0 |
| `-1e-400` | 201 | 0 |

- Expected: 400 `INVALID_REQUEST` for each.
- Cause: `src/api/validation/validation.ts` applies `Number.isInteger` to the parsed double.
- Not a defect: literals whose exact value is an integer in range (`1.0`, `1e3`, `-0`) are accepted and stored exactly.

**X-4. `__proto__` key refused** (blueprint §8.2 "Unknown fields are ignored").
- Request: `POST /plants/P-A/inverters` with `{"assetId":"X1","telemetrySourceId":"SX1","__proto__":{}}`.
- Actual: 400 "Body is not valid JSON". Expected: 201, the key ignored. Cause: Fastify's default `onProtoPoisoning: 'error'`.

**X-5. Asset IDs made only of dots** (open).
- `POST /plants/P-A/inverters` with `assetId` `..` is 201 with `Location: /inverters/..`. `fetch`, browsers and `curl` without `--path-as-is` resolve that to `/`. The asset answers only on the raw path. Percent-encoding the dots does not help: WHATWG clients treat `%2E%2E` as a dot segment too.
- The app follows §8.2, which allows the characters `A–Z a–z 0–9 . _ -`. Closing this means changing the field rule (refuse `.` and `..`), which is a blueprint change. Recommended: refuse an identifier that consists only of dots. Not done without the owner.

**X-6. A fast-clock source can block its own replacement** (open, design).
- Scenario: pin 10:00, register A1/S1. For each second from 10:21:00: pin the clock, post a reading from S1 measured 2 s ahead of the clock, then `POST /inverters/A1/replace` with S4. Result: 60 of 60 are `409 REPLACEMENT_CONFLICT`. Two seconds after S1 stops reporting, the same request is 200. Same result with the real clock.
- The app follows the blueprint exactly (K-4.4, E-24, Flow D contract 3). The blueprint calls the conflict temporary, and it is for one reading. It is not while the old source keeps reporting with a lead larger than its reporting interval, which the 30 s tolerance of A-10 allows.
- Options: (a) keep the rule and state the limitation: stop the old source, or wait until it stops, before replacing; (b) on such a conflict, set the replacement instant to one microsecond after the newest old reading instead of the clock time. Option (b) changes Flow D contract 1 ("T is the clock time") and the expected result of the `@beyond-spec` scenario "A replacement cannot cut off a reading the old source already delivered", so it needs the owner. Option (a) is taken for now and written into ADR-003 as a cost.

**X-7. Reset racing traffic** (test profile only).
- Scenario: register A1/S1, run 20 concurrent loops of `GET /inverters/A1/latest`, then `POST /_test/reset`. 4 of 5 resets answered `500 INTERNAL` "deadlock detected" after 4 to 7 s; other requests stalled for up to about 3 s. The data stays consistent and the app recovers.
- Cause: `TRUNCATE` in `src/testsupport/index.ts` takes its table locks in the opposite order to the business queries. The acceptance runner never resets under traffic, so the suite is not affected.

### Observations, not defects

- **Pool exhaustion answers 500, not 503.** 300 concurrent `GET /history` on an asset with 7,000 readings: 81 to 139 of 300 fail with `500 INTERNAL` after the 5 s connection timeout. Far outside assumption A-14. §8.3 defines 503 for `/health` only. No failure at 500 requests in flight on realistic sizes.
- **A duplicate sent with a different `measuredAt` that is outside the window or too far ahead gets 422, not `200 DUPLICATE`.** This follows the Flow B check order. An identical retry is always `DUPLICATE`.
- **An armed fault is used up only by a replacement that reaches the close step.** A replacement refused with 404 or 409 leaves it armed. §8.4 does not say which.
- **Two `Authorization` headers:** the first wins. **A token in the query string** is written to the request log with the URL; the `Authorization` header is never logged.
- **A wrong method on a known route is 404, not 405.** Recorded earlier as a decision.
- **Latency.** Sequential: ingest p95 1.3 ms, latest 1.0 ms, history of 200 readings 2.2 ms. With about 430 to 500 requests in flight: ingest p95 175 ms, mixed about 265 ms, history only 611 ms.
- **Retries after `40P01` are not logged.** Already listed under "Design dependencies".

### Not covered by the exploratory run

- The database stopped or restarted under load, and `/health` answering 503.
- A profile other than `test` (the integration tests cover `/_test/*` answering 404 there).
- Retry exhaustion on `40P01` and `40001` over HTTP (the integration tests cover it).
- Slow clients, HTTP pipelining, HTTP/2, load runs longer than 60 s.
- Compose mode: Docker is not installed.

## Exploratory testing - fixes

Fixes for X-1, X-2, X-3, X-4 and X-7 of "Exploratory testing". Local mode (no Docker), unattended run. No change to `acceptance/features/`, `architecture/`, `spec/`, `README.md` or any gate threshold. X-5 and X-6 are untouched. Scratch scripts and load results are in the session scratchpad (`fix/`), not in the repository.

No `@beyond-spec` scenario was added. The step vocabulary of `acceptance/README.md` cannot express any of these findings. Raw requests go through a WHATWG client that drops a `#fragment` and never sends the absolute form, and they carry an empty JSON object. Readings carry whole watts. Integration tests are therefore the proof.

### X-1: authentication skipped for a fragment or an absolute-form target

Router behaviour, found by experiment (a Fastify 5.12.8 server, raw sockets) and confirmed in find-my-way 9.10.2:
- In origin form the path ends at the first `?` or `#`. `/inverters/A1#x` and `/inverters/A1#f?q` are served.
- The absolute form is served only for `http` or `https` (any case), with a non-empty authority, no `#` anywhere, and a URL that `URL.parse` accepts. `http://h:99999/...` and `http://[::1/...` are refused even when well formed. The path is what follows the authority, or `/` when there is none (`http://h?/inverters/A1` routes `/`).
- `http://h/inverters/A1#x` is a bad URL for every path.

Red: `npx vitest run src/api/auth/endpoints.test.ts` gave 46 failed and 90 passed (136).
- 12 new `endpointIdentity` cases failed with "AssertionError: expected undefined to be 'operator'". Example: `GET /inverters/%zz/latest#x`, `GET http://localhost:8184/inverters/%zz`.
- 34 `routedPath` cases failed with "TypeError: routedPath is not a function".
- Two new cases passed before the fix for the wrong reason: `/inverters/%ZZ#frag?x` and `/inverters/%ZZ?a#b`. The old query strip left the non-empty segment `%ZZ#frag`. The 12 new "reaches no endpoint" cases passed before too; they guard against over-matching.

Change:
- `src/api/auth/endpoints.ts`: a new pure function `routedPath(target)` returns the path the router matches, by the rules above, or undefined.
- `endpointIdentity` now matches that path instead of the target with only the query removed. A target the router serves no path for names no endpoint.

Green: 136 of 136.

Decision taken instead of asking: a malformed absolute-form target with a fragment (`http://h/inverters/%zz#x`) stays 400 without an auth check. The router refuses that form for a well-formed path too, so the 400 tells the caller nothing. This follows the rule of "Final fix 1".

### X-2: requests refused by Node's HTTP parser

Found by experiment:
- Every parser refusal reaches the `clientError` handler: `HPE_HEADER_OVERFLOW`, `HPE_INVALID_METHOD`, `HPE_INVALID_TRANSFER_ENCODING`, `HPE_INVALID_HEADER_TOKEN` and `HPE_INVALID_URL`.
- A missing `Host` is different. Node.js answers it itself in the request path (`requireHostHeader`), with an empty 400, and no handler sees it.
- Writing the answer and then destroying the socket (what Fastify's default handler does) lost the answer to a connection reset in 10 of 10 runs for a 100 KB header. `socket.end(answer)` delivered it in 10 of 10.
- An empty `Host:` on HTTP/1.1 is served by Node.js (200). RFC 9112 §3.2 allows it.

Change:
- `src/api/errors/client-error.ts` (new, critical):
  - `clientErrorResponse(parserCode)` maps every parser code to 400 INVALID_REQUEST "The request could not be parsed.". `ERR_HTTP_REQUEST_TIMEOUT` gets 400 INVALID_REQUEST "The request was not received in time.". `ECONNRESET` gets no answer, because nobody is left to answer.
  - `clientErrorAnswer(parserCode, requestId)` builds the raw HTTP/1.1 response: `Content-Type: application/json; charset=utf-8`, `Content-Length`, `X-Request-Id` and `Connection: close`. The message never repeats the caller's bytes.
- `src/api/validation/validation.ts`: `lacksRequiredHost(httpVersion, host)` is true for HTTP/1.1 without Host. It allows an empty Host and HTTP/1.0, which is Node's rule.
- `src/api/app.ts`:
  - `clientErrorHandler` returns at once if the socket is destroyed or already ended (the parser can report one request twice). Otherwise it takes a fresh request ID, logs `request refused by the HTTP parser` at WARN with `reqId`, `parserCode` and `code`, and writes the answer with `socket.end` only while the socket is writable.
  - A 5 s timer then closes a socket whose client never closes its side.
  - If a response is still in flight on the socket (Node's `socket._httpMessage`), the answer waits until that response closes, so pipelined responses stay in order.
  - `http: { requireHostHeader: false }`, plus `missingHostError`. It is called first in the `onRequest` hook and in `frameworkErrors`, before authentication. It answers 400 INVALID_REQUEST "The Host header is required." with `Connection: close` and logs at WARN.

Red: `npx vitest run --config vitest.integration.config.ts test/integration/raw-requests.test.ts test/integration/json-bodies.test.ts` was run before this change. It also ran with the X-1 change and the X-3/X-4 parser temporarily removed; see X-3 below. Result: 53 failed and 30 passed (83). The 11 X-2 failures included:
- "expected 431 to be 400" for a 20,000-character header;
- "Error: read ECONNRESET" for a 100 KB header;
- "expected undefined to be 'close'";
- "expected [ { status: 400, … }, … ] to have a length of 1 but got 2" for a missing Host: Node's own empty 400 is chunked.

One red failure showed that my test was wrong. An empty `Host:` got "no close within 10 s; received HTTP/1.1 200 OK". The test now expects 200, as Node.js and RFC 9112 have it.

The unit tests `src/api/errors/client-error.test.ts` and the `lacksRequiredHost` cases were written before the code, but they were not run red on their own. The red evidence for X-2 is the integration run.

Green:
- `raw-requests.test.ts` 55 of 55, three runs in a row.
- `client-error.test.ts` and the `lacksRequiredHost` cases pass.

Decisions taken instead of asking:
1. A missing Host is refused by the app before authentication, as Node refused it before the app saw the request. On this path the request ID follows the app's usual rule and reuses a safe incoming `X-Request-Id`. Requests the parser refuses always get a fresh ID, because their headers were never read.
2. A request that times out (`ERR_HTTP_REQUEST_TIMEOUT`) is also 400 INVALID_REQUEST, with its own message. The error table has no 408. A connection reset gets no answer and no log.
3. Short `Content-Length` (`Content-Length: 2` with body `{"a":1}`): the client gets the answer to the request as cut, 400 INVALID_REQUEST "Body is not valid JSON…", with its request ID and `Connection: close`. The trailing bytes are refused and logged at WARN (`HPE_INVALID_METHOD`). Node.js closes the connection after the first response, so the refusal gets no second response. Before the fix, the refusal's default body replaced the first response. The test accepts a second well-formed 400 in case the bytes arrive in two reads.
4. The deferral reads Node's internal `socket._httpMessage`, the same field Node's own `socketOnError` reads for this purpose.

### X-3: powerWatts judged after JSON parsing rounded it

Found by experiment on Node 22.20.0:
- `JSON.parse` passes `context.source` to the reviver for every primitive.
- With duplicate keys, the reviver sees only the last value, with the source of that last literal.
- A nested object is a different holder.

Red, unit: `npx vitest run src/api/validation` gave 25 failed and 66 passed (91).
- Example: "rejects the number 4000 sent as 4000.0000000000001: AssertionError: expected { ok: true, value: 4000 } to deeply equal { ok: false, … }".
- The accepted cases failed on the new exact `bigint` value, for example "expected { ok: true, value: 40000 } to deeply equal { ok: true, value: 40000n }".
- `json-body.test.ts` and `json-number.test.ts` failed with "Cannot find module".

Red, integration (the combined run above): the X-3 cases ran with the custom JSON parser not registered, which is the old behaviour: Fastify's parser and a rule that judges the parsed double. 7 cases failed with "AssertionError: expected 201 to be 400": `4000.0000000000001`, `999999999999.99999`, `1000000000000.0000001`, `1e-400`, `-1e-400`, `-0.0000000000000000000000000001e-300`, and the duplicate case. The X-1 change was temporarily reverted to the query-only strip for the same run. Both temporary changes were removed afterwards.

Change:
- `src/api/validation/json-number.ts` (new, critical): `wholeNumberUpTo(literal, max)` gives the exact value of a JSON number literal when it is a whole number from 0 to `max`, and undefined otherwise.
  - It uses only string and bigint arithmetic.
  - Leading and trailing zeros move into the scale. A negative scale means a fraction.
  - A digit count above the maximum's is refused before any power is computed, so `1e99999999999999999999` costs nothing.
  - `-0` is 0.
- `src/api/validation/json-body.ts` (new, critical):
  - `parseJsonBody(text)` parses with a reviver that records the source of every number per holder object in a WeakMap. An empty body is `EMPTY`; malformed JSON is `INVALID`; one leading byte-order mark is skipped, as the framework parser did.
  - `numberLiteral(holder, field)` reads that record.
- `src/api/validation/validation.ts`:
  - `FieldRule` gets an optional third argument, `literal`, and `validateFields` passes `numberLiteral(input, field)` for the top-level fields only.
  - `powerWatts` is now `FieldRule<bigint>`. It accepts a number whose literal (or, without one, its JavaScript decimal text) is a whole number from 0 to 10^12, and returns it exactly.
- `src/api/app.ts`: `addContentTypeParser('application/json', { parseAs: 'string' })` calls `parseJsonBody`. It maps `EMPTY` and `INVALID` to Fastify's own `FST_ERR_CTP_EMPTY_JSON_BODY` and `FST_ERR_CTP_INVALID_JSON_BODY`, so the messages are unchanged. The body limit (1 MiB, 400), authentication before parsing, and the 400 for an unsupported content type are unchanged; unit tests in `src/api/app.test.ts` pin each of them.
- `src/api/routes/readings.ts`: the validated `bigint` goes to the use case unchanged. A differing duplicate is compared on that exact value. The log line writes `Number(watts)`, which is exact up to 10^12.

Green:
- Unit: validation 183 of 183.
- Integration: `json-bodies.test.ts` 28 of 28. The rejected literals store nothing. `0`, `-0`, `40000`, `40000.0`, `4e4`, `1e12` and `999999999999` are stored exactly. `4.0e4` after `40000` is `DUPLICATE`. The last of duplicate keys wins. A nested `powerWatts` is ignored.

### X-4: a __proto__ key refused as "not valid JSON"

Red:
- Unit `src/api/app.test.ts`: 4 failed and 46 passed. The 4 were "ignores … in a body like any unknown field and pollutes nothing", with "AssertionError: expected 400 to be 200", for `__proto__`, an escaped `__proto__`, `constructor.prototype` and a nested `__proto__`. The 7 other new app tests passed before the fix, as intended; they pin parser behaviour that must not change: empty body, malformed body, JSON cut short, byte-order mark, a body over 1 MiB, `application/xml`, and authentication before parsing a `__proto__` body.
- Integration (the combined run above): 8 failed with "expected 400 to be 201" and "expected 400 to be 200": registration, replacement and reading.

Change: the reviver in `parseJsonBody` drops every `__proto__` and `constructor` key at any depth, whatever its value. `JSON.parse` creates such a key as an own data property, never as the prototype, and the reviver then deletes it. A field inside `__proto__` does not count as a field of the body: `{"__proto__":{"assetId":"X9"},…}` is 400 "assetId is required.".

Green:
- Unit: app 50 of 50; `json-body.test.ts` covers every depth, escapes, and keys that only look alike.
- Integration: 8 of 8. `Object.prototype` has no `polluted` property after any test.

Decision taken instead of asking: `constructor` is dropped whatever its value, not only when it holds `prototype`. Neither name is a field of any request, so dropping the key is ignoring it, as §8.2 says for unknown fields.

### X-7: reset deadlocks against concurrent traffic

Cause:
- `TRUNCATE` takes its locks children first.
- The business transactions take theirs parents first: plants, then assets, then assignments, then readings. Tenants are never touched at run time.
- Exception: ingestion takes assignments (`FOR SHARE`), then readings (`INSERT`), then assets (the foreign-key check of that insert).

Change: `src/testsupport/index.ts`. `ALL_TABLES` is now ordered parents first, and reset runs `LOCK TABLE tenants, plants, inverter_assets, telemetry_source_assignments, telemetry_readings IN ACCESS EXCLUSIVE MODE` in the same transaction before the `TRUNCATE`.

Load measurement: the tester's `p9_reset_min.mjs`, pointed at `npm run start:local` on port 8080, 20 workers. Before and after each run the stack was stopped with `npm run stop:local`.

| Mode | Before: resets failing with 500 "deadlock detected" | Before: reset time | After: failing | After: reset time |
| --- | --- | --- | --- | --- |
| read (`GET /latest`) | 6 of 9 | 0.08 to 6.1 s, read max 4.0 s | 0 of 9 | 77 to 103 ms, read max 112 ms |
| ingest | 1 of 9 | 1.1 to 4.1 s | 1 of 6 | 1.1 to 4.1 s |
| register | not measured | | 0 of 3 | 77 to 87 ms |
| replace | not measured | | 0 of 3 | 97 to 106 ms |

Red: a new case in `test/integration/testsupport.test.ts`, "resets while reads run, without a deadlock", runs 20 readers of latest, history and details while 5 resets run. Against the old reset it failed twice: "expected [ 204, 204, 500, 204, 204 ] to deeply equal [ 204, 204, 204, 204, 204 ]" and "expected [ 204, 500, 500, 500, 204 ] …". The first draft failed on the follow-up registration (409, left by the failed reset), so the test now registers only after a 204.

Green: 23 of 23, three runs in a row. The case also asserts that no `40P01` retry was recorded.

Not fixed: reset racing ingestion. Ingestion takes assets last, so no single lock order serves both it and the read paths. The rate is unchanged (1 of 6 against 1 of 9, within noise). The reset's own retry on `40P01` (three retries) absorbs most of these deadlocks. Closing this would need a change to the business transactions or a different reset design, which is out of scope for a test-only endpoint. The acceptance runner never resets under traffic.

### Gate

`npm run gate -- --local`, run in this session, exit 0: "GATE PASSED: all five stages are green. Stage 5 mode: local."

The first gate run of this session failed at stage 1 on one ESLint error in `src/api/app.test.ts` (`@typescript-eslint/no-unnecessary-type-assertion`), which I fixed. A separate `npm run mutation` then left 1 survived and 1 no-coverage mutant, both equivalent, in `json-number.ts`: an unused destructuring default `whole = ''`, and `exponent = '0'` → `""` (`BigInt('')` is `0n`). I removed both defaults instead of leaving the mutants.

| Stage | Result |
| --- | --- |
| 1 Build | Passed: ESLint and `tsc` clean, "no dependency violations found (52 modules, 133 dependencies cruised)", "SQL ownership check passed (42 source files).", compile clean. |
| 2 Unit test | Passed: 28 files, 797 tests (was 25 files, 598 tests). |
| 3 Coverage of critical code | Passed: statements 100% (288/288), branches 100% (226/226), functions 100% (69/69), lines 100% (283/283). |
| 4 Mutation | Passed: "Final mutation score of 100.00": 895 killed, 0 survived, 0 timeout, 0 no coverage, 9 runtime errors (8 in `auth.ts` `createTokenTable`, 1 in `instant.ts`, as before). Changed and new files: `endpoints.ts` 155 killed, `client-error.ts` 26, `json-body.ts` 36, `json-number.ts` 57, `validation.ts` 84. |
| 5 Acceptance (local mode) | Passed: integration tests 10 files, 270 tests (was 8 files, 186); Cucumber `56 scenarios (56 passed)`, `336 steps (336 passed)`, 0 undefined, pending or skipped. |

Surviving mutants: none. Shortcut scan of `src`, `test`, `acceptance/steps` and `acceptance/support`: no `.skip`, `.only`, `@wip`, coverage-ignore or `Stryker disable`. After the run nothing listened on 8080 or 54329 and no postgres process remained. Compose mode was not run (no Docker). `README.md` was not updated; its status line still quotes the "Final fix 2" numbers.
