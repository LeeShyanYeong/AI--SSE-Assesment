# ADR-007: Use an injectable clock

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §4 Clock Provider, §8 test-support API

## Context

Freshness, arrival time, replacement time and the future-skew check all depend on "now". The acceptance fixture is written at fixed times (10:09, 10:21, …) and must be reproducible from a running app.

## Decision

All modules obtain time from a `Clock` interface. Nothing calls the system time directly.

```text
interface Clock { Instant now(); }      // always UTC
SystemClock   – production profile
TestClock     – test profile; settable over HTTP: PUT /_test/clock { "now": "…Z" }
```

- The test-support endpoints (`/_test/clock`, `/_test/reset`, `/_test/faults`) exist **only** when the app runs with the `test` profile. In any other profile they return `404`.
- `received_at` and replacement time are always server-assigned from the clock; clients cannot supply them.
- The clock holds still until set again (it does not tick), so a fixture step at "10:21" is exactly 10:21:00.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `asOf` / `now` query parameter on every request | Leaks test concerns into the public contract; ingestion and replacement would need it too. |
| Tests that sleep in real time | Slow and flaky; five-minute boundaries are impractical. |

## Consequences

- **Good:** the fixture replays deterministically through the real HTTP API.
- **Good:** unit tests inject a fixed clock without frameworks.
- **Cost:** the test profile must never be enabled in production. Guard with configuration and a startup log line.
