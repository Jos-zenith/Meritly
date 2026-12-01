# Canonical competency model (Persona 06, deliverable B)

Meritly has one competency model. Persona 02 owns identity (`data/competency/model.json`: ids, labels, aliases, parent/sub-competency structure, external mappings). Persona 06 owns what it means to *demonstrate* a competency and what each pathway *requires*. Both files reference the canonical ids; nothing is defined twice.

| File | Owner | Contents |
|---|---|---|
| `data/competency/model.json` | Persona 02 | Ids, labels, aliases, parents, prerequisites, pathway relationships (core / supporting), ESCO / NCO / O*NET mappings |
| `data/competency/proficiency.json` | Persona 06 | Level definitions; observable behaviours and per-level behaviour for each competency; freshness class; evidence sources and whether they are authoritative; **assessment-to-competency level caps with rationale**; obsolete assessment versions |
| `data/competency/pathways.json` | Persona 06 | Curated entry-level requirements per pathway: competency, target level, criticality, rationale; readiness rules |

`pnpm evidence:validate` checks every id against the canonical model, every cap against the assessment registry (the assessment must actually test the competency, difficulty must match the registry, every tested competency needs a cap), and that each critical requirement is reachable by some assessment.

## Competency vs technology

A competency is an observable ability ("joins related tables without introducing unintended duplication"), not a keyword. Technologies, tools and frameworks remain in the canonical model as aliases or tool competencies (e.g. `excel`, `power_bi`). Pathways require them only where the ability matters at entry level, and their behaviours describe what must be done with them. Certifications, job titles, learning resources and assessment questions are not competencies. Course completion, attendance, resumes and unverified links are never evidence (see `evidence_sources`).

## Proficiency levels

| Level | Name | Meaning (formal) | How it can be evidenced today |
|---|---|---|---|
| L0 | No accepted evidence | Nothing accepted yet. **Not** evidence of inability. | — |
| L1 | Foundational demonstration | Correct application in a limited or guided setting | Every hidden check for the competency passed in a *foundation* assessment, or in an assessment that covers only a narrow slice of a broad competency |
| L2 | Independent application | Solved a representative, intermediate problem independently: every hidden check for the competency passed on every unseen dataset or session | Intermediate assessments (T2, Order API, fraud ML) for the competencies they test in depth |
| L3 | Strong and transferable | L2 plus a defence of the same work covering edge cases and trade-offs | Viva on the L2 submission, passed, **and accepted by a human reviewer** |

**Rules that keep scores from becoming levels**
- *Difficulty caps*: foundation → at most L1; intermediate / advanced → at most L2. L3 is never reachable from an assessment alone.
- *Coverage caps*: an assessment evidences a competency only at the level its checks actually test (table below). A competency an assessment does not test gets nothing from it.
- *All checks, all variants*: a competency counts only when every hidden check tagged with it passes on every hidden variant (Persona 04's rule, unchanged). The overall percentage is never used.
- *Independence*: hidden-test evidence is independent by construction. In the AI-output audit hints remove independence for that defect, which is why the audit gives a badge, not a level.

## Assessment-to-competency mapping (caps)

| Assessment | Difficulty | Competency → max level | Why |
|---|---|---|---|
| T1 Clean the orders (`da.quickkart.clean`) | foundation | de-duplication 1, NULL handling 1, filters 1, validation 1 | Single-table cleaning with explicit rules; L2 for the first three comes from T2 |
| T2 Net revenue by category (`da.quickkart.revenue`) | intermediate | joins 2, aggregation grain 2, NULL handling 2, aggregation 2, de-duplication 2, filters 2, window functions 2 | Representative multi-table task, trap-isolated hidden tests, three unseen datasets |
| T3 Explain to the ops head | intermediate | stakeholder communication 2, problem framing 2 | AI-rubric: provisional until reviewed |
| Order Management API (`be.order_api`) | intermediate | REST APIs 2, API security 2, system design **1**, Python **1** | Contract and authorisation tested in depth; consistency is a single-service slice of system design; one case shows working Python, not Python proficiency in general |
| Fraud classification (`ml.fraud_imbalanced`) | intermediate | model evaluation 2, feature engineering 2, machine learning **1**, data cleaning **1**, Python **1** | Imbalanced evaluation and leakage tested in depth; ranking, one missing-values probe and the output contract are narrow slices |

Per-competency behaviours and level descriptions for all 27 competencies used by the pathways are in `proficiency.json → competencies`.

## Pathway requirements

Curated, versioned (`pathways.json` 2026.11.30-1). Market demand from Persona 02's snapshots is a **prioritisation signal only**: rebuilding a snapshot never changes a requirement (previously the role graph *was* the market snapshot, so readiness could move without the student doing anything).

| Pathway | Status | Critical (target) | Important | Supporting | Not yet assessable in Meritly |
|---|---|---|---|---|---|
| Data Analyst | active | joins, aggregation grain, NULL handling, business filters, de-duplication (all L2) | aggregation L2, validation L1, stakeholder communication L2, problem framing L1, Excel L1, visualisation L1 | window functions L2, statistics L1, Python L1 | Excel, visualisation, statistics |
| Backend Developer | pilot | REST APIs L2, API security L2 | system design L1, Python L1, databases L2, testing L1 | Git L1, DSA L1 | databases, testing, Git, DSA |
| AI/ML Engineer | pilot | model evaluation L2, feature engineering L2 | machine learning L1, data cleaning L1, Python L1, statistics L1 | scikit-learn L1, pandas L1 | statistics, scikit-learn, pandas |

*Critical* means entry-level work cannot be done safely without it, and no other strength compensates. Each requirement carries a one-sentence rationale in the file.

A competency is shared, not duplicated: `python` is one competency required by all three pathways, and evidence for it counts wherever it is required.

## Versioning

| Artifact | Version now | Changes when |
|---|---|---|
| Canonical model | `model.json` 2026.11.30-2 | Persona 02 changes ids/aliases |
| Proficiency model | `proficiency.json` 2026.11.30-1 | Level definitions, caps, freshness classes or source rules change |
| Pathway requirements | `pathways.json` 2026.11.30-1 | A requirement, target, criticality or readiness threshold changes |
| Evaluation rules | `evaluation@1` | The level / confidence / conflict algorithm changes |
| Lifecycle rules | `evidence@1` | Source classification or event semantics change |
| Gaps / readiness | `gaps@1`, `readiness@1` | Classification or state rules change |
| Claims | `claims@1` | Claim content or id derivation changes |

Every decision output carries these versions. Evidence rows are never rewritten when a version changes: the new rules re-interpret the same rows, and the result records which rules produced it.
