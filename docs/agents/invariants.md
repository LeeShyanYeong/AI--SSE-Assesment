# Rules that are easy to get wrong

Read this before you edit anything under `src/` or `db/`. Loaded on demand from [AGENTS.md](../../AGENTS.md); its "Rules that always apply" hold here too.

1. **Time.** Nothing but `platform/clock` reads the system time. Instants never pass through JavaScript `Date`, which keeps only milliseconds: represent them as microseconds in a `bigint`, send them to SQL as ISO-8601 text, and make `pg` return `timestamptz` as text.
2. **Locks.** Follow blueprint §5.5 exactly: ingestion takes the source's assignment rows `FOR SHARE` (one per window; a retired source that was assigned again has several, ADR-003) and stores the reading under the one window that contains `measured_at`; replacement takes the asset row, then the active assignment row, `FOR NO KEY UPDATE`, and reads the clock only after both. Never `FOR UPDATE` on those rows. Transactions run at `READ COMMITTED`.
3. **Duplicates.** `INSERT … ON CONFLICT (telemetry_source_id, event_id) DO NOTHING RETURNING id`. Never read first, then insert. A duplicate never changes the stored row.
4. **Tenant.** The tenant comes from the token only. Every query on tenant-owned data filters by it. Another tenant's asset is `404 NOT_FOUND`, never `403`.
5. **Latest.** Newest reading of the active assignment only, by `measured_at`, then `received_at`, then `id`. History is every reading of the asset from every source, oldest first.
6. **Order of checks.** Authentication and identity kind run before payload validation. Validation of the payload and of path fields (400) runs before any lookup (404, 409, 422), on every endpoint (blueprint §8.5 contract 5). Flow B and Flow D run their checks in the order of their diagrams, so each failure has one predictable code.
7. **Test support.** `/_test/*` and the settable clock exist only when `APP_PROFILE=test`. The clock is released on start and after a reset, pinned after `PUT /_test/clock`.
8. **Contracts are exact.** Paths, field names, status codes and error codes match blueprint §8 character for character. The schema includes every constraint of §5.3.
9. **Acceptance runner.** It reaches the app over HTTP only, runs scenarios one at a time in file order, resets the app before each scenario and never after the last, and exits non-zero on any failed step (blueprint §9.5).
