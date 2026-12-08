# ADR-004: Enforce idempotency with a database constraint

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §3 K-4, §6 Flow B

## Context

Devices and networks retry. The same event ID can arrive more than once from the same source, possibly at the same moment. Event IDs are only unique per source: `e1` from S1 and `e1` from S4 are different readings.

## Decision

The idempotency key is **`(telemetry_source_id, event_id)`**, enforced by a unique constraint on `telemetry_readings`. Ingestion inserts with:

```sql
INSERT INTO telemetry_readings (…) VALUES (…)
ON CONFLICT (telemetry_source_id, event_id) DO NOTHING
RETURNING id;
```

- A row returned: `201 Created`, `result: ACCEPTED`.
- No row returned: `200 OK`, `result: DUPLICATE`. The stored reading is not changed, even if the duplicate's power or time differs ("first write wins").

## Alternatives considered

| Option | Why not |
| --- | --- |
| Read, then insert if absent | Two concurrent copies both pass the read and both insert. |
| `ON CONFLICT DO UPDATE` (last write wins) | A replayed or corrupted duplicate could silently rewrite history. |
| Global event ID uniqueness | Rejects the spec's valid case of the same event ID from different sources. |

## Consequences

- **Good:** correct under any concurrency without application locks.
- **Good:** the caller can retry safely and tell a duplicate from a new reading.
- **Cost:** a duplicate with a different payload is accepted silently. Log it at `WARN` with both payloads.
- **Cost:** the key covers the whole life of a source. A retired source that is assigned again (ADR-003) must not reuse an event ID from an earlier window: it is answered `200 DUPLICATE` and not stored.

## Verified by

`features/functional/02_ingest.feature`, `features/nfr/consistency.feature` (10 concurrent copies, 1 stored).
