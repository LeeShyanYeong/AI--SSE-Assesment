# AGENTS.md

Instructions for coding agents implementing the inverter monitoring app.

## Mission

Build the app the blueprint describes. You are done when every acceptance scenario passes against the running app and the quality gate below is green from a clean checkout. Nothing is implemented yet; the repository holds the design and the acceptance scenarios.

## Read first, in this order

| Document | What it gives you |
| --- | --- |
| [spec/AI - SSE Assessment.md](spec/AI%20-%20SSE%20Assessment.md) | The brief. It wins every disagreement. |
| [architecture/architecture-blueprint.md](architecture/architecture-blueprint.md) | The design. Every **MUST** in an "Implementation contract" is a requirement. |
| [architecture/adr/](architecture/adr) | Why each decision was made. Read ADR-010 (locks) and ADR-011 (stack) before writing code. |
| [acceptance/README.md](acceptance/README.md) and `acceptance/features/` | The scenarios to make pass and the meaning of every step phrase. |

Skip `architecture/index.html` and `architecture/mermaid-theme.css`; they are for human readers.

Precedence: spec, then blueprint, then ADRs, then feature files, then this file. If two of them disagree, stop and report it (see "When to stop and ask"). Do not pick a side yourself while a human can answer; in an unattended run, follow the last paragraph of that section.

## Stack (ADR-011)

TypeScript (strict) on Node.js 22. Fastify. `pg` with hand-written SQL, no ORM. Versioned SQL migrations applied on start (`node-pg-migrate`). Vitest. Embedded PostgreSQL (the `embedded-postgres` npm package, pinned to PostgreSQL 16 if a 16.x release exists) for integration tests and local mode. StrykerJS. dependency-cruiser. ESLint. The acceptance runner is cucumber-js in its own package under `acceptance/`.

Install: one `npm ci` at the repository root installs everything. `acceptance/` is an npm workspace of the root package, so the app and the runner share the root `package-lock.json`. Both Dockerfiles therefore build with the repository root as their context; the runner image installs only its workspace (`npm ci --workspace acceptance`).

Prerequisites on the build machine: Node.js 22. Docker with Compose v2 is needed only for Compose mode. All `npm` scripts must run on Windows and on Unix: put logic in Node scripts, not in shell syntax.

## Two ways to run: Compose mode and local mode

| Mode | What runs | Used for |
| --- | --- | --- |
| Compose mode | `db`, `app` and `acceptance` containers, exactly as blueprint §9 | A submission path: commands 1 to 5 of blueprint §9.2. The gate on a machine with Docker. |
| Local mode | Embedded PostgreSQL on port 54329, the app as a Node process on port 8080 with `APP_PROFILE=test`, cucumber-js on the host | A submission path: commands L1 to L6 of blueprint §9.2. Development, and the gate on a machine without Docker. |

- `npm run start:local` builds the app, starts embedded PostgreSQL on a fresh data directory (`.local/pgdata`, deleted at every start) and the app, prints that it is ready once `GET /health` is 200, stays in the foreground, and stops both on Ctrl+C.
- `npm run acceptance:local` first sends `GET /health` to `APP_BASE_URL` (default `http://localhost:8080`). If the answer is 200 it attaches: it runs the Cucumber suite from `acceptance/` against that app and leaves it running. Otherwise it starts embedded PostgreSQL and the app as `start:local` does, waits for `GET /health` to be 200, runs the suite and stops them. It exits non-zero on any failure. It accepts the same argument as the runner: nothing, `fixture` or `performance`, or feature file paths.
- Ports come from `PORT` (8080) and `LOCAL_DB_PORT` (54329), blueprint §9.3. A local start that finds either port taken fails at once with a message that names the port. It never kills the process that holds it.
- Both modes run the same app code, the same migrations and the same feature files. Only the way PostgreSQL and the processes start differs.
- **If Docker is not installed** you cannot run Compose mode. Still write `compose.yaml` and both Dockerfiles exactly as blueprint §9 requires, check them as far as possible without Docker, and say in `BUILD_LOG.md`, in `README.md` and in your report that Compose mode was not run. Local mode is then the verified submission path: run commands L1 to L4 of blueprint §9.2 as written, with L2 in one process and L3 and L4 attached to it. Never install Docker or anything else that needs administrator rights.

