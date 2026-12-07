# ADR-008: Enforce tenant-scoped access in a shared database

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §4, §5, assumption A-3 and A-6

## Context

Each tenant is a separate customer workspace. Tenant B must not read or change Tenant A's assets. Only authentication is built; every authenticated operator is assumed authorised for everything in their own tenant. Strict database-per-tenant isolation is not required.

## Decision

1. **One database, one schema.** Every tenant-owned table carries `tenant_id`.
2. **Tenant comes from the credential, never from the request.** The auth gate resolves the bearer token to `(user, tenant_id)` and places it in a request-scoped `TenantContext`.
3. **Asset IDs are looked up inside the tenant:** `WHERE tenant_id = :ctxTenant AND asset_id = :assetId`. Scoping lives in one repository layer; no query on tenant data is written without it.
4. **Another tenant's asset is "not found".** Return `404 NOT_FOUND`, the same as an asset that does not exist, so IDs cannot be probed.
5. **Denied means unchanged.** The tenant check happens before any write, inside the same transaction that would write.
6. **Composite foreign keys** include `tenant_id`, so no row can reference a row of another tenant even if code is wrong.
7. **Telemetry is not tenant-addressed.** The telemetry gateway authenticates with its own service credential; a reading reaches its tenant only through the source assignment. Telemetry source IDs are therefore unique across all tenants.

## Alternatives considered

| Option | Why not now |
| --- | --- |
| Database or schema per tenant | Provisioning, migrations and connection pools per tenant; not required by the business yet. |
| `403 Forbidden` for cross-tenant requests | Confirms the asset exists in another tenant. |
| PostgreSQL row-level security now | Good defence in depth; deferred to keep the first version simple. Schema already supports it. |

## Consequences

- **Good:** simple operations, one migration path, isolation proven by acceptance tests.
- **Cost:** isolation depends on code. Mitigated by the single scoping layer, composite keys and `features/functional/04_tenant_access.feature`.

## Revisit when

A contract or regulation requires physical isolation, or one tenant's load affects another.
