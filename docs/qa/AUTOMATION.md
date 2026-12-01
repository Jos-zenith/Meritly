# Test automation and CI gates (Persona 08, deliverable F)

State on 1 Dec 2026. Existing frameworks kept: Vitest (unit and integration, including real migrations on PGlite) and Playwright (end-to-end). No new test dependency.

## 1. Test inventory

| Layer | Where | Tests (declared; `it.each` expands at run time) | Notes |
|---|---|---|---|
| Unit: evidence, competency, readiness | `tests/evidence` | 24 | Persona 06 scenarios |
| Unit: assessment engine | `tests/assessment` | 28 | Persona 04 |
| Unit: AI routing, validation, viva | `tests/ai` | 39 | Persona 05, scripted providers |
| Unit: grader, market, classifier, profile and others | `tests/*.test.ts` | rest | Personas 01–02 |
| Integration: database | `tests/db/*` | 46 | Real migrations 0001–0006 under Supabase-like roles: RLS, grants, triggers, RPCs, erase |
| Integration: services | `tests/backend/*` | 25 | Attempt lifecycle, infrastructure faults, idempotency |
| Design freeze and Home | `tests/ux` | 10 | Persona 07 |
| **QA regressions** (new) | `tests/qa/sql-resources.test.ts`, `tests/qa/ai-failures.test.ts` | 10 | QA-005, QA-006, QA-022, AI outage |
| **Total unit + integration** | | **361 in 26 files** | was 351 in 24 |
| E2E: product | `e2e/happy-path`, `backend`, `experience` | 14 | Existing |
| **E2E: journeys** (new) | `e2e/journeys.spec.ts` | 6 | A–F, server-side consequences |
| **E2E: security** (new) | `e2e/security.spec.ts` | 8 | IDOR, mass assignment, races, malicious SQL, body size, id exposure, headers, abuse |
| **Total e2e** | | **28** | was 14 |
| **Data invariants** (new) | `pnpm qa:invariants` | 10 rules | Over the whole store |
| **Secret scan** (new) | `pnpm qa:secrets` | 8 patterns | Values never printed |
| Content gates | `assess:validate`, `assess:bundle-check`, `evidence:validate`, `ai:eval` | 4 scripts | Existing |
| Manual / diagnostic | `qa:load`, `qa:perf`, `qa:sql-probe`, `qa:grader-burst`, `ux:capture` | 5 scripts | Not in CI (timing-dependent) |

`e2e/security.spec.ts` and `e2e/journeys.spec.ts` create accounts and erase data, so they skip themselves unless the target is local or `QA_STAGING=1` is set (`e2e/support/local-only.ts`).

## 2. CI (`.github/workflows/ci.yml`)

Deterministic only: no secrets, no network services. AI runs through test doubles and the offline evaluation; the app runs on the local store.

| Job | Gates (fail the build) |
|---|---|
| `checks` | secret scan → typecheck → unit + integration (includes migrations, RLS, design freeze, QA regressions) → `assess:validate` → `evidence:validate` → `ai:eval` (dev set) → `pnpm audit --prod` at **critical** (high is a warning: QA-014) |
| `build-e2e` (after `checks`) | build → hidden-content bundle check → seed demo → all e2e (journeys, security, experience, backend) → `qa:invariants` over the data the run produced; Playwright results uploaded on failure |

Expected duration: about 4 min (`checks`) + 6 min (`build-e2e`), based on local timings (unit 66–70 s, build 82 s, e2e about 2 min).

**Status: written and YAML-validated, not yet executed on GitHub** (the repository has no commits beyond the first; nothing is pushed). The first run may surface environment differences (Linux paths, fonts in screenshots). Fix those before treating CI as a gate.

**Not gated yet:**
- **Linting:** no ESLint config exists (QA-019).
- **Live checks:** `ai:eval --live`, `assess:probe`, Supabase staging tests. Put them in a separate `workflow_dispatch` workflow with environment secrets once credentials exist.
- **Migration validation against Supabase:** PGlite covers syntax and behaviour; a `supabase db lint` / `db diff` step needs the CLI and a project.

## 3. Rules for keeping it honest

- A fixed P0–P2 defect lands with a test that fails before the fix (QA-001/003/004/005/006/022 do; QA-022's late-timer case was checked against the old code).
- Do not mark a test skipped to make CI green; the only skip is the production guard on destructive specs.
- Tests that need an external service belong in the dispatch workflow, never in CI with a mock pretending to be the service.
- When a business rule changes (another persona's area), update its test in the same change. Persona 08 tests assert security and integrity properties, not rule values.
