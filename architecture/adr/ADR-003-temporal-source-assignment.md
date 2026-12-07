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
- Replacement is refused with `409 REPLACEMENT_CONFLICT` when it would break a window: `T` is not after the active window's start (the old window would be empty), or the old source already holds a reading measured at or after `T` (that reading would fall outside its window). For a single reading both are temporary; the request succeeds once the clock has moved on. The exception is a source that keeps reporting ahead of the clock (see the last cost below).
- Instants are truncated to microseconds before they are compared or stored, so a boundary means the same in memory and in the database.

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
- **Cost:** a device clock running ahead holds up a replacement. For one reading the delay is at most the skew tolerance, 30 seconds (A-10). A source that keeps reporting with a lead larger than its reporting interval keeps the replacement refused for as long as it reports: stop the old source, or wait until it stops, before replacing it. Found by exploratory testing (`BUILD_LOG.md`, finding X-6). The owner accepted this cost on 2026-12-08; the alternative, moving the replacement instant to just after the newest old reading, was set aside.

## Verified by

`features/functional/05_replace.feature` (window outline, replacement conflicts) and `features/fixture/assessment_fixture.feature`.
