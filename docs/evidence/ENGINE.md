# Evidence engine and competency evaluation (Persona 06, deliverables C and D)

Code: `lib/evidence/` (`model.ts`, `lifecycle.ts`, `evaluate.ts`, `pathway.ts`, `passport.ts`, `service.ts`). Pure functions except `service.ts`, which loads one student's data through the owner-scoped repository and calls them.

## 1. Evidence records

The ledger (`evidence` table, Persona 03, append-only) stays the single store of evidence. Each row has: id, student, competency, source kind, source submission, raw level and outcome, confidence, timestamp, reason, and (since 0004) provenance: assessment id and version, suite, dataset, grading version, executor, attempt, score, cases. Large payloads are not copied: rows reference the submission and, through the attempt, the server-only raw result (`assessment_results`).

| Brief requirement | Where it lives |
|---|---|
| Unique id, student, competency | `evidence.id / user_id / competency` |
| Source type and source record | `source_kind`, `source_submission`, `provenance.attempt_id` |
| Assessment / rubric version | `provenance` (assessment, suite, dataset, grading versions); legacy rows resolve through `source_submission → submissions.task_id` |
| Raw outcome reference | `assessment_results` via the attempt (server-only) |
| Normalised outcome, level | `outcome`, `level` (raw claim), *effective level* computed by the engine after caps |
| Quality / confidence | row `confidence` + engine confidence (separate) |
| Verification status | derived by `lifecycle.ts` from the source and events |
| Validity / freshness | derived by `evaluate.ts` (freshness class, obsolete versions) |
| Revocation reason, audit history | `evidence_events` (0006): event, reason, actor, rule version, time |

## 2. Lifecycle (`evidence@1`)

```
generated (row appended by a grader / viva / rubric)
   │  classified by source
   ├─ deterministic assessment, confidence ≠ low ─► accepted ─┐
   ├─ deterministic, confidence low ────────────► under_review │
   ├─ viva / AI rubric ─────────────────────────► provisional ──┤ reviewer: accepted / rejected
   ├─ audit witness result ─────────────────────► badge (never a level)
   └─ self-declared claim ──────────────────────► context (never evidence)
accepted ─► revoked (operator) / superseded (operator, by a newer row) / obsolete (assessment version marked obsolete)
revoked / superseded ─► reinstated (operator) ─► back to its base status
```

- Events are append-only rows in `evidence_events` (migration 0006): `accepted | rejected | revoked | superseded | reinstated`, each with a reason, an actor (`system`, `reviewer:<name>`, `operator:<name>`, enforced by a CHECK), the rule version and a timestamp. A trigger requires the event's user to own the evidence row. Students can read their own events; only the server role writes them; nothing updates or deletes them except account erasure.
- The status of a row is a pure function of (row, its events, rule version), so any past decision can be recomputed and audited.
- Operators and reviewers use `pnpm evidence:review` (`list <handle>`, `accept | reject | revoke | reinstate <handle> <evidence_id> <name> "<reason>"`, `supersede …`). The owner-scoped repository refuses event writes (`elevated_only`), so no student or frontend can change evidence status.

**Validation by source** (`proficiency.json → evidence_sources`): SQL, project and code rows must come from a server-graded attempt (Persona 03/04 paths); viva and AI-rubric rows are not authoritative until reviewed; audit rows are badges; claims are context; quizzes are reserved.

**Duplicates.** Processing the same completed event twice must not award evidence twice. Three layers: attempt-keyed idempotent recording (Persona 03/04), a database trigger that skips an exact repeat of (user, competency, submission, kind, level, outcome) (0006, mirrored in the local store), and engine-side de-duplication of identical claims.

## 3. Evaluation (`evaluation@1`)

For one competency, from the student's rows and events:

1. **Classify** every row (above); only *accepted* rows can support a level.
2. **Cap** each passing row: effective level = min(raw level, cap of its assessment for this competency). Uncapped assessments (that do not test the competency) contribute nothing.
3. **Level** = highest effective level among accepted deterministic passes (and accepted rubric rows). **L3** only with an accepted viva on a submission that established L2.
4. **Conflict**: failures *after* the latest supporting demonstration on assessments at least as hard. One → confidence low, conflict shown. Two or more → `needs_reassessment`, level not currently supported (`historical_level` keeps what was shown before). Earlier failures followed by a pass are progress, not conflict; a later failure on an easier assessment does not contradict a harder pass.
5. **Freshness**: past the competency class's reassessment age (fundamental 3 years, practice 2, tooling 18 months, fast-moving 1 year) the level stays, confidence drops one step and a reassessment is suggested. Evidence from an assessment version listed as obsolete stops supporting the level. Age alone never removes a level; there is no blanket expiry.
6. **Confidence** (separate from level): high with two or more independent demonstrations at the level (different submissions) and no conflict; medium with one; low with a conflict; one step lower when past the reassessment age. AI-assessed evidence never raises confidence until accepted.
7. **States**: `not_assessed` (no assessment evidence; never treated as inability), `insufficient_evidence` (only provisional, under-review or non-qualifying evidence), `not_yet_demonstrated` (attempted, no pass), `demonstrated`, `needs_reassessment`.

**Outputs** (`CompetencyEvaluation`): status, level, historical level, confidence with reasons, supporting / conflicting / pending / excluded / failure evidence references (id, submission, assessment and version, raw and effective level, status, date, reason), attempts, reassessment flag, the highest level Meritly can currently assess, **why** (plain sentence) and **why not higher** (the specific next requirement, or that Meritly cannot assess it yet), last evidence date, rule versions.

**Recalculation.** Nothing is stored as a decision: every page computes from the ledger and events with the current rule versions, so a rule change, a review, a revocation or a new attempt is reflected on the next request, and nothing stale is shown as current. Old rows are never rewritten.

## 4. Where it is used

| Surface | Uses |
|---|---|
| Gap map (`/gaps`) | `evaluatePathway` for the target pathway + all pathways |
| Roadmap | the same gaps and priorities (legacy shapes from `service.ts`); items complete only when evidence reaches each requirement's target level; evidence items are routed only to assessments that can reach the target |
| Passport, claim verification | `buildClaims` over evaluations |
| Results pages | `capFor` to show the level a pass counts at |
| Paste-a-JD | `evaluateCompetency` (same derivation as everywhere) |
| Journey | readiness state and counts |

The previous state functions (`lib/engine/evidence.ts competencyState`, `lib/engine/gaps.ts readiness`) are no longer used by any page; their row producers (`rowsFrom*`) remain the writers of ledger rows.
