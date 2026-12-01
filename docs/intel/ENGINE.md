# Labour-market intelligence engine

Deliverables 2–6. This builds on the architecture blueprint (`docs/blueprint/BLUEPRINT.md`): ADR-005 (Meritly owns its competency model), ADR-006 (three-layer market data from authorised sources), ADR-010 (offline and scheduled jobs) and ADR-011 (versioning). Where this document differs from the blueprint, it says so.

## 1. Existing intelligence audit (Deliverable 2)

### What existed

| Area | Implementation | Assessment |
|---|---|---|
| Ingestion | `scripts/market/run-scraper.ts` and `run-apify.ts` (LinkedIn scrapes), `scripts/market/ingest-jds.ts` | Worked, but on a source whose terms prohibit scraping. Now disabled. |
| Validation and cleaning | `lib/market/adapters/*`, Zod `RawPosting` | Unparseable rows were counted, then discarded. |
| Deduplication | `lib/market/normalise.ts` `dedupe()`: same ID, then shingle Jaccard ≥ 0.85 | Sound, and reused. Duplicates were **dropped**, not kept with a reason. |
| Role classification | `classifyRole()` title rules plus the search-query hint | Title rules reused (one gap fixed: "AIML"). The **query hint was used as evidence**. |
| Fresher filter | `isFresherLevel()`: not a senior title and ≤ 2 years | Non-fresher postings were **silently discarded**: the old pipeline kept 155 of 328 rows; the new one keeps all 278 valid unique postings and segments them. "Fresher" included postings with no stated requirement. |
| Skill extraction | `lib/market/rule-extract.ts`: section cues, alias regexes | Section and cue logic reused. Aliases merged distinct competencies (below). ASCII-only token boundaries. |
| Taxonomy | `data/taxonomy/skills.json`: 42 skills, flat aliases | No descriptions, domains, pathways, versions, external IDs or review status. The ID lists were duplicated in `ASSESSABLE` and `COMPETENCY_LABELS`. |
| Demand | `lib/market/weights.ts`: one 0–100 "weight" | Frequency, requirement class, recency and an assessment bonus **blended into one number** and displayed as importance. Shares without intervals. No sample-size gate. |
| Snapshots | `data/market/snapshots.json`, appended | One mutable file. Snapshot IDs were random UUIDs, so a rebuild could not be reproduced. |
| Database | `jds` and `market_snapshots` tables | Written by `build-graph`, never read. |
| UI | `/market/[role]`, `/discover` | Showed "weight" bars and "n fresher JDs". No segment or confidence. |

### Incorrect assumptions corrected

1. **Distinct competencies merged by alias.**

   | Alias | Was mapped to | Now its own competency |
   |---|---|---|
   | relational databases, RDBMS | SQL querying | `databases.relational` |
   | NoSQL, MongoDB | database design | `nosql` |
   | CTE | window functions | (moved to SQL querying) |
   | feature engineering, model evaluation | machine learning | `ml.feature_engineering`, `ml.model_evaluation` |
   | ChatGPT, Copilot | LLM application development | `ai_assisted_work` |
   | data modelling | ETL | `data_modeling` |
   | system design | OOP | `system_design` |

   Also "aptitude" was removed from mathematics (it is an assessment cue), and query optimisation is now `sql.query_optimisation`.
2. **"Junior" and query hints treated as evidence.** A search for data analysts does not make a posting a data analyst job. A title word is not proof of entry level.
3. **Ambiguous terms mapped without context.** "excel in", "rest of", "R&D", "go live", "regression testing", "reporting to". "R" also matched inside "République", because "é" fell outside the ASCII boundary class.
4. **One blended weight presented as demand.** It is now split into separate measures (section 5) and kept only as the gap engine's ordering input, labelled "priority weight".
5. **Silent discards.** Rejected, duplicate and non-entry postings are now kept with reasons, and counted in the quality report.

### Reused unchanged

Deduplication shingles and threshold; section, cue and salary regexes (now exported); PII scrub and excerpting; the LinkedIn job-ID parser; the weight formula (for priority ordering only).

## 2. Canonical competency model and mapping (Deliverable 3)

### Model: `data/competency/model.json` (version `2026.11.30-1`, 50 competencies)

Each competency records:

