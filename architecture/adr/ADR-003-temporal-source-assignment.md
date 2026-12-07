# ADR-003: Model telemetry source assignments as time windows

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §3 K-1, §5, §6 Flows B and D

## Context

An asset keeps its ID when its inverter is replaced; only the telemetry source changes. Readings from the old source may arrive after the replacement and must still be accepted if they were measured before it. A single `telemetry_source_id` column on the asset would lose that history and wrongly reject or misattribute late readings.

## Decision

Store each source-to-asset link as a row in `telemetry_source_assignments` with a **half-open validity window** `[valid_from, valid_to)`:

- `valid_from` is included, `valid_to` is excluded, `valid_to IS NULL` means still active.
- Registration opens the first window at the registration time.
- Replacement closes the active window and opens the next at the **same instant** `T` (the server clock at replacement). The windows touch and never overlap, so every instant belongs to at most one source.
- Ingestion resolves a reading by `(telemetry_source_id, measured_at)`, never by "the asset's current source".
- A source ID is assigned at most once, ever: once retired it cannot be reused.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `current_source_id` column on the asset | Late readings from the old source would be rejected or attached to nothing. |
| Closed windows `[from, to]` | The replacement instant would belong to both sources. |
| Allow reusing retired sources | Needs non-overlap across many windows per source; the spec only needs "new, unused". |

## Consequences

- **Good:** each boundary case in the spec falls out of one comparison: `valid_from <= measured_at < valid_to`.
- **Good:** the full source history of an asset is queryable.
- **Cost:** queries join through the assignment table; one extra indexed lookup per reading.

## Verified by

`features/functional/05_replace.feature` (window outline) and `features/fixture/assessment_fixture.feature`.
