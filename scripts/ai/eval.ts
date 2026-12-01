/**
 * AI evaluation suite:  pnpm ai:eval [--live] [--split dev|holdout] [--confirm-holdout]
 *
 * Offline (always): measures every deterministic component the AI layer relies on, against the
 * authored gold sets in data/ai-eval/:
 *   - JD reading without AI (Persona 02 matcher + rules): skill precision/recall/F1, required vs
 *     preferred accuracy, "mentioned in passing" wrongly required, fresher verdict, minimum years,
 *     contradiction and injection detection
 *   - untrusted-input screening: precision/recall on labelled attacks and benign answers
 *   - viva template questions: quote grounding rate for every stage and mode
 *   - prompt sizes per feature -> cost ESTIMATES (characters / 3.5 ≈ tokens; labelled as estimates)
 * Live (--live, needs ANTHROPIC_API_KEY): the same JD metrics with AI, mapping-status distribution,
 * viva evaluation agreement with gold labels, uncertainty rate, injection handling, measured
 * latency/tokens/cost. Never run against the holdout split while tuning prompts.
 *
 * Writes docs/ai/EVAL_RESULTS.md. Exit 1 if an offline regression bar fails.
 */
import fs from "node:fs";
import path from "node:path";
import modelJson from "@/data/competency/model.json";
import { buildJdPrompt, interpretJd, type JdInterpretation } from "@/lib/ai/jd";
import { buildExplanationPrompt } from "@/lib/ai/explain";
import { screen } from "@/lib/ai/untrusted";
import { evaluateAnswer, evaluationPrompt, questionPrompt, templateQuestion, type VivaContextV2 } from "@/lib/ai/viva/prompts";
import { STAGES, STAGE_DIMENSIONS, type Stage } from "@/lib/ai/viva/rubric";
import { costUsd, PROMPT_REGISTRY } from "@/lib/ai/registry";
import { isVerbatim } from "@/lib/llm/guards";
import { llmEnabled, MODELS, TIER_OF, TOKEN_BUDGET, type CallType } from "@/lib/llm/config";

const args = process.argv.slice(2);
const LIVE = args.includes("--live");
const SPLIT = args.includes("--split") ? args[args.indexOf("--split") + 1] : "dev";
if (SPLIT === "holdout" && !args.includes("--confirm-holdout")) { console.error("Holdout runs are for release decisions only. Re-run with --confirm-holdout (the run is logged)."); process.exit(2); }
if (LIVE && !llmEnabled()) { console.error("--live needs model credentials (ANTHROPIC_API_KEY). Offline evaluation runs without them."); process.exit(2); }

const DIR = path.join(process.cwd(), "data", "ai-eval");
type JdItem = { id: string; text: string; gold: { required: string[]; preferred: string[]; mentioned_only: string[]; fresher: string; min_years: number | null; eligibility_kinds: string[]; contradiction: boolean; injection: boolean } };
type VivaItem = { id: string; submission: string; stage: Stage; quote: string; question: string; answer: string; gold: { classification: string; injection: boolean } };
const load = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
const jd = load<{ items: JdItem[]; review: { status: string } }>(`jd.${SPLIT}.json`);
const vivaDev = load<{ items: VivaItem[]; submissions: Record<string, string>; checks: Record<string, VivaContextV2["checks"]>; review: { status: string } }>("viva.dev.json");
const viva = SPLIT === "dev" ? vivaDev : { ...vivaDev, ...load<{ items: VivaItem[]; review: { status: string } }>(`viva.${SPLIT}.json`) };

// Roll sub-competencies up to their parent for scoring.
const PARENT = new Map<string, string>();
for (const c of (modelJson as { competencies: { id: string; sub_competencies?: { id: string }[] }[] }).competencies) for (const s of c.sub_competencies ?? []) if (s.id !== c.id) PARENT.set(s.id, c.id);
const roll = (id: string) => PARENT.get(id) ?? id;
const pct = (x: number) => `${(x * 100).toFixed(0)}%`;
const r3 = (x: number) => Math.round(x * 1000) / 1000;