| Field | Content |
|---|---|
| `id` | Stable ID, never reused |
| `label`, `description`, `domain` | Name, one-line definition, domain |
| `parent` | Hierarchy, e.g. `ml.model_evaluation` under `machine_learning` |
| `aliases[]` | `{text, kind: synonym\|abbreviation\|spelling\|technology\|pattern, ambiguous?, context{require_any, reject}}` |
| `related_technologies`, `prerequisites` | Tools that belong to it; competencies that come first |
| `pathways` | `{data_analyst: core\|supporting, …}`: a curated expectation, **not demand** |
| `assessment` | Which sub-competencies and task IDs Meritly can grade |
| `sub_competencies` | Assessment-level splits, with the share the gap engine uses |
| `status`, `replaced_by` | Active or deprecated |
| `version`, `provenance`, `review`, `last_verified` | Every entry is `review.status: draft` until a person reviews it |

Market relevance is deliberately **not** stored in the model. It is derived per snapshot.

`validateModel()` enforces:
- unique IDs;
- known domains, parents, prerequisites and pathways;
- compilable patterns;
- each alias owned by exactly one competency, so mapping is deterministic.

`data/taxonomy/skills.json` is now **generated** from the model (`pnpm intel:taxonomy`), and a test fails on drift. Another test ties the model's assessment coverage to the engine's `ASSESSABLE` set.

### Alias strategy (`lib/intel/competency/matcher.ts`)

- **Normalisation** is built into each alias's regex:
  - case-insensitive;
  - spaces and hyphens interchangeable;
  - `-ise/-ize`, `-isation/-ization`, `modelling/modeling`, `visualis/visualiz`;
  - `node.js / node js / nodejs`;
  - Unicode letter and digit boundaries.
- **Short aliases** of 1–2 letters (R, Go, JS, TS, ML) must contain an upper-case letter.
- **Patterns** catch phrasing that a literal cannot, such as "optimise … SQL queries".
- **Ambiguous aliases** (18) are accepted only when the sentence contains a context term and no reject pattern overlaps the match. Otherwise they are recorded as `unresolved_ambiguous` or `rejected_context` on the posting, and are never counted.
- **Overlaps:** a literal alias inside a longer literal alias of another competency is dropped ("snowflake schema" is data modelling, not the Snowflake warehouse).

### External identifiers: `data/competency/mappings.json`

- **Relations** follow SKOS: `close | broad | narrow | related`, plus `exact`, which only a reviewer can set.
- **Proposal rules** (`lib/intel/competency/mappings.ts`):

  | Evidence | Relation | Confidence |
  |---|---|---|
  | ESCO preferred label equals the competency label | close | 0.8 |
  | ESCO preferred label equals a Meritly alias | close | 0.7 |
  | ESCO preferred label equals a Meritly **technology** alias (MySQL under SQL querying) | narrow | 0.6 |
  | ESCO **alternative** label equals a label or alias | related | 0.5 |
  | Top search hit with token overlap ≥ 0.5 | related | 0.4 |

- **Pathway → ESCO occupation:** the curated selection from live ESCO search results. Proposed, close 0.6 or other 0.4.
- **Pathway → ISCO-08 unit group:** via the ESCO occupation's `broaderIscoGroup`. Broad, 0.5.
- **Pathway → NCO 2015 family:** same code as the ISCO-08 unit group, which the source document states. Broad, 0.5.
- **Current state:** 61 proposals, **0 reviewed**.
  - 42 competency → ESCO skill links, covering 31 of 50 competencies.
  - 11 pathway → ESCO occupation links.
  - 4 ISCO-08 links and 4 NCO 2015 family links.
  - O*NET-SOC links will be proposed from `pnpm intel:onet` search results once a key exists. No codes were typed in from memory.
- **Review process:** `pnpm intel:review list|accept|reject <id> --reviewer "Name"`.
  - A decision adds a superseding row. The proposal stays referenced; nothing is edited in place.
  - Rejected pairs are never proposed again.
  - Only `accepted` rows may be presented as fact. The Market page labels everything else "proposed, not yet reviewed".
- **Versioning:**
  - The model has a version; each competency has its own version and provenance.
  - Mappings record `target_version` (ESCO `v1.2.1`, `NCO 2015`, `ISCO-08`).
  - Every posting record and snapshot stores the model version it used, and snapshots built with different model or extractor versions are flagged as not comparable.

## 3. Ingestion pipeline (Deliverable 4)

