# Web UI

A simple web page for the inverter monitoring app. It shows the monitoring status of your inverters, refreshes every 5 seconds, and lets you register an inverter, replace its telemetry source and send a test reading. Use it for demos and manual testing.

It is standalone, like the [simulator](../simulator/README.md). It shares no code with the app (`src/`), it has no npm dependencies, and the quality gate does not run its tests. It talks to the app over HTTP only, using the endpoints and payloads of blueprint §8. It adds nothing to the app: no route, no CORS header, no schema change.

## Requirements

Node.js 22.12+ or 24+, and a running app, for example from `npm run start:local` at the repository root.

## Quick start

The shortest way is one command from the repository root. It starts embedded PostgreSQL, the app and the UI, and stops all three on `Ctrl+C` (or on `npm run stop:local` from another terminal):

```sh
npm run start:all
```

It does what `npm run start:local` does, then starts the UI server on `UI_PORT` (default 8081) with the app's address and tokens. It fails at once, naming the port, when a port is taken. The UI server's output goes to `.local/ui.log`.

To start the UI alone, against an app that is already running in another terminal:

```sh
node ui/serve.mjs
```

Open <http://localhost:8081>. Register an inverter (for example asset `A1`, source `S1`), then send a test reading from its detail panel, or run the simulator against the same source:

```sh
node simulator/simulate.mjs --source S1 --interval 5
```

Stop the UI server with `Ctrl+C`.

## What the page shows

| Part | Source | Notes |
| --- | --- | --- |
| App status (top) | `GET /health` | Ready, not ready (`503`), or unreachable. |
| Tenant selector | | Tenant A uses plant `P-A`, Tenant B uses plant `P-B` (the seed data). Each tenant has its own list of inverters. |
| Inverter cards | `GET /inverters/{assetId}/latest` | Status (`FRESH`, `STALE`, `NO_READING`), latest power, active source, the measurement time, and the age of the reading at the app's `asOf` time. |
| Detail: chart and readings table | `GET /inverters/{assetId}/history` | Every reading from every source, by measurement time, oldest first. A dashed line marks each source replacement. The table lists the newest 200 and stays scrolled to the newest one unless you scroll up. |
| Detail: source assignments | `GET /inverters/{assetId}` | Each source and its validity window. |
| Register an inverter | `POST /plants/{plantId}/inverters` | |
| Replace the telemetry source | `POST /inverters/{assetId}/replace` | Asks for confirmation first: readings of the old source measured from then on are rejected. The new source must not be active on any inverter; a retired source can be assigned again, to the same inverter or another. |
| Send a test reading | `POST /telemetry/readings` | Sent as the telemetry gateway for the active source, measured at this machine's current time. |

An error from the app is shown as it came: status, code and message, for example `409 SOURCE_IN_USE`.

**The list of inverters lives in your browser.** The app has no endpoint that lists inverters, so the page remembers the asset IDs you register or add with "Show an existing inverter", per tenant, in the browser's local storage. The `×` on a card only removes it from this list; the inverter stays in the app. An inverter of another tenant shows as "Not found", because the app answers `404` across tenants.

## How it works

`serve.mjs` does two things:

- It serves the static page in `public/` (`index.html`, `app.js`, `styles.css`).
- It forwards requests under `/api/` to the app and adds the `Authorization` header. The page names its tenant in an `X-UI-Tenant` header; the server picks the operator token of that tenant, or the gateway token for `POST /telemetry/readings`. Tokens never reach the browser.

The server is for local use and is built to stay that way:

- It listens on `127.0.0.1` only and refuses a request whose `Host` header is not this machine.
- It forwards only the endpoints of blueprint §8.1. It never forwards `/_test/*`.
- It requires the `X-UI-Tenant` header on every `/api/` call, so another website open in your browser cannot use it to call the app.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `--port <port>` | `UI_PORT` or `8081` | Port of the UI server. |
| `--app-url <url>` | `APP_BASE_URL` or `http://localhost:8080` | Where the app is. |
| `--help` | | Shows the options. |

The tokens come from `TENANT_A_TOKEN`, `TENANT_B_TOKEN` and `GATEWAY_TOKEN`, with the defaults of blueprint §9.3.

## Troubleshooting

- **"App unreachable"**: the app is not running at `--app-url`. Start it with `npm run start:local`.
- **`422 FUTURE_MEASUREMENT` when sending a test reading**: the app's clock is behind this machine's. An acceptance run leaves the clock pinned on the fixture day. Restart `npm run start:local`: the clock starts released.
- **`401 UNAUTHENTICATED` on every call**: the app was started with other tokens. Start the UI server with the same `TENANT_A_TOKEN`, `TENANT_B_TOKEN` and `GATEWAY_TOKEN`.
- **A card shows "Not found"**: the inverter does not exist for the selected tenant, or the app's data was reset. Remove the card with `×`.

## Tests

```sh
cd ui
npm test
```

The tests use Node's built-in test runner and cover the server's decisions: which paths it forwards, which token each call gets, and the options. They need no network and no running app. The page itself has no automated tests.
