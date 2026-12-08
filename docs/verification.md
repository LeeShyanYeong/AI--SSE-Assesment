# Verification record

What was run, where, when, and with what result. The [README](../README.md) gives only the outcome for each command set. This file holds the detail behind it. The command numbers (1 to 5 and L1 to L6) are those of the README's two command tables, which blueprint [§9.2](../architecture/architecture-blueprint.md#9-deployment-and-submission) fixes.

A command set is marked verified only once its commands were run and passed, and each mark says where: on the build machine or in Dev CI.

## Summary

| What | Where | Result |
| --- | --- | --- |
| Local mode, L1 to L6 | Build machine, Windows 11 | Passed, with the limits below |
| Compose mode, commands 1, 2, 3 and 5 | Dev CI, Linux, on every push | Passed in runs 3, 4 and 5 |
| Compose mode, command 4 (optional latency probe) | Not run in containers | The same probe passed in local mode (L5) |
| Compose mode, any command | Build machine | Not run: Windows there has no Docker |
| Quality gate, local mode | Build machine and Dev CI | Passed |
| Quality gate, stage 5 in Compose mode (`npm run acceptance`) | Not run | Dev CI forces local mode, and the build machine has no Docker |

## Quality gate

`npm run gate` runs build, unit tests, coverage of the critical paths, mutation testing and acceptance (integration tests, then every scenario except `@performance`), and stops at the first failure. Stage 5 uses Compose mode when `docker` is on the PATH and local mode otherwise. `npm run gate -- --local` forces local mode.

- On the build machine it ran in local mode only, and passed. The README's status section has the figures of the last run. That run was on 2026-12-08 in the working folder, with Node.js 22.20.0, and with `PORT=18080` and `LOCAL_DB_PORT=55329` set because another copy of the app held the default ports.
- On 2026-12-08 it also passed as plain `npm run gate` in a fresh `git clone`, and as `npm run gate -- --local` in Dev CI, on Linux with Node.js 22.
- Its stage 5 has not run in Compose mode (`npm run acceptance`): Dev CI forces local mode, and Windows on the build machine has no Docker. The Compose commands themselves are verified in Dev CI; see "Compose mode" below.

The `@performance` probe is not part of the gate. It passed on 2026-12-08 with p95 of 6.6 ms for ingestion, 2.3 ms for latest and 6.6 ms for history.

## Local mode

L1 to L6 were run on 2026-12-08, in a new git worktree of the commit, with no `node_modules` and no build output:

- L1 exited 0.
- L2 printed "Ready".
- L3, attached to L2, passed 2 of 2 fixture scenarios and 28 of 28 steps.
- L4, attached, passed 64 of 64 scenarios and 411 of 411 steps.
- L5, attached, passed 2 of 2 scenarios and 15 of 15 steps.
- L6 stopped both processes.

The limits of that run:

- A new worktree is close to a fresh clone, but it is not one.
- The run was on Windows with Node.js 24.23, which `package.json` allows beside Node.js 22. Dev CI runs Node.js 22, on Linux only.
- Another copy of the app held ports 8080 and 54329, so L2 to L5 ran with `PORT=28431` and `LOCAL_DB_PORT=54417` set (blueprint §9.3), not on the default ports.
- L6 was done with `npm run stop:local`, because the build ran without an interactive terminal. It does what `Ctrl+C` does, but `Ctrl+C` itself was not tried.

L1 to L6 were then repeated on 2026-12-08 in a fresh `git clone` of commit `ae6623b`, and gave the same counts. That lifts the first limit. The other three hold for that run too: Windows with Node.js 24.23, `PORT=18080` and `LOCAL_DB_PORT=55329` because another app held port 8080, and `npm run stop:local` for L6.

After L3 the app still holds the fixture's final state with the clock pinned at 10:24, so it can be inspected by hand. If no app is running, `npm run acceptance:local` starts embedded PostgreSQL and the app itself, runs the suite and stops both.

## The README's walkthrough

The README's commands were run by hand in two rounds, both on 2026-12-08 on Windows 11.

