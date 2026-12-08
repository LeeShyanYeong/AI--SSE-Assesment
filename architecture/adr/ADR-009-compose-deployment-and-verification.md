# ADR-009: Deploy with Docker Compose and verify with the acceptance suite

- **Status:** Accepted, 2026-12-07. Amended 2026-12-08: the local-mode prerequisite names the Node.js range that `package.json` enforces, Node.js 22.12+ or 24+.
- **Blueprint:** §9 Deployment and submission, NFR-7

## Context

The submission must give commands to deploy the app from a clean checkout, replay the fixture, and verify the expected results through the running app. A local deployment is enough. The evaluator's machine and operating system are unknown. The fixture is written at fixed times, and several of its checks are only true at one moment: A3 has no reading at 10:10 and a stale one at 10:20.

## Decision

1. **One Compose project, three services.** `db` (PostgreSQL 16), `app` (the monolith) and `acceptance` (the Cucumber runner). Docker with Compose v2 is the only prerequisite of this path.
2. **Deploy is one command:** `docker compose up --build --wait`. It returns when `GET /health` is `200`, which means the database is reachable and migrations and seed data are applied.
3. **The local deployment runs the test profile.** Only that profile lets a caller pin the clock (ADR-007). Until pinned, the clock follows system time.
4. **Replay and verify are one command:** `docker compose run --rm acceptance fixture`. It runs the `@fixture` feature, which sends the spec's rows at their arrival times and asserts each expected result at its own time, over HTTP only.
5. **The feature files are the only copy of the fixture.** There is no second replay script to keep in step.
6. **The runner is the simulator.** It sends the synthetic readings with the gateway token and acts as the two tenant identities. No separate simulator process exists.
7. **The runner is cucumber-js on Node.js in its own image,** whatever stack the app uses.
8. **The final state stays.** The runner resets the app before each scenario, never after, so results can also be checked by hand with `curl`.
9. **Local mode is a second submission path, for a machine without Docker.** Node.js 22.12+ or 24+ with npm is its only prerequisite. `npm ci` installs everything, `npm run start:local` deploys (a real PostgreSQL from the `embedded-postgres` package, and the app as a Node process in the test profile), and `npm run acceptance:local -- fixture` replays and verifies. It runs the same app code, migrations, feature files and step definitions as Compose mode.
10. **`acceptance:local` attaches to a running app.** When an app already answers `GET /health` at `APP_BASE_URL` it runs against that app and leaves it running, so deploy and replay stay separate commands. When none answers it starts and stops its own.
11. **The README says what was run.** It lists both command sets and marks a set as unverified when the build machine could not run it.

## Alternatives considered

| Option | Why not |
| --- | --- |
| Run the app and a separately installed PostgreSQL on the host | The evaluator must install a runtime and a database at the right versions. Local mode avoids the second: npm installs the database. |
| Compose as the only submission path | A machine without Docker, the build machine included, could then run none of the submission commands, and the README would list commands nobody ran. |
| Embedded database (SQLite, H2) to avoid Docker | Different locking and constraint behaviour from PostgreSQL; ADR-002 and ADR-010 depend on PostgreSQL's. |
| Shell script that replays the fixture with `curl` | A second copy of the fixture that can drift from the feature files; not portable between Windows and Unix shells. |
| Separate "replay" and "verify" commands | Checks at 10:10, 10:13 and 10:20 must run between replay steps; a verify step at the end would see only the final state. |
| Deploy with the system clock and pass an explicit time on each request | Puts a test concern into the public API (rejected in ADR-007). |

## Consequences

- **Good:** two commands from a clean checkout on any operating system that runs Docker.
- **Good:** the scenarios that define the requirements are the same ones that verify the running app.
- **Cost:** the first run downloads images and builds; it needs network access and a few minutes.
- **Good:** a machine without Docker still has a full path: install, deploy, replay and verify with Node.js alone. The quality gate uses it there too.
- **Cost:** two ways to start the app must be kept working. They share everything except how PostgreSQL and the processes start, and a build without Docker leaves the Compose commands unverified; the README must say so.
- **Cost:** the locally deployed app exposes `/_test/*`. Acceptable for a local assessment; any other environment sets `APP_PROFILE` to something other than `test`.

## Revisit when

The app is deployed to a shared environment. Then add a production profile, real identities and a pipeline that runs the acceptance suite against an ephemeral test deployment.
