# Inverter Monitoring

Register a solar inverter, ingest its power readings, show the latest reading and history, and replace its telemetry source, for two isolated tenants.

| Path | For | What |
| --- | --- | --- |
| [spec/](spec/AI%20-%20SSE%20Assessment.md) | everyone | The assessment brief. Wins any disagreement. |
| [architecture/architecture-blueprint.md](architecture/architecture-blueprint.md) | agents, engineers | Design source of truth: assumptions, HLD, database, flows, edge cases, API, deployment, contracts. |
| [architecture/adr/](architecture/adr) | agents, engineers | Eleven architecture decision records. |
| [AGENTS.md](AGENTS.md) | agents | Loaded every session: the rules that always apply, and an index of what to read for each task. |
| [docs/agents/](docs/agents) | agents | Read on demand from the AGENTS.md index: invariants, layout, quality gate, run modes, BDD workflow, hand-off report. |
| [acceptance/](acceptance/README.md) | agents, engineers | Requirements as BDD scenarios (Gherkin), ready to automate in the build phase. |
| [architecture/index.html](architecture/index.html) | humans | Diagram view of the blueprint. Open in a browser. Agents skip it. |
| [architecture/mermaid-theme.css](architecture/mermaid-theme.css) | humans | Diagram look in the VS Code Markdown preview. Agents skip it. |

**Status: built, milestone M7 of AGENTS.md (all milestones done). The quality gate is green in local mode; Compose mode is written but was not run, because Docker is not installed on the build machine.** Flows A to D are built: `POST /plants/{plantId}/inverters`, `GET /inverters/{assetId}`, `POST /telemetry/readings`, `GET /inverters/{assetId}/latest` (with freshness), `GET /inverters/{assetId}/history` and `POST /inverters/{assetId}/replace` (ordered row locks, `SOURCE_IN_USE`, `REPLACEMENT_CONFLICT`, rollback on failure; a retired source may be assigned again, ADR-003), with tenant isolation (404 across tenants) and the identity kind of every endpoint (401/403, fail closed). `npm run gate -- --local` was run again on 2026-12-08, after the amendment of ADR-003 that lets a retired source be assigned again, and passed all five stages. The build was clean. There were 808 unit tests and 100% coverage of the critical paths. The mutation score was 100%: 904 killed, 0 survived, and 9 runtime errors that are not counted. There were 286 integration tests, and 64 of 64 scenarios passed (every scenario except `@performance`). On the same code, the `@performance` probe passed with p95 of 1.9 ms for latest and 7.9 ms for history. Exploratory testing came before that amendment: five testers probed the running app, four of the defects they found were fixed and two questions are open for the owner (see "Exploratory testing" in the build log). Open items are listed in the "Result" section at the top of [BUILD_LOG.md](BUILD_LOG.md). To change the design, change the blueprint, not `index.html` or `mermaid-theme.css`.

## Commands

The blueprint fixes two sets of submission commands ([§9.2](architecture/architecture-blueprint.md#9-deployment-and-submission)). Run them from the repository root; each passes when its exit code is 0. Use the first set on a machine with Docker and the second on a machine without it.

**Compose mode.** Prerequisite: Docker with Compose v2. **Unverified: not run in this build.** Docker is not installed on the build machine, so none of commands 1 to 5 was run. `compose.yaml` and both Dockerfiles are written as blueprint §9 requires and were checked only without Docker: by parsing them (`scripts/compose.test.mjs`, part of the unit tests) and by running each image's install command (`npm ci --omit=dev --workspaces=false --ignore-scripts` for the app, `npm ci --workspace acceptance --ignore-scripts` for the runner) outside Docker.

| # | Purpose | Command |
| --- | --- | --- |
| 1 | Deploy from a clean checkout | `docker compose up --build --wait` |
| 2 | Replay the fixture and verify it through the running app | `docker compose run --rm acceptance fixture` |
| 3 | Verify all other requirements | `docker compose run --rm acceptance` |
| 4 | Latency probe (optional) | `docker compose run --rm acceptance performance` |
| 5 | Tear down | `docker compose down --volumes` |

**Local mode.** Prerequisite: Node.js 22 with npm. No Docker. **Verified: run in this build and passed, with two limits.** L1 (`npm ci`) ran in M7 and installed 504 packages. It ran in this working tree, not in a fresh clone. L2 to L6 were run again on the final code on 2026-12-08:
- L2 printed "Ready".
- L3, attached to L2, passed 2 of 2 fixture scenarios and 28 of 28 steps.
- L4, attached, passed 56 of 56 scenarios and 336 of 336 steps.
- L5, attached, passed 2 of 2 scenarios.
- L6 stopped both processes.

L6 was done with `npm run stop:local`, because the build ran without an interactive terminal. It does what `Ctrl+C` does, but `Ctrl+C` itself was not tried.

| # | Purpose | Command |
| --- | --- | --- |
| L1 | Install | `npm ci` |
| L2 | Deploy from a clean checkout | `npm run start:local` (stays in the foreground; use a second terminal for L3 to L5) |
| L3 | Replay the fixture and verify it through the running app | `npm run acceptance:local -- fixture` |
| L4 | Verify all other requirements | `npm run acceptance:local` |
| L5 | Latency probe (optional) | `npm run acceptance:local -- performance` |
| L6 | Tear down | `Ctrl+C` in the terminal of L2 (or `npm run stop:local` in another terminal) |

After L3 the app still holds the fixture's final state with the clock pinned at 10:24, so it can be inspected by hand, for example `curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history` (the four readings of the spec's last table). If no app is running, `npm run acceptance:local` starts embedded PostgreSQL and the app itself, runs the suite and stops both.

**Quality gate.** `npm run gate` runs build, unit tests, coverage of the critical paths, mutation testing and acceptance (integration tests, then every scenario except `@performance`), stopping at the first failure. Stage 5 uses Compose mode when `docker` is on the PATH and local mode otherwise; `npm run gate -- --local` forces local mode. In this build it ran in local mode only, and passed. Its Compose path (`npm run acceptance`) has never been run.

**Web UI (optional, not a submission command).** `npm run start:all` does what `npm run start:local` does and also starts a simple web page at `http://localhost:8081` (`UI_PORT`), described in [ui/README.md](ui/README.md). It stops like L6. The UI is a standalone tool beside the app, like the simulator: it adds nothing to the app, the gate does not run its tests, and `start:local` is unchanged. `node ui/serve.mjs` starts the UI alone against an app that is already running.

A set is marked verified only once its commands were run in the build and passed; Compose mode stays unverified on a build machine without Docker. Reports of each acceptance run go to `acceptance/reports/` (HTML and JSON). `npm run acceptance:local -- features/functional/01_register.feature` runs one feature file.

Three local identities exist: one operator per tenant (the spec's two test identities) and a telemetry gateway that posts the simulated readings (blueprint §8.1).

The app is built in TypeScript on Node.js (blueprint §9.4, ADR-011), following [AGENTS.md](AGENTS.md). The acceptance runner is a separate npm workspace in `acceptance/` (cucumber-js, plain JavaScript ES modules).