## Layout

```text
src/
  api/
    auth/         token to principal, identity kind per endpoint (401, 403)      CRITICAL
    validation/   field rules of blueprint §8.2                                   CRITICAL
    errors/       error code to HTTP status, the one error shape                  CRITICAL
    routes/       Fastify routes: parse, call a use case, map the result
  modules/
    assets/       index.ts (public interface), domain/ CRITICAL, repository.ts
    ingestion/    index.ts, domain/ CRITICAL, repository.ts
    monitoring/   index.ts, domain/ CRITICAL, repository.ts
  platform/
    time/         parse, truncate to microseconds, format instants                CRITICAL
    clock/        system clock; test clock, pinned or released                    CRITICAL
    db/           pool, transaction helper with retry, migrations runner
    logging/
  testsupport/    /_test endpoints, registered only when APP_PROFILE=test
db/migrations/    the schema of blueprint §5.2, seed data
test/integration/ tests that need PostgreSQL (embedded PostgreSQL)
scripts/          gate, local mode start and stop: cross-platform Node scripts
acceptance/       package.json, Dockerfile, features/, steps/, support/
compose.yaml      exactly the services db, app, acceptance (blueprint §9)
```

Unit tests sit next to the code as `*.test.ts`.

Add to `.gitignore`: `node_modules/`, `dist/`, `coverage/`, `reports/`, `.stryker-tmp/`, `.local/`.

**Put every decision in critical code.** A `domain/` function takes plain values and returns a decision; it does no I/O and never reads the time. Routes and repositories hold no rules: they fetch, call a domain function, store, and map. This is what makes stages 3 and 4 of the gate meaningful.

| Rule (blueprint) | Lives in |
| --- | --- |
| Half-open window `valid_from <= measured_at < valid_to` (K-1) | `modules/assets/domain` |
| Replacement allowed or `REPLACEMENT_CONFLICT` (Flow D contract 3) | `modules/assets/domain` |
| Ingestion decision in Flow B order: unknown source, outside window, future skew | `modules/ingestion/domain` |
| Freshness: at most five minutes is `FRESH`, no reading is `NO_READING` (K-3) | `modules/monitoring/domain` |
| Watts to kilowatts, exact decimal (§8.2) | `modules/monitoring/domain` |
| Offset required; microsecond truncation; `Z` output (K-4.8, NFR-1) | `platform/time` |
| Wrong token kind is 403, missing or unknown is 401 (§4.5 contract 4) | `api/auth` |

## Quality gate

`npm run gate` runs the five stages in this order and stops at the first failure. A change is not done until it is green.

| # | Stage | Command | Passes when |
| --- | --- | --- | --- |
| 1 | Build | `npm run build` | ESLint has no errors. `tsc` has no errors. The architecture test finds no module-boundary violation (blueprint §4.5 contracts 2 and 3). The app compiles. |
| 2 | Unit test | `npm run test:unit` | Every unit test passes. None is skipped or focused. Unit tests use no database, no network and no real time. |
| 3 | Coverage of critical code | `npm run coverage` | 100% of lines, branches and functions in the critical paths are covered by unit tests. |
| 4 | Mutation testing | `npm run mutation` | StrykerJS mutation score on the critical paths is at least 85%. Every surviving mutant is listed in your hand-off report with the reason it cannot be killed. |
| 5 | Acceptance testing | `npm run acceptance` (Compose mode) or `npm run acceptance:local` (local mode) | Integration tests (`npm run test:integration`) pass. The app deploys and `GET /health` is 200. The Cucumber suite, every scenario except `@performance`, exits 0 with no undefined, pending or skipped step. |

Critical paths, used by stages 3 and 4:

```text
src/modules/*/domain/**
src/platform/time/**
src/platform/clock/**
src/api/auth/**
src/api/validation/**
src/api/errors/**
```

Stage notes:

