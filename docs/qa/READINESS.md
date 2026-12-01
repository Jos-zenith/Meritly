# Production readiness (Persona 08, deliverable H)

State on 1 Dec 2026. Verified on a local production build; nothing deployed, nothing committed. Supporting reports: [BASELINE](BASELINE.md) · [VALIDATION](VALIDATION.md) · [SECURITY](SECURITY.md) · [PERFORMANCE](PERFORMANCE.md) · [AUTOMATION](AUTOMATION.md) · [DEFECTS](DEFECTS.md).

## Decision

| Target | State |
|---|---|
| **Production** | **Blocked** |
| **Limited pilot** (one cohort, Data Analyst pathway, SQL assessments, AI off) | **Conditional**: ready once the five conditions below are met |

**Why production is blocked:**
- Verified Passport claims can be earned by copying the reference solution published in the public repository (QA-007).
- The production data path (Supabase auth, RLS, RPCs) has never run against a real project (QA-010).
- No live AI or code-execution run has ever happened (QA-011, QA-012).
- The live deployment is the first commit, so none of the integrity, evidence or security work is deployed (QA-013).

Each of these is a missing fact or an open P1, not a matter of polish.

**Why a limited pilot is close:** the core loop holds up under adversarial testing:
- six journeys end to end, with server-side checks;
- cross-student isolation;
- forged scores ignored;
- duplicate and concurrent submissions safe;
- malicious SQL contained;
- evidence invariants clean across 368 students;
- AI failures degrade without corrupting records.

The one P1 found in the core loop (QA-022, correct answers failed under load) is fixed and regression-tested.

## Conditions for a limited pilot

1. **QA-007:** move reference solutions and hidden suites out of the public repository and issue new T1/T2 dataset versions. Until then, label Passport claims "pilot, not for hiring decisions".
2. **QA-013 + QA-010:** deploy the current code on Supabase (migrations 0001–0006 applied), with `SEED_SECRET` set on every environment (QA-020). Run `tests/db` scenarios and `e2e/security.spec.ts` + `e2e/journeys.spec.ts` against that staging project (`E2E_BASE_URL=… QA_STAGING=1 pnpm e2e`). All must pass.
3. **QA-008/QA-009:** no public deployment on the local store (`MERITLY_ALLOW_EPHEMERAL_STORE` must stay unset).
4. **CI green on GitHub:** commit, push, and let `.github/workflows/ci.yml` pass once (it has never run).
5. **Load on staging:** `qa:load` profile for the cohort size (allowing a staging target), with no wrong grades (`qa:invariants` plus the reference-solution check) and p95 under 5 s for Home, gap map and submit.

AI features stay off for the pilot unless an API key is added together with a provider spend limit, and `pnpm ai:eval --live` (including the holdout once) has been run and reviewed.

## Before production (in addition)

QA-011/012 live runs with results recorded; QA-014 dependencies (remove `linkedin-jobs-api`, zod ≥ 4.6.6, pin the SDK); QA-018 shared rate-limit store; QA-004 script CSP; QA-016 contrast decision; QA-017 generic sign-in errors; QA-019 linting; a screen-reader pass; QA-023 confirmed absent under staging load.

## 1. Evidence summary

| Area | Result |
|---|---|
| Unit + integration | **361 / 361** (26 files), including real migrations on PGlite, RLS, design freeze, QA regressions |
| End-to-end | **28 / 28**: journeys A–F, 8 security tests, 14 existing product tests |
| Content and data gates | bundle check, assessment and evidence validation, offline AI evaluation, **invariants I1–I10: 0 violations over 368 students / 3,136 evidence rows / 773 claims**, secret scan clean |
| Typecheck · build | pass |
| Load (local store) | about 10 concurrent students OK; 40 saturate it (QA-009). Production path unmeasured |
| Accessibility | Persona 07 measurements plus status messages fixed; contrast decision open |

## 2. Defects by state

| | P0 | P1 | P2 | P3 | P4 |
|---|---|---|---|---|---|
| Found (23) | 0 | 5 | 9 | 8 | 1 |
| Fixed by Persona 08 | — | 2 (QA-001, QA-022) | 4 (QA-003/004/005/006) | 2 (QA-002, QA-015) + 2 partly (QA-017, QA-019) | — |
| Open | 0 | 3 (QA-007, QA-008*, QA-009*) | 5 (QA-010–013, QA-023 monitoring) | 4 + 2 partly | 1 |

\* deployment-dependent; P3 when the local store is not public.

## 3. What Persona 08 changed (record of modifications)

| File | Change | Defect |
|---|---|---|
| `lib/api.ts` | per-address rate limit alongside per-user; streamed 512 KB body cap (`readJson`, 413) | QA-001, QA-003 |
| `app/api/ai/check/route.ts` | rate limit | QA-001 |
| `app/api/session/{restore,email,demo}/route.ts`, `app/api/viva/[id]/answer/route.ts`, `middleware.ts` | body cap, address limits, `Secure` cookies on HTTPS | QA-001/002/003/017 |
| `next.config.ts` | security headers, `poweredByHeader: false` | QA-004 |
| `lib/grader/runner-node.ts` | memory watchdog; time-outs confirmed by re-run; late-timer → infrastructure fault; worker concurrency cap; bounded start-up and termination; diagnostics | QA-005, QA-022, QA-023 |
| `lib/llm/client.ts` | 40 s deadline per structured call; `timeout` error class | QA-006 |
| 6 components | `role="alert"` on error messages | QA-015 |
| `tests/qa/*`, `e2e/security.spec.ts`, `e2e/journeys.spec.ts`, `e2e/support/local-only.ts` | new tests | — |
| `scripts/qa/*`, `package.json` (`qa:*`) | invariants, secret scan, SQL probe, perf breakdown, load, grader burst | — |
| `.github/workflows/ci.yml` | CI gates | QA-019 |
| `docs/qa/*` | these reports | — |

No business rule, assessment content, evidence rule, readiness rule, colour, font or layout was changed. The local store accumulated test accounts (`.data/`, gitignored); 42 load-test submissions there carry wrong grades from before the QA-022 fix (see DEFECTS.md).

## 4. Not verified (stated plainly)

Supabase in operation; the live deployment; any real AI model output, latency or cost; code execution on Judge0; behaviour on Linux CI; screen-reader use; performance beyond one laptop. Mocks and PGlite are strong evidence of *logic*, not proof of the integrations.
