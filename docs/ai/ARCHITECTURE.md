# AI architecture (Persona 05, deliverable B)

How Meritly's AI layer is built, what it may and may not decide, and the contracts other parts of the system can rely on. Companion documents: [AUDIT.md](AUDIT.md) (state before this work), [REGISTRY.md](REGISTRY.md) (models, prompts, schemas, setup), [EVALUATION.md](EVALUATION.md), [SECURITY.md](SECURITY.md), [HANDOVER_P06.md](HANDOVER_P06.md).

## 1. The rule everything follows

**AI interprets language and explains. Code decides.** No model output can change a grade, a test result, an evidence level, a readiness decision, a passport, an entitlement or a permission. Where an AI judgement feeds a decision (the viva), the decision rule is deterministic code with stated thresholds, the AI's input to it is guarded and versioned, and uncertain or flagged judgements cannot pass.

The ultimate test from the brief holds and is tested: with AI disabled, assessments, grading, evidence, gaps and roadmaps all work (template questions, rule-based JD reading, template phrasing; e2e runs with AI off).

## 2. Layers

```
features            lib/ai/viva/*   lib/ai/jd.ts   lib/ai/explain.ts   lib/llm/prompts/*   (one module per capability)
  │  prompt version, input/output schema, semantic validation, deterministic fallback
orchestration       lib/llm/client.ts  callStructured / streamText
  │  tier routing, schema validation, 1 corrective retry, refusal = final, cross-tier fallback
  │  (disabled for graded evaluations), cache with re-validation, per-user rate limit, call log
provider adapter    lib/ai/provider.ts  ModelProvider { structured, streamText }  (Anthropic adapter; tests inject a fake)
governance          lib/ai/registry.ts (models, prices, prompt registry)   lib/ai/untrusted.ts (fencing, screening, input refs)
persistence         llm_calls (+ provider, prompt_version, error_class, cost_usd)   ai_evaluations   viva_sessions.turns[*].ai
```

Only `lib/ai/provider.ts` imports a vendor SDK. Features never name a model: they name a call type, which maps to a tier (FAST / JUDGE), which maps to an env-configured model.

## 3. Capabilities built

| Capability | Module | Prompt version | What AI does | What code decides | Fallback |
|---|---|---|---|---|---|
| Adaptive technical viva | `lib/ai/viva/*` | `viva-question@2`, `viva-evaluate@2`, rubric `viva-rubric@2` | Writes one question per turn about a quoted line of the student's own code; scores an answer on the stage's three dimensions (0–2, verbatim evidence) | Which stage and mode to ask next (policy), classification from guarded scores, uncertainty, pass rule, evidence | Grounded template question for the same stage; unscored answer; viva cannot pass |
| Qualitative explanation review | `lib/ai/explain.ts` | `explain-eval@1`, rubric `explain-rubric@1` | Reviews the student's written reasoning about their graded work: claims (verbatim), misconceptions, feedback | Rejects outputs that contradict the deterministic results; stores apart from grading; status | Stored as `unavailable` / `invalid`; nothing shown as a verdict |
| JD interpretation | `lib/ai/jd.ts` | `jd-interpret@1` | Qualifications, eligibility gates, responsibilities, ambiguities, requirement classification, mapping *suggestions* for phrases the matcher misses | Canonical mapping (Persona 02 matcher), span verification, mention-vs-requirement, experience, fresher suitability, contradictions | Rule-based reading only, labelled `partial` |
| Evidence-grounded recommendations | `lib/llm/prompts/phrasing.ts`, `observedFailures()` | `phrasing@2` | Phrases titles / why / deliverables of roadmap items | Item choice and order (scheduler), observed-failure facts (from the evidence ledger), validation: must cite the observed failure, may not invent one, no courses/links | Template phrasing citing the same facts |
| Legacy (kept) | `lib/llm/prompts/*` | `extract-jd@1`, `rubric@1`, `phrasing@1` (taste, project brief), `viva@1` (retired; history renders) | unchanged | unchanged | unchanged |

## 4. Viva v2 in detail (the vertical slice)

**Context** (`vivaContextV2`): the student's submitted code, the deterministic check results as the student already saw them (title, pass/fail, diagnosis note), the task rules, and the competency scope of the submission. Hidden datasets, expected outputs and reference solutions are never in the context. SQL and code (Order API, fraud ML) submissions are both supported by the context builder; starting a viva is currently enabled for SQL submissions only (§9).