```
reference:  pnpm intel:reference  =  intel:esco -> intel:nco -> intel:onet -> intel:mappings
postings:   pnpm intel:refresh    =  intel:taxonomy -> intel:adzuna -> intel:process -> intel:snapshot -> intel:quality

raw (gitignored)                    normalised (committed)                derived (committed, immutable)
data/intel/raw/adzuna/<run>/   ──►  data/intel/postings/postings.jsonl ──► data/intel/snapshots/ms2-*.json + index.json
data/jd/raw/linkedin-*.jsonl        (excerpts <= 200 chars, no full text)   data/intel/quality/latest.json
data/intel/raw/nco2015/*.pdf        data/intel/reference/{esco,nco2015,onet}/
                                    data/intel/runs/<run>.json  (every run, incl. skipped/failed)
```

- **Providers** sit behind adapters (`lib/intel/providers/*`) that return internal records. Provider field names stop at `lib/intel/pipeline/sources.ts`.
- **HTTP** (`providers/http.ts`):
  - timeouts;
  - 3 retries with exponential backoff (×3 after a 429), on 429, 5xx, timeout and network errors only;
  - a minimum interval between requests;
  - an optional 7-day disk cache, with the original fetch time preserved for provenance;
  - classified errors: `unconfigured | auth | rate_limited | timeout | network | server | client | invalid_response`;
  - credentials passed separately and never written to logs or cache keys.
- **Outages:**
  - A failed Adzuna page keeps every page fetched before it, and the run is logged as `partial`.
  - A failed ESCO run keeps the previous reference files.
  - Processing always rebuilds from all raw batches, so an outage only means "no new batch". Tests prove that existing records and snapshots stay unchanged.
- **Unconfigured providers** log `skipped_unconfigured`, naming the exact variable needed.
- **Not run in page requests:** all ingestion is offline. Pages read committed files only.
- **Scheduling:** the blueprint's target is Vercel Cron draining a Postgres `jobs` table. Until Supabase is the store, run `pnpm intel:refresh` on a schedule from a machine or CI job that holds the secrets, and commit the outputs.
- **Database:** `supabase/migrations/0002_market_intelligence.sql` defines the equivalent tables: raw, normalised and derived layers; an immutable-snapshot trigger; service-role-only raw data. It is **not applied anywhere yet**. The blueprint's planned server-writes migration is renumbered to 0003.

## 4. Skill extraction (Deliverable 5)

Stages, all in `lib/intel/pipeline/`:

1. **Validate and clean** (`validate.ts`).
   - Rejects: missing ID, title or description; descriptions under 40 characters.
   - Flags: `short_description`, `snippet_only`, `missing_company`, `missing_location`, `non_india_location`, `city_unresolved`, `invalid_posted_date` (unparseable, before 2000, or in the future), `stale_posting_over_60_days`, `missing_salary`, `salary_unparsed`, `salary_min_gt_max`.
   - Normalises Indian city aliases and INR salary text (LPA, ₹ ranges, per month).
2. **Deduplicate** (`dedupe.ts`).
   - A re-observation in a later batch is merged into one record.
   - A near-duplicate (Jaccard ≥ 0.85) or cross-source duplicate (same company, title and city, posted within 14 days) is kept with `status: duplicate`, `duplicate_of` and a reason.
3. **Experience** (`experience.ts`): `internship | fresher | 0_2 | 2_5 | senior | unknown`.
   - Evidence order: explicit years, then intern title or contract, then explicit fresher phrase, then senior title.
   - "Junior", "Associate" and "Trainee" are recorded as hints only.
   - Each record stores method, confidence, evidence span and notes (for example, conflicting year requirements).
4. **Skills** (`skills.ts`).
   - Section tracking, then alias matching per line, then the class: preferred (cue or section), then required (section or cue), otherwise mentioned.
   - Each mention keeps the alias, alias kind, validation, context term, section, score and a PII-scrubbed supporting excerpt.
   - Degree lines are skipped.
   - Confidence = match score (literal 0.9, pattern 0.8, context-validated 0.7) × section factor (1.0; other sections 0.75; company blurb 0.6). High ≥ 0.8, medium ≥ 0.6. **Low-confidence links stay on the record but are not counted.**
   - Unmapped list items in requirement sections are collected as candidate terms for the model.
5. **Families** (`classify.ts`).
   - Title rules give a high-confidence family; several matching rules give medium.
   - Generic software titles carry no family by themselves.
   - Description evidence comes from distinctive core competencies: 3 or more add a secondary family, and decide the primary only when the title gives none. A bare "Analyst" title needs 2.
   - Unclassified is a valid result.
   - ESCO and NCO 2015 title matches are recorded for traceability.