**From a fresh `git clone`, with Node.js 24.23 and npm 11.21.** Install (`npm ci`, 504 packages), `npm run start:all`, `npm run demo`, the simulator, the fixture replay and `npm run gate` each gave the result the README states.

**In the existing working folder, with Node.js 22.20.0.** This round was not a fresh clone: `node_modules` was already installed. The first five lines ran on the default ports:

- `npm run start:all` printed "Ready".
- `npm run acceptance:local -- fixture` passed 2 of 2 scenarios and 28 of 28 steps. Afterwards the API gave A1's four history readings, its two source assignments and `404` to Tenant B, as the README's fixture table states.
- With the clock pinned by `PUT /_test/clock`, a reading measured at 10:21 was `FRESH` at 10:26:00 and `STALE` at 10:26:01.
- After a restart, `npm run demo` ended with `DEMO PASSED: all 41 checks in 13 steps passed.`
- `npm run stop:local` stopped the app.

The last two ran with `PORT=18080`, `LOCAL_DB_PORT=55329` and `UI_PORT=18081`, because by then another copy of the app, in WSL, held the default ports:

- The README's "Try your own timed case", run as written apart from the port: `FRESH` at exactly five minutes, `STALE` one second later, 12.5 kW both times.
- `npm run acceptance:local`, attached to the running app, passed 64 of 64 scenarios and 411 of 411 steps in 8 seconds.

Not run: the walkthrough on macOS or Linux, and the README's "Watch readings arrive" steps in a browser in this round. The gate alone also passed on Linux with Node.js 22, in Dev CI.

## Compose mode

Prerequisite: Docker with Compose v2.

- **In Dev CI: verified.** The `compose` job runs commands 1, 2, 3 and 5 on GitHub's `ubuntu-latest` runner on every push. All three runs so far passed every step, on 2026-12-08. The runs are listed by number in the Actions tab of the repository on GitHub.

  | Run | Commit | Result |
  | --- | --- | --- |
  | 3 | `ae6623b` | Every step passed, in 50 seconds. |
  | 4 | `b4e5001` | Every step passed, in 52 seconds. |
  | 5 | `adabc38` | Every step passed, in 67 seconds. Its log shows `db` and `app` healthy after command 1, 2 of 2 scenarios and 28 of 28 steps for command 2, and 64 of 64 scenarios and 411 of 411 steps for command 3. |

  The job does not run command 4, the optional latency probe.
- **On the build machine, in Windows.** Docker is not installed (checked again on 2026-12-08), and installing it needs administrator rights. No Compose command was run there.
- **On the build machine, in WSL Ubuntu.** Docker 29.1.3 with Compose 2.40.3 is installed there, as of 2026-12-08. On that day at 16:52 (UTC+8) the stack was up from a second checkout at commit `4aeb7cb`: `db` and `app` were healthy, and `GET http://localhost:8080/health` answered 200. A report in that checkout's `acceptance/reports/`, written at 16:36, shows 64 of 64 scenarios passed. The commands behind that state and their exit codes are not recorded here, so Compose mode does not count as verified on the build machine.

### Checks made without Docker

Before Docker was available anywhere, `compose.yaml` and both Dockerfiles were written as blueprint §9 requires and checked without Docker, in three ways.

**Parsed** by `scripts/compose.test.mjs`, part of the unit tests. It checks the three services, images, health checks, environment, the one published port, the `verify` profile, the reports bind mount and `.dockerignore`.

**Read against the code** on 2026-12-08:

- The app listens on `HOST`, which defaults to `0.0.0.0`.
- The migrations path resolves to `/app/db/migrations` in the image.
- `dist/` imports only the four production dependencies (`fastify`, `pg`, `pino`, `node-pg-migrate`).
- The runner loads only `support/*.mjs` and `steps/*.mjs`, which import nothing outside `acceptance/` except `@cucumber/cucumber`.

**Rehearsed outside Docker** on 2026-12-08. Each image's file tree was built in an empty folder with the `COPY` and `RUN` lines of its Dockerfile:

- App build stage: `npm ci --workspaces=false --ignore-scripts` added 429 packages, and `npm run compile` passed.
- App runtime stage: `npm ci --omit=dev --workspaces=false --ignore-scripts` added 99 packages.
- Runner: `npm ci --workspace acceptance --ignore-scripts` added 89 packages.

