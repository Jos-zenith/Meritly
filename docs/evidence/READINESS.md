# Skill gaps, readiness and roadmap integration (Persona 06, deliverables E and G)

Code: `lib/evidence/pathway.ts` (`gaps@1`, `readiness@1`), roadmap integration in `lib/engine/roadmap.ts` and `lib/services/actions.ts`.

## 1. Gap classification (`gaps@1`)

Each curated pathway requirement (competency, target level, criticality) is compared with the competency evaluation.

| Class | When | Shown as |
|---|---|---|
| `sufficient` | level ≥ target, confidence ≥ medium, no reassessment needed | Sufficiently demonstrated |
| `insufficient_confidence` | level ≥ target but confidence low (conflict or age) | Demonstrated, confidence too low |
| `needs_reassessment` | conflicting failures or obsolete / withdrawn evidence | Evidence needs reassessment |
| `below_target` | 1 ≤ level < target (e.g. L1 from T1 where L2 is required) | Demonstrated below the target level |
| `attempted_not_demonstrated` | attempts, no pass | Attempted, not yet demonstrated |
| `pending_review` | only provisional AI-assessed evidence | Evidence pending review |
| `not_demonstrated` | no evidence, but an assessment exists | Not yet demonstrated (no evidence) |
| `out_of_scope` | no Meritly assessment can evidence the target | Not yet assessable in Meritly |

"Not applicable" is implicit: a competency outside a pathway's requirements is not shown for that pathway. **No evidence is never classified as inability**: `not_demonstrated` and `out_of_scope` are distinct from `attempted_not_demonstrated`, and none of them is called a weakness.

## 2. Prioritisation

An ordered comparison, applied left to right, with a written reason for every position (shown on the gap map):

1. criticality (critical > important > supporting);
2. actionable now (an assessment exists and nothing is waiting on review);
3. already worked on (attempted, below target, conflicting or low confidence: specific feedback exists);
4. prerequisite of another unmet requirement (canonical model prerequisites);
5. size of the gap (target − current level);
6. market demand from the current Persona 02 snapshot (tie-breaker only, with its source).

No percentages and no AI ranking.

## 3. Readiness (`readiness@1`)

Pathway-specific; computed over **in-scope** requirements only (an assessment can evidence the target level). Out-of-scope requirements are listed and never counted as met or unmet.

| State | Rule |
|---|---|
| Not assessed yet | no assessment evidence for any in-scope requirement |
| Evidence insufficient | evidence exists but none is accepted (only provisional or under review) |
| Building foundations | fewer than half of the critical requirements met |
| Developing capability | at least half met |
| Approaching pathway requirements | all critical requirements at target except one, or all at target with low confidence on some, or important requirements below the threshold |
| Meets the defined pathway evidence requirements | every critical requirement met with at least medium confidence and none needing reassessment, **and** at least half of the important ones met |

**Critical gate**: a single unmet critical requirement prevents "meets" whatever else is demonstrated (tested: five strong SQL competencies with de-duplication missing → "approaching").

**Explanation contract** (`PathwayResult`): state and label; counts per criticality (met / in scope / total); the explanation sentences (critical met and named gaps, important met vs threshold, out-of-scope list, pilot note); demonstrated and unmet requirements with their class; critical unmet; supporting evidence ids; the next action with its reasons; the claim sentence ("meets means the available evidence satisfies Meritly's defined, in-scope requirements… not a prediction of hiring"); versions of pathways, readiness, gaps, evaluation, proficiency and canonical model; computed-at time.

**Pathways**: Data Analyst is active. Backend and AI/ML are pilots: computed and shown with a pilot label, with smaller assessable scope (4 of 8 and 5 of 8 requirements).

## 4. Roadmap actions (deliverable G)

Every unmet requirement gets an action built from the evaluation:

| Field | Source |
|---|---|
| Target competency, current and required level | requirement + evaluation |
| Evidence supporting the gap | latest failure, highest level reached and why, pending review, or "no evidence yet (not inability)" |
| Reason for priority | the prioritisation reasons above |
| Recommended action | learning item from the library (when attempted or below target) **then** a fresh attempt of an assessment that can reach the target, e.g. "Fix aggregation grain: … Then take a fresh attempt of Net revenue by category (T2): new hidden data, so fix the rule, not the specific case" |
| Expected outcome | "<competency> reaches L<target>" |
| Completion criteria | "Every hidden check that tests <competency> passes on every unseen dataset in <assessment>. Finishing the learning activity alone does not change your level." |

Integration:
- The roadmap scheduler is fed by this engine (`studentEvidence → gaps`, in priority order).
- Evidence items are routed only to assessments that can reach the requirement's target (`canReach`): de-duplication at L2 goes to T2, never T1 (tested).
- An item is "done" only when accepted evidence reaches each target's required level (`itemStatus` with target levels); completing a learning activity never awards a level.
- Out-of-scope requirements get preparation items that say plainly they cannot be verified in Meritly yet.
- Viva-based L3 requires review, so the roadmap's viva item completes only after acceptance.
