# ADR-008: Enforce tenant-scoped access in a shared database

- **Status:** Accepted, 2026-12-07
- **Blueprint:** §4, §5, assumption A-3 and A-6

## Context

Each tenant is a separate customer workspace. Tenant B must not read or change Tenant A's assets. Only authentication is built; every authenticated operator is assumed authorised for everything in their own tenant. Strict database-per-tenant isolation is not required.

## Decision

1. **One database, one schema.** Every tenant-owned table carries `tenant_id`.
2. **Tenant comes from the credential, never from the request.** The auth gate resolves the bearer token to a principal `(kind, tenant_id)` and places it in a request-scoped `TenantContext`.
3. **Asset IDs are looked up inside the tenant:** `WHERE tenant_id = :ctxTenant AND asset_id = :assetId`. Scoping lives in one repository layer; no query on tenant data is written without it.
4. **Another tenant's asset is "not found".** Return `404 NOT_FOUND`, the same as an asset that does not exist, so IDs cannot be probed.
5. **Denied means unchanged.** The tenant check happens before any write, inside the same transaction that would write.
6. **Composite foreign keys** include `tenant_id`, so no row can reference a row of another tenant even if code is wrong.
7. **Telemetry is not tenant-addressed.** The telemetry gateway authenticates with its own service credential; a reading reaches its tenant only through the source assignment. Telemetry source IDs are therefore unique across all tenants.
8. **Each endpoint accepts one kind of identity.** Operator endpoints accept operator tokens; `/telemetry/readings` accepts the gateway token. A valid token of the wrong kind is `403 FORBIDDEN`. Without this an operator of Tenant B could post readings for a source of Tenant A. `403` here reveals nothing about any tenant's data: it depends only on the endpoint and the caller's kind.

## Alternatives considered

| Option | Why not now |
| --- | --- |
| Database or schema per tenant | Provisioning, migrations and connection pools per tenant; not required by the business yet. |
| `403 Forbidden` for cross-tenant requests | Confirms the asset exists in another tenant. |
| PostgreSQL row-level security now | Good defence in depth; deferred to keep the first version simple. Schema already supports it. |
| A token or key per device, issued when the inverter is registered | The spec's readings come from a telemetry system that already identifies each device by its ID, and the readings here are simulated. A device credential adds provisioning, storage, rotation and revocation with nothing in the spec or fixture to verify it. Assumption A-16 records the trust placed in the gateway instead. |

## Consequences

- **Good:** simple operations, one migration path, isolation proven by acceptance tests.
- **Cost:** isolation depends on code. Mitigated by the single scoping layer, composite keys and `features/functional/04_tenant_access.feature`.
- **Cost:** `409 SOURCE_IN_USE` tells a tenant that a source ID is taken, possibly by another tenant. Accepted: source IDs are device identifiers issued by the telemetry system, not tenant secrets, and the response names no tenant or asset.

## Revisit when

A contract or regulation requires physical isolation, or one tenant's load affects another.

Devices post readings to this API directly, or more than one gateway exists. Then issue a credential per telemetry source at registration and accept a reading only from the credential bound to its source. Do not revoke the old source's credential at the replacement instant: a reading measured before the replacement is still valid when it arrives later (spec requirement 6), so the assignment window decides validity and the credential needs a grace period.
