# Assessment engine: deliverables and production readiness

Deliverable 18, plus the per-deliverable report the brief asks for. State on 30 Nov 2026. Nothing is committed.

## Verification run (all on this machine, same day)

| Check | Result |
|---|---|
| `pnpm typecheck` | clean |
| `pnpm test` (Vitest) | **268 / 268** in 16 files (230 before Persona 04; +28 engine, +10 migration 0004) |
| `pnpm e2e` (Playwright, production build) | **8 / 8** (+1 code-assessment test; the SQL happy path was fixed, see ENGINE.md A7) |
| `pnpm build` | succeeds |
| `pnpm assess:bundle-check` | 0 hidden markers in 67 client files |
| `pnpm assess:validate` | 4 versions valid |
| `pnpm assess:calibrate` | see [CALIBRATION.md](CALIBRATION.md) (exit 0 required) |
| `pnpm assess:probe` (public Judge0 CE + Extra-CE) | 12 / 12 probes classified correctly, network blocked, version 1.14.0 |

## Per deliverable

DB = database changes, API = HTTP changes. "Provider" = real external integration status.

| # | Deliverable | What was implemented | Main files | DB | API | Tests | Provider | Limitations |
|---|---|---|---|---|---|---|---|---|
| 1 | Existing implementation audit | 7 findings with evidence and resolution | `docs/assessment/ENGINE.md` §1 | — | — | — | — | — |
| 2 | Domain architecture | Definition → attempt → submission → executor → orchestrator → grading → rubric → evidence; state machine | `lib/assessment/types.ts`, ENGINE.md §2–3 | 0004 states | — | lifecycle tests | — | Rubric engine for T3/viva not yet moved behind the new interfaces |
| 3 | Judge0 adapter | Async batch submit/poll, base64, status mapping, infra vs student classification, instance verification | `executors/judge0.ts`, `executors/types.ts` | — | — | 3 tests (fake HTTP) | **Verified live** against public CE/Extra-CE with trivial programs | Not yet run against a production instance |
| 4 | Secure execution workflow | Queue → execute → persist tickets → poll → grade → atomic record; retries; `grading_failed`; requeue same code | `lib/assessment/service.ts`, `drive.ts`, `lib/jobs/handlers.ts` | `execution_state`, `queued/executing` | `POST /api/assess/submit`, `GET /api/assess/attempts/:id` | 5 lifecycle tests | via Judge0 | Cron is daily on Vercel Hobby; immediacy relies on `after()` and the poll nudge |
| 5 | Hidden-test orchestration | Seeded sessions/variants; expected values only server-side; semantic comparison; leak/missingness/fresh-sample probes | `private/order-api.ts`, `private/fraud.ts`, `private/quickkart.ts` | `assessment_results` | — | suite tests | — | — |
| 6 | Authoring structure | Public/private split, case metadata, calibration subjects, validator, checklist | `registry.ts`, `content/`, `private/`, `scripts/assess/validate.ts` | — | — | validator | — | Authoring is code, not a CMS |
| 7 | Versioned definitions | 4 versions with pins; immutable during attempts | `registry.ts`, `0004` | pins + trigger | — | 4 DB tests | — | — |
| 8 | Deterministic grading | Weighted dimensions, all-variants rule, optional cases, competency rule | `grading.ts` | `dimensions`, `score` in results | — | 6 tests | — | — |
| 9 | QuickKart SQL | Hidden tests out of the bundle; dimensions + feedback; hidden samples and seeds no longer shown; visible data from server | `catalog.ts`, `harness.ts`, `visible.ts`, `sql-workspace.tsx`, results page | — | stored grading shape extended | existing grader tests + e2e | sql.js (local) | Generator shuffle is engine-dependent (fix needs `quickkart-gen@2`) |
| 10 | Order Management API | 15-case contract suite, reference model, defective starter, replay harness, page | `private/order-api.ts`, `content/order-api-starter.ts`, `app/assess/code/…` | — | — | 4 suite tests + real-Python starter test | Calibrated on local Python; Judge0 CE language 100 verified | — |
| 11 | AI/ML imbalanced classification | Seeded fraud generator with leaky column, 5-execution probe design, 8 cases, business-capacity threshold, practice data | `private/fraud.ts`, `content/fraud-starter.ts` | — | practice route | 6 suite tests | Extra-CE language 31 verified (numpy 2.0.2, pandas 2.2.3, scikit-learn 1.6.1) | Calibrated locally with scikit-learn 1.8, not 1.6.1 |
| 12 | Evidence integration | L2 only if every tagged case passes; provenance on every row; atomic with result | `evidence.ts`, `record_submission_v2` | `evidence.provenance` | — | 1 unit + 1 DB test | — | — |
| 13 | Student feedback | Worked / failed / weak / next, grounded in cases | `feedback.ts`, `components/assessment-result.tsx` | — | — | 1 test | — | — |
| 14 | Calibration report | References, alternatives, mutants on 2 seed sets; reliability over 8 extra seed sets for ML | `scripts/assess/calibrate.ts`, CALIBRATION.md | — | — | script exits 1 on violation | local executor | Not validated on real candidates |
| 15 | Automated tests | +38 Vitest, +1 e2e, bundle check | `tests/assessment/`, `tests/db/assessment.test.ts`, `e2e/backend.spec.ts` | — | — | all pass | — | Bundle check is a script, not yet in CI (no CI exists) |
| 16 | Execution security report | Live probe, controls, open risks | SECURITY.md | — | — | — | live | see SECURITY.md §3 |
| 17 | Performance and cost report | Measured latencies, execution counts, polling policy | PERFORMANCE.md | — | — | — | live timings | No production traffic yet |
| 18 | Limitations and readiness | This document | — | — | — | — | — | — |

