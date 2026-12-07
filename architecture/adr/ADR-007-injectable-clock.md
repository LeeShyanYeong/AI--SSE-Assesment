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
- The test clock has two states. **Released** (on start and after `/_test/reset`): it returns system UTC time. **Pinned** (after `PUT /_test/clock`): it returns the pinned instant and does not tick, so a fixture step at "10:21" is exactly 10:21:00.
- `now()` is truncated to microseconds, the precision the database stores.
- The local deployment of the assessment runs the test profile, because the fixture needs a pinned clock (ADR-009).

## Alternatives considered

| Option | Why not |
| --- | --- |
| `asOf` / `now` query parameter on every request | Leaks test concerns into the public contract; ingestion and replacement would need it too. |
| Tests that sleep in real time | Slow and flaky; five-minute boundaries are impractical. |

## Consequences

- **Good:** the fixture replays deterministically through the real HTTP API.
- **Good:** unit tests inject a fixed clock without frameworks.
- **Good:** a released clock keeps the deployed app usable by hand before and after a fixture run.
- **Cost:** the test profile must never be enabled in production. Guard with configuration (`APP_PROFILE`) and a startup log line.
