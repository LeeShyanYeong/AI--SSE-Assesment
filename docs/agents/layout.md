# Stack, layout and where each rule lives

Read this before you edit anything under `src/` or `db/`, or add a file or a dependency. Loaded on demand from [AGENTS.md](../../AGENTS.md); its "Rules that always apply" hold here too.

## Stack (ADR-011)

TypeScript (strict) on Node.js 22.12+ or 24+ (the `engines` range); Dev CI and the Docker images use Node.js 22. Fastify. `pg` with hand-written SQL, no ORM. Versioned SQL migrations applied on start (`node-pg-migrate`). Vitest. Embedded PostgreSQL (the `embedded-postgres` npm package, pinned to a PostgreSQL 16 release) for integration tests and local mode. StrykerJS. dependency-cruiser. ESLint. The acceptance runner is cucumber-js in its own package under `acceptance/`.

Install, prerequisites and the two run modes are in [run-modes](run-modes.md).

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
.github/workflows/dev-ci.yml   Dev CI: the gate, the Compose-mode commands, the tools' tests
simulator/        standalone telemetry simulator; no code shared with src/, own tests
ui/               standalone web UI and its proxy server; no code shared with src/, own tests
```

Unit tests sit next to the code as `*.test.ts`. The tests of `scripts/` and `acceptance/support/lib/` are `*.test.mjs` and run in the same stage. `simulator/` and `ui/` keep their own tests (`npm test` in each folder); the gate does not run them, Dev CI does.

`.gitignore` holds: `.claude/`, `node_modules/`, `acceptance/node_modules/*`, `dist/`, `coverage/`, `reports/`, `acceptance/reports/*`, `.stryker-tmp/`, `.local/`, `BUILD_LOG.md`.

## Put every decision in critical code

A `domain/` function takes plain values and returns a decision; it does no I/O and never reads the time. Routes and repositories hold no rules: they fetch, call a domain function, store, and map. This is what makes stages 3 and 4 of the gate meaningful.

| Rule (blueprint) | Lives in |
| --- | --- |
| Half-open window `valid_from <= measured_at < valid_to`; the one window of a source that holds `measured_at` (K-1, ADR-003) | `modules/assets/domain` |
| Source in use or free; a constraint violation on the source is `SOURCE_IN_USE` (Flow A contract 3, Flow D contracts 8 and 9) | `modules/assets/domain` |
| Replacement allowed or `REPLACEMENT_CONFLICT` (Flow D contract 3) | `modules/assets/domain` |
| Ingestion decision in Flow B order: unknown source, outside window, future skew | `modules/ingestion/domain` |
| Freshness: at most five minutes is `FRESH`, no reading is `NO_READING` (K-3) | `modules/monitoring/domain` |
| Watts to kilowatts, exact decimal (§8.2) | `modules/monitoring/domain` |
| Offset required; microsecond truncation; `Z` output (K-4.8, NFR-1) | `platform/time` |
| Wrong token kind is 403, missing or unknown is 401 (§4.5 contract 4) | `api/auth` |

The build enforces the module boundaries and table ownership: see [gate](gate.md), stage 1.
