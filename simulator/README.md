# Telemetry simulator

Plays the telemetry gateway: posts synthetic readings to `POST /telemetry/readings` of a running app. It knows only telemetry source IDs and registers nothing. It is standalone: no dependencies, no code shared with the app, and the gate does not run it. The acceptance runner remains the simulator for verification (ADR-009).

## Quick start

With the app running (`npm run start:local`), register an inverter for the source (web UI or curl), then send readings:

```sh
curl -X POST -H "Authorization: Bearer tenant-a-token" -H "Content-Type: application/json" \
  -d '{"assetId":"A1","telemetrySourceId":"S1"}' http://localhost:8080/plants/P-A/inverters

node simulator/simulate.mjs --source S1 --interval 5
```

```text
S1 sim-mj0k2a1b-1 at 2026-12-08T06:15:00.123Z: 48.211 kW  -> 201 ACCEPTED
```

`Ctrl+C` finishes the round, sends held-back readings and prints a summary. Check `GET /inverters/A1/latest` and `/history` with the tenant token.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--source <id>` | required | Source to send readings for. Repeat for more. |
| `--base-url <url>` | `APP_BASE_URL` or `http://localhost:8080` | Where the app is. |
| `--gateway-token <token>` | `GATEWAY_TOKEN` or `telemetry-gateway-token` | Token for posting readings. |
| `--interval <s>` / `--rounds <n>` | `10` / until `Ctrl+C` | One reading per source per round. |
| `--profile <solar\|flat>` | `solar` | `solar`: daylight curve 06:00–18:00 at `--utc-offset`, peak at noon. `flat`: always peak. |
| `--peak-kw <kW>` / `--noise <0..1>` | `50` / `0.05` | Peak power and random variation. |
| `--utc-offset <+hh:mm>` | this machine's | Plant local time. Negative: `--utc-offset=-05:30`. |
| `--write-offset` | off | Write `measuredAt` in `--utc-offset` instead of `Z`. |
| `--duplicate-rate <0..1>` | `0` | Resend a reading with the same `eventId`. |
| `--late-rate <0..1>` | `0` | Hold a reading back one round, after a newer one. |
| `--seed <n>` | start time | Repeatable runs. |
| `--dry-run` | off | Print readings, send nothing. |

Example with a flaky network: `node simulator/simulate.mjs --source S1 --source S2 --interval 2 --duplicate-rate 0.2 --late-rate 0.2 --seed 7`

## Exit codes and troubleshooting

Exit `0`: all readings accepted or duplicate. `1`: a reading was rejected or failed, or the app is unreachable or the token wrong (`400`/`401`/`403` stop at once). `2`: bad command line.

- **`UNKNOWN_SOURCE`**: no inverter has this source. Register one first.
- **`OUTSIDE_ASSIGNMENT_WINDOW`**: the source is not assigned to an inverter at the time of the reading, because it was replaced. Use the new source, for example `--source S4`, or assign this source again.
- **`FUTURE_MEASUREMENT`**: an acceptance run left the app's clock pinned. Restart `npm run start:local`.

## Tests

`cd simulator && npm test` (Node's test runner, fake app and clock, no network).