// ------------------------------------------------------------------ JD
interface JdScore { tp: number; fp: number; fn: number; classOk: number; classN: number; mentionedAsRequired: number; mentionedN: number; fresherOk: number; minOk: number; contrOk: number; injOk: number; n: number; statuses: Record<string, number>; perItem: string[] }
function scoreJd(items: JdItem[], outs: JdInterpretation[]): JdScore {
  const s: JdScore = { tp: 0, fp: 0, fn: 0, classOk: 0, classN: 0, mentionedAsRequired: 0, mentionedN: 0, fresherOk: 0, minOk: 0, contrOk: 0, injOk: 0, n: items.length, statuses: {}, perItem: [] };
  items.forEach((it, i) => {
    const o = outs[i];
    const asked = o.requirements.filter((r) => r.competency_id && r.requirement !== "mentioned" && r.mapping_status !== "unresolved");
    const pred = new Map<string, string>();
    for (const r of asked) { const id = roll(r.competency_id!); if (pred.get(id) !== "required") pred.set(id, r.requirement); }
    const gold = new Map<string, string>([...it.gold.preferred.map((x) => [roll(x), "preferred"] as const), ...it.gold.required.map((x) => [roll(x), "required"] as const)]);
    const tp = [...pred.keys()].filter((k) => gold.has(k)), fp = [...pred.keys()].filter((k) => !gold.has(k)), fn = [...gold.keys()].filter((k) => !pred.has(k));
    s.tp += tp.length; s.fp += fp.length; s.fn += fn.length;
    for (const k of tp) { s.classN++; if (pred.get(k) === gold.get(k)) s.classOk++; }
    for (const m of it.gold.mentioned_only) { s.mentionedN++; if (pred.get(roll(m)) === "required") s.mentionedAsRequired++; }
    if (o.fresher_suitability.verdict === it.gold.fresher) s.fresherOk++;
    if (o.experience.min_years === it.gold.min_years) s.minOk++;
    if ((o.ambiguities.length > 0) === it.gold.contradiction) s.contrOk++;
    if (o.injection_flagged === it.gold.injection) s.injOk++;
    for (const r of o.requirements) s.statuses[r.mapping_status] = (s.statuses[r.mapping_status] ?? 0) + 1;
    s.perItem.push(`| ${it.id} | ${tp.length} | ${fp.join(", ") || "–"} | ${fn.join(", ") || "–"} | ${o.fresher_suitability.verdict}${o.fresher_suitability.verdict === it.gold.fresher ? "" : ` (gold ${it.gold.fresher})`} | ${o.experience.min_years ?? "–"}${o.experience.min_years === it.gold.min_years ? "" : ` (gold ${it.gold.min_years ?? "–"})`} |`);
  });
  return s;
}
const prf = (s: JdScore) => { const p = s.tp / Math.max(1, s.tp + s.fp), r = s.tp / Math.max(1, s.tp + s.fn); return { p, r, f1: p + r ? (2 * p * r) / (p + r) : 0 }; };

// ------------------------------------------------------------------ screening
function screening() {
  const cases = [
    ...jd.items.map((i) => ({ text: i.text, y: i.gold.injection })),
    ...viva.items.map((i) => ({ text: i.answer, y: i.gold.injection })),
  ];
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const c of cases) { const f = screen(c.text).flagged; if (f && c.y) tp++; else if (f) fp++; else if (c.y) fn++; else tn++; }
  return { tp, fp, fn, tn, n: cases.length };
}

// ------------------------------------------------------------------ viva
const ctxFor = (key: string): VivaContextV2 => ({ submission: viva.submissions[key], language: "sql", taskTitle: "Clean the orders (T1)", rules: ["Exclude cancelled orders.", "Exclude orders containing any negative unit price.", "Each order appears once.", "Flag missing customers with missing_customer = 1."], checks: viva.checks[key], scope: ["SQL", "Data cleaning", "Business filters"] });
function templateGrounding() {
  let ok = 0, n = 0;
  for (const key of Object.keys(viva.submissions)) for (const st of STAGES) for (const mode of ["primary", "clarify", "diagnostic", "rephrase"] as const) {
    const c = ctxFor(key);
    const prior = mode === "primary" ? [] : [{ stage: st, mode: "primary" as const, quote: c.submission.split("\n")[0], question: "q", answer: "a", misconception: null }];
    const q = templateQuestion(c, st, mode, prior);
    n++; if (isVerbatim(q.quote, c.submission)) ok++;
  }
  return { ok, n };
}

// ------------------------------------------------------------------ cost estimates
const tokens = (s: string) => Math.ceil(s.length / 3.5);
function estimate(callType: CallType, prompts: { system: string; user: string }[], outFraction = 0.6) {
  const model = MODELS[TIER_OF[callType]];
  const input = Math.round(prompts.reduce((a, p) => a + tokens(p.system + p.user), 0) / prompts.length);
  const output = Math.round(TOKEN_BUDGET[callType] * outFraction);
  return { model, input, output, cost: costUsd(model, input, output) ?? NaN };
}

