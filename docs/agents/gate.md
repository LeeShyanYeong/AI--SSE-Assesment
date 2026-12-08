# Quality gate

Read this before you run the gate or fix a failing stage, a coverage gap or a surviving mutant. Loaded on demand from [AGENTS.md](../../AGENTS.md). Its rule "Never make the gate pass by weakening it" governs everything here.

`npm run gate` runs the five stages in this order and stops at the first failure. A change is not done until it is green.

| # | Stage | Command | Passes when |
| --- | --- | --- | --- |
| 1 | Build | `npm run build` | ESLint has no errors. `tsc` has no errors. The architecture test finds no module-boundary violation (blueprint §4.5 contracts 2 and 3). The app compiles. |
| 2 | Unit test | `npm run test:unit` | Every unit test passes. None is skipped or focused. Unit tests use no database, no network and no real time. |
| 3 | Coverage of critical code | `npm run coverage` | 100% of lines, branches and functions in the critical paths are covered by unit tests. |
| 4 | Mutation testing | `npm run mutation` | StrykerJS mutation score on the critical paths is at least 85%. Every surviving mutant is listed in your hand-off report with the reason it cannot be killed. |
| 5 | Acceptance testing | `npm run acceptance` (Compose mode) or `npm run acceptance:local` (local mode) | Integration tests (`npm run test:integration`) pass. The app deploys and `GET /health` is 200. The Cucumber suite, every scenario except `@performance`, exits 0 with no undefined, pending or skipped step. |

Critical paths, used by stages 3 and 4:

```text
src/modules/*/domain/**
src/platform/time/**
src/platform/clock/**
src/api/auth/**
src/api/validation/**
src/api/errors/**
```

## Stage notes

- **Stage 1** also holds the architecture test. Configure dependency-cruiser so a module imports another module only through its `index.ts`, `domain/` imports nothing outside its own module and `platform/time`, and nothing imports `testsupport/` except the app's start-up code. dependency-cruiser sees imports, not SQL, so the build also runs a small script that fails when a file under `src/modules/<module>/` contains `INSERT INTO`, `UPDATE` or `DELETE FROM` on a table that blueprint §4.3 gives to another module.
- **Stage 2** also checks three things that no compiler sees, by parsing them: `compose.yaml` and the Dockerfiles against blueprint §9 (`scripts/compose.test.mjs`), the Dev CI workflow against `README.md` and `package.json` (`scripts/ci.test.mjs`), and the Markdown documents (`scripts/docs.test.mjs`: every relative link points at a committed file, every `npm run <script>` names a script that exists).
- **Stage 3** sets Vitest coverage thresholds per path. Code outside the critical paths has no threshold.
- **Stage 4** mutates the critical paths only. Test each boundary on both sides and at the boundary itself: exactly 5 minutes and one microsecond more; `T` and one microsecond before `T`; 30 seconds of skew and one microsecond more. These tests are what kill `<` for `<=` mutants.
- **Stage 5** uses Compose mode when `docker` is on the PATH and local mode otherwise; `npm run gate` prints which one it used, and `npm run gate -- --local` forces local mode. It runs `npm run test:integration` first, then the Cucumber suite. In local mode the gate never attaches to a running app: if one already answers at `APP_BASE_URL`, stage 5 fails and says so, so the gate always tests the code in the working tree. The integration tests are the ones the blueprint names and Cucumber cannot express: E-21 (tie-break), E-23 (ingestion racing replacement: no deadlock, every stored reading inside its window), E-27 (retry on `40P01` and `40001`), each constraint of §5.3 refusing a bad row, and `/_test/*` returning 404 outside the test profile.
- `@performance` is not part of the gate. Run it once before hand-off (`docker compose run --rm acceptance performance`, or `npm run acceptance:local -- performance`) and report the numbers.

How the two modes start the app is in [run-modes](run-modes.md).

## Dev CI

`.github/workflows/dev-ci.yml` runs on every push to `main`, on every pull request, and by hand. It has three jobs:

| Job | Runs | On |
| --- | --- | --- |
| `gate` | `npm ci`, then `npm run gate -- --local`: all five stages | Linux and Windows |
| `compose` | Compose-mode commands 1, 2, 3 and 5 of blueprint §9.2, as `README.md` lists them | Linux |
| `tools` | `npm test` in `ui/` and in `simulator/`, which the gate does not run | Linux |

CI does not replace the gate on your machine: run `npm run gate` before you hand off. If you rename an npm script or change a submission command, change the workflow in the same change; `scripts/ci.test.mjs` fails until the two agree. Pin every action to a full commit hash.
