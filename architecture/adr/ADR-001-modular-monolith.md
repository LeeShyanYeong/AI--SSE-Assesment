# ADR-001: Adopt a modular monolith

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §4 High-level architecture

## Context

The app must deploy from a clean checkout and replay the acceptance fixture locally. Ingestion volume is small. Replacing a telemetry source must close one assignment and open another as one unit. The product will grow (more device types, more tenants), so the code must not become one undivided block.

## Decision

Ship **one deployable process** made of four modules (Asset Management, Telemetry Ingestion, Monitoring, Clock) behind one REST API and one authentication gate, with one PostgreSQL database.

- Each module is a top-level package with a public interface. Other modules call that interface, never its internals.
- A module writes only its own tables (§4.3 of the blueprint lists them).
- Module boundaries are checked by an architecture test (for example ArchUnit, dependency-cruiser or import-linter), not only by convention.

## Alternatives considered

| Option | Why not now |
| --- | --- |
| Microservices (assets, ingestion, monitoring) | Replacement would need a distributed transaction or a saga. More deployables and infrastructure than a local assessment justifies. |
| Unstructured monolith | Fastest to start, but boundaries erode and later extraction becomes a rewrite. |

## Consequences

- **Good:** one command deploys; replacement is an ordinary ACID transaction; one place to debug.
- **Good:** modules can be extracted later along the same seams (Ingestion first, since it scales differently).
- **Cost:** modules deploy and scale together. Boundaries are held by code and tests, not by the network.

## Revisit when

Ingestion needs to scale independently, or separate teams need separate release cycles.