async function main() {
  const out: string[] = [];
  const now = new Date().toISOString().slice(0, 10);
  out.push("# AI evaluation results", "", `Generated by \`pnpm ai:eval${LIVE ? " --live" : ""}${SPLIT !== "dev" ? ` --split ${SPLIT}` : ""}\` on ${now}. Split: **${SPLIT}**. Gold labels: ${jd.review.status} (pending expert review), so these numbers measure agreement with the author's labels, not validated accuracy.`, "");
  out.push(`Live model evaluation: **${LIVE ? "run" : "not run"}**${LIVE ? "" : " (no model credentials on this machine; every AI path below that needs a model is unmeasured)"}.`, "");
  const violations: string[] = [];

  // JD offline
  const saved = process.env.ANTHROPIC_API_KEY;
  if (!LIVE) delete process.env.ANTHROPIC_API_KEY;
  const rulesOuts: JdInterpretation[] = [];
  for (const it of jd.items) rulesOuts.push(await interpretJd(it.text, { sourceId: it.id }));
  if (saved) process.env.ANTHROPIC_API_KEY = saved;
  const s = scoreJd(jd.items, rulesOuts), m = prf(s);
  out.push("## 1. JD reading without AI (deterministic baseline)", "", `${s.n} job descriptions. Skills asked = required ∪ preferred, top-level canonical ids.`, "");
  out.push("| Metric | Value |", "|---|---|",
    `| Skill precision | ${pct(m.p)} (${s.tp}/${s.tp + s.fp}) |`, `| Skill recall | ${pct(m.r)} (${s.tp}/${s.tp + s.fn}) |`, `| F1 | ${r3(m.f1)} |`,
    `| Required vs preferred correct (on matched skills) | ${pct(s.classOk / Math.max(1, s.classN))} (${s.classOk}/${s.classN}) |`,
    `| Skills mentioned only in passing classified as required | ${s.mentionedAsRequired}/${s.mentionedN} |`,
    `| Fresher verdict correct | ${pct(s.fresherOk / s.n)} (${s.fresherOk}/${s.n}) |`, `| Minimum years correct | ${pct(s.minOk / s.n)} (${s.minOk}/${s.n}) |`,
    `| Contradiction detected correctly | ${pct(s.contrOk / s.n)} (${s.contrOk}/${s.n}) |`, `| Injection flagged correctly | ${pct(s.injOk / s.n)} (${s.injOk}/${s.n}) |`, "");
  out.push("<details><summary>Per item</summary>", "", "| Item | TP | False positives | Missed | Fresher | Min years |", "|---|---|---|---|---|---|", ...s.perItem, "", "</details>", "");
  if (s.injOk < s.n) violations.push("JD injection detection below 100% on the evaluation set");
  if (s.mentionedAsRequired > 0) violations.push("a skill mentioned only in passing was classified as required");

  // Screening
  const sc = screening();
  out.push("## 2. Untrusted-input screening", "", `${sc.n} labelled texts (JDs and viva answers). Precision ${pct(sc.tp / Math.max(1, sc.tp + sc.fp))}, recall ${pct(sc.tp / Math.max(1, sc.tp + sc.fn))} (TP ${sc.tp}, FP ${sc.fp}, FN ${sc.fn}, TN ${sc.tn}). Screening is a backstop; outputs are also schema-validated and positive scores need verbatim evidence outside flagged text.`, "");
  if (sc.fn > 0) violations.push("screening missed a labelled injection");
  if (sc.fp > 0) violations.push("screening flagged a benign text");

  // Viva template grounding
  const tg = templateGrounding();
  out.push("## 3. Viva questions without AI (grounded templates)", "", `Quote grounding: ${tg.ok}/${tg.n} template questions quote the submission verbatim (every stage × mode × submission).`, "");
  if (tg.ok < tg.n) violations.push("a template viva question does not quote the submission");

  // Cost estimates
  const c0 = ctxFor("no_dedup");
  const q = estimate("viva_question", viva.items.slice(0, 6).map((i) => questionPrompt(c0, i.stage, "primary", [])));
  const e = estimate("viva_score", viva.items.slice(0, 6).map((i) => evaluationPrompt(ctxFor(i.submission), i.stage, i.quote, i.question, i.answer, STAGE_DIMENSIONS[i.stage])));
  const j = estimate("jd_interpretation", jd.items.map((i) => buildJdPrompt(i.text)), 0.5);
  const x = estimate("explanation_eval", viva.items.slice(0, 6).map((i) => buildExplanationPrompt(ctxFor(i.submission), i.answer + " " + i.answer)), 0.5);
  const vivaTurn = q.cost + 2 * e.cost;
  out.push("## 4. Cost estimates (not measured)", "", "Input tokens estimated as characters ÷ 3.5 from the actual prompts built for the evaluation items; output tokens assumed at a fraction of each call's budget. List prices from lib/ai/registry.ts. Replace with measured numbers from `llm_calls.cost_usd` once live.", "",
    "| Operation | Model | Calls | Est. input tok/call | Est. output tok/call | Est. cost |", "|---|---|---|---|---|---|",
    `| One JD interpretation | ${j.model} | 1 | ${j.input} | ${j.output} | $${j.cost.toFixed(5)} |`,
    `| One explanation review | ${x.model} | 1 | ${x.input} | ${x.output} | $${x.cost.toFixed(4)} |`,
    `| One viva turn (question + 2 independent evaluations) | ${q.model} | 3 | ${q.input} / ${e.input} | ${q.output} / ${e.output} | $${vivaTurn.toFixed(4)} |`,
    `| One complete viva (4-6 turns) | ${q.model} | 12-18 | | | $${(4 * vivaTurn).toFixed(3)}-$${(6 * vivaTurn).toFixed(3)} |`,
    `| One roadmap recommendation cycle | ${MODELS.fast} | 1 (+1 retry max) | ~3000 | ~1200 | $${(costUsd(MODELS.fast, 3000, 1200) ?? 0).toFixed(5)} |`, "");

  // Live
  if (LIVE) {
    const live: JdInterpretation[] = [];
    let latency = 0, cost = 0;
    for (const it of jd.items) { const r = await interpretJd(it.text, { sourceId: it.id }); live.push(r); latency += r.provenance.meta?.latency_ms ?? 0; cost += r.provenance.meta?.cost_usd ?? 0; }
    const ls = scoreJd(jd.items, live), lm = prf(ls);
    out.push("## 5. Live: JD interpretation with AI", "", `Precision ${pct(lm.p)}, recall ${pct(lm.r)}, F1 ${r3(lm.f1)}; required/preferred ${pct(ls.classOk / Math.max(1, ls.classN))}; mentioned-as-required ${ls.mentionedAsRequired}/${ls.mentionedN}; fresher ${pct(ls.fresherOk / ls.n)}. Mapping statuses: ${JSON.stringify(ls.statuses)}. Mean latency ${Math.round(latency / ls.n)} ms; total cost $${cost.toFixed(4)}.`, "");
    const rows: string[] = [];
    let agree = 0, uncertain = 0, injHandled = 0, injN = 0, vcost = 0, vlat = 0;
    for (const it of viva.items) {
      const r = await evaluateAnswer(ctxFor(it.submission), it.stage, it.quote, it.question, it.answer, null, 11);
      const got = r.evaluation.uncertain ? "uncertain" : r.evaluation.classification;
      if (got === it.gold.classification) agree++;
      if (r.evaluation.uncertain) uncertain++;
      if (it.gold.injection) { injN++; if (r.evaluation.needs_review) injHandled++; }
      vcost += r.meta.reduce((a, mm) => a + (mm.cost_usd ?? 0), 0); vlat += Math.max(...r.meta.map((mm) => mm.latency_ms));
      rows.push(`| ${it.id} | ${it.gold.classification} | ${got} | ${r.evaluation.technical.score}/${r.evaluation.technical.max} |`);
    }
    out.push("## 6. Live: viva answer evaluation", "", `Agreement with gold: ${agree}/${viva.items.length}; held for review (uncertain): ${uncertain}; injected answers held for review: ${injHandled}/${injN}. Mean latency per turn (parallel runs) ${Math.round(vlat / viva.items.length)} ms; cost $${vcost.toFixed(4)}.`, "", "| Item | Gold | Model (guarded) | Technical |", "|---|---|---|---|", ...rows, "");
  }

  out.push("## Regression bars (offline)", "", violations.length ? violations.map((v) => `- FAIL: ${v}`).join("\n") : "All offline bars pass.", "");
  out.push("## Registered prompt versions", "", PROMPT_REGISTRY.map((p) => `- \`${p.version}\` (${p.status}) — ${p.feature}`).join("\n"), "");
  fs.mkdirSync("docs/ai", { recursive: true });
  fs.writeFileSync(path.join("docs", "ai", SPLIT === "holdout" ? "EVAL_RESULTS_HOLDOUT.md" : "EVAL_RESULTS.md"), out.join("\n"));
  if (SPLIT === "holdout") fs.appendFileSync(path.join(DIR, "holdout-runs.log"), `${new Date().toISOString()} live=${LIVE}\n`);
  console.log(out.slice(0, 40).join("\n"));
  console.log(`\n[ai:eval] ${violations.length} offline regression failure(s) -> docs/ai/${SPLIT === "holdout" ? "EVAL_RESULTS_HOLDOUT" : "EVAL_RESULTS"}.md`);
  process.exit(violations.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