- **Stage 1** also holds the architecture test. Configure dependency-cruiser so a module imports another module only through its `index.ts`, `domain/` imports nothing outside its own module and `platform/time`, and nothing imports `testsupport/` except the app's start-up code. dependency-cruiser sees imports, not SQL, so the build also runs a small script that fails when a file under `src/modules/<module>/` contains `INSERT INTO`, `UPDATE` or `DELETE FROM` on a table that blueprint §4.3 gives to another module.
- **Stage 3** sets Vitest coverage thresholds per path. Code outside the critical paths has no threshold.
- **Stage 4** mutates the critical paths only. Test each boundary on both sides and at the boundary itself: exactly 5 minutes and one microsecond more; `T` and one microsecond before `T`; 30 seconds of skew and one microsecond more. These tests are what kill `<` for `<=` mutants.
- **Stage 5** uses Compose mode when `docker` is on the PATH and local mode otherwise; `npm run gate` prints which one it used, and `npm run gate -- --local` forces local mode. It runs `npm run test:integration` first, then the Cucumber suite. In local mode the gate never attaches to a running app: if one already answers at `APP_BASE_URL`, stage 5 fails and says so, so the gate always tests the code in the working tree. The integration tests are the ones the blueprint names and Cucumber cannot express: E-21 (tie-break), E-23 (ingestion racing replacement: no deadlock, every stored reading inside its window), E-27 (retry on `40P01` and `40001`), each constraint of §5.3 refusing a bad row, and `/_test/*` returning 404 outside the test profile.
- `@performance` is not part of the gate. Run it once before hand-off (`docker compose run --rm acceptance performance`, or `npm run acceptance:local -- performance`) and report the numbers.

Never make the gate pass by weakening it:

- No `.skip`, `.only`, `@wip`, or deleted tests.
- No coverage ignore comments (`v8 ignore`, `istanbul ignore`) and no lower thresholds.
- No `Stryker disable` comment without a reason on the same line.
- No change to a scenario's expected result, and no step definition that asserts less than `acceptance/README.md` says it does.
- No sleeps, polling loops or retries in step definitions to hide a failure.

## BDD: red before green

A scenario proves something only if it failed before the behaviour existed. For every milestone:

1. **Red.** Write the step definitions the milestone's features need. Run those features before implementing the behaviour. Each scenario must fail for the right reason: a failed assertion or a missing endpoint, not an undefined step and not a crash in the runner.
2. Record the red run in `BUILD_LOG.md`: the command, the count of failed, passed and undefined scenarios per feature, and one or two failure lines.
3. A scenario that passes before its behaviour is implemented is a defect in the step definition unless an earlier milestone already built that behaviour. Say which in the log.
4. **Green.** Write unit tests for the domain rules, implement, run the features again, and record the green run the same way.

`BUILD_LOG.md` at the repository root is the record of the build: one section per milestone with the red run, the green run and the gate numbers. Append to it; do not rewrite earlier sections.

## Working order

Work outside-in, one milestone at a time, red before green as above.

| # | Milestone | Features that must pass at the end |
| --- | --- | --- |
| M0 | Walking skeleton: packages, Compose, migrations, seed, `/health`, auth gate, error shape, request ID, clock, `/_test/*`, the gate script | None yet. `/health` is 200 in the mode the gate uses (Compose mode when Docker is present, local mode otherwise), the runner starts, and stages 1 to 4 run green. |
| M1 | Register an inverter, asset details (Flow A) | `functional/01_register` |
| M2 | Ingest readings, history (Flow B) | `functional/02_ingest`; `nfr/utc` |
| M3 | Latest reading and freshness (Flow C) | `functional/03_monitor` |
| M4 | Tenant isolation and authentication | `functional/04_tenant_access`; `nfr/authentication`; `nfr/operability` |
| M5 | Replace the telemetry source (Flow D) | `functional/05_replace` |
| M6 | Concurrency and failure | `nfr/consistency`; the integration tests of stage 5 |
| M7 | Fixture and submission | `fixture/assessment_fixture`; both command sets of blueprint §9.2 in `README.md`, each marked as run or not run |

