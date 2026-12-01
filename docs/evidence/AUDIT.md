# Evidence and competency audit (Persona 06, deliverable A)

State of the repository on 30 Nov 2026 before any Persona 06 change. Data figures are from the local store (`.data/db.json`: 41 users, 366 evidence rows) and the code at that point.

## 1. Inventory

| Concern | Where | How it works today |
|---|---|---|
| Profiles, target pathway | `profiles.target_role`, `lib/services/state.ts` | One target role; default `data_analyst` |
| Competency definitions | `data/competency/model.json` (Persona 02, canonical ids, aliases, pathways core/supporting, sub-competencies, `assessment.task_ids`) | Identity and market mapping only: **no observable behaviours, no level definitions, no evidence requirements** |
| Pathway requirements | `roleNodes(role)` = top 18 market skills (weight ≥ 10) from the latest market snapshot, split into sub-competencies by share | Requirements **are** market weights over 155 legacy LinkedIn postings. No target levels. "Critical" = market weight ≥ 60 |
| Attempts, submissions, grading | Persona 03/04: attempts pinned to versions, `record_submission_v2`, `assessment_results` | Sound and idempotent per attempt |
| Evidence | `evidence` table, append-only (0003 trigger), rows from `lib/engine/evidence.ts` | First-class rows (good), but **no lifecycle**: a row is either in the ledger or erased; no acceptance, revocation, supersession or review |
| Levels L0–L3 | `competencyState()` | best non-low-confidence pass wins; L0 claimed, L1 "recalled" (no producer exists), L2 all tagged hidden tests passed in one submission, L3 L2 + viva on the same submission |
| Gaps | `gapList()` | severity by state × market weight |
| Readiness | `readiness()` | "Demonstrated" % (L1 = 40, L2 = 75, L3 = 100, weakness = 0, weight-averaged over assessed nodes), coverage %, critical-unassessed count, freshness % |
| Roadmap | `lib/engine/roadmap.ts` | Scheduler over gaps; item status from live evidence (an activity alone never completes an item: good) |
| Viva | Persona 05 viva@2 | Deterministic pass rule over AI scores → L3 rows |
| Passport | `components/passport-view.tsx` | Public page shows the readiness % header, level per competency, artefact list |
| History | `/journey` | Rebuilt from submissions + ledger |

## 2. The ten questions

| # | Question | Finding |
|---|---|---|
| 1 | Is evidence first-class or derived inconsistently? | **First-class rows, single derivation** (`competencyState`), used consistently by gaps, roadmap, passport and journey. Lifecycle and validation status are missing. The Passport re-derives "verified" lists by hand (`testVerified`, `aiAssessed`), a second interpretation of the same rows. |
| 2 | Credit without sufficient evidence? | **Yes, in three places.** (a) AI-judged writing (T3 rubric) produces **L2** at medium confidence; (b) a passed viva produces **L3** from AI scores with no human review (Persona 05 recommended review); (c) broad competencies are credited from narrow checks: on the Order API a single create-and-get case credits `python` L2 and four consistency cases credit `system_design` L2; on the fraud task the output-contract case credits `python`, ranking and generalisation credit `machine_learning`, and one missing-values case credits `data_cleaning`, each at L2. |
| 3 | Scores translated directly into levels? | Mostly not for code (case-based), **but**: the T3 rubric maps ≥ 75% to L2 (a score band), and readiness maps levels to 40/75/100 points and reports a weighted percentage. **Assessment difficulty is ignored**: T1 (difficulty `foundation`) awards the same L2 as T2 (`intermediate`). |
| 4 | Same evidence counted twice? | Not in levels (best row wins) and **0 duplicate groups** in the data. But there is no database guard: idempotency depends on every caller (attempt-keyed paths are idempotent; `recordSubmission` without an attempt is not). |
| 5 | One assessment claiming too many competencies? | Yes for the code assessments (see 2c). T2 claims 7 SQL/cleaning competencies, each tied to trap-isolated tests: justified. |
| 6 | AI influencing authoritative evidence without validation? | Yes: T3 rubric → L2, viva → L3 (both labelled "AI-assessed", gated by confidence, but authoritative in levels and readiness). |
| 7 | Readiness hardcoded or inconsistent? | Consistent (one function) but **not a pathway requirement model**: no target levels, criticality from market weight, an unexplained "Demonstrated 62" headline (the breakdown exists one click away), a 1-of-18 strong competency can lift the percentage while critical competencies are unassessed (the count is shown, not a gate). The **public Passport headline shows the percentage**. |
| 8 | Evidence the UI can't trace? | Levels link to submissions on the Passport; reasons are strings. No evidence ids, rule versions or claim identifiers; an employer cannot check that a claim is still valid. |
| 9 | Old evidence valid forever? | The opposite: **every** level ≥ 1 becomes "stale" after a fixed 60 days for every competency (`STALE_DAYS`), and stale L2 is treated as a gap (severity 0.5). Arbitrary and uniform, exactly what the brief rules out. |
| 10 | Definition changes corrupting history? | Rows store competency ids and (since 0004) assessment/suite/grading versions; 298 of 366 rows predate provenance and are traceable only through their submission. **Pathway requirements change silently** whenever a market snapshot is rebuilt, which can move readiness without any student action. No rule versions are recorded on decisions. |

