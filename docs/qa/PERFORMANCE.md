# Performance and load (Persona 08, deliverable E)

State on 1 Dec 2026. **Local only:** one Windows 11 laptop, Node 22.17, `pnpm build && pnpm start` (production mode), local file store, AI and Judge0 not configured. The numbers describe this configuration, not Vercel and Supabase. Load was generated on the same machine, which slightly inflates latency. No test touched production. `scripts/qa/load.mjs` refuses non-local targets.

## 1. Method

| Tool | What it measures |
|---|---|
| `pnpm qa:load --users N --rounds R` | N concurrent students, each with its own session and client address: landing → onboarding → open T1 (new attempt) → submit (real grading) → results → Home, gaps, roadmap, profile, Discover; R rounds. Latency p50/p95/p99, throughput, errors with codes. |
| `pnpm qa:perf` | Splits the cost of the evidence derivation into store I/O and engine compute. |
| `pnpm qa:sql-probe` | Memory and event-loop lag while the SQL grader runs hostile queries. |
| `pnpm qa:grader-burst N [starve]` | N concurrent gradings of the reference solution; every one must be full marks or an infrastructure fault. |
| PowerShell sampling | Server working set every 250 ms during the load runs. |

## 2. Results

**10 concurrent students × 3 rounds** (260 requests, 99 s, **0 errors**, 2.6 req/s):

| Step | p50 ms | p95 ms | p99 ms |
|---|---|---|---|
| Landing | 1,157 | 1,322 | 1,322 |
| Onboarding (profile) | 2,315 | 3,555 | 3,555 |
| Open assessment (new attempt) | 2,951 | 5,572 | 5,751 |
| **Submit + grade (hidden tests)** | 5,265 | 9,974 | 13,993 |
| Results | 3,722 | 5,597 | 5,723 |
| Home (dashboard) | 5,939 | 6,462 | 6,464 |
| Gap map | 5,087 | 5,837 | 6,312 |
| Roadmap | 4,728 | 6,728 | 6,734 |
| Profile | 1,118 | 3,230 | 3,280 |
| Discover | 2,062 | 3,165 | 3,600 |

**40 concurrent students** (two runs; 538 and 309 requests): throughput stays **2.1–2.4 req/s**; p50 rises to 15–31 s on Home, gap map and roadmap; **7.8 % and 9.1 % of requests fail with `ECONNRESET`**. Server peak working set 972 MB (132 MB idle, 301 MB after).

## 3. Bottleneck

`pnpm qa:perf` on the same store (6.0 MB, 155 students):

| Cost | Median |
|---|---|
| One full read + parse of the store (every repository call does this) | **107.7 ms** |
| Evidence derivation through the local store (4 full reads) | **344 ms** |
| Evidence derivation with the data already in memory (engine only) | **4.05 ms** (max 12.5 ms) |

Throughput is flat because the local store reads and parses the whole JSON file synchronously on every call, and rewrites the whole file on every write. That blocks the single Node event loop, and cost grows with the number of students in the file. The evidence engine (Persona 06) is **not** a bottleneck: 4 ms per student. Grading runs in a worker thread and stays off the event loop (lag ≤ 20 ms while a query runs).

**Grading correctness under load (QA-022).** The same 40-student runs exposed a correctness problem, not only a speed one: correct answers were failed by wall-clock time-outs while the machine was saturated (42 of 157 reference submissions). After the fix, a 40-student run (only 8 students reached grading, because the store reset the other connections) graded 8 of 8 correctly, and 40-way grader bursts graded 40 of 40, with and without a blocked main thread. Worker start-up stretched to 2–6 s under load (`grader.slow_start`), which is a direct measure of the CPU contention.

## 4. What this means

- **Local store (demos, pilots on one instance):** comfortable for about 10 simultaneous students. Beyond about 30 it degrades sharply and starts dropping connections (QA-009). It is a development store; production refuses it by design.
- **Production path (Supabase): not measured.** Per page it issues a handful of indexed queries, and the engine adds about 4 ms. Measure on staging with `pnpm qa:load --url <staging>` (the script would need a `QA_STAGING` allowance like the e2e guard) before any cohort launch.
- **Grading** is CPU-bound per submission: a fresh worker plus a sql.js load per run. The 5 s p50 at 10 users includes queueing behind store I/O. On serverless each submission gets its own instance; the 256 MB memory guard (QA-005) keeps instance memory bounded.
- **AI:** latency and cost per workflow are unmeasured (no live calls). Every call is bounded at 40 s (QA-006), and cost is logged per call (`cost_usd`) once a key exists (`pnpm llm:stats`).

## 5. Recommendations (in order)

1. Production on Supabase only (already designed). Run the load profile on staging and record p95s per step here.
2. If a local-store pilot is unavoidable: keep the parsed store in memory per process with write-through (one parse per process instead of per call). That is the store owner's change (Persona 03), roughly 30 lines, and removes about 99 % of the measured cost.
3. Grading: reuse one warm worker per instance (avoids reloading sql.js for every submission) once memory isolation (QA-005) is kept per job.
4. Add `Server-Timing` headers on the three heaviest pages (Home, gap map, roadmap) so staging measurements separate database time from render time.
