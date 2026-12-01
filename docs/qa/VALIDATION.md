# Product validation (Persona 08, deliverables B and D; phases 4, 5, 7, 9)

State on 1 Dec 2026, local production build, AI provider and Judge0 not configured (as in every environment so far). Test students are created by the tests; no real student data was touched.

## 1. End-to-end journeys (deliverable B)

`e2e/journeys.spec.ts` (6 tests) adds server-side checks to the existing specs (`happy-path`, `backend`, `experience`). Each journey asserts the *consequence* of a step (records, evidence, claims), not only what the page shows.

| Journey | Result | What was verified | Not verifiable here |
|---|---|---|---|
| **A. New student** | Pass | Onboarding → profile (`target_role`) → Home → gap map requirements → assessment list; sign-out, then recovery on a new browser restores the same account; an unknown key is refused. | Supabase registration, email verification, session expiry (QA-010) |
| **B. Practical assessment** | Pass | Reference 5/5; **three syntactically different correct queries all 5/5** (`NOT EXISTS`, `GROUP BY` + `IIF`, boolean flag in lower case); two wrong queries 3/5; empty, syntax-error and DML submissions rejected without 5xx. An infrastructure fault becomes `grading_delayed` (503, answer kept, retried), never a student failure (`tests/backend/services.test.ts`). **Under load this rule was broken: correct answers were failed by false time-outs (QA-022, P1, fixed).** | Code assessments on real execution (QA-012) |
| **C. Evidence progression** | Pass | Submission persisted with 5/5 → evidence rows citing that submission → every non-claim row cites one of the student's own submissions; claims are L0 with no source → T1 capped at L1 → gap map "below the target level", 0 of 5 critical met → public Passport claims verify as `valid` at level 1. | — |
| **D. Roadmap** | Pass | After new evidence the roadmap re-plans itself and says why ("Roadmap updated because… New evidence: …"); an L1 result against an L2 target is not marked done, before or after a forced regeneration. | — |
| **E. Viva** | Pass | Viva on a real submission; with no provider, a grounded template question; an injection-style answer is saved unscored; evidence byte-identical before and after; no L3; the viva page reloads into the same session. The full AI-on lifecycle runs with test doubles (`tests/ai/viva.test.ts`). | Real model behaviour (QA-011) |
| **F. Passport** | Pass | Public → claim verifies (200); made private → 404 and the page says private; public again, then account erased → claim 404, Passport 404, share link no longer shows the student. | — |

Existing journeys re-run unchanged: core loop, demo, verification, share-link lifecycle, idempotency, read-only demo, code-assessment honesty, mobile layout, Home, levels, not-found, keyboard.

## 2. Assessment integrity (phase 4)

| Check | Result |
|---|---|
| Hidden tests / expected rows / seeds in pages or bundles | Absent (`assess:bundle-check`; results page renders no hidden samples since Persona 04) |
| Reference solutions exposed | **Yes, in the public repository (QA-007)** |
| Client-side grading manipulation, direct score submission | Not possible: grading happens on the server only; forged fields ignored |
| Replay, duplicate completion, concurrent submits | One submission per attempt; replays return it |
| Attempt / session id manipulation | Another student's attempt id → 404; unknown → 404; old seed+signature contract → 400 |
| Version mismatch, dataset variant manipulation | Versions pinned per attempt (migration 0004 trigger); seeds are server-side HMAC, never accepted from the client |
| Timeouts, resource exhaustion | 2 s time limit, confirmed by a re-run before it counts (QA-022); 256 MB memory limit (QA-005) |
| Equivalent valid solutions | Accepted (journey B) |
| NULL, duplicates, join fan-out, boundaries, aggregation | Covered by the hidden suites' design (Persona 04 calibration: 64 runs, 0 violations) and `tests/grader.test.ts`; not re-derived here |
| Execution failure ≠ zero score | Verified (unit, `grading_delayed`) |
| Backend / AI-ML assessments | Harnesses validated offline (`assess:validate`); never executed for real (QA-012) |

## 3. Evidence and readiness integrity (phase 5)

`pnpm qa:invariants` checks ten invariants over **every student in the local store**. It uses the engine's own contracts. First run: 155 students, 1,330 evidence rows, 261 claims. Final run (after the load and e2e runs added test accounts): **368 students, 3,136 evidence rows, 349 submissions, 773 claims**. Zero violations both times.

| Invariant | Result |
|---|---|
| I1 every assessed evidence row cites an existing submission of the same student | 0 violations |
| I2 self-reported claims are L0 and cite nothing | 0 |
| I3 no duplicate evidence per submission × competency × source | 0 |
| I4 every assessed row names a defined competency (claims: a taxonomy skill) | 0 |
| I5 every Passport claim is backed by accepted evidence present in the ledger | 0 |
| I6 no level above the cap of the assessment that supports it | 0 |
| I7 no L3 without a viva in its support | 0 |
| I8 every readiness result has a pathway, state, requirements and rule versions | 0 |
| I9 no orphaned records | 0 |
| I10 a level never exceeds what its own support carries | 0 |

