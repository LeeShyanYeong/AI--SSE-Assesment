# Inverter Monitoring

A local app for a solar operations engineer. It registers an inverter, takes in its power readings, shows the latest reading and the history, and replaces the inverter when needed. Two customers share the app, and neither can see the other's data.

It is built from the assessment brief in [spec/](spec/AI%20-%20SSE%20Assessment.md).

**This is a BDD and architecture focused project.** The requirements are BDD scenarios, and they are the definition of done. The design is an architecture blueprint, and the code follows it. Refer to:

| For | Open |
| --- | --- |
| The requirements as BDD scenarios | The [acceptance/features/](acceptance/features) folder. [acceptance/README.md](acceptance/README.md) explains the wording they use. |
| The architecture | [architecture/architecture-blueprint.md](architecture/architecture-blueprint.md) |
| The reason behind each design decision | The [architecture/adr/](architecture/adr) folder |

## For the assessor: deploy, replay, verify

You need **git** and **Node.js** (22.12 or later on the 22 line, or 24 and up; `node -v` shows yours). You need nothing else: no Docker, no database to install and no administrator rights.

**1. Deploy** (about 5 minutes, mostly the install):

```sh
npm ci
npm run start:all
```

Wait for the line that starts with `Ready:` and leave this terminal open. The app is at <http://localhost:8080> and a web page for it at <http://localhost:8081>.

**2. Replay the spec's fixture and verify it** (under 1 minute). In a second terminal, in the same folder:

```sh
npm run acceptance:local -- fixture
```

This sends both fixture tables of the spec to the running app, row by row, at the spec's times. It prints every table with a `✔` beside each step that gave the expected result, and ends with:

```text
2 scenarios (2 passed)
28 steps (28 passed)
```

**3. See what was verified.** The replay checks every expected result of the spec:

| Spec check | Result |
| --- | --- |
| A1 at 10:10 | Fresh, 40 kW at 10:08. History has two entries: 38 kW at 10:05, then 40 kW at 10:08. |
| A2 at 10:10 | Fresh, 0 kW at 10:09. |
| A3 at 10:10 | No reading yet. |
| A1 at 10:13 | Fresh, 40 kW at 10:08. |
| A1 at 10:20 | Stale, 40 kW at 10:08. |
| A3 at 10:20 | Stale, 20 kW at 10:08. |
| A1 as Tenant B | Details, latest and history are denied. |
| Replace A1's source with S4 as Tenant B, at 10:21 | Denied. A1 keeps S1. |
| The same as Tenant A, at 10:21 | A1 keeps its ID and its two history entries. Its source is S4, with no reading yet. |
| S1 `e5`, measured 10:19 | Accepted into history. Still no reading yet for S4. |
| S1 `e6`, measured 10:21 | Rejected: S1 ended at 10:21. |
| S4 `e7`, measured 10:20 | Rejected: S4 started at 10:21. |
| S4 `e1`, measured 10:21 | Accepted. Fresh, 41 kW at 10:21 from S4. |
| A1's history at 10:24 | Four readings in order: 38 kW (S1), 40 kW (S1), 36 kW (S1), 41 kW (S4). |

Three ways to look closer:

- **The script.** [assessment_fixture.feature](acceptance/features/fixture/assessment_fixture.feature) is the fixture in plain words, in the same tables as the spec.
- **The report.** Open `acceptance/reports/cucumber-report.html` in a browser.
- **The app.** It still holds the fixture's final state. Ask it yourself (in Windows PowerShell, type `curl.exe`):

  ```sh
  curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history
  curl -H "Authorization: Bearer tenant-b-token" http://localhost:8080/inverters/A1/history
  ```

  The first answer holds the four readings. The second is `404 NOT_FOUND`.