**Policy** (`policy.ts`, pure):

| Last answer | Next question |
|---|---|
| (first turn) | `debugging` the real failing check if there is one, else `understanding` |
| strong | deeper: next unasked stage of understanding → reasoning → application → trade-offs → depth (debugging inserted when a check failed) |
| partial | one `clarify` follow-up on the same stage, then move on |
| incorrect | one `diagnostic` follow-up (a tiny concrete trace on the same code), then move on |
| unclear | one `rephrase` of the same question; **not counted against the student** |
| uncertain / unavailable | move on |

Length: 4 scored answers, at most 6 turns; ends early when 3 answers could not be scored. Every turn records `policy_reason`, shown to the student.

**Evaluation** (`viva-rubric@2`): each stage scores three technical dimensions out of conceptual correctness, technical reasoning, application to own work, debugging, trade-offs. Clarity is scored separately and never enters the technical total. Two independent runs with shuffled dimension order; the lower score is kept; positive scores need verbatim quotes from the answer that do not come from text addressed to the examiner; disagreement > 1 on a dimension or > 2 in total, a failed quote, or an injection flag → `uncertain`. Classification is computed from the guarded scores (≥ 75% strong, ≥ 40% partial, else incorrect; `unclear` only when both runs say so *and* the score is low), not taken from the model's label. The deterministic check results are given as authoritative: a convincing claim that contradicts a failed check is scored incorrect.

**Outcome** (`vivaOutcome`, deterministic): pass = ≥ 3 scored answers, technical ≥ 67% of maximum, no answer held for review. A passed outcome becomes evidence only through `rowsFromVivaOutcome` in the evidence engine: L3 for competencies already at L2 (non-low confidence) on that submission, confidence `medium`, labelled AI-assessed beta. The viva does not claim authorship; it is evidence of understanding.

## 5. Structured output contracts

Every production call has a Zod output schema (validated before anything downstream sees it), semantic validation, and failure behaviour. Schema changes require a new prompt version.

| Schema | Required fields and allowed values | Semantic validation | On failure |
|---|---|---|---|
| `VivaQuestion@2` | `quote`, `question`, `probes` (strings) | quote verbatim in submission and not from a flagged span; ≤ 160 chars; question 15–450 chars; Jaccard similarity < 0.7 with every earlier question | 1 retry → template |
| `VivaEvaluation@2` | `dimensions[]` {`id` ∈ 5 dimension ids, `score` (clamped to 0–2), `evidence_quotes[]`, `rationale`}, `clarity`, `label` ∈ strong/partial/incorrect/unclear, `misconception` (string or null) | exactly the stage's three dimensions, once each | 1 retry → turn `unavailable` |
| `ExplanationEval@1` | `claims[]` {`quote`, `verdict` ∈ correct/incorrect/unsupported, `note`}, `reasoning` (0–2), `consistent_with_results`, `misconceptions[]`, `strengths[]`, `feedback`, `certainty` ∈ confident/unsure | quotes verbatim; no "correct / passes all" language when any check failed; feedback 20–700 chars | 1 retry → stored `invalid` |
| `JdInterpretation@1` (model part) | `title`, `role_family` (enum), `seniority` (enum), `requirements[]` {`span`, `phrase`, `category` (enum), `requirement` ∈ required/preferred/mentioned, `suggested_competency` (canonical id or "none"), `mapping_confidence`}, `qualifications[]`, `eligibility_restrictions[]` (enum kinds), `responsibilities[]`, `employment`, `ambiguities[]` | retry only if most spans are unverifiable; per item: span verbatim else dropped; non-canonical ids dropped and counted | rules-only reading |
| `RoadmapOut@2` | `items[]` {`id`, `title`, `why`, `deliverable`} | ids identical and in order; cites the observed failure when given; never claims an unobserved failure; no links, courses or certificates | 1 retry → template |

## 6. Persistence and traceability