The checker was mutation-tested: a copy of the store with four injected faults (a forged L2 row citing another student's submission, a duplicate row, an L1 "claim", an orphan viva) produced exactly those four violations and exit 1. The forged row also produced **no new claim**, so the engine independently ignores evidence that cites another student's work. CI runs the checker over the data the e2e suite produces.

Readiness distribution (final run): not assessed 132, building foundations 234, approaching 1, meets 1 (the seeded demo student). The invariants check consistency, not correctness of grades: the 42 load-time false failures (QA-022) are consistent records of wrong grades. Confidence and level are separate fields throughout; missing evidence is reported as "not yet demonstrated" (Persona 06 scenarios, `tests/evidence/scenarios.test.ts`, 24 tests).

## 4. AI reliability (deliverable D)

No live model call has ever been made (QA-011), so everything below is behaviour around the model, verified with scripted providers. It says nothing about model quality.

| Failure / attack | Behaviour | Test |
|---|---|---|
| Invalid / malformed structured output | One corrective retry, then `invalid_output`; never stored as data | `tests/ai/governance.test.ts` |
| Semantically wrong output (e.g. calls failing work correct, quotes absent text) | Rejected, retried, stored as invalid | governance, features |
| Refusal | Final; no retry, no score | governance |
| Truncated (token limit) | Retried with a conciseness hint | governance |
| Provider error / outage | Other tier once; graded evaluations pinned (no fallback) | governance |
| **Provider hang (timeout)** | **Cut off at 40 s as `provider_error`, logged `timeout` (QA-006)** | `tests/qa/ai-failures.test.ts` |
| **Outage in the middle of a viva** | **Template question, answer saved as `unavailable`, no score; submission, evidence and earlier turns unchanged** | `tests/qa/ai-failures.test.ts` |
| Rate limit | Per session per hour; per user and address on routes (QA-001) | governance, `e2e/security.spec.ts` |
| Prompt injection in JDs, answers, explanations | Flagged; quotes from flagged spans rejected; turn held for review, no pass, no evidence | governance, viva, features |
| Hidden-content extraction via viva | Prompts never contain hidden tests or expected rows (prompt construction reviewed); only the student's submission and visible check outcomes | `tests/ai/viva.test.ts` (template grounding) |
| JD: ambiguity, contradictions, unsupported claims | Rule-flagged; model-only mappings are only "suggested"; matcher wins conflicts | features |
| Recommendations: invented courses / links, ungrounded "why" | Validator rejects them; "why" must cite observed failures | features |
| Offline evaluation | `pnpm ai:eval` passes on the dev set; **holdout never run** | — |

AI failure cannot corrupt records: grading is deterministic and stored before any AI step; AI outputs live in `ai_evaluations` (append-only) or viva turns; evidence from AI stays provisional until a person accepts it (`pnpm evidence:review`).

## 5. Accessibility (phase 9)

Persona 07's measurements stand (overflow 0, heading skips 0, unnamed controls 0, keyboard order verified, solid-tag contrast fixed). Independent checks here:
- **Status messages:** six components rendered errors that screen readers never announced → `role="alert"` (QA-015, no visual change). Ten other components already used live regions.
- **Reduced motion:** the only animations (card hover, skeleton shimmer) are disabled under `prefers-reduced-motion`.
- **Contrast:** primary button 3.6:1 remains (QA-016, owner decision).
- **Not done:** a screen-reader pass with NVDA or VoiceOver, and an automated axe audit (no axe dependency; adding one is a reasonable next step).

## 6. Data consistency (phase 7)

**The job-posting numbers.** The source of truth is the committed `data/jd/jd_structured.jsonl` (155 rows), and every number reconciles against it:
- **155** = fresher postings kept after deduplication and the fresher filter.
- **146** = those in the four covered roles: DA 62, AI/ML 35, Backend 28, Frontend 21. This is the number the product uses.
- **9** = outside the covered roles.
- **113** = the role total before a title-classifier bug was fixed (ARCHITECTURE.md §15). A page showing 113 is running pre-fix code; the live deployment is the first commit (QA-013).
- **278** = Persona 02's segmented intelligence pipeline, which keeps all valid unique postings, not only fresher ones (`docs/intel/ENGINE.md`).

No number was changed.

**Cross-surface consistency.** Home, gap map, roadmap, results and Passport all read the evidence engine's single derivation (`studentEvidence`). Journeys C and D check that they agree on one student. The invariants check the store.
