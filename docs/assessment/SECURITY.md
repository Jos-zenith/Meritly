# Assessment execution security report

Deliverable 16. What protects hidden tests, scores and the execution infrastructure, how each claim was verified, and what is still open. Dated 30 Nov 2026.

## 1. Live verification of Judge0 (public instances, trivial programs only)

`pnpm assess:probe` against `ce.judge0.com` and `extra-ce.judge0.com`. Only the six probe programs below were sent: no assessment code, hidden inputs or expected outputs.

| Check | CE (Python 3.12, id 100) | Extra-CE (Python for ML, id 31) |
|---|---|---|
| Version ≥ 1.13.1 (sandbox-escape CVEs 2024-28185/28189/29021 fixed) | 1.14.0 ✓ | 1.14.0-extra ✓ |
| `enable_network = false` and not user-enableable (`/config_info`) | ✓ | ✓ |
| Outbound TCP from a submission | `NETWORK_BLOCKED` ✓ | `NETWORK_BLOCKED` ✓ |
| `print(input()[::-1])` | ok ✓ | ok ✓ |
| Syntax error → `compile_error` | ✓ | ✓ |
| `raise ValueError` → `runtime_error` | ✓ | ✓ |
| `while True: pass` → `time_limit` | ✓ | ✓ |
| Output flood → `output_limit` | ✓ (after the fix below) | ✓ |

Found and fixed during verification: Judge0 enforces the output cap as a file-size limit, which Python reports as `OSError: [Errno 27] File too large` with status 11 (NZEC). It was first classified as a runtime error; `looksLikeOutputLimit` now maps it to `output_limit`. The local executor's classifications are covered by a unit test that runs real Python.

Additional facts from the live instances: `wait=true` is disabled (asynchronous only), batch size ≤ 20, CPU ≤ 20 s, wall ≤ 30 s, memory ≤ 2 048 000 KB. Importing scikit-learn costs ~2.7 s CPU on Extra-CE (a 2 s limit timed out), so the ML limit is 20 s CPU / 30 s wall.

## 2. Controls

| Threat | Control | Verified by |
|---|---|---|
| Student reads hidden tests in the browser | Oracles, hidden suites, harness, reference model, calibration solutions are `import "server-only"`; client gets only visible expected output and visible tables. | `pnpm assess:bundle-check`: 14 markers, 0 found in 67 client files; sanity check that the harness is present server-side. e2e asserts the harness is absent from the code-assessment page HTML. |
| Hidden data shown after grading | Stored grading is `studentSafe()`; results page renders neither expected samples nor seeds (including historical rows). Raw outcomes go to `assessment_results` (service role only). | DB tests: students and `anon` get `permission denied` on `assessment_results`; unit test: no harness marker in the stored grading. |
| Predicting hidden datasets | Seeds = HMAC-SHA256(SEED_SECRET, attempt id); only a commitment is stored and re-checked before grading. Practice data uses a fixed public seed. | Persona 03 unit tests; commitment mismatch → `grading_failed`, never a grade. |
| Client-submitted scores | No endpoint accepts a score, verdict or test result. The client sends only `{attemptId, code}`; everything else is computed server-side from executor output. | Route schemas (Zod). |
| Student code forging results inside the sandbox | Expected values never enter the sandbox; the harness is appended after student code; a case printed twice invalidates the variant (`invalid_output`); harness responses must be dicts with an int status. | Unit test "forged result lines … invalidate the variant". |
| Expected output sent to the provider | `expected_output` is never part of a Judge0 request; status 4 can therefore never occur. | Unit test inspects the request body. |
| Credential exposure | `JUDGE0_*` are server-only env vars (never `NEXT_PUBLIC_`); the token travels only in a header, never in a URL; the adapter is imported only by server modules. | Unit test asserts no token in any URL and token present in the header; bundle check includes `JUDGE0_AUTH_TOKEN`. |
| Sandbox escape / network abuse | Judge0 ≥ 1.13.1 with network disabled, checked by `verifyInstance`. Per-job CPU, wall, memory and output limits from the pinned version. | Live probe (section 1). |
| Local executor misuse | `LocalPythonExecutor` refuses to construct in production and without `MERITLY_ALLOW_LOCAL_EXECUTOR=1`; `python -I`, scrubbed env, temp dir, wall-clock kill, output cap. It is **not** a sandbox. | Code review; unit test for limits. |
| Resource abuse via submissions | Code ≤ 64 KB (app + DB check); per-user rate limit 10/min on submit; duplicate submits are no-ops; 2 executions per Order API attempt, 5 per ML attempt. | Unit tests (`code_too_large`, duplicate submit). |
| Version swapped mid-attempt | Pins + trigger; even the service role cannot change them. | DB tests (6 pin columns). |
| Infrastructure fault recorded as a student failure | Provider faults raise `InfrastructureFailure` (never a verdict); exhausted retries → `grading_failed`; no submission or evidence is written. | Unit tests (status 13/14/unknown, HTTP 502, lifecycle test). |
| Tampering with history | `assessment_results` immutable (trigger); evidence append-only (0003); erasure is the only delete path. | DB tests. |
| Log leakage | Structured logs redact `answer`, `sql`, `text`, tokens; stored stderr is truncated to 500 chars in raw outcomes only. | Persona 03 tests. |

## 3. Open risks

1. **Answer keys are in the public repository.** `lib/assessment/private/**` (reference model, thresholds) and `private/calibration/**` (reference, alternative and defective solutions) are server-only at runtime but readable on GitHub. Hidden *data* stays secret (HMAC seeds), but anyone can copy a reference solution. Move `private/` to a private package or repository before public launch. Persona 01's `BLUEPRINT.md` should also stay out of the public repo until M0 ships.
2. **The public `ce.judge0.com` is a test service**, not a production dependency: no SLA, shared capacity, and student code would go to a third party. Self-host Judge0 ≥ 1.13.1 (network disabled) or use a licensed plan, then run `pnpm assess:probe` against it.
3. **Rate limits are per server instance** (no shared store), so a determined user can exceed them across instances.
4. **Stdout of student code is parsed** (JSON lines, CSV). Parsing is bounded by the output cap and wrapped; malformed output is a student `invalid_output`, never an exception.
5. **No security headers / CSP yet** (Persona 03 open item).