## Credentials still needed

| Variable | Needed for | Without it |
|---|---|---|
| `JUDGE0_URL` (+ `JUDGE0_AUTH_HEADER`, `JUDGE0_AUTH_TOKEN`) | Backend assessment | Page says execution is not switched on; no attempt is minted; nothing is graded |
| `JUDGE0_EXTRA_URL` (+ auth, defaults to the CE values) | AI/ML assessment | Same |
| `SEED_SECRET` (≥ 32 chars) | All hidden datasets | Production refuses to issue attempts |
| `CRON_SECRET` | Background drain | Jobs only run via `after()` and the poll nudge |
| Supabase keys (Persona 03) | Durable storage | Production refuses the ephemeral store |

## Go-live checklist for the assessment engine

1. Apply migration `0004_assessment_engine.sql` **after** deploying this code (same order rule as 0003).
2. Provision Judge0 (self-hosted ≥ 1.13.1 with network disabled, or a licensed plan); set the variables; run `pnpm assess:probe` against it.
3. Re-run `pnpm assess:calibrate` with `PYTHON` pointing at an interpreter matching the Extra-CE libraries (scikit-learn 1.6.1), or run the calibration subjects through the production Judge0 once.
4. Move `lib/assessment/private/` out of the public repository.
5. `pnpm build && pnpm assess:bundle-check` in the deploy pipeline.

## Known limitations

- Answer keys (reference model, solutions, thresholds) are in the public repo.
- Calibration used local Python with scikit-learn 1.8; Extra-CE has 1.6.1. The ML thresholds have margins, but this is not yet measured on the production runtime.
- All four assessments are `internal_pilot`: calibrated against constructed solutions, not against real candidate data. Difficulty, timing and pass marks need a pilot cohort.
- The local executor is not a sandbox and exists only for development and calibration.
- Code assessments have no viva yet; the T3 rubric and viva still live in `lib/services/actions.ts` rather than behind the rubric interface.
- The Order API has no "run on visible data" button (it would need an execution per click); the brief, contract and examples are provided instead. The ML task ships public practice data.
- Rate limits are per server instance.
- Abandoned sessions are not yet measured (attempts simply expire after the TTL).
