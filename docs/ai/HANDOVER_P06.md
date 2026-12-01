# Handover to Persona 06: Evidence & Competency Engineer

Persona 06 is the sole authority for competency evidence, evidence progression, skill-gap calculation and readiness. This document lists every AI output Persona 05 produces, what it means, how certain it is, and the one place where an AI judgement currently feeds evidence, so that Persona 06 can decide how (or whether) to use each.

## 1. JD requirement extraction (`interpretJd`, `jd-interpret@1`, schema `JdInterpretation@1`)

- Call: `interpretJd(text, { sourceId, sessionId })` (server) or `POST /api/ai/jd`. Pure function of the text; nothing stored.
- Each `requirements[]` row: `phrase`, verbatim `span`, `category`, `requirement` ∈ required / preferred / mentioned, `competency_id` (canonical or null), `mapping_status`, `confidence`, `source` ∈ rules / rules+ai / ai, `notes`.
- Also: `experience` (deterministic, Persona 02 classifier), `fresher_suitability` {verdict, reasons} (rule-based), `eligibility_restrictions`, `qualifications`, `responsibilities`, `ambiguities` (rules and AI, labelled), `dropped` counts, `injection_flagged`, `status` ∈ ok / partial (AI unavailable) / needs_review, `provenance`.
- **Use for aggregates**: count only `mapping_status = confirmed` and `requirement ≠ mentioned` (and, for rule-sourced rows, Persona 02's own `counted` rule: confidence ≥ medium). Years of experience are context, never evidence.

## 2. Competency mapping suggestions and confidence semantics

| `mapping_status` | Meaning | Use |
|---|---|---|
| `confirmed` | Persona 02's canonical matcher resolved the span (the AI agreed or did not suggest) | trusted as the pipeline's mapping |
| `conflict` | the matcher resolved id X, the model suggested Y; X is kept | review; do not use Y |
| `suggested` | model-only mapping with high model confidence; the matcher found nothing | **review queue only**; never counted until accepted through Persona 02's mapping review |
| `unresolved` | no canonical id fits or the model was unsure; the phrase is kept | candidate for taxonomy growth (Persona 02 review) |

`confidence` (high / medium / low) is set by these rules, not by the model's self-report.

## 3. Qualitative assessment evaluations (`ai_evaluations`, feature `explanation_eval`)

- Row: user, `target_id` (submission), provider, model, `prompt_version` `explain-eval@1`, `schema_version` `ExplanationEval@1`, `rubric_version` `explain-rubric@1`, `input_ref`, `status`, `review_status`, `student_input`, `output` {claims[] with verbatim quotes and verdicts, `reasoning` 0–2, `consistent_with_results`, `misconceptions`, `strengths`, `feedback`, `certainty`}, `validation`, `usage`.
- Guarantees: never contradicts the deterministic result (validated); never changes grading; append-only.
- **Currently produces no evidence.** Suggested use for Persona 06: as supporting context on a competency card (e.g. "explained correctly"), never as a level change; only `status = ok`.

## 4. Viva question and answer evaluations (`viva_sessions`)

- v2 turn: `stage`, `mode`, `policy_reason`, `quote`, `question`, `question_source`, `answer`, `outcome` ∈ strong / partial / incorrect / unclear / uncertain / unavailable, `evaluation` {per-dimension scores of both runs, guarded score, quotes, rationale, clarity (not scored), classification, misconception, reasons, `uncertain`, `needs_review`, `injection_flagged`, `rubric_version`}, `ai` provenance.
- v2 result: {version `viva@2`, rubric version, technical total / max / ratio, scored turns, passed, confidence, needs review, unavailable, clarity average, rule, granted}.
- **The one AI-influenced evidence rule** (`lib/engine/evidence.ts` `rowsFromVivaOutcome`, inherited from viva@1 and unchanged in effect): a *passed* outcome (≥ 3 scored answers, ≥ 67% technical, no answer held for review) adds **L3 Defended** for competencies already at L2 on that submission, confidence medium, source `viva`. The pass decision is deterministic code; the AI supplies guarded scores. Persona 06 owns this rule from now on and should decide whether L3 should require human review until the viva is calibrated against expert labels (recommended, see §8).
- v1 vivas (no `version` on turns) keep their original rule (≥ 12/18) and rendering.

## 5. Version references

Prompt, schema and rubric versions are listed in [REGISTRY.md](REGISTRY.md) and `lib/ai/registry.ts`. Every stored AI output carries them. Model ids are stored per call (the model that actually served it). A version never changes meaning; new behaviour means a new version.

## 6. Provenance and supporting evidence

- Viva: `quote` (verbatim from the submission), evidence quotes (verbatim from the answer, outside flagged spans), `input_ref` = sha256 of the exact prompt, per-call provider / model / latency / tokens / cost.
- Explanation: claim quotes verbatim from the explanation; `input_ref`.
- JD: verbatim spans; `rules` version (competency model version + Persona 02 rules); `input_ref`.

## 7. Uncertainty and human-review states

| Output | Uncertain / review states |
|---|---|
| Viva turn | `uncertain` (judges disagree, failed quote, injection) → `needs_review`; `unclear` (not scored, rephrased); `unavailable` |
| Viva result | `needs_review`, `confidence: low`, `unavailable` |
| Explanation | `status` ∈ uncertain / needs_review / unavailable / invalid; `review_status` ∈ not_required / pending / reviewed |
| JD | `status: needs_review`; per-row `suggested` / `conflict` / `unresolved` |

Rule: anything not `ok` / `confirmed` must not move evidence or readiness.

## 8. Known limitations and failure modes

- No AI path has been measured against a live model (no credentials). Gold sets are author-labelled (16 JDs, 18 viva answers), pending expert review. Treat every AI output as **beta**.
- Recommendation for Persona 06: until `pnpm ai:eval --live` shows acceptable viva agreement on reviewed labels, either hold viva-based L3 for human review or display it as "AI-assessed, unreviewed".
- Lexical injection screening can miss paraphrases (other layers remain).
- Viva enabled for SQL submissions only; code-assessment vivas are supported by the context builder but not switched on.
- Deterministic JD baseline errors found (Persona 02 rules): see [EVALUATION.md](EVALUATION.md).

## 9. Stable service and API contracts

| Contract | Stability |
|---|---|
| `interpretJd()` → `JdInterpretation@1`; `POST /api/ai/jd` | stable for `@1` |
| `evaluateExplanation()` → `AiEvaluation`; `POST /api/ai/explain`; `ai_evaluations` table | stable (migration 0005) |
| `Repo.insertAiEvaluation / listAiEvaluations` | stable |
| `vivaOutcome()`, viva@2 turn/result shape; `/api/viva/*` | stable for `viva@2` |
| `rowsFromVivaOutcome()` | **owned by Persona 06 from now on** |
| `observedFailures(ledger)` (recommendation facts) | stable; reads evidence reasons produced by the deterministic graders |

## 10. Tests and validation results

- `tests/ai/governance.test.ts` (13), `tests/ai/viva.test.ts` (15), `tests/ai/features.test.ts` (11), `tests/db/ai.test.ts` (5): all pass. Full suite 312 / 312; e2e 8 / 8 (the viva runs with AI off).
- `pnpm ai:eval` (offline, dev): JD baseline F1 0.947; screening 100% / 100%; template grounding 48 / 48; cost estimates. Results: [EVAL_RESULTS.md](EVAL_RESULTS.md).
- Not run: live evaluation, holdout.