The app was then started as `node dist/main.js` with the environment of `compose.yaml`, against a fresh PostgreSQL 16 (embedded, in place of `postgres:16`). It answered `GET /health` with 200. The runner's entrypoint `node run.mjs`, run with `APP_BASE_URL` pointed at that app, gave these results, each with exit code 0:

- `fixture` (command 2): 2 of 2 scenarios and 28 of 28 steps passed. Afterwards A1's history held the spec's final readings.
- No argument (command 3): 64 of 64 scenarios and 411 of 411 steps passed.
- `performance` (command 4): 2 of 2 scenarios passed, with p95 from 1.6 ms to 4.9 ms.

The rehearsal ran on Windows with Node.js 24.23, not in the `node:22-bookworm-slim` Linux images. It did not exercise `docker build` itself, Docker's own health checks and `--wait`, the container network (`db:5432`, `app:8080`), the `USER node` permissions, the reports bind mount, or `down --volumes`. The Dev CI run exercised all of these on Linux. Docker Desktop on Windows or macOS is still untried.

## Dev CI

[.github/workflows/dev-ci.yml](../.github/workflows/dev-ci.yml) runs on every push to `main`, on every pull request, and by hand from the Actions tab. It was run on GitHub on 2026-12-08, and all three jobs passed.

| Job | Runs | On |
| --- | --- | --- |
| `gate` | `npm ci`, then `npm run gate -- --local`: all five stages | Linux |
| `compose` | Compose-mode commands 1, 2, 3 and 5, as the README lists them | Linux |
| `tools` | `npm test` in `ui/` and in `simulator/` | Linux |

The latest run is run 5, a push of commit `adabc38` on 2026-12-08 at 11:19 UTC: `gate` passed in 6 minutes 52 seconds, `compose` in 67 seconds and `tools` in 7 seconds. Runs 3 and 4 also passed all three jobs. GitHub lists no run 1 or 2, so their results are not recorded here.

The workflow is also checked by parsing it (`scripts/ci.test.mjs`, part of the unit tests), which fails when its commands differ from the README's tables or from `package.json`. Each job keeps its reports as a build artifact for 14 days.

## What is built

- **Endpoints.** `POST /plants/{plantId}/inverters`, `GET /inverters/{assetId}`, `POST /telemetry/readings`, `GET /inverters/{assetId}/latest` (with freshness), `GET /inverters/{assetId}/history` and `POST /inverters/{assetId}/replace`.
- **Replacement.** It takes ordered row locks, can refuse with `SOURCE_IN_USE` or `REPLACEMENT_CONFLICT`, and rolls back on failure. A retired source may be assigned again (ADR-003).
- **Access.** Tenants are isolated (`404` across tenants), and every endpoint checks the kind of identity that calls it (`401`/`403`, fail closed).
- **Stack.** TypeScript on Node.js (blueprint §9.4, ADR-011), following [AGENTS.md](../AGENTS.md). The acceptance runner is a separate npm workspace in `acceptance/` (cucumber-js, plain JavaScript ES modules).
- **Tools beside the app.** The [web UI](../ui/README.md), the [telemetry simulator](../simulator/README.md) and `npm run demo` (`scripts/demo.mjs`) are optional and are not submission commands. They call only the endpoints of blueprint §8.1 and add nothing to the app. The gate does not run their tests; Dev CI runs `npm test` in `ui/` and in `simulator/`.

## Exploratory testing

Five testers probed the running app. They found seven issues, X-1 to X-7. Four were fixed (X-1 to X-4) and X-7 was fixed for the test profile only. The owner decided X-6, recorded in ADR-003.

One question is still open for the owner, X-5: the asset IDs `.` and `..` are valid under blueprint §8.2, but a client that normalises paths cannot reach them.

## Build log

`BUILD_LOG.md` is a local file that `.gitignore` keeps out of commits, so a clone has none. The log of milestones M0 to M7 ([bdd-workflow](agents/bdd-workflow.md)) is in the history: `git show 64888b8:BUILD_LOG.md`.
