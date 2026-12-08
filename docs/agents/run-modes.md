# Install and run modes

Read this before you run the app or the acceptance suite, or touch Docker, Compose, ports, dependencies or `scripts/`. Loaded on demand from [AGENTS.md](../../AGENTS.md); its "Rules that always apply" hold here too. The stack itself is in [layout](layout.md).

## Install

One `npm ci` at the repository root installs everything. `acceptance/` is an npm workspace of the root package, so the app and the runner share the root `package-lock.json`. Both Dockerfiles therefore build with the repository root as their context; the runner image installs only its workspace (`npm ci --workspace acceptance`).

Prerequisites on the build machine: Node.js 22.12+ or 24+, the `engines` range of every `package.json`. Dev CI and the Docker images use Node.js 22. Docker with Compose v2 is needed only for Compose mode. All `npm` scripts must run on Windows and on Unix: put logic in Node scripts, not in shell syntax.

## Two ways to run: Compose mode and local mode

| Mode | What runs | Used for |
| --- | --- | --- |
| Compose mode | `db`, `app` and `acceptance` containers, exactly as blueprint §9 | A submission path: commands 1 to 5 of blueprint §9.2. The gate on a machine with Docker. |
| Local mode | Embedded PostgreSQL on port 54329, the app as a Node process on port 8080 with `APP_PROFILE=test`, cucumber-js on the host | A submission path: commands L1 to L6 of blueprint §9.2. Development, and the gate on a machine without Docker. |

- `npm run start:local` builds the app, starts embedded PostgreSQL on a fresh data directory (`.local/pgdata`, deleted at every start) and the app, prints that it is ready once `GET /health` is 200, stays in the foreground, and stops both on Ctrl+C.
- `npm run acceptance:local` first sends `GET /health` to `APP_BASE_URL` (default `http://localhost:8080`). If the answer is 200 it attaches: it runs the Cucumber suite from `acceptance/` against that app and leaves it running. Otherwise it starts embedded PostgreSQL and the app as `start:local` does, waits for `GET /health` to be 200, runs the suite and stops them. It exits non-zero on any failure. It accepts the same argument as the runner: nothing, `fixture` or `performance`, or feature file paths.
- Ports come from `PORT` (8080) and `LOCAL_DB_PORT` (54329), blueprint §9.3. A local start that finds either port taken fails at once with a message that names the port. It never kills the process that holds it.
- Both modes run the same app code, the same migrations and the same feature files. Only the way PostgreSQL and the processes start differs.
- **If Docker is not installed** you cannot run Compose mode. Still write `compose.yaml` and both Dockerfiles exactly as blueprint §9 requires, check them as far as possible without Docker, and say in `BUILD_LOG.md`, in `README.md` and in your report that Compose mode was not run. Local mode is then the verified submission path: run commands L1 to L4 of blueprint §9.2 as written, with L2 in one process and L3 and L4 attached to it. Never install Docker or anything else that needs administrator rights.
