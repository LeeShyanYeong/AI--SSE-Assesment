# ADR-010: Serialise replacement and ingestion with ordered row locks

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §3 K-4.3, §5.5 Concurrency control, §6 Flows B and D

## Context

A reading is valid only inside its source's window, and a replacement closes that window. If the two run at the same time, a reading could be checked against the open window and stored after the window closed. The two use cases must serialise per source.

They also touch the asset row: replacement locks it to queue other replacements, and every inserted reading locks it briefly through its foreign key (`FOR KEY SHARE`). With the obvious choice, `SELECT … FOR UPDATE` on the asset row, this sequence deadlocks:

| Step | Ingestion | Replacement |
| --- | --- | --- |
| 1 | Locks the assignment row `FOR SHARE` | |
| 2 | | Locks the asset row `FOR UPDATE` |
| 3 | Inserts the reading; the foreign key needs `FOR KEY SHARE` on the asset row: **waits** | |
| 4 | | Needs the assignment row: **waits** |

PostgreSQL would break the cycle after its deadlock timeout by aborting one of them.

## Decision

Use row locks at `READ COMMITTED`, in one fixed order, and never lock an asset or assignment row `FOR UPDATE`.

- **Ingestion:** lock the source's assignment rows `FOR SHARE` (one per window; several once a retired source is assigned again, ADR-003), check that one window contains the reading, insert the reading.
- **Replacement:** lock the asset row `FOR NO KEY UPDATE`, then the active assignment row `FOR NO KEY UPDATE`, then read `T` from the clock, check, close the old window and open the new one.
- **Retry:** a transaction PostgreSQL aborts with `40P01` or `40001` is retried, at most three times.

`FOR NO KEY UPDATE` is the lock an `UPDATE` of non-key columns takes. It does not conflict with `FOR KEY SHARE`, so the insert in step 3 no longer waits and no cycle can form. It conflicts with `FOR SHARE` and with itself, so:

- a replacement waits for every ingestion in flight for the old source; once it holds the lock, new ones wait until it commits;
- an ingestion that waited re-reads the assignment row and validates against the committed window;
- a closed window is never locked `FOR NO KEY UPDATE`, so the share locks ingestion takes on a source's closed windows block nothing;
- two replacements of one asset run one after the other.

Because `T` is read after the locks are held, every reading stored earlier for the old source was accepted before `T` was chosen. One final check under the lock refuses the replacement if such a reading is measured at or after `T` (a device clock running ahead, ADR-003).

## Alternatives considered

| Option | Why not |
| --- | --- |
| `FOR UPDATE` on the asset row | Deadlocks with ingestion as shown above. |
| `SERIALIZABLE` isolation, retry on failure | Correct, but every ingestion risks a retry and the behaviour is harder to reason about than two explicit locks. |
| Advisory lock per asset | Works, but lives outside the data model; a code path that forgets it is not blocked by anything. |
| No lock; validate the window inside the `INSERT` statement | Still races: the statement can read the window before the replacement commits. |

## Consequences

- **Good:** no stored reading can lie outside its window, under any interleaving.
- **Good:** ingestion for different sources never contends; ingestion for one source shares its lock.
- **Cost:** a replacement waits for ingestion in flight on that source. At this scale the wait is a few milliseconds. New share locks can join while it waits, so an unbroken stream of readings for one source could delay it; add a `lock_timeout` to replacement if volume ever makes that real.
- **Cost:** the rule "never `FOR UPDATE` on these rows" is a convention. An integration test that runs ingestion and replacement together guards it.

## Verified by

An integration test that runs many ingestions against repeated replacements of one asset and asserts: no deadlock error, and every stored reading inside its assignment's window (blueprint E-23). `features/nfr/consistency.feature` covers concurrent replacements.
