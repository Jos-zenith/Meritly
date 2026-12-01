# Assessment performance and cost report

Deliverable 17. Measured on 30 Nov 2026. There is no production traffic yet: the figures are from live probes, local calibration runs and tests, and say which is which.

## Measured latency

| Path | Measurement | Source |
|---|---|---|
| SQL grading (T1, all hidden tests × 3 datasets, sql.js in Node) | 0.2–0.7 s per attempt | calibration runs |
| Judge0 CE, trivial Python program, submit → result | 1.33–1.37 s (TLE probe 2.1 s with a 2 s CPU limit) | `pnpm assess:probe`, live |
| Judge0 Extra-CE, trivial Python program | 1.33–1.39 s | live |
| scikit-learn import on Extra-CE | ~2.7 s CPU (a 2 s limit timed out) | live probe |
| Order API attempt (2 executions, local Python) | 0.2–0.4 s total | calibration |
| Fraud ML attempt (5 executions, local Python, 3 in parallel) | 15–17 s total, ~4–5 s per execution | calibration |
| Code lifecycle overhead (queue → execute → grade → atomic record), fake executor | 5–15 ms | unit-test logs |

Expected end-to-end on Judge0: Order API ≈ 2–4 s (one batch of 2 programs, plus the first poll at 1 s). ML ≈ 6–12 s per execution on Extra-CE (library import plus training), with the 5 programs in one batch running in parallel, subject to the instance's worker count.

## Execution policy

| Lever | Setting | Why |
|---|---|---|
| Asynchronous execution | always (`wait=true` is disabled on CE anyway) | no request holds a worker while code runs |
| Batching | all variants of an attempt in one `POST /submissions/batch` (≤ 20) | 1 request per attempt instead of N |
| Executions per attempt | SQL 0 (in-process) · Order API **2** · ML **5** | each execution is a hidden variant that tests something distinct (see ENGINE.md §6) |
| Polling | first poll after 1 s, then ×1.5 up to 3 s, inside a 40 s worker budget; then a follow-up job 5 s later | ~5–8 GETs for a typical ML attempt; GETs are batched by token list |
| Re-execution | never on restart: tickets are persisted before polling and re-polled | a crash costs a poll, not a submission |
| Duplicate submits | no-op (attempt state machine + idempotent job keys) | no double execution |
| Retries | job backoff 30 s × 2^n (max 1 h), max 6 attempts, then `grading_failed` | provider outages do not hammer the provider |
| Concurrency | job runner claims ≤ 3 jobs per drive, leased (SKIP LOCKED) | bounded load per server instance |
| Immutable reference data | expected values computed from seeds on demand (pure, deterministic); practice data cached 24 h | no storage of hidden data, CDN-cacheable practice files |

Trigger path: the submit request returns 202 and drives the job in `after()` (≤ 50 s); the poll endpoint nudges the runner if an attempt has not moved for 45 s; the Vercel cron drain is a daily backstop on the Hobby plan.

## Cost per attempt

Judge0 is billed (or capacity-planned) per submission. Polling GETs are not submissions.

| Assessment | Submissions per attempt | Submissions per retry after infra failure |
|---|---|---|
| QuickKart SQL | 0 (runs in Meritly) | 0 |
| Order Management API | 2 | 2 (only if no tickets were persisted) |
| Fraud ML | 5 | 5 (same condition) |

Prices are not quoted here: they depend on the plan or self-hosting choice, which is not made yet. Multiply the counts above by the chosen per-submission price; for self-hosting, the binding constraint is worker-seconds, ~3 s per Order API attempt and ~30–60 worker-seconds per ML attempt.

## What is instrumented

Every graded code attempt stores `execution_meta` (`executor`, `executions`, `polls`, `duration_ms`) and per-execution `time_ms`, `memory_kb`, provider token and status in `assessment_results`. Structured logs carry `op: assessment.graded | assessment.execute`, `provider`, `duration_ms`, `retry`, `status` (graded / retry / failed). From these you can compute: execution latency, queue delay (`submitted_at` → first `executing`), grading duration, polls per attempt, provider failure rate (`status: retry|failed` ÷ attempts), executions per attempt and retry frequency.

**Not yet measured:** abandoned sessions (attempts that expire after the 24 h TTL without a submission) have no report. Provider failure rates in production are unknown until real traffic exists.