| Where | What is recorded |
|---|---|
| `llm_calls` (every call) | call type, provider, model actually served, prompt version, latency, input/output tokens, cache hit, ok, `error_class` (schema / semantic / refusal / truncated / provider), fallback, `cost_usd`, user, time |
| `viva_sessions.turns[n]` | `version`, `stage`, `mode`, `follow_up_of`, `policy_reason`, quote, question, `question_source`, answer, `evaluation` (per-dimension scores of both runs, quotes, reasons, classification, clarity, injection flag), `outcome`, and `ai.question` / `ai.evaluation[]` = {provider, model, prompt version, rubric version, input reference (sha256), latency, tokens, cost, validation} |
| `viva_sessions.result` (v2) | version, rubric version, technical total/max/ratio, scored turns, pass, confidence, needs review, unavailable, clarity average, rule text, granted competencies |
| `ai_evaluations` (new, 0005) | user, target (submission), feature, provider, model, prompt / schema / rubric versions, input reference, status (ok / uncertain / needs_review / unavailable / invalid), review status, the student's text, output, validation errors, usage. Append-only; only `review_status` may change; owner-readable, server-written; erased with the user |
| JD interpretation response | provenance {prompt version, provider, model, rules version (competency model + Persona 02 rules), input reference, usage}, per-requirement `source` (rules / rules+ai / ai) and `mapping_status`. Pasted JDs are not stored. |

Historical results stay interpretable: v1 viva turns have no `version` and keep their original rendering and pass rule; retired prompt versions stay in the registry.

## 7. Integration contracts

| With | Contract |
|---|---|
| Persona 02 (market intelligence) | Consumes `AliasMatcher`, `extractSkills`, `sectionLines`, `classifyExperience` and the canonical competency model read-only. AI may only *suggest* canonical ids; never edits `model.json` or `mappings.json`. `interpretJd(text, {sourceId})` is available for batch use on licensed postings; it does not store text. |
| Persona 03 (backend) | Uses `Repo` (owner-scoped) for vivas and `ai_evaluations`, `handler()` for routes (validation, rate limit, read-only demo), the call log for rate limiting. Migration 0005 is additive. |
| Persona 04 (assessment) | Reads only the student-safe stored grading (`SqlGrading` tests, `DeterministicGrade` cases). Never imports hidden suites, oracles or harnesses; never writes `grading`. The bundle check covers AI system prompts too. |
| Persona 06 (evidence, readiness) | Receives versioned AI outputs with uncertainty and review states ([HANDOVER_P06.md](HANDOVER_P06.md)). The one AI-influenced evidence rule (viva → L3) is isolated in `rowsFromVivaOutcome` for Persona 06 to own. |

## 8. API

| Route | Body | Returns | Notes |
|---|---|---|---|
| `POST /api/viva/start` | `{submissionId}` | `{vivaId}` | unchanged |
| `POST /api/viva/:id/question` | — | `"\u0000" + JSON(turn)` | v2: policy-chosen, validated structured question (no token streaming); v1 sessions keep streaming |
| `POST /api/viva/:id/answer` | `{answer}` (5–2000 chars) | `{turn, result}` | v2 evaluation; `result` when the policy says the viva is complete |
| `POST /api/ai/explain` | `{submissionId, explanation}` (40–1500 chars) | `{evaluation}` | 6/min/user; stored in `ai_evaluations` |
| `POST /api/ai/jd` | `{text, sourceId?}` (80–15000 chars) | `{interpretation}` | 10/min; read-only demo allowed (no writes) |

## 9. Decisions and their reasons

| Decision | Why |
|---|---|
| The policy, not the model, chooses the next question | Reproducible, testable offline, explainable to the student ("Why this question"), and robust when AI is off |
| Structured question output (no token streaming) for v2 | A question can be validated (quote, repetition) before the student sees it; v1 streamed text that was sometimes replaced after display |
| No cross-tier fallback for graded evaluations (`noFallback`) | A score must come from the pinned judge model; silently switching to the FAST model would change what the score means. Outages become "unavailable", never a different grader |
| No server-side refusal fallback | Same reason: the decision record must name the model that judged. A refusal is final and yields "unavailable" |
| Viva enabled for SQL submissions only | The SQL assessments are calibrated and in production; code assessments cannot run until Judge0 is configured. The context builder already supports code; enabling it is one condition in `startViva` once code assessments have real submissions |
| Unclear ≠ wrong | Unclear answers are rephrased and excluded from scoring; non-fluent but correct answers are in the evaluation set as "strong" |
| JD AI never decides a mapping alone | Model-only mappings are "suggested" and need review; the canonical matcher is authoritative; low confidence stays "unresolved" |
