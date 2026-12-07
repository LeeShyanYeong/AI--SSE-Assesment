# Telemetry simulator

A command-line tool that plays the telemetry gateway against a running app. It posts synthetic inverter readings to `POST /telemetry/readings` at a fixed interval until you stop it. Use it for demos and manual testing: start the app, run the simulator, and watch `/latest` and `/history` change.

It is standalone. It shares no code with the app (`src/`) or the acceptance runner (`acceptance/`), it has no npm dependencies, and the quality gate does not run it. It talks to the app over HTTP only, using the endpoints and payloads of blueprint §8. The acceptance runner is still the simulator for verification (ADR-009). This tool is only for running the app by hand.

## Requirements

Node.js 22 (it uses the built-in `fetch` and `node:test`), and a running app, for example from `npm run start:local` at the repository root.

## Quick start

From the repository root, with the app running in another terminal:

```sh
node simulator/simulate.mjs --inverter A1:S1 --interval 5
```

The simulator checks `GET /health` and makes sure inverter `A1` exists in plant `P-A` with source `S1`. It registers the inverter if it is missing, using the operator token. Then it posts one reading every 5 seconds. Each line shows the reading and the app's answer:

```text
Registered inverter A1 with source S1 in plant P-A.
A1/S1 sim-mj0k2a1b-1 at 2026-12-08T06:15:00.123Z: 48.211 kW  -> 201 ACCEPTED
A1/S1 sim-mj0k2a1b-2 at 2026-12-08T06:15:05.124Z: 47.902 kW  -> 201 ACCEPTED
```

Stop it with `Ctrl+C`. It finishes the current round, sends any reading it held back, and prints a summary. Check the result through the app:

```sh
curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/latest
curl -H "Authorization: Bearer tenant-a-token" http://localhost:8080/inverters/A1/history
```

## Options

Run `node simulator/simulate.mjs --help` for the full list.

| Option | Default | Meaning |
| --- | --- | --- |
| `--base-url <url>` | `APP_BASE_URL` or `http://localhost:8080` | Where the app is. |
| `--gateway-token <token>` | `GATEWAY_TOKEN` or `telemetry-gateway-token` | Token for posting readings. |
| `--operator-token <token>` | `TENANT_A_TOKEN` or `tenant-a-token` | Token for checking and registering inverters. |
| `--plant <plantId>` | `P-A` | Plant to register inverters in. With `tenant-b-token`, use `P-B`. |
| `--inverter <asset:source>` | `SIM-INV-1:SIM-SRC-1` | An inverter and its telemetry source. Repeat it for more inverters. |
| `--skip-register` | off | Only post readings. Use it when the sources are already assigned. |
| `--interval <seconds>` | `10` | Time between rounds. Each inverter gets one reading per round. |
| `--rounds <n>` | until `Ctrl+C` | Stop after this many rounds. |
| `--profile <solar\|flat>` | `solar` | `solar` follows a daylight curve that is 0 before 06:00 and after 18:00 at `--utc-offset` and peaks at noon. `flat` stays at the peak. |
| `--peak-kw <kW>` | `50` | Peak power of each inverter. |
| `--noise <fraction>` | `0.05` | Random variation around the curve, from 0 to 1. |
| `--utc-offset <+hh:mm>` | this machine's offset | Local time of the plant, used by the solar curve. Write a negative offset with `=`, as in `--utc-offset=-05:30`. |
| `--write-offset` | off | Write `measuredAt` with `--utc-offset` (for example `…T14:15:00.123+08:00`) instead of `Z`. |
| `--duplicate-rate <0..1>` | `0` | The chance that a reading is sent again with the same `eventId`. The app answers `200 DUPLICATE`. |
| `--late-rate <0..1>` | `0` | The chance that a reading is held back and sent one round later, after a newer reading. History still orders by `measuredAt`, and latest picks the newest measurement. |
| `--seed <integer>` | from the start time | Seed for the random numbers, so a run can be repeated. |
| `--reset` | off | Sends `POST /_test/reset` first. **This deletes all data in the app** and releases its clock. It works in the test profile only. |
| `--dry-run` | off | Prints the readings without sending anything. |

The token and URL options also read the environment variables named in blueprint §9.3. A flag wins over the environment.

## Examples

Three inverters with flaky delivery, repeatable:

```sh
node simulator/simulate.mjs --inverter A1:S1 --inverter A2:S2 --inverter A3:S3 \
  --interval 2 --duplicate-rate 0.2 --late-rate 0.2 --seed 7
```

Tenant B, at a flat 12 kW, for one minute:

```sh
node simulator/simulate.mjs --operator-token tenant-b-token --plant P-B \
  --inverter B1:SB1 --profile flat --peak-kw 12 --interval 5 --rounds 12
```

Start from a clean app after an acceptance run (which leaves the clock pinned on the fixture day):

```sh
node simulator/simulate.mjs --reset --inverter A1:S1
```

## Exit codes and troubleshooting

| Exit | When |
| --- | --- |
| `0` | Every reading was accepted or reported as a duplicate. |
| `1` | A reading was rejected (`422`) or failed. Or the app could not be used: it was not running, the token was wrong, or the inverter could not be registered. |
| `2` | The command line was invalid. |

- **`FUTURE_MEASUREMENT`**: the app's clock is behind this machine's. An acceptance run leaves the clock pinned at 10:24 on the fixture day. Run once with `--reset`, or restart `npm run start:local`.
- **`UNKNOWN_SOURCE`**: the source was never assigned to an inverter. Leave out `--skip-register`, or register the inverter first.
- **`OUTSIDE_ASSIGNMENT_WINDOW`**: the source was replaced (`POST /inverters/{assetId}/replace`). Run again with the new source, for example `--inverter A1:S4`.
- **"exists but its active source is …"**: the asset ID is taken by an inverter with another source. Use the source it names, or another asset ID.
- A wrong token (`401`/`403`) or a rejected payload (`400`) stops the simulator at once, because every later request would fail the same way.

## Tests

```sh
cd simulator
npm test
```

The tests use Node's built-in test runner with a fake app and a fake clock. They need no network and no running app.