## 3. Additional defects

| # | Defect | Impact |
|---|---|---|
| D1 | Contradictory evidence hidden: a later failure on a comparable assessment does not affect the state (best pass wins; failures are listed but ignored) | A student who passed once and then failed twice still shows "strength" |
| D2 | "Weakness" = any failure without a pass | One failed attempt and five failed attempts look identical; "weakness" reads as inability, but only shows "not yet demonstrated" |
| D3 | L1 has no producer | The ladder has a rung nothing can reach |
| D4 | `ASSESSABLE` set is hard-coded in `graph.ts` and misses every code-assessment competency | Backend/ML competencies show as "not gradable" even though assessments exist |
| D5 | No revocation path | A grading defect or misconduct finding cannot withdraw a Passport claim except by erasing the user |
| D6 | Passport verification is page-level only | No per-claim verification; a screenshot is as good as the page |

## 4. Missing domain capabilities

Observable behaviours and level definitions per competency; assessment-to-competency level caps with rationale; curated, versioned pathway requirements with target levels and critical gates; an evidence lifecycle (accept / review / revoke / supersede) with audit history; confidence separate from level; conflict detection; freshness by competency type and assessment obsolescence; an explicit insufficient-evidence state; gap classifications; readiness states with explanations and versions; claim-level Passport verification; roadmap actions with completion criteria tied to evidence.

## 5. Data integrity concerns

- Evidence rows are immutable (good) but cannot be withdrawn (D5).
- Duplicate protection is per caller, not per database.
- Evidence without provenance (298 rows) must be resolved through `source_submission` → `submissions.task_id`.
- Readiness depends on mutable market snapshots.

## 6. Recommended changes (implemented in this persona, see the other documents)

1. Keep the ledger append-only and keep every row; add an append-only **evidence event** log for lifecycle changes (accept, reject, revoke, supersede, reinstate) and a database guard against exact duplicate rows.
2. Add a Persona 06–owned **proficiency model** (observable behaviours, level definitions, assessment level caps with rationale, freshness class) and **curated pathway requirements** (target level, criticality, rationale), versioned and validated against the canonical model. Market demand stays a prioritisation signal, not the definition.
3. Replace `competencyState` with a versioned **evaluation engine**: level from capped, accepted evidence; confidence separate; conflicts explicit; insufficient evidence explicit; AI-derived evidence provisional until reviewed.
4. Replace the readiness percentage with **pathway readiness states** gated by critical requirements, explained in counts and named requirements.
5. **Passport**: claims with evidence references, verification status and a claim-verification endpoint; revocation reflected immediately.

## 7. Backward-compatibility risks

| Change | Effect on existing students | Mitigation |
|---|---|---|
| Foundation assessments (T1) evidence at most L1 | Students who passed only T1 move from L2 to L1 for de-duplication, NULL handling and filters | Rows unchanged; the decision states the rule and how to reach L2 (T2); rule version recorded |
| AI-derived evidence provisional until reviewed | Passed vivas no longer raise to L3 until accepted by a reviewer; T3 writing no longer gives L2 | Shown as "viva passed, L3 pending review"; no data deleted; the review path exists |
| Narrow assessments cap broad competencies | `python`, `system_design`, `machine_learning`, `data_cleaning` from code assessments show L1 | Rationale shown per competency |
| No fixed 60-day staleness | Evidence older than 60 days stops showing as "stale" | Freshness by competency class; assessment obsolescence handled explicitly |
| Curated pathway requirements | The gap map lists the curated requirements instead of the top 18 market skills | Market demand still shown as a priority signal with its source |