6. **Every record carries** the versions of each stage plus the competency-model version.

Error handling: every stage is pure. Bad input becomes a rejected or flagged record, never an exception that loses the batch.

## 5. Market intelligence engine (Deliverable 6)

`lib/intel/market/demand.ts`, version `demand-model@1.0.0`.

- **Scope:** pathway × segment × geography (India, plus city facets) × the postings' window.
  - Segments:
    - `all`;
    - `entry` (explicit internship, fresher or 0–2 years);
    - `entry_plausible` (entry plus unstated).
  - A posting counts for a pathway only when that family was assigned with at least medium confidence.
- **Measures**, each separate:

  | Concept | Definition |
  |---|---|
  | Frequency | postings mentioning the competency ÷ n, with a 95% Wilson interval |
  | Requirement | required / preferred / mentioned counts |
  | Employer diversity | distinct normalised employers |
  | Relevance | lift = share here ÷ share in all other collected postings (needs ≥ 20 of them) |
  | Fresher relevance | share among explicit entry-level postings (needs ≥ 20) |
  | Freshness | newest supporting posting and median age at `as_of` |
  | Confidence | high / medium / low / insufficient, with reasons |

- **Confidence levels:**
  - By n: below 20 insufficient, below 50 low, below 100 medium, otherwise high.
  - Capped at low when fewer than 10 postings support the competency.
  - Capped at medium when most matches are patterns or context-validated aliases, or when most supporting postings are snippets.
  - The reasons note legacy, licence-uncleared input.
- **Display rule:** no percentage when n < 20. The snapshot is then `displayable: false`, and the UI shows counts plus an explicit insufficient-data sentence. City shares follow the same rule.
- **Also produced:** co-occurrence (P(B|A), with A ≥ 10 postings and pair ≥ 5) and comparisons. "More often" is said only when the 95% intervals do not overlap; otherwise "within sampling noise".
- **Reproducibility:**
  - The snapshot ID is a hash of the scope, `as_of`, versions and exact input postings (ID plus raw SHA-256).
  - Files are write-once: a changed file throws.
  - Every competency lists its supporting posting IDs.
  - A rerun on unchanged data reports "0 written, 12 unchanged".
  - Diffs are in percentage points with a noise flag, and refuse to compare snapshots with different extractor or model versions.
- **Priority weight:** the gap engine still needs one ordering number per competency. It is the documented legacy formula, recomputed on the same postings and shown only under "Priority weights" (with the assessment bonus dropped). The gap map uses `entry_plausible` when it is displayable, otherwise `all`, and the source line says which.
- **History:** `--batches` rebuilds a snapshot from a subset of batches. The Market page compares batch 1 (r1) with batches 1+2 for the same scope.

### Current results (legacy LinkedIn batch, as of 29 Nov 2026)

| Pathway | All levels | Up to 2 years or unstated | Explicit entry level |
|---|---|---|---|
| Data Analyst | 106 | 51 | 35 |
| Backend Developer | 83 | 30 | 18 (insufficient) |
| AI/ML Engineer | 64 | 34 | 26 |
| Frontend / Full Stack | 46 | 15 (insufficient) | 9 (insufficient) |

For comparison, the pre-engine product showed "62 fresher-level Data Analyst JDs". That number mixed explicit entry-level and unstated postings, and depended on the query hint. The figures above split those cases apart, and no city reaches the 20-posting threshold.

## 6. Product integration

- `lib/services/market.ts` reads v2 snapshots, keeping every existing export, and falls back to the legacy files when no v2 snapshot exists.
- `/market/[role]` shows:
  - segment links with n per segment and insufficient markers;
  - the provenance line (source, retrieval date, n, geography, segment, extractor version);
  - generated insights;
  - the demand table;
  - city counts;
  - priority weights (gap input);
  - proposed reference classifications (ESCO, ISCO-08, NCO 2015) with attribution;
  - the batch diff.
- `/discover` cards show the top competencies as "x/n", or "too few postings" when n < 20.
- The landing, gaps, passport and roadmap source lines use the new provenance and counts.
- **Not migrated:** paste-a-JD still uses the legacy extractor (`lib/market/extract.ts`), which reads the regenerated taxonomy but not the context rules. Moving it to `extractSkills()` is a small follow-up.
