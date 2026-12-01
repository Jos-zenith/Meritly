# Meritly assessment engine

Persona 04 deliverables 1–8, 12 and 13: the audit of what existed, the domain architecture, the execution workflow, hidden-test orchestration, authoring, versioning, deterministic grading, evidence integration and feedback. Companion documents: [CALIBRATION.md](CALIBRATION.md), [SECURITY.md](SECURITY.md), [PERFORMANCE.md](PERFORMANCE.md), [READINESS.md](READINESS.md).

## 1. Audit of the existing implementation (before this work)

Checked against the code at the start of Persona 04 (after Persona 03's backend work).

| # | Finding | Evidence | Impact | Resolution |
|---|---|---|---|---|
| A1 | **Hidden tests shipped to every browser.** `lib/tasks/catalog.ts` imported `T1_TESTS`/`T2_TESTS` (oracles, trap switches, mistake signatures with their diagnosis hints) and was imported by the client `sql-workspace.tsx`, which also called `runVisible` from the harness. | `git show HEAD:lib/tasks/catalog.ts` lines 4, 23, 76, 101 | A student could read every hidden check and the exact signature of each known mistake in the JS bundle. | Split public/private: `catalog.ts` now holds only public metadata (`hiddenTestCount`); oracle, hidden tests and harness are `import "server-only"`. The browser gets the visible expected output and visible tables as data. Enforced by `pnpm assess:bundle-check` (0 markers in 67 client files). |
| A2 | **Results page showed hidden data.** Failed tests rendered "Expected vs your result" rows from a hidden dataset, and the header printed the hidden seeds. | `git show HEAD:app/results/[submissionId]/page.tsx` lines 34, 109–113 | Expected rows of unseen datasets were disclosed; with the public generator, a disclosed seed regenerates the whole dataset. | New gradings are stored through `studentSafe()` (no seeds, no samples, no numeric deltas). The page no longer renders expected samples or seeds even for historical rows (they remain in the immutable record but are not displayed). |
| A3 | **Diagnosis hints could carry hidden numbers** (deltas between expected and actual on a hidden dataset). | `harness.ts` `diagnose()` | Partial leak of hidden values. | Hints are student-safe text; numeric deltas go to a raw-only `detail` field that is stripped before storage. |
| A4 | **No version pinning.** Attempts referenced `task_id` and a grader version string only. | `0003` schema | Changing a suite mid-attempt would silently change what the student is graded against. | Migration 0004: every attempt pins assessment id, version, suite, dataset generator, grading rules and executor; a trigger makes pins, seeds and the saved answer immutable. |
| A5 | **Score = passed/total test count.** No dimensions, no weights, no rationale. | `SqlGrading` | A trivial test counted as much as a business-critical one. | Versioned `GradingRules` with weighted dimensions and stated rationale (section 5). The evidence rule was already right and is preserved. |
| A6 | **No code execution.** Only SQL (sql.js), writing, and the audit. Backend and AI/ML pathways had no practical assessment. | repository | Two of three pathways could only be "claimed". | Judge0 adapter, asynchronous lifecycle, Order Management API and imbalanced-classification assessments. |
| A7 | **Cross-engine dataset drift (found in e2e during this work).** The generator shuffles with `sort(() => r() - 0.5)`, whose result depends on the JS engine. Chromium and Node produced different visible datasets for the same seed once the expected output moved server-side. | e2e failure 30 Nov 2026 (63 rows vs 63 rows, different ids) | Visible check would say "doesn't match" for correct queries. | The browser no longer regenerates data: the server sends the visible tables. Hidden grading runs only on the server, so pinned versions are unaffected. A future `quickkart-gen@2` should use a Fisher–Yates shuffle (needs a new dataset version; never change it in place). |

Preserved: the SQL guard, sql.js execution, the three-hidden-dataset design, single-trap tests, signature-based diagnosis, the "every tagged test must pass" evidence rule, and the Persona 03 attempt/idempotency contracts.

## 2. Architecture

```
Definition (registry, versioned)            lib/assessment/registry.ts, types.ts   public
   │  pinned at issue
Attempt / Session (Persona 03 + 0004 pins)  lib/services/attempts.ts, lib/assessment/service.ts
   │  student submits (answer saved first)
Submission  ───────────────►  Executor (runs untrusted code)       lib/assessment/executors/*
                                 judge0.ts   production (CE / Extra-CE, async, batched)
                                 local.ts    development + calibration only, refused in production
                                 sql.js      SQL (in-process, guarded)
   │  outputs only
Test orchestrator (hidden, per assessment)  lib/assessment/private/*               server-only
   │  CaseRun[] per case per hidden variant
Grading engine (pure, deterministic)        lib/assessment/grading.ts
   │  DeterministicGrade (student-safe)
Rubric engine (AI, separate, never overrides) lib/services/actions.ts (T3 / viva)   unchanged
   │
Evidence adapter                            lib/assessment/evidence.ts
Feedback                                    lib/assessment/feedback.ts
   │
record_submission_v2 (one transaction): submission + evidence(provenance) + assessment_results (raw, service-only) + attempt → graded
```

Separation that matters: executors never see expected outputs; orchestrators never trust executor verdicts as scores; the grading engine never sees raw output; the AI rubric is a separate step that cannot change a deterministic result.

## 3. Lifecycle and states

```
issued ──submit──► queued ──worker──► executing ──outputs──► graded
  │                  ▲                    │
  │                  │ resubmit           ├── provider fault, retryable ──► (job retry, backoff)
  │                  └── grading_failed ◄─┴── retries exhausted / non-retryable infra
  └── expires_at passes ──► expired          (SQL path: issued ──► grading ──► graded | grading_failed)
```

- **issued**: server mints the attempt and pins the version. Hidden seeds = HMAC(SEED_SECRET, attempt id); only a commitment is stored.
- **queued**: answer and its SHA-256 saved; a durable `assessment.execute` job is enqueued (idempotency key per run). HTTP 202.
- **executing**: tickets (Judge0 tokens) are persisted in `execution_state` **before** polling, so a crash or timeout re-polls instead of re-executing.
- **pending**: results not ready within the 40 s worker budget → follow-up job 5 s later.
- **graded**: written atomically by `record_submission_v2`. Re-running is a no-op.
- **grading_failed**: infrastructure only (provider 5xx/timeout/internal error, missing executor, seed-commitment mismatch). Never a student failure, never evidence. Resubmitting requeues the **same saved code** in the same attempt.
- Student-attributable outcomes (compile error, runtime error, time/memory/output limit, invalid output, wrong output) are case failures inside a completed grade.

## 4. Contracts

### HTTP

| Route | Purpose | Notes |
|---|---|---|
| `POST /api/assess/submit` `{attemptId, code}` | Save code, queue execution | 202 `{status, submissionId, message}`. 404 unknown/foreign attempt, 413-class `code_too_large` (> 64 KB), 409 `attempt_expired`, 503 `execution_unavailable` (nothing saved). Rate limit 10/min/user. Runs due jobs right after the response (`after()`). |
| `GET /api/assess/attempts/:id` | Poll own attempt | Owner only. Nudges the job runner if the attempt has not moved for 45 s. |
| `GET /api/assess/practice/ml.fraud_imbalanced?file=train\|stdin` | Practice data | Fixed public seed, never a graded dataset. |
| `POST /api/sql/submit` | SQL (unchanged contract) | Now stores dimensions + feedback alongside the legacy test list. |
| `GET /api/jobs/drain` | Cron worker | Also runs `assessment.execute` jobs. |

### Pages

- `/assess`: SQL tasks plus a **Code assessments** section (Backend, AI/ML).
- `/assess/code/[assessmentId]`: brief, requirements, I/O contract, examples, scoring dimensions, competencies; Python editor; honest "execution not switched on" state when no executor is configured (no attempt is minted, submit disabled). `?attempt=` resumes a running or failed attempt after reload.
- `/results/[id]`: code results (score, dimensions, feedback, per-case variant results, competency impact); SQL results gain dimensions and feedback, lose hidden samples and seeds.
- Passport and journey show code evidence as test-verified.

### Data (migration `0004_assessment_engine.sql`)

- `assessment_attempts`: `assessment_id, assessment_version, suite_version, dataset_version, grading_version, executor, execution_state`; states `queued, executing, cancelled`; kind `code`; answer ≤ 65 536 chars; `attempts_version_pinned` (NOT VALID, so legacy rows stay); trigger `meritly_attempt_pins` blocks changes to pins, seeds commitment, owner, task and saved answer.
- `submissions.kind` allows `code`; `evidence.provenance jsonb`.
- `assessment_results`: raw outcomes per graded attempt (executions, verdicts, provider tokens, stderr heads, ML metrics). Service role only; immutable except during erasure.
- `record_submission_v2(owner, attempt, submission, evidence, result)`: atomic, idempotent per attempt, allowed from `grading | executing | grading_failed`.
- `erase_user` also deletes `assessment_results`.

## 5. Versioned definitions and authoring

An `AssessmentVersion` (`lib/assessment/types.ts`) holds: id + semver, status (`draft | published | deprecated`), validity (`draft | internal_pilot | calibrated | deprecated`), pathway, objective, context, difficulty, prerequisites, competencies, instructions, I/O contract, examples, time, executor + Judge0 language id and instance, limits, suite and dataset versions, grading rules (dimensions, weights, rationale, pass mark), starter.

| Version | Executor | Cases | Dimensions (weight) | Pass |
|---|---|---|---|---|
| `da.quickkart.clean@1.0.0` (T1) | sql.js | 5 | data quality .6, business rules .2, end to end .2 | 80 |
| `da.quickkart.revenue@1.0.0` (T2) | sql.js | 8 (1 optional stretch) | functional .3, aggregation integrity .25, data quality .2, business rules .1, end to end .15 | 80 |
| `be.order_api@1.0.0` | Judge0 CE, Python 3.12 (id 100) | 15 | functional .25, validation .15, business rules .2, consistency .2, security .2 | 80 |
| `ml.fraud_imbalanced@1.0.0` | Judge0 Extra-CE, Python for ML (id 31) | 8 | contract .1, fraud-class performance .35, no leakage .25, robustness .15, reproducibility .15 | 75 |

All four are `internal_pilot`: calibrated against reference, alternative and defective solutions, not yet against real candidates.

**Adding an assessment or a version (checklist)**
1. Never edit a published version's cases, data generator or weights. Add a new version (`1.1.0`) and publish it; open attempts stay on their pinned version.
2. Public part in `registry.ts` (+ starter in `content/`). Hidden part in `private/<id>.ts` with `import "server-only"`: case metadata (`CaseMeta`: id, category, dimension, points, competencies, student-safe `checks`/`on_fail`), seeded input generation, server-side expected values, `buildJobs`, `evaluate`, `grade…`.
3. Register the suite in `service.ts` `SUITES` (code) or `private/quickkart.ts` (SQL).
4. Add reference, ≥ 1 structurally different valid alternative, and one mutant per important case to `private/calibration/`.
5. `pnpm assess:validate` (weights, dimensions, competency coverage, canonical competency ids) and `pnpm assess:calibrate` (must exit 0), then `pnpm build && pnpm assess:bundle-check`.
6. Claim only competencies a case actually tests; the validator refuses the rest.

## 6. Hidden-test orchestration

- **SQL**: 3 hidden datasets per attempt from HMAC seeds; each test switches on one trap; the TypeScript oracle computes expected tables; comparison ignores row order and column case with 0.01 tolerance.
- **Order API**: each case is a seeded *session* (catalog + request sequence). The sandbox receives the student's code + an appended replay harness + sessions (requests only). It prints one marked line per case. Expected responses come from a TypeScript reference model of the contract, computed on Meritly's server, and never enter the sandbox. Comparison is semantic: status code + documented fields; list identity and order; error codes. Two variants per attempt, all cases of a variant in one execution, both in one batch. A case printed twice (forgery attempt) invalidates the variant.
- **ML**: five executions in one batch: V0 standard scoring set, V0r identical rerun (reproducibility), V1 = V0 with the post-order `chargeback_filed` column filled with noise (a non-leaky model gives byte-identical predictions), V2 heavy missingness, V3 fresh train and scoring sample from the second seed. Labels of scoring sets never leave the server; metrics (recall, precision, F1, ROC-AUC via Mann–Whitney, balanced accuracy, flag rate) are computed server-side. Thresholds come from calibration ([CALIBRATION.md](CALIBRATION.md)) and a stated business constraint (review capacity 10 %).

## 7. Deterministic grading (`lib/assessment/grading.ts`)

- A case passes only if **every** hidden variant passes. No runs is a failure.
- Dimension score = points of passed scored cases ÷ points of scored cases in the dimension; overall = Σ weight × dimension score, reported 0–100 at 1 dp.
- Optional (stretch) cases never lower the score; not attempting one leaves its competency "not assessed".
- Same outcomes + same rules → identical grade (unit-tested).
- AI never changes a deterministic result: T3 writing and the viva are separate, labelled AI-assessed steps.

## 8. Evidence integration (`lib/assessment/evidence.ts`)

- Competency **passed → L2 Applied** only if every case tagged with it passed on every variant; any failure → L0 `failed`; untested → no row. The percentage is never converted into a level.
- Each row carries provenance: assessment id and version, suite, dataset, grading version, executor, attempt id, score, cases.
- Written in the same transaction as the submission and raw result, so evidence never exists without its result. Source kind `code` counts as test-verified on the passport.

## 9. Student feedback (`lib/assessment/feedback.ts`)

Built only from the grade: what worked (case `checks`), what failed (failure class text + case `on_fail` + SQL signature hints), demonstrated and weak competencies, next steps from the learning library, weakest dimension. A crash affecting every case is reported as the single root cause. No hidden inputs, expected values or AI text.
