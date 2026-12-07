# ADR-005: Derive the latest reading from the active source

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §6 Flow C

## Context

After replacement, monitoring must show "no reading yet" until the new source reports, even though the asset's history still holds older readings, and even if the old source sends a valid late reading. Readings can arrive out of order.

## Decision

Compute the latest reading on every query:

1. Find the asset's **active** assignment (`valid_to IS NULL`).
2. Among readings of **that assignment only**, pick the newest by `measured_at`. Ties break by `received_at`, then `id`, both descending.
3. None found: `NO_READING`.

History is different: it lists every accepted reading of the asset from every source, oldest first.

```sql
SELECT r.power_watts, r.measured_at
FROM telemetry_readings r
WHERE r.assignment_id = :activeAssignmentId
ORDER BY r.measured_at DESC, r.received_at DESC, r.id DESC
LIMIT 1;
```

Served by index `(assignment_id, measured_at DESC, received_at DESC, id DESC)`.

## Alternatives considered

| Option | Why not now |
| --- | --- |
| Asset-level latest over all sources | Old-source late readings would reappear as latest after replacement. |
| Latest by arrival time | A late reading would wrongly replace a newer one. |
| Materialised `latest_readings` table updated on ingest | Faster reads, but must handle late readings, duplicates and replacement resets; unnecessary at this scale. |

## Consequences

- **Good:** replacement needs no extra step to "reset" monitoring; the new active assignment simply has no readings.
- **Good:** late and duplicate readings cannot corrupt the latest value.
- **Cost:** one indexed lookup per query. Revisit with a materialised table if dashboards poll many assets at high frequency.
