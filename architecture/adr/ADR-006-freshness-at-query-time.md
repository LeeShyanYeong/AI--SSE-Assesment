# ADR-006: Calculate freshness at query time

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §3 K-3, §6 Flow C

## Context

Freshness depends on "now". The same reading is fresh at 10:13 and stale at 10:13:01 without anything being written.

## Decision

Never store freshness. Compute it in the Monitoring module on each request:

| Condition | Status |
| --- | --- |
| No reading from the active source | `NO_READING` |
| `clock.now() - measured_at <= 5 minutes` | `FRESH` (exactly five minutes is fresh) |
| `clock.now() - measured_at > 5 minutes` | `STALE` |

- Age is measured from **measurement time**, not arrival time.
- `now` comes from the injectable clock (ADR-007) and is returned as `asOf` in the response.
- A slightly future `measured_at` (within skew tolerance) has a negative age and is `FRESH`.
- The threshold is configuration (`FRESHNESS_WINDOW`, default `PT5M`; blueprint §9.3).

## Alternatives considered

| Option | Why not |
| --- | --- |
| Store a status column, update with a scheduler | Wrong between scheduler runs; extra moving part; hard to test. |
| Age from arrival time | A reading delayed in the network would look fresh when it is old. |

## Consequences

- **Good:** always correct for the moment of the query; trivially testable with a fixed clock.
- **Cost:** cannot query "all stale assets" by index. Acceptable now; add a computed view if that report is needed.