- A feature may need a later endpoint in thin form (for example `01_register` reads `/latest`). Build the thin form; do not reorder or edit the feature.
- At the end of each milestone, stages 1 to 4 are green, the milestone's features pass, and no feature that passed before fails. The full gate must be green at the end of M7.
- Inner loop for one feature: `npm run acceptance:local -- features/functional/01_register.feature`.

## Rules that are easy to get wrong

1. **Time.** Nothing but `platform/clock` reads the system time. Instants never pass through JavaScript `Date`, which keeps only milliseconds: represent them as microseconds in a `bigint`, send them to SQL as ISO-8601 text, and make `pg` return `timestamptz` as text.
2. **Locks.** Follow blueprint §5.5 exactly: ingestion takes the assignment row `FOR SHARE`; replacement takes the asset row, then the active assignment row, `FOR NO KEY UPDATE`, and reads the clock only after both. Never `FOR UPDATE` on those rows. Transactions run at `READ COMMITTED`.
3. **Duplicates.** `INSERT … ON CONFLICT (telemetry_source_id, event_id) DO NOTHING RETURNING id`. Never read first, then insert. A duplicate never changes the stored row.
4. **Tenant.** The tenant comes from the token only. Every query on tenant-owned data filters by it. Another tenant's asset is `404 NOT_FOUND`, never `403`.
5. **Latest.** Newest reading of the active assignment only, by `measured_at`, then `received_at`, then `id`. History is every reading of the asset from every source, oldest first.
6. **Order of checks.** Authentication and identity kind run before payload validation. Validation of the payload and of path fields (400) runs before any lookup (404, 409, 422), on every endpoint (blueprint §8.5 contract 5). Flow B and Flow D run their checks in the order of their diagrams, so each failure has one predictable code.
7. **Test support.** `/_test/*` and the settable clock exist only when `APP_PROFILE=test`. The clock is released on start and after a reset, pinned after `PUT /_test/clock`.
8. **Contracts are exact.** Paths, field names, status codes and error codes match blueprint §8 character for character. The schema includes every constraint of §5.3.
9. **Acceptance runner.** It reaches the app over HTTP only, runs scenarios one at a time in file order, resets the app before each scenario and never after the last, and exits non-zero on any failed step (blueprint §9.5).

## What you may and may not change

| Path | Rule |
| --- | --- |
| `src/`, `db/`, `test/`, `acceptance/steps/`, `acceptance/support/`, build and Compose files | Yours to write. |
| `README.md` | List both command sets of blueprint §9.2, Compose mode and local mode. Say for each set whether you ran it in this build and saw it pass; mark a set you could not run as unverified (Compose mode on a machine without Docker). Update the status line when the gate is green. |
| `acceptance/features/` | Do not change existing scenarios. You may add a scenario for behaviour you add, using only the step phrases in `acceptance/README.md`. |
| `architecture/` | Do not change contracts to fit the code. A new design decision needs a new ADR and a matching blueprint edit, proposed in your report first. |
| `spec/` | Never. |

## When to stop and ask

Stop and report instead of guessing when:

- the blueprint does not decide something you need, or two documents disagree;
- a scenario cannot pass without breaking a blueprint contract;
- a gate threshold cannot be met without one of the forbidden shortcuts;
- you believe a scenario's expected result contradicts the spec.

State what you found, where (file and line), the options, and the one you recommend.

When no human is available (an unattended run), do not halt. Choose the option closest to the spec, then to the blueprint, record the decision, its location and the options you set aside in `BUILD_LOG.md` and in the hand-off report, and continue.

## Git

Commit only when asked, and never with a red gate. Do not push or open a pull request unless asked. Never run a git command that changes the working tree or the index without being asked (`checkout`, `reset`, `stash`, `clean`, `restore`): uncommitted work lives there.

## Hand-off report

End each session with:

- the milestone reached;
- one line per gate stage: passed or failed, with the numbers (tests run, coverage of critical paths, mutation score, scenarios passed);
- surviving mutants and why each survives;
- the `@performance` p95 figures, once M7 is done;
- the mode stage 5 used, and which command set of blueprint §9.2 was run and which was not;
- anything you stopped on, and every decision you took in place of asking.

Report failures as failures, with the output. Do not describe a stage as passing unless you ran it and saw it pass.
