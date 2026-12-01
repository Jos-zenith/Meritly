# Quality, validation and handover (Persona 06, deliverable H)

State on 30 Nov 2026. Nothing is committed.

## 1. Verification run

| Check | Result |
|---|---|
| `pnpm typecheck` | clean |
| `pnpm test` | **341 / 341** in 22 files (29 new: 24 evidence scenarios, 5 migration-0006) |
| `pnpm e2e` (production build) | **9 / 9** (gap map now asserts a readiness state and no percentage; new claim-verification test) |
| `pnpm build` · `pnpm assess:bundle-check` | succeeds · 0 hidden markers in 69 client files |
| `pnpm evidence:validate` | model valid; Data Analyst 11/14 requirements assessable, Backend 4/8, AI/ML 5/8 |
| `pnpm evidence:compare` | migration impact below |

## 2. Scenario coverage (`tests/evidence/scenarios.test.ts`)

| Scenario | Asserted |
|---|---|
| A Strong performance | two independent T2 passes → L2, confidence high, why / why-not-higher text; Data Analyst "meets" with 5/5 critical; claims verified by hidden tests; claim sentence is not a hiring prediction |
| B High score, low difficulty | T1 pass → L1 with the cap reason and the route to L2; gap `below_target`; readiness `building_foundations`; Order API Python capped at L1 |
| C Repeated weak performance | three failures → `not_yet_demonstrated` ("different from unable"), gap `attempted_not_demonstrated`, priority 1 with "already worked on it", completion criteria say learning alone does not count |
| D Contradictory evidence | one later failure → level kept, confidence low, conflict shown, gap `insufficient_confidence`; two → `needs_reassessment`, no claim; earlier failures then a pass = progress; a later failure on an easier assessment is not a conflict |
| E Missing evidence | self-claim only → `not_assessed`, "not evidence of inability", readiness `not_assessed`, no claims; claim rows classified as context |
| F Multiple competencies | one Order API pass → REST L2, security L2, system design L1, Python L1; a row for a competency the assessment does not test → `insufficient_evidence` with the reason |
| G Expired / obsolete | an assessment version marked obsolete → evidence `obsolete`, `needs_reassessment`; old evidence (4+ years) keeps its level, confidence lowered, reassessment suggested; recent evidence unaffected |
| H Different pathways | the same ledger → Data Analyst meets, Backend meets (with databases/testing listed out of scope), AI/ML building foundations (shared `python` counts; 0/2 critical); a single missing critical requirement under otherwise strong evidence → `approaching`, never `meets` |
| I Duplicate events | engine counts an identical row once; local store skips the exact repeat; database trigger skips it (DB test) while keeping a genuinely different outcome |
| J Revocation | revoking supporting evidence removes the claim, drops readiness, records a withdrawal with the reason; reinstating restores the same claim id |
| AI evidence | passed viva → L2 until accepted, then L3 with a reviewed-viva claim; a viva on another submission never confirms L3; AI-rubric writing → `pending_review`, readiness `evidence_insufficient` |
| Roadmap | de-duplication at L2 routed to T2, never T1; items not done without evidence at the target |
| Repository | students cannot append lifecycle events (`elevated_only`); events need an audited actor and matching owner |
| Database (0006) | duplicate guard; service-only writes; owner-only reads; append-only events (also for the service role); ledger still append-only; erasure removes events first |

Every rule change must keep these passing; a changed expectation needs a new rule version and a line in the version table of [MODEL.md](MODEL.md).

## 3. Migration impact (measured)

`pnpm evidence:compare` over the local store (35 students with assessment evidence, mostly test and demo accounts):

| Per competency, old → new | Count | Cause |
|---|---|---|
| L0 → L0 | 73 | failures stay "not yet demonstrated" (no longer called a weakness) |
| L2 → L2 | 12 | T2 passes |
| **L2 → L1** | **61** | every one is a T1 (foundation) pass: data validation, de-duplication, NULL handling, filters |

