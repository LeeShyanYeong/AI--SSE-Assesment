# ADR-003: Model telemetry source assignments as time windows

- **Status:** Accepted, 2026-12-07. Amended 2026-12-08 on the owner's decision: a retired source may be assigned again.
- **Blueprint:** §2 A-8, §3 K-1, §5, §6 Flows A, B and D, §7 E-19 and E-28 to E-33

## Context

An asset keeps its ID when its inverter is replaced; only the telemetry source changes. Readings from the old source may arrive after the replacement and must still be accepted if they were measured before it. A single `telemetry_source_id` column on the asset would lose that history and wrongly reject or misattribute late readings.

The first version of this ADR let a source ID be assigned once, ever. An operator who replaced S1 with S2 could then never put S1 back, on that asset or any other. The spec asks only for a "new, unused" source and does not say a retired source stays unusable, so the owner lifted the limit.

## Decision

Store each source-to-asset link as a row in `telemetry_source_assignments` with a **half-open validity window** `[valid_from, valid_to)`:

- `valid_from` is included, `valid_to` is excluded, `valid_to IS NULL` means still active.
- Registration opens the first window at the registration time.
- Replacement closes the active window and opens the next at the **same instant** `T` (the server clock at replacement). The windows touch and never overlap, so every instant belongs to at most one source.
- Ingestion resolves a reading by `(telemetry_source_id, measured_at)`, never by "the asset's current source". A source can have several windows, so the reading belongs to the one window of its source that contains `measured_at`.
- A source is **in use** while it has an active window, on any asset of any tenant. Registration and replacement refuse a source in use with `409 SOURCE_IN_USE`.
- A **retired** source (every window closed) is unused again. It may be assigned to any asset of any tenant, including the asset it came from. Each assignment is a new row with a new window; closed windows are never reopened or changed.
- The windows of one source never overlap, so at every instant a source belongs to at most one asset. The database enforces this with a partial unique index (one active window per source) and an exclusion constraint on `(telemetry_source_id, window)`, next to the pair on `asset_pk`. A violation of either is `409 SOURCE_IN_USE`: two requests claimed the same source at once, or the clock moved backwards and the new window would start inside an earlier window of that source.
- Replacement is refused with `409 REPLACEMENT_CONFLICT` when it would break a window: `T` is not after the active window's start (the old window would be empty), or the old source already holds a reading measured at or after `T` (that reading would fall outside its window). For a single reading both are temporary; the request succeeds once the clock has moved on. The exception is a source that keeps reporting ahead of the clock (see the last cost below).
- Instants are truncated to microseconds before they are compared or stored, so a boundary means the same in memory and in the database.

## Alternatives considered

| Option | Why not |
| --- | --- |
| `current_source_id` column on the asset | Late readings from the old source would be rejected or attached to nothing. |
| Closed windows `[from, to]` | The replacement instant would belong to both sources. |
| A source ID assigned once, ever (the first version of this ADR) | One unique constraint and one window per source, but stricter than the spec's "new, unused": a unit taken out could never go back into service. Replaced on 2026-12-08. |
| Reuse limited to the same asset, or to the same tenant | Needs an application check on top of the constraint, and ingestion already matches readings by source ID alone, across tenants (A-16). The owner chose the single rule "not active anywhere". |

## Consequences

- **Good:** each boundary case in the spec falls out of one comparison: `valid_from <= measured_at < valid_to`.
- **Good:** the full source history of an asset is queryable.
- **Good:** a unit can go back into service, on the same asset or another.
- **Cost:** queries join through the assignment table; one extra indexed lookup per reading.
- **Cost:** assigning a source again is not an undo. Readings it measured between its two windows match no window and stay rejected (`422 OUTSIDE_ASSIGNMENT_WINDOW`). Its earlier readings stay in the history of the asset that held it then, and a late reading measured in an earlier window is still stored there.
- **Cost:** the idempotency key stays `(telemetry_source_id, event_id)` for the whole life of the source (ADR-004). A source that comes back and starts its event IDs again gets `200 DUPLICATE` for every ID it used before, and those readings are not stored.
- **Cost:** "the source is unused" is no longer one unique constraint. It is a check for an active window, backed by a partial unique index (one active window per source) and the per-source exclusion constraint. Ingestion reads and share-locks every window of the source, then picks the one that contains `measured_at`.
- **Cost:** a device clock running ahead holds up a replacement. For one reading the delay is at most the skew tolerance, 30 seconds (A-10). A source that keeps reporting with a lead larger than its reporting interval keeps the replacement refused for as long as it reports: stop the old source, or wait until it stops, before replacing it. Found by exploratory testing (`BUILD_LOG.md`, finding X-6). The owner accepted this cost on 2026-12-08; the alternative, moving the replacement instant to just after the newest old reading, was set aside.

## Verified by

`features/functional/05_replace.feature` (window outline, replacement conflicts) and `features/fixture/assessment_fixture.feature`.

The amendment of 2026-12-08: the `@beyond-spec` scenarios on a retired source in `05_replace.feature` and `01_register.feature` (E-28 to E-32), and integration tests for E-33, for each new constraint, and for ingestion racing replacements that reuse sources (E-23). The example row `S1 | retired from A1` of `05_replace.feature`, which expected `409 SOURCE_IN_USE`, was removed when the owner asked for the amendment to be built.
