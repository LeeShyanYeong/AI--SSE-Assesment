# Acceptance spec (BDD)

Functional and non-functional requirements as Gherkin scenarios. Written to be automated in the build phase with Cucumber; no step definitions exist yet.

```text
features/
  fixture/      the assessment fixture, row for row
  functional/   FR-1 … FR-7, one file per requirement area
  nfr/          NFR-1 … NFR-5
```

## Tags

| Tag | Meaning |
| --- | --- |
| `@fixture` | The spec's acceptance fixture, verbatim. |
| `@FR-1` … `@FR-7` | Spec requirements 1–7. |
| `@NFR-1` … `@NFR-5` | Blueprint §1.2. |
| `@beyond-spec` | Behaviour this design adds on top of the spec. |
| `@performance` | Latency probe; run on its own. |

## Step vocabulary

Every scenario uses only these phrases. Times like `10:08` are UTC on one fixed fixture day.

| Phrase | Meaning |
| --- | --- |
| `the clock is 10:21` | Set the app's test clock (blueprint §8.4). |
| `Tenant A registered A1 with source S1` / `Tenant A registered:` | Register under the tenant's seeded plant; must succeed. |
| `Tenant A registers …` / `replaces the source of A1 with S4` | The action under test; outcome asserted by the next step. |
| `readings arrive:` | Post each row. `arrival` sets the clock first; optional `expect` is `accepted` (201), `duplicate` (200), `rejected` (422) or `invalid` (400); optional `code` is the error code. |
| `latest readings are:` | Check `/latest` per row; optional `at` sets the clock first; blank `kW`/`measured` mean null. |
| `history of A1 is:` | Exact history, oldest first. |
| `A1 has assignments:` / `has one active source S4` | Check the asset's source windows; blank `to` means still active. |
| `the request is denied` | `404 NOT_FOUND` (cross-tenant, ADR-008). |
| `it is rejected with 409 SOURCE_IN_USE` | Status and error code. |

State is read as Tenant A unless a table has a `tenant` column. Each scenario starts from the seed: Tenant A owns plant `P-A`, Tenant B owns plant `P-B`, no inverters.