Data Analyst readiness after the change: 33 building foundations, 1 approaching, 1 meets. Students who completed only T1 will see their levels move from L2 to L1, with the reason and the route back to L2 (T2) on the gap map and results page. **No evidence row is changed**: the new rules re-interpret the same rows, and a rule rollback would restore the old picture exactly. Announce this change to existing students before deploying.

## 4. Calibration methodology

The rules are deterministic and their *mechanics* are tested; whether the *thresholds* are right needs data:
1. **Caps**: confirm with a panel of two working analysts per pathway that a T1 pass reads as "foundational" and a T2 pass as "independent application"; record the agreement in `proficiency.json` rationale. Repeat for each new assessment before adding its cap.
2. **Readiness thresholds**: once real cohorts exist, compare the readiness state with an independent judgement (mock technical interview or supervisor rating) on a sample; check that "meets" students are not systematically weaker than "approaching" ones on the independent measure, and tune `important_met_fraction_for_meets` or criticality only with a new readiness version.
3. **Conflict and freshness rules**: monitor how often `needs_reassessment` and `insufficient_confidence` occur and whether reassessment reverses them; adjust with a new evaluation version.
4. **Viva-based L3**: only after Persona 05's live evaluation agrees with expert labels should acceptance move from manual review to a sampled review.
None of this has been done yet: there are no real cohorts and no live AI.

## 5. Known limitations

- Pathway requirements, targets and caps are curated by Persona 06 from the canonical model and assessment design; they are **not yet reviewed by practitioners** (§4.1). Backend and AI/ML are pilots.
- Several required competencies are not assessable in Meritly (Data Analyst: Excel, visualisation, statistics). They are excluded from readiness and shown as such; "meets" therefore means "meets the *assessable* requirements", which the explanation says.
- L3 needs a human review step that exists only as the `pnpm evidence:review` command; there is no reviewer UI or queue.
- Reviewer and operator identity is a name string in the event (`reviewer:<name>`), not an authenticated account.
- Market demand for priority ties comes from the legacy LinkedIn snapshot when no licensed v2 snapshot exists (Persona 02's existing display rule).
- Readiness is computed on request and not stored as a history; the journey shows evidence history, not past readiness states.
- The compare report runs on the local store only.

## 6. Production readiness

| Area | Status |
|---|---|
| Evidence engine, gaps, readiness, claims | ready for the Data Analyst pathway; pilots labelled |
| Data integrity | append-only ledger and events, duplicate guard, owner-only reads, server-only writes, erasure covered (DB-tested) |
| Deploy order | apply `0005` (Persona 05) and `0006` **before** deploying this code; both are additive |
| Before go-live | practitioner review of caps and DA requirements; communicate the T1 L2→L1 change; name reviewers for vivas; decide whether pilots are shown to students |

## 7. Handover: stable interfaces for the next persona (product and experience)

| Interface | Contract |
|---|---|
| `userState(repo, profile)` → `{ readiness: PathwayResult, pathways, evaluations, claims, withdrawn, ledger, events, nodes, states, gaps }` | the single server entry point for pages |
| `evaluateCompetency(id, ledger, events, ctx)` → `CompetencyEvaluation` | per-competency decision with why / why not higher |
| `evaluatePathway({ pathway, ledger, events, ctx, demand })` → `PathwayResult` | gaps, priorities, actions, readiness state and explanation |
| `buildClaims(userId, evaluations)` → `Claim[]`; `GET /api/passport/verify` | Passport claims and verification |
| `capFor(assessment, competency)` | the level a pass counts at (use for any "you earned L…" message) |
| `Repo.listEvidenceEvents / appendEvidenceEvent` (elevated only) | lifecycle events |
| `data/competency/proficiency.json`, `pathways.json` | change only with a version bump and `pnpm evidence:validate` + tests |

UX notes for the next persona: always show the readiness *state* with the counts and the next action, never a percentage; show "not yet demonstrated" rather than "weakness"; keep "not yet assessable" visually distinct from "not yet demonstrated"; show L-levels with their names and the cap reason when capped.
