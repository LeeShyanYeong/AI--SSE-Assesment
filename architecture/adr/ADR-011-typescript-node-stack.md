# ADR-011: Build the app in TypeScript on Node.js

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §9.4 Implementation stack

## Context

The blueprint is stack-neutral: the acceptance suite sees only HTTP. A stack must still be chosen before coding. It has to meet every contract, build into one container image, apply versioned migrations on start, and offer tools for the quality gate: unit tests, coverage, mutation testing and an architecture test. The acceptance runner is already cucumber-js on Node.js (ADR-009).

## Decision

| Concern | Choice | Why |
| --- | --- | --- |
| Language and runtime | TypeScript (strict) on Node.js 22 LTS | One language and one toolchain for the app and the acceptance runner. |
| HTTP | Fastify | Small, schema-validated routes, structured logging (pino) built in. |
| Database access | `pg` (node-postgres) with hand-written SQL | The blueprint fixes the SQL, the lock modes and their order (§5.4, §5.5). An ORM would hide exactly those. |
| Migrations | Versioned SQL files applied on start with `node-pg-migrate` | Meets §5.6 contract 3. |
| Unit and integration tests | Vitest; embedded PostgreSQL (the `embedded-postgres` package) for integration tests and for running the app locally | Fast unit runs. Integration tests use the real database engine and need no Docker, so the quality gate runs on any machine with Node.js. |
| Coverage | V8 coverage through Vitest, thresholds per path | Lets the gate demand full coverage of critical code only. |
| Mutation testing | StrykerJS with the Vitest runner | Proves the unit tests detect wrong boundaries (`<` for `<=`). |
| Architecture test | dependency-cruiser for imports, plus a small script that scans each module's SQL for writes to tables it does not own | Fails the build on a module-boundary violation (ADR-001, NFR-8). |
| Lint and types | ESLint, `tsc --noEmit` | Part of the build stage. |

## Alternatives considered

| Option | Why not |
| --- | --- |
| C# / .NET | Equally capable, with Stryker.NET and NetArchTest. A second language next to the cucumber-js runner. |
| Java / Spring Boot | Equally capable, with PIT and ArchUnit. Heavier image and start-up for a small local app; a second language. |
| Python / FastAPI | Mutation testing tools are slower and less mature. A second language. |
| An ORM (Prisma, TypeORM) on the chosen stack | Row-lock modes and `ON CONFLICT` need raw SQL anyway; two ways to reach the database is worse than one. |

## Consequences

- **Good:** one `npm` toolchain; step definitions and app can share nothing but still read alike.
- **Good:** every gate stage has a mainstream tool.
- **Cost:** TypeScript types do not exist at run time; request validation must be explicit at the API edge.
- **Cost:** JavaScript `Date` holds milliseconds only. Instants need a microsecond-safe representation (K-4.8); never pass them through `Date`.

## Revisit when

A team that owns the app long-term standardises on another platform. The HTTP-only acceptance suite makes a rewrite verifiable.
