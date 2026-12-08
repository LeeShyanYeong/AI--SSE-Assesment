# Inverter Monitoring

Register a solar inverter, ingest its power readings, show the latest reading and history, and replace its telemetry source, for two isolated tenants. It is built from the assessment brief in [spec/](spec/AI%20-%20SSE%20Assessment.md).

## Quick start

You need **git** and **Node.js 22.12 or later**, on the 22.x line or 24 and up. Run `node -v` to see your version, or get Node.js from <https://nodejs.org>. You need nothing else: no Docker, no database to install and no administrator rights. PostgreSQL comes as an npm package and runs inside this folder.

### 1. Install and start (about 5 minutes)

```sh
git clone https://github.com/LeeShyanYeong/AI--SSE-Assesment.git
cd AI--SSE-Assesment
npm ci
npm run start:all
```

`npm ci` takes 3 to 4 minutes and prints `added 504 packages`. `npm run start:all` starts PostgreSQL, the app and a web UI, then prints:

```text
Ready: the app answers GET http://localhost:8080/health with 200, and the UI is up.
  Web UI:     http://localhost:8081
  App:        http://localhost:8080 (APP_PROFILE=test)
  PostgreSQL: embedded, port 54329
Press Ctrl+C to stop all three (or run "npm run stop:local" in another terminal).
```

Leave it running, and open <http://localhost:8081>. Every start begins with empty data apart from two seeded plants: `P-A` for Tenant A and `P-B` for Tenant B.

### 2. Simulate data and check every requirement (under 1 minute)

Open a second terminal in the same folder and run:

```sh
npm run demo
```

The demo drives the [telemetry simulator](simulator/README.md) against the running app. It works in any shell. It checks each answer through the API, prints `PASS` or `FAIL` for each check, and stops at the first failure. Its IDs carry a tag that is new on every run, for example `A1-9g48` and `S1-9g48`. The table below leaves the tag out.

| Step | What happens | Spec |
| --- | --- | --- |
| 1–2 | Register inverters `A1` (source `S1`) and `A2` (source `S2`) as Tenant A. Neither has a reading yet. | Req. 1, 3 |
| 3–4 | The simulator sends `S1` and `S2` readings. `A1` shows the latest `S1` reading in kW and `A2` the latest `S2` reading, both fresh. History runs oldest to newest, with the source on every entry. | Req. 1, 2, 3 |
| 5 | Every reading is sent twice with the same event ID: one history entry each, and the second answer is `200 DUPLICATE`. | Req. 4 |
| 6 | Some readings arrive late, after a newer one: they go into history, and the latest stays the newest by measurement time. | Req. 4 |
| 7 | A 0 W reading is valid and shows as 0 kW. | Req. 3 |
| 8 | Tenant B is denied `A1`'s details, latest, history and replacement (`404`), and `A1` keeps `S1`. | Req. 5 |
| 9–11 | `A1`'s source `S1` is replaced by `S4`: no reading until `S4` reports; `S1` readings are now rejected (`422 OUTSIDE_ASSIGNMENT_WINDOW`); `S4` readings are accepted; history keeps both sources. | Req. 6, 7 |
| 12–13 | A source in use elsewhere is refused (`409 SOURCE_IN_USE`). A source no inverter has is rejected (`422 UNKNOWN_SOURCE`). | Req. 6, 1 |

It ends with `DEMO PASSED: all 41 checks in 13 steps passed.` and exit code 0. Each step prints the simulator command it ran and the app's answers, so you can repeat any step by hand. Step 10, shortened:

```text
[10/13] The old source S1-9g48 keeps sending after the replacement  (Req. 6)
  $ node simulator/simulate.mjs --source S1-9g48 --rounds 1 --profile flat
    S1-9g48 sim-mxea9oe2-1 at 2026-12-08T05:53:21.411Z: 48.112 kW  -> 422 OUTSIDE_ASSIGNMENT_WINDOW
       hint: the source was replaced before this measurement time. Send readings for the active source.
  PASS  rejected: 422 OUTSIDE_ASSIGNMENT_WINDOW (S1-9g48's window has ended)
  PASS  simulator exit code 1, as expected for a rejection
```

Because of the tag, you can run the demo again against the same app. To see its inverters in the web UI, choose Tenant A and use "Show an existing inverter". `npm run demo -- --stale` also waits 5 minutes without readings and checks that the status turns `STALE` (Req. 3).

### 3. Simulate your own data

To watch readings arrive live:

