# AGENTS.md

Instructions for coding agents working on the inverter monitoring app. Every session loads this file. It holds only the rules that always apply and an index of what to read for each task. Load everything else when your task needs it.

## State

The app is built: milestones M0 to M7 are done. The status line of [README.md](README.md) has the latest gate figures and says which command set of blueprint §9.2 was verified. Your work changes a working app. A change is not done until `npm run gate` is green from a clean checkout.

## Load context on demand

1. Read nothing else up front. Find your task in the table below and read what it lists, in order. A task that spans rows reads every row it touches.
2. Read the [blueprint](architecture/architecture-blueprint.md) (about 1,000 lines) one section at a time, never whole. `grep -n "^#" architecture/architecture-blueprint.md` gives the line of each heading. Read from there to the next heading. A section's "Implementation contract" holds its MUSTs.
3. Not sure where a requirement is designed? Start at blueprint §11 Traceability. It maps each requirement to its flow (§6), its edge cases (§7, rows `E-n`), its ADR and its feature file.
4. Read an ADR in [architecture/adr/](architecture/adr) only when you change its decision or need the reason behind it.
5. Read only the feature files of the behaviour you touch. [acceptance/README.md](acceptance/README.md) defines every step phrase.
6. If you cannot tell whether a file applies, read it. Skip `architecture/index.html` and `architecture/mermaid-theme.css`, which are for human readers.

| Before you | Read | Then, if needed |
| --- | --- | --- |
| edit anything under `src/` or `db/` | [invariants](docs/agents/invariants.md): nine rules that are easy to get wrong (time, locks, duplicates, tenant, latest, order of checks, test support, exact contracts, runner). [layout](docs/agents/layout.md): stack, where each rule lives, module boundaries. | The blueprint flow (§6) and edge cases (§7) of that behaviour |
| change an endpoint, payload, status or error code | Blueprint §8 for that endpoint, and §8.5 | ADR-008 (tenant, identity kind) |
| change ingestion, replacement or locking | Blueprint Flow B or Flow D (§6), and §5.5 | ADR-010, ADR-003, ADR-004 |
| change latest, history or freshness | Blueprint K-3, Flow C (§6), §5.4 | ADR-005, ADR-006, ADR-007 |
| change the schema or add a migration | Blueprint §5.2, §5.3, §5.6 | ADR-002 |
| add or change behaviour, or write step definitions | [bdd-workflow](docs/agents/bdd-workflow.md) and [acceptance/README.md](acceptance/README.md) | The feature file that blueprint §11 names |
| run the app or the suite, or touch Docker, Compose, ports, dependencies or `scripts/` | [run-modes](docs/agents/run-modes.md): install, Compose mode, local mode | Blueprint §9, ADR-009, ADR-011 |
| run the gate, or fix a failing stage, a coverage gap or a surviving mutant | [gate](docs/agents/gate.md) | |
| end a session | [handoff](docs/agents/handoff.md) | |
| question a requirement or the design | The [spec](spec/AI%20-%20SSE%20Assessment.md) (67 lines) and the blueprint section | The ADR, then "When to stop and ask" below |

## Rules that always apply

- **Precedence.** The spec, then the blueprint, then the ADRs, then the feature files, then this file and `docs/agents/`. Every **MUST** in a blueprint "Implementation contract" is a requirement. If two of them disagree, stop and report it (see "When to stop and ask"). Do not pick a side yourself while a human can answer; in an unattended run, follow the last paragraph of that section.
- **Report what happened.** Report failures as failures, with the output. Do not describe a stage as passing unless you ran it and saw it pass.
- **Install nothing that needs administrator rights**, Docker included.
- **Never make the gate pass by weakening it:**
  - No `.skip`, `.only`, `@wip`, or deleted tests.
  - No coverage ignore comments (`v8 ignore`, `istanbul ignore`) and no lower thresholds.
  - No `Stryker disable` comment without a reason on the same line.
  - No change to a scenario's expected result to make it pass (the `acceptance/features/` row below has the one exception), and no step definition that asserts less than `acceptance/README.md` says it does.
  - No sleeps, polling loops or retries in step definitions to hide a failure.

### What you may and may not change

| Path | Rule |
| --- | --- |
| `src/`, `db/`, `test/`, `acceptance/steps/`, `acceptance/support/`, build and Compose files | Yours to write. |
| `README.md` | List both command sets of blueprint §9.2, Compose mode and local mode. Say for each set whether you ran it in this build and saw it pass; mark a set you could not run as unverified (Compose mode on a machine without Docker). Update the status line when the gate is green. |
| `acceptance/features/` | Do not change existing scenarios. You may add a scenario for behaviour you add, using only the step phrases in `acceptance/README.md`. One exception: when the owner changes a rule in the spec, the blueprint or an ADR, a scenario that the new rule makes false changes in the same commit as the rule. Name the owner's decision and every changed row in the commit message and the hand-off report. |
| `architecture/` | Do not change contracts to fit the code. A new design decision needs a new ADR and a matching blueprint edit, proposed in your report first. When the owner changes an existing decision, amend its ADR in place with a dated line after the status (as ADR-003 does), and edit the blueprint to match. Keep the blueprint's status line and its pointers to other documents true. |
| `spec/` | Never. |

### Git

Commit only when asked, and never with a red gate. Do not push or open a pull request unless asked. Never run a git command that changes the working tree or the index without being asked (`checkout`, `reset`, `stash`, `clean`, `restore`): uncommitted work lives there.

## When to stop and ask

Stop and report instead of guessing when:

- the blueprint does not decide something you need, or two documents disagree;
- a scenario cannot pass without breaking a blueprint contract;
- a gate threshold cannot be met without one of the forbidden shortcuts;
- you believe a scenario's expected result contradicts the spec.

State what you found, where (file and line), the options, and the one you recommend.

When no human is available (an unattended run), do not halt. Choose the option closest to the spec, then to the blueprint, record the decision, its location and the options you set aside in `BUILD_LOG.md` and in the hand-off report, and continue.

## Commands

| Command | What it does |
| --- | --- |
| `npm ci` | Installs the app and the acceptance workspace. |
| `npm run gate` | Runs the five gate stages and stops at the first failure. `npm run gate -- --local` forces local mode for stage 5. |
| `npm run start:local` | Starts embedded PostgreSQL and the app on port 8080, in the foreground. |
| `npm run acceptance:local -- features/functional/01_register.feature` | Runs one feature file, the inner loop. |
