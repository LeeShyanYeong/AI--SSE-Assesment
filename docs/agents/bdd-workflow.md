# BDD workflow: red before green

Read this before you add or change behaviour or write step definitions. Loaded on demand from [AGENTS.md](../../AGENTS.md); its "Rules that always apply" hold here too. Every step phrase is defined in [acceptance/README.md](../../acceptance/README.md); the runner's rules are [invariants](invariants.md) rule 9.

## Red before green

A scenario proves something only if it failed before the behaviour existed. For every milestone:

1. **Red.** Write the step definitions the milestone's features need. Run those features before implementing the behaviour. Each scenario must fail for the right reason: a failed assertion or a missing endpoint, not an undefined step and not a crash in the runner.
2. Record the red run in `BUILD_LOG.md`: the command, the count of failed, passed and undefined scenarios per feature, and one or two failure lines.
3. A scenario that passes before its behaviour is implemented is a defect in the step definition unless an earlier milestone already built that behaviour. Say which in the log.
4. **Green.** Write unit tests for the domain rules, implement, run the features again, and record the green run the same way.

`BUILD_LOG.md` at the repository root is the record of the build: one section per milestone with the red run, the green run and the gate numbers. Append to it; do not rewrite earlier sections. It is listed in `.gitignore`, so it stays out of commits and a new clone or worktree starts without one: create it there. Never link to it from a committed document. The log of milestones M0 to M7 is in the history: `git show 64888b8:BUILD_LOG.md`.

## Working order

Milestones M0 to M7 are done. A new behaviour gets the same loop: red, then green, then the gate.

Work outside-in, one milestone at a time, red before green as above.

| # | Milestone | Features that must pass at the end |
| --- | --- | --- |
| M0 | Walking skeleton: packages, Compose, migrations, seed, `/health`, auth gate, error shape, request ID, clock, `/_test/*`, the gate script | None yet. `/health` is 200 in the mode the gate uses (Compose mode when Docker is present, local mode otherwise), the runner starts, and stages 1 to 4 run green. |
| M1 | Register an inverter, asset details (Flow A) | `functional/01_register` |
| M2 | Ingest readings, history (Flow B) | `functional/02_ingest`; `nfr/utc` |
| M3 | Latest reading and freshness (Flow C) | `functional/03_monitor` |
| M4 | Tenant isolation and authentication | `functional/04_tenant_access`; `nfr/authentication`; `nfr/operability` |
| M5 | Replace the telemetry source (Flow D) | `functional/05_replace` |
| M6 | Concurrency and failure | `nfr/consistency`; the integration tests of stage 5 |
| M7 | Fixture and submission | `fixture/assessment_fixture`; both command sets of blueprint §9.2 in `README.md`, each marked as run or not run |

- A feature may need a later endpoint in thin form (for example `01_register` reads `/latest`). Build the thin form; do not reorder or edit the feature.
- At the end of each milestone, stages 1 to 4 are green, the milestone's features pass, and no feature that passed before fails. The full gate must be green at the end of M7.
- Inner loop for one feature: `npm run acceptance:local -- features/functional/01_register.feature`.