1. In the web UI (<http://localhost:8081>), keep Tenant A and register an inverter with asset ID `A1` and telemetry source `S1`.
2. In the second terminal, start the simulator for that source:

   ```sh
   node simulator/simulate.mjs --source S1 --interval 5
   ```

   It sends one reading every 5 seconds and prints one line per reading, for example `S1 sim-mj0k2a1b-1 at 2026-12-08T06:15:00.123Z: 48.211 kW  -> 201 ACCEPTED`. The page refreshes every 5 seconds, so `A1`'s card follows along. `Ctrl+C` stops the simulator and prints a summary.
3. Replace the inverter: in `A1`'s detail panel, replace the telemetry source with `S4`. The running simulator's `S1` readings now get `422 OUTSIDE_ASSIGNMENT_WINDOW`. Stop it and start it again with `--source S4`, and `A1` is fresh again. Its history keeps the readings of both sources.

More ways to shape the data:

```sh
node simulator/simulate.mjs --source S1 --source S2 --interval 2                # two inverters at once
node simulator/simulate.mjs --source S1 --rounds 5 --profile flat               # 5 readings near 50 kW, at any hour
node simulator/simulate.mjs --source S1 --duplicate-rate 0.2 --late-rate 0.2    # a flaky network: resends and late readings
node simulator/simulate.mjs --source S1 --rounds 1 --peak-kw 0                  # one 0 W reading
node simulator/simulate.mjs --source S1 --rounds 3 --dry-run                    # print readings, send nothing
```

The default `solar` profile follows daylight, from 06:00 to 18:00 local time, and sends 0 kW at night. Use `--profile flat` for non-zero values at any hour. Exit code 0 means every reading was accepted or was a duplicate. Exit code 1 means at least one was rejected. Every option is in [simulator/README.md](simulator/README.md).

### 4. Replay the spec's acceptance fixture (under 1 minute)

The simulator always measures readings at the current time. The spec's fixture needs exact times, such as an `S1` reading measured at 10:19 that arrives after the 10:21 replacement. The fixture replay controls the app's clock for that. With the app still running:

```sh
npm run acceptance:local -- fixture
```

It resets the app's data, replays both fixture tables of the spec through the running app, and checks every expected result. It ends with `2 scenarios (2 passed)` and `28 steps (28 passed)`. Afterwards, A1's history holds the four readings of the spec's last table:

```sh
curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history
```

In Windows PowerShell, type `curl.exe` instead of `curl`. The replay leaves the app's clock pinned at 10:24 on the fixture day. Stop the app (`Ctrl+C`) and run `npm run start:all` again before you simulate more data. Otherwise the simulator gets `422 FUTURE_MEASUREMENT`, and the demo's first step fails its clock check.

### 5. Run the quality gate (9 to 15 minutes)

Stop the app first (`Ctrl+C` in its terminal). The gate starts its own copy of the app and refuses to run beside one.

```sh
npm run gate
```

It runs five stages and stops at the first failure:

1. Build: lint, types, module boundaries and compile.
2. Unit tests.
3. Coverage of the critical paths.
4. Mutation testing, which takes 5 to 7 minutes.
5. Integration tests, then every acceptance scenario.

It ends with `GATE PASSED: all five stages are green. Stage 5 mode: local.` and exit code 0. On a machine that has Docker, stage 5 uses Compose mode and the line ends with `Stage 5 mode: compose.`; `npm run gate -- --local` keeps it in local mode.

### When something goes wrong

| You see | Do this |
| --- | --- |
| `Port 8080 (PORT) is already in use` (or 54329, 8081) | Something else uses 8080, 54329 or 8081. Pick other ports: `PORT=18080 LOCAL_DB_PORT=55329 UI_PORT=18081 npm run start:all` in bash, or `$env:PORT='18080'; $env:LOCAL_DB_PORT='55329'; $env:UI_PORT='18081'; npm run start:all` in PowerShell. Then add `-- --base-url http://localhost:18080` to `npm run demo`, and `--base-url http://localhost:18080` to the simulator. |
| `No app answers at http://localhost:8080` from the demo | Start the app with `npm run start:all` in another terminal. |
| `422 FUTURE_MEASUREMENT`, or the demo fails "the app's clock is this machine's time" | A fixture or acceptance run pinned the app's clock. Restart `npm run start:all`. |
| `An app already answers at http://localhost:8080` from the gate | Stop the running app (`Ctrl+C`, or `npm run stop:local`), then run the gate again. |
| `npm warn EBADENGINE`, or odd failures with Node.js 20 or 23 | Use Node.js 22.12+ on the 22.x line, or 24+. |
| An npm warning that `@embedded-postgres/windows-x64` has an install script not covered by `allowScripts` | Ignore it on Windows. The script only restores symbolic links, and the Windows package has none. |

### Check by hand with curl (optional)

`npm run demo` does all of this for you. To make the calls yourself, use bash (Git Bash on Windows). In PowerShell, the JSON quoting of the `POST` lines breaks, so do the same steps in the web UI instead. Expected results are in the comments.

```sh
B=http://localhost:8080
A="Authorization: Bearer tenant-a-token"     # Tenant A operator
TB="Authorization: Bearer tenant-b-token"    # Tenant B operator
J="Content-Type: application/json"

# Req. 1: register A1 with S1 and A2 with S2.                    -> 201, with assignedFrom
curl -X POST -H "$A" -H "$J" -d '{"assetId":"A1","telemetrySourceId":"S1"}' $B/plants/P-A/inverters
curl -X POST -H "$A" -H "$J" -d '{"assetId":"A2","telemetrySourceId":"S2"}' $B/plants/P-A/inverters

# Req. 3: no reading yet.                                         -> "status":"NO_READING", powerKw null
curl -H "$A" $B/inverters/A1/latest

# Req. 1, 2: send readings, then read them.                       -> 6 x 201 ACCEPTED
node simulator/simulate.mjs --source S1 --source S2 --rounds 3 --interval 2 --profile flat
curl -H "$A" $B/inverters/A1/latest      # FRESH, the last S1 value in kW, with its measuredAt
curl -H "$A" $B/inverters/A1/history     # three S1 readings, oldest first, each with its source

# Req. 4: duplicates and late readings.
node simulator/simulate.mjs --source S1 --rounds 3 --interval 1 --profile flat --duplicate-rate 1
#   each reading: 201 ACCEPTED, then 200 DUPLICATE; history grows by 3, not 6
node simulator/simulate.mjs --source S2 --rounds 4 --interval 1 --profile flat --late-rate 0.5 --seed 7
#   [late] readings are accepted; A2's latest stays the newest by measuredAt

# Req. 5: Tenant B is denied.                                     -> 404 NOT_FOUND each time
curl -H "$TB" $B/inverters/A1
curl -H "$TB" $B/inverters/A1/latest
curl -H "$TB" $B/inverters/A1/history
curl -X POST -H "$TB" -H "$J" -d '{"newTelemetrySourceId":"S4"}' $B/inverters/A1/replace

# Req. 6, 7: replace S1 with S4.                                  -> 200, previous S1, now S4, replacedAt
curl -X POST -H "$A" -H "$J" -d '{"newTelemetrySourceId":"S4"}' $B/inverters/A1/replace
curl -H "$A" $B/inverters/A1/latest      # NO_READING, source S4
node simulator/simulate.mjs --source S1 --rounds 1 --profile flat
#   422 OUTSIDE_ASSIGNMENT_WINDOW, exit code 1: the expected result
node simulator/simulate.mjs --source S4 --rounds 2 --interval 1 --profile flat
#   201 ACCEPTED; A1 is FRESH from S4; its history holds S1 and S4 readings
curl -H "$A" $B/inverters/A1             # S1's window ends where S4's begins

# Refusals.
curl -X POST -H "$A" -H "$J" -d '{"newTelemetrySourceId":"S2"}' $B/inverters/A1/replace
#   409 SOURCE_IN_USE: A2 uses S2
node simulator/simulate.mjs --source S9 --rounds 1
#   422 UNKNOWN_SOURCE, exit code 1

# Req. 3: send nothing for more than 5 minutes.                   -> "status":"STALE", same value and time
curl -H "$A" $B/inverters/A1/latest
```

## Status

**Built: milestones M0 to M7 of [docs/agents/bdd-workflow.md](docs/agents/bdd-workflow.md) are done. The quality gate is green in local mode, on the build machine (Windows) and in Dev CI (Linux). Compose mode commands 1, 2, 3 and 5 passed in Dev CI on GitHub. Compose mode is not verified on the build machine.** Last gate run on the build machine, on 2026-12-08:

- 865 unit tests.
- 100% coverage of the critical paths.
- Mutation score 100%: 904 killed, 0 survived, and 9 runtime errors that are not counted.
- 286 integration tests.
- 64 of 64 acceptance scenarios: every scenario except `@performance`.

The `@performance` probe passed on 2026-12-08 with p95 of 6.6 ms for ingestion, 2.3 ms for latest and 6.6 ms for history.

- **Quick start.** Steps 1 to 5 above were run on 2026-12-08 from a fresh `git clone` on Windows 11 with Node.js 24.23 and npm 11.21, and each gave the result it states. Steps 1 to 4 were not run on macOS, on Linux or with Node.js 22. Step 5, the gate, also passed on Linux with Node.js 22, in Dev CI (as `npm run gate -- --local`).
- **What is built.** `POST /plants/{plantId}/inverters`, `GET /inverters/{assetId}`, `POST /telemetry/readings`, `GET /inverters/{assetId}/latest` (with freshness), `GET /inverters/{assetId}/history` and `POST /inverters/{assetId}/replace`. Replacement takes ordered row locks, can refuse with `SOURCE_IN_USE` or `REPLACEMENT_CONFLICT`, and rolls back on failure. A retired source may be assigned again (ADR-003). Tenants are isolated (`404` across tenants), and every endpoint checks the kind of identity that calls it (`401`/`403`, fail closed).
- **Exploratory testing.** Five testers probed the running app. They found seven issues, X-1 to X-7. Four were fixed (X-1 to X-4) and X-7 was fixed for the test profile only. The owner decided X-6, recorded in ADR-003. One question is still open for the owner, X-5: the asset IDs `.` and `..` are valid under blueprint §8.2, but a client that normalises paths cannot reach them.
- **Build log.** `BUILD_LOG.md` is a local file that `.gitignore` keeps out of commits, so a clone has none. The log of milestones M0 to M7 is in the history: `git show 64888b8:BUILD_LOG.md`.

## Repository map

| Path | For | What |
| --- | --- | --- |
| [spec/](spec/AI%20-%20SSE%20Assessment.md) | everyone | The assessment brief. Wins any disagreement. |
| [architecture/architecture-blueprint.md](architecture/architecture-blueprint.md) | engineers, agents | Design source of truth: assumptions, HLD, database, flows, edge cases, API, deployment, contracts. |
| [architecture/index.html](architecture/index.html) | humans | Diagram view of the blueprint. Open it in a browser. |
| [architecture/adr/](architecture/adr) | engineers, agents | Eleven architecture decision records. |
| [acceptance/](acceptance/README.md) | engineers, agents | Requirements as BDD scenarios (Gherkin), run by `npm run gate` and `npm run acceptance:local`. |
| [simulator/](simulator/README.md) | everyone | The telemetry simulator. |
| [ui/](ui/README.md) | everyone | The web UI of `npm run start:all`. |
| [AGENTS.md](AGENTS.md), [docs/agents/](docs/agents) | coding agents | The rules that always apply, and what to read for each task. |
| [architecture/mermaid-theme.css](architecture/mermaid-theme.css) | humans | Diagram look in the VS Code Markdown preview. |
| [.github/workflows/dev-ci.yml](.github/workflows/dev-ci.yml) | engineers | Dev CI: the quality gate, the Compose-mode commands and the tools' tests, on every push to `main` and every pull request. |

To change the design, change the blueprint, not `index.html` or `mermaid-theme.css`.

## Commands

To try the app, follow the [Quick start](#quick-start). This section records the two sets of submission commands that the blueprint fixes ([§9.2](architecture/architecture-blueprint.md#9-deployment-and-submission)). Run them from the repository root; each passes when its exit code is 0. Use the first set on a machine with Docker and the second on a machine without it.

**Compose mode.** Prerequisite: Docker with Compose v2. **Verified in Dev CI, on Linux: commands 1, 2, 3 and 5 were run as written and passed. Command 4 is unverified. Not verified on the build machine.**

- **In Dev CI.** The `compose` job (see Dev CI below) ran commands 1, 2, 3 and 5 on GitHub's `ubuntu-latest` runner on 2026-12-08, on commit `ae6623b`: [run 3](https://github.com/LeeShyanYeong/AI--SSE-Assesment/actions/runs/48017863978). Every step passed, and the job took 50 seconds. This was read from GitHub's result for each step, not from the logs, so no scenario counts are quoted for that run. The job does not run command 4.
- **On the build machine, in Windows.** Docker is not installed (checked again on 2026-12-08), and installing it needs administrator rights. No Compose command was run there.
- **On the build machine, in WSL Ubuntu.** Docker 29.1.3 with Compose 2.40.3 is installed there, as of 2026-12-08. On that day at 16:52 (UTC+8) the stack was up from a second checkout at commit `4aeb7cb`: `db` and `app` were healthy, and `GET http://localhost:8080/health` answered 200. A report in that checkout's `acceptance/reports/`, written at 16:36, shows 64 of 64 scenarios passed. The commands behind that state and their exit codes are not recorded here, so Compose mode does not count as verified on the build machine.

Before Docker was available anywhere, `compose.yaml` and both Dockerfiles were written as blueprint §9 requires and checked without Docker, in three ways:

- **Parsed** by `scripts/compose.test.mjs`, part of the unit tests. It checks the three services, images, health checks, environment, the one published port, the `verify` profile, the reports bind mount and `.dockerignore`.
- **Read against the code** on 2026-12-08:
  - The app listens on `HOST`, which defaults to `0.0.0.0`.
  - The migrations path resolves to `/app/db/migrations` in the image.
  - `dist/` imports only the four production dependencies (`fastify`, `pg`, `pino`, `node-pg-migrate`).
  - The runner loads only `support/*.mjs` and `steps/*.mjs`, which import nothing outside `acceptance/` except `@cucumber/cucumber`.
- **Rehearsed outside Docker** on 2026-12-08. Each image's file tree was built in an empty folder with the `COPY` and `RUN` lines of its Dockerfile:
  - App build stage: `npm ci --workspaces=false --ignore-scripts` added 429 packages, and `npm run compile` passed.
  - App runtime stage: `npm ci --omit=dev --workspaces=false --ignore-scripts` added 99 packages.
  - Runner: `npm ci --workspace acceptance --ignore-scripts` added 89 packages.

  The app was then started as `node dist/main.js` with the environment of `compose.yaml`, against a fresh PostgreSQL 16 (embedded, in place of `postgres:16`). It answered `GET /health` with 200. The runner's entrypoint `node run.mjs`, run with `APP_BASE_URL` pointed at that app, gave these results:
  - `fixture` (command 2): 2 of 2 scenarios and 28 of 28 steps passed. Afterwards A1's history held the spec's final readings.
  - No argument (command 3): 64 of 64 scenarios and 411 of 411 steps passed.
  - `performance` (command 4): 2 of 2 scenarios passed, with p95 from 1.6 ms to 4.9 ms.

  Each command exited with code 0.

The rehearsal ran on Windows with Node.js 24.23, not in the `node:22-bookworm-slim` Linux images. It did not exercise `docker build` itself, Docker's own health checks and `--wait`, the container network (`db:5432`, `app:8080`), the `USER node` permissions, the reports bind mount, or `down --volumes`. The Dev CI run exercised all of these on Linux. Docker Desktop on Windows or macOS is still untried.

| # | Purpose | Command |
| --- | --- | --- |
| 1 | Deploy from a clean checkout | `docker compose up --build --wait` |
| 2 | Replay the fixture and verify it through the running app | `docker compose run --rm acceptance fixture` |
| 3 | Verify all other requirements | `docker compose run --rm acceptance` |
| 4 | Latency probe (optional) | `docker compose run --rm acceptance performance` |
| 5 | Tear down | `docker compose down --volumes` |

**Local mode.** Prerequisite: Node.js 22.12+ or 24+ with npm. No Docker. **Verified: run in this build and passed, with the limits below.** L1 to L6 were run again on 2026-12-08, in a new git worktree of the commit, with no `node_modules` and no build output (L1 also ran in a fresh `git clone` and installed 504 packages, see [Quick start](#quick-start)):
- L1 exited 0.
- L2 printed "Ready".
- L3, attached to L2, passed 2 of 2 fixture scenarios and 28 of 28 steps.
- L4, attached, passed 64 of 64 scenarios and 411 of 411 steps.
- L5, attached, passed 2 of 2 scenarios and 15 of 15 steps.
- L6 stopped both processes.

The limits:
- A new worktree is close to a fresh clone, but it is not one.
- The run was on Windows with Node.js 24.23, which `package.json` allows beside Node.js 22. Dev CI runs Node.js 22, on Linux only.
- Another copy of the app held ports 8080 and 54329, so L2 to L5 ran with `PORT=28431` and `LOCAL_DB_PORT=54417` set (blueprint §9.3), not on the default ports.
- L6 was done with `npm run stop:local`, because the build ran without an interactive terminal. It does what `Ctrl+C` does, but `Ctrl+C` itself was not tried.

L1 to L6 were then repeated on 2026-12-08 in a fresh `git clone` of commit `ae6623b`, and gave the same counts. That lifts the first limit. The other three hold for that run too: Windows with Node.js 24.23, `PORT=18080` and `LOCAL_DB_PORT=55329` because another app held port 8080, and `npm run stop:local` for L6.

| # | Purpose | Command |
| --- | --- | --- |
| L1 | Install | `npm ci` |
| L2 | Deploy from a clean checkout | `npm run start:local` (stays in the foreground; use a second terminal for L3 to L5) |
| L3 | Replay the fixture and verify it through the running app | `npm run acceptance:local -- fixture` |
| L4 | Verify all other requirements | `npm run acceptance:local` |
| L5 | Latency probe (optional) | `npm run acceptance:local -- performance` |
| L6 | Tear down | `Ctrl+C` in the terminal of L2 (or `npm run stop:local` in another terminal) |

After L3 the app still holds the fixture's final state with the clock pinned at 10:24, so it can be inspected by hand, for example `curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history` (the four readings of the spec's last table). If no app is running, `npm run acceptance:local` starts embedded PostgreSQL and the app itself, runs the suite and stops both.

**Quality gate.** `npm run gate` runs build, unit tests, coverage of the critical paths, mutation testing and acceptance (integration tests, then every scenario except `@performance`), stopping at the first failure. Stage 5 uses Compose mode when `docker` is on the PATH and local mode otherwise; `npm run gate -- --local` forces local mode. On the build machine it ran in local mode only, and passed, last on 2026-12-08 on the correction of this README's verification marks, in 9 minutes. On 2026-12-08 it also passed as plain `npm run gate` in a fresh `git clone`, and as `npm run gate -- --local` in Dev CI, on Linux with Node.js 22. Its Compose path (`npm run acceptance`) is not verified: Dev CI forces local mode, and Windows on the build machine has no Docker.

**Dev CI.** [.github/workflows/dev-ci.yml](.github/workflows/dev-ci.yml) runs on every push to `main`, on every pull request, and by hand from the Actions tab. **Verified: run on GitHub on 2026-12-08, and all three jobs passed.** It has three jobs:

| Job | Runs | On |
| --- | --- | --- |
| `gate` | `npm ci`, then `npm run gate -- --local`: all five stages | Linux |
| `compose` | Compose-mode commands 1, 2, 3 and 5 above, as written | Linux |
| `tools` | `npm test` in `ui/` and in `simulator/` | Linux |

The status rests on [run 3](https://github.com/LeeShyanYeong/AI--SSE-Assesment/actions/runs/48017863978), a push of commit `ae6623b` on 2026-12-08 at 08:15 UTC: `gate` passed in 3 minutes 37 seconds, `compose` in 50 seconds and `tools` in 7 seconds. It is the first recorded run of Compose mode and of the gate on Linux. GitHub lists no run 1 or 2, so their results are not recorded here. The workflow is also checked by parsing it (`scripts/ci.test.mjs`, part of the unit tests), which fails when its commands differ from the tables above or from `package.json`. Each job keeps its reports as a build artifact for 14 days.

**Web UI (optional, not a submission command).** `npm run start:all` does what `npm run start:local` does and also starts a simple web page at `http://localhost:8081` (`UI_PORT`), described in [ui/README.md](ui/README.md). It stops like L6. The UI is a standalone tool beside the app, like the simulator: it adds nothing to the app, the gate does not run its tests (Dev CI does, with `npm test` in `ui/` and in `simulator/`), and `start:local` is unchanged. `node ui/serve.mjs` starts the UI alone against an app that is already running.

**Demo (optional, not a submission command).** `npm run demo` (`scripts/demo.mjs`) checks a running app with the [telemetry simulator](simulator/README.md), step by step, as the [Quick start](#quick-start) describes. It only calls the endpoints of blueprint §8.1 and runs `simulator/simulate.mjs`. It adds nothing to the app, and the gate does not run it.

A set is marked verified only once its commands were run and passed, and each mark says where: on the build machine or in Dev CI. Reports of each acceptance run go to `acceptance/reports/` (HTML and JSON). `npm run acceptance:local -- features/functional/01_register.feature` runs one feature file.

Three local identities exist: one operator per tenant (the spec's two test identities) and a telemetry gateway that posts the simulated readings (blueprint §8.1).

The app is built in TypeScript on Node.js (blueprint §9.4, ADR-011), following [AGENTS.md](AGENTS.md). The acceptance runner is a separate npm workspace in `acceptance/` (cucumber-js, plain JavaScript ES modules).