On a machine with Docker, the [Compose commands](#commands) do the same three steps in containers.

## How it works

### The words

| Word | Meaning |
| --- | --- |
| Tenant | One customer's workspace. There are two: Tenant A and Tenant B. |
| Plant | A solar site of one tenant. Two exist from the start: `P-A` for Tenant A and `P-B` for Tenant B. |
| Inverter | The equipment record, named by an asset ID such as `A1`. The asset ID never changes. |
| Telemetry source | The device ID that readings carry, such as `S1`. An inverter has one active source at a time. Replacing the inverter gives it a new source. |
| Reading | One power measurement: a source, an event ID, a measurement time and a power in watts. |

### The rules

1. **Matching.** A reading finds its inverter by its telemetry source ID.
2. **Validity.** A source belongs to an inverter for a period: from the moment it is assigned until the moment it is replaced. A reading is accepted only when its measurement time is inside that period. The start is inside the period and the end is not.
3. **Duplicates.** The same event ID from the same source is stored once.
4. **Latest.** The latest reading is the one with the newest measurement time from the active source. The order of arrival does not matter.
5. **Freshness.** The status is worked out when you ask: `FRESH` up to five minutes after the measurement time, `STALE` after that, and `NO_READING` when the active source has sent nothing.
6. **History.** Every accepted reading of the inverter, from all its sources, oldest first, each with its source.
7. **Access.** A tenant sees and changes only its own inverters.

### The API

| Call | What it does |
| --- | --- |
| `POST /plants/{plantId}/inverters` | Registers an inverter with an asset ID and a telemetry source ID. |
| `GET /inverters/{assetId}` | Shows the inverter, its sources and the period of each. |
| `GET /inverters/{assetId}/latest` | Shows the latest reading in kW, its measurement time and the status. |
| `GET /inverters/{assetId}/history` | Shows the history. |
| `POST /inverters/{assetId}/replace` | Switches the inverter to a new telemetry source. |
| `POST /telemetry/readings` | Takes in one reading, in watts. |

Every call carries a token that says who is calling:

| Who | Token | May |
| --- | --- | --- |
| Tenant A operator | `tenant-a-token` | Use every call except the last, on Tenant A's inverters. |
| Tenant B operator | `tenant-b-token` | The same, on Tenant B's inverters. |
| Telemetry gateway | `telemetry-gateway-token` | Send readings. It stands for the telemetry system. |

The two operators are the spec's two test identities. Full requests, answers and error codes are in the [blueprint](architecture/architecture-blueprint.md#8-api-contracts), section 8.

### The clock

The app normally uses the machine's time. For tests that must give the same result every time, the clock can be set to an exact moment, and it stays there until it is set again. The fixture replay sets it for each row. "[Try your own timed case](#try-your-own-timed-case)" shows how to set it yourself.

## Decisions the spec leaves open

| Question | Decision | Recorded in |
| --- | --- | --- |
| What does Tenant B get for Tenant A's inverter? | `404 NOT_FOUND`, the same answer as for an inverter that does not exist. Tenant B cannot learn that it exists. | [ADR-008](architecture/adr/ADR-008-tenant-scoped-access.md) |
| Is a reading exactly five minutes old fresh? | Yes. It is stale from the next instant. | [ADR-006](architecture/adr/ADR-006-freshness-at-query-time.md) |
| What is an "unused" source? | One that is not active on any inverter of any tenant. A source that was replaced earlier may be used again. | [ADR-003](architecture/adr/ADR-003-temporal-source-assignment.md) |
| When does a replacement take effect? | At the app's time when the request arrives. It cannot be back-dated. | Blueprint, assumption A-13 |
| What about a reading measured before the inverter was registered? | Rejected. This is why the fixture registers before 10:05. | Blueprint, assumption A-12 |
| What about a reading measured in the future? | Rejected when it is more than 30 seconds ahead of the app's time. | Blueprint, assumption A-10 |
| What is the answer to a duplicate? | `200 DUPLICATE`, not an error. Nothing is stored twice. | [ADR-004](architecture/adr/ADR-004-idempotency-by-constraint.md) |

All assumptions are in the [blueprint](architecture/architecture-blueprint.md#2-assumptions), section 2.

## Try it yourself

The fixture replay leaves the clock set to 10:24 on the fixture day. **Restart the app first**: press `Ctrl+C` in its terminal and run `npm run start:all` again. Every start begins with empty data and the two plants.

### Send live readings with the simulator

The simulator plays the telemetry system. It sends readings for a telemetry source to the running app and prints the app's answer to each one. Every reading is measured at the current time. The simulator does not register inverters, so register one first.

**1. Register an inverter.** Open <http://localhost:8081>, keep Tenant A, and register an inverter with asset ID `A1` and telemetry source `S1`.

**2. Send readings.** In the second terminal:

```sh
node simulator/simulate.mjs --source S1 --interval 5 --profile flat
```

It sends one reading every 5 seconds and prints one line for each:

```text
S1 sim-mxem3mm1-1 at 2026-12-08T11:24:34.532Z: 50.894 kW  -> 201 ACCEPTED
```

| Part of the line | Meaning |
| --- | --- |
| `S1` | The telemetry source. |
| `sim-mxem3mm1-1` | The event ID of this reading. |
| `2026-12-08T11:24:34.532Z` | The measurement time, in UTC. |
| `50.894 kW` | The power. The simulator sends it to the app in watts. |
| `201 ACCEPTED` | The app's answer. |

**3. Watch the page.** It refreshes every 5 seconds. `A1`'s card shows the latest power as fresh, and its detail panel shows the history grow.

**4. Stop.** Press `Ctrl+C`. The simulator prints a summary, such as `Done: 3 sent, 3 accepted, 0 duplicate, 0 rejected, 0 failed.`

#### The options you need

| Option | Meaning |
| --- | --- |
| `--source S1` | The source to send readings for. Required. Repeat it to send for several sources. |
| `--interval 5` | Seconds between readings. The default is 10. |
| `--rounds 3` | Stop after three readings for each source. Without it, the simulator runs until `Ctrl+C`. |
| `--profile flat` | Send about 50 kW at any hour. Without it, the simulator follows daylight and sends 0 kW from 18:00 to 06:00. |
| `--dry-run` | Print the readings and send nothing. |

Every option is in [simulator/README.md](simulator/README.md). The page is described in [ui/README.md](ui/README.md).

#### See each requirement

```sh
# Duplicates (Req. 4). Every reading is sent twice. The second answer is 200 DUPLICATE,
# and the history keeps one entry for each.
node simulator/simulate.mjs --source S1 --rounds 3 --interval 1 --profile flat --duplicate-rate 1

# Late readings (Req. 4). The lines marked [late] arrive after a newer reading. They are
# accepted into the history, and the latest stays the newest by measurement time.
node simulator/simulate.mjs --source S1 --rounds 4 --interval 1 --profile flat --late-rate 0.5 --seed 7

# Zero watts (Req. 3). The reading is accepted and shows as 0 kW.
node simulator/simulate.mjs --source S1 --rounds 1 --profile flat --peak-kw 0
```

**Stale (Req. 3).** Stop the simulator and wait five minutes. The card turns stale and keeps the last value and time.

**Replacement (Req. 6, 7).**

1. In `A1`'s detail panel, replace the telemetry source with `S4`. The card shows no reading yet.
2. Send a reading from the old source:

   ```sh
   node simulator/simulate.mjs --source S1 --rounds 1 --profile flat
   ```

   The answer is `422 OUTSIDE_ASSIGNMENT_WINDOW`, because `S1` no longer belongs to `A1`. This is the expected result.
3. Send readings from the new source:

   ```sh
   node simulator/simulate.mjs --source S4 --interval 5 --profile flat
   ```

   `A1` is fresh again, and its history holds the readings of both sources.

#### The answers

| Answer | Meaning | What to do |
| --- | --- | --- |
| `201 ACCEPTED` | The reading is stored. | |
| `200 DUPLICATE` | The app already has this reading. Nothing changes. | |
| `422 UNKNOWN_SOURCE` | No inverter has this source. | Register an inverter with it. |
| `422 OUTSIDE_ASSIGNMENT_WINDOW` | The source was replaced. | Send for the new source. |
| `422 FUTURE_MEASUREMENT` | The app's clock is still set to the fixture day. | Restart the app. |

The simulator ends with exit code 0 when every reading was accepted or was a duplicate, and with 1 when any reading was rejected.

### Try your own timed case

Set the clock, send a reading with a measurement time you choose, and read the result. This example shows the five-minute limit. Use bash, which on Windows is Git Bash.

```sh
B=http://localhost:8080
J="Content-Type: application/json"
A="Authorization: Bearer tenant-a-token"
G="Authorization: Bearer telemetry-gateway-token"

curl -X PUT  -H "$J" -d '{"now":"2026-01-15T10:00:00Z"}' $B/_test/clock          # the time is now 10:00
curl -X POST -H "$A" -H "$J" -d '{"assetId":"X1","telemetrySourceId":"SX"}' $B/plants/P-A/inverters
curl -X POST -H "$G" -H "$J" -d '{"telemetrySourceId":"SX","eventId":"m1","measuredAt":"2026-01-15T10:00:00Z","powerWatts":12500}' $B/telemetry/readings

curl -X PUT  -H "$J" -d '{"now":"2026-01-15T10:05:00Z"}' $B/_test/clock          # exactly five minutes later
curl -H "$A" $B/inverters/X1/latest                                              # FRESH, 12.5 kW

curl -X PUT  -H "$J" -d '{"now":"2026-01-15T10:05:01Z"}' $B/_test/clock          # one second more
curl -H "$A" $B/inverters/X1/latest                                              # STALE, 12.5 kW
```

Restart the app to return to the machine's time. A longer walkthrough of every requirement is in [docs/manual-check.md](docs/manual-check.md).

## Which check proves what

| Command | What it proves | Time |
| --- | --- | --- |
| `npm run acceptance:local -- fixture` | The spec's fixture, row for row. | Under 1 minute |
| `npm run acceptance:local` | All 64 scenarios: the fixture, plus the edge cases of every requirement. | Under 1 minute |
| `npm run gate` | [The quality gate](#the-quality-gate): every automated check of the project, in five stages. | 4 to 15 minutes |

The two `acceptance:local` commands erase the app's data and set its clock. Restart the app before you simulate data again. The gate starts its own copy of the app, so stop yours first.

## Commands

There are two sets of submission commands. Both run the same app and the same checks. Run them from the repository root. Each passes when its exit code is 0. What was run, where and when is in [docs/verification.md](docs/verification.md).

**Local mode**, for a machine with Node.js and no Docker. **Verified on the build machine (Windows): L1 to L6 were run and passed.**

| # | Purpose | Command |
| --- | --- | --- |
| L1 | Install | `npm ci` |
| L2 | Deploy from a clean checkout | `npm run start:local` (stays in the foreground; use a second terminal for L3 to L5) |
| L3 | Replay the fixture and verify it through the running app | `npm run acceptance:local -- fixture` |
| L4 | Verify all other requirements | `npm run acceptance:local` |
| L5 | Latency probe (optional) | `npm run acceptance:local -- performance` |
| L6 | Tear down | `Ctrl+C` in the terminal of L2 (or `npm run stop:local` in another terminal) |

`npm run start:all`, used above, is L2 plus the web page.

**Compose mode**, for a machine with Docker and Compose v2. **Verified in Dev CI on Linux: commands 1, 2, 3 and 5 run on every push and passed, most recently on commit `adabc38` with 2 of 2 fixture scenarios and 64 of 64 scenarios.** Command 4, the optional latency probe, is not part of that run. The build machine ran local mode, because Windows there has no Docker.

| # | Purpose | Command |
| --- | --- | --- |
| 1 | Deploy from a clean checkout | `docker compose up --build --wait` |
| 2 | Replay the fixture and verify it through the running app | `docker compose run --rm acceptance fixture` |
| 3 | Verify all other requirements | `docker compose run --rm acceptance` |
| 4 | Latency probe (optional) | `docker compose run --rm acceptance performance` |
| 5 | Tear down | `docker compose down --volumes` |

Dev CI is the automated check that GitHub runs on every push: the quality gate, the Compose commands and the tools' tests.

## The quality gate

The quality gate is one command that runs every automated check of the project. A change to the app counts as done only when the gate passes.

```sh
npm run gate
```

Stop the app first, because the gate starts its own copy. It takes 4 to 15 minutes, depending on the machine. It runs five stages in order, stops at the first one that fails, and ends with `GATE PASSED: all five stages are green.`

| # | Stage | The question it answers | It passes when |
| --- | --- | --- | --- |
| 1 | Build | Is the code well-formed? | There are no style or type errors, no part of the app reaches into another part, and the app compiles. |
| 2 | Unit tests | Does each small piece of logic give the right answer? | Every test passes. These tests use no database, no network and no real time, so they run in seconds. |
| 3 | Coverage | Do the tests run all of the critical code? | The tests run 100% of the lines and branches of the critical code. |
| 4 | Mutation testing | Would the tests notice a bug? | A tool plants small bugs in the critical code, one at a time, and runs the tests again. At least 85% of the planted bugs must make a test fail. |
| 5 | Acceptance | Does the running app do what the spec says? | The integration tests pass against a real database, the app starts, and every scenario passes through its API. |

Some terms:

- **Critical code** is the code that holds the rules: source periods, duplicates, freshness, time and the clock, tokens, input checks and error answers.
- **A planted bug** is a small change, such as `<=` turned into `<`. Stage 4 shows whether the tests check the exact limits, such as five minutes and not a second more.
- **Integration tests** cover what a scenario cannot show, such as two requests arriving at the same moment.
- **Stage 5 mode.** Stage 5 runs in containers when the machine has Docker, and as plain Node.js processes when it does not. `npm run gate -- --local` always uses the second way.

The gate is never made easier to pass: no skipped tests and no lowered limits. The rules are in [AGENTS.md](AGENTS.md), and the detail of each stage is in [docs/agents/gate.md](docs/agents/gate.md). The latest results are below.

## Status

**Built. Both command sets are verified: local mode on the build machine (Windows), and Compose mode commands 1, 2, 3 and 5 in Dev CI (Linux). The quality gate is green in local mode, on the build machine and in Dev CI.** Last gate run on the build machine, on 2026-12-08:

- 869 unit tests.
- 100% coverage of the critical paths.
- Mutation score 100%: 904 killed, 0 survived, and 9 runtime errors that are not counted.
- 286 integration tests.
- 64 of 64 acceptance scenarios: every scenario except the latency probe.

One question is open for the owner: the asset IDs `.` and `..` are valid, but some clients cannot reach them. The detail is in [docs/verification.md](docs/verification.md).

## When something goes wrong

| You see | Do this |
| --- | --- |
| `Port 8080 (PORT) is already in use` (or 54329, 8081) | Something else uses that port. Pick other ports: `PORT=18080 LOCAL_DB_PORT=55329 UI_PORT=18081 npm run start:all` in bash, or `$env:PORT='18080'; $env:LOCAL_DB_PORT='55329'; $env:UI_PORT='18081'; npm run start:all` in PowerShell. Then add `--base-url http://localhost:18080` to the simulator. |
| `Simulator stopped: GET /health could not reach the app` | Start the app with `npm run start:all` in another terminal. |
| `422 FUTURE_MEASUREMENT` from the simulator or the web page | The clock is still set from a fixture or acceptance run. Restart `npm run start:all`. |
| `An app already answers at http://localhost:8080` from the gate | Stop the running app (`Ctrl+C`, or `npm run stop:local`), then run the gate again. |
| `npm warn EBADENGINE`, or odd failures with Node.js 20 or 23 | Use Node.js 22.12 or later on the 22 line, or 24 and up. |
| An npm warning that `@embedded-postgres/windows-x64` has an install script not covered by `allowScripts` | Ignore it on Windows. The script only restores symbolic links, and the Windows package has none. |

## Repository map

| Path | For | What |
| --- | --- | --- |
| [spec/](spec/AI%20-%20SSE%20Assessment.md) | everyone | The assessment brief. It wins any disagreement. |
| [acceptance/](acceptance/README.md) | everyone | The requirements as readable test scripts, which the commands above run. |
| [simulator/](simulator/README.md) | everyone | The telemetry simulator. |
| [ui/](ui/README.md) | everyone | The web page. |
| [docs/verification.md](docs/verification.md) | everyone | What was run, where and when. |
| [docs/manual-check.md](docs/manual-check.md) | everyone | Every requirement by hand, with curl. |
| [architecture/architecture-blueprint.md](architecture/architecture-blueprint.md) | engineers | The design: assumptions, database, flows, edge cases, API and deployment. |
| [architecture/index.html](architecture/index.html) | engineers | The design as diagrams. Open it in a browser. |
| [architecture/adr/](architecture/adr) | engineers | Eleven decision records, each with its reasons. |
| [.github/workflows/dev-ci.yml](.github/workflows/dev-ci.yml) | engineers | Dev CI. |
| [AGENTS.md](AGENTS.md), [docs/agents/](docs/agents) | coding agents | The rules for changing this repository. |

To change the design, change the blueprint, not `index.html` or `mermaid-theme.css`.
