/**
 * SERVER-ONLY. Hidden suite for ml.fraud_imbalanced@1.0.0.
 *
 * Deterministic generator (seeded) for a QuickKart checkout-fraud dataset (~5% positives) with:
 *   - a TARGET-LEAKING column chargeback_filed (recorded after the order): strongly predictive in
 *     training, blank at scoring time (as the data dictionary says)
 *   - missing values in numeric columns
 * Hidden labels never leave the server: the sandbox gets features only; metrics are computed here.
 *
 * Executions per attempt (one batch):
 *   V0  standard scoring set                       -> fraud-class recall/precision, ROC-AUC, baseline
 *   V0r V0 again                                    -> reproducibility (byte-identical predictions)
 *   V1  V0 with chargeback_filed filled with noise  -> leakage: a model that does not use the column
 *                                                      gives exactly the V0 predictions
 *   V2  fresh scoring sample with heavy missingness -> robustness
 *   V3  fresh train + scoring sample (second seed)  -> generalisation
 * Thresholds below were set from calibration runs (docs/assessment/CALIBRATION.md), not guessed.
 */
import "server-only";
import { caseOutcome, grade } from "../grading";
import type { CaseMeta, CaseRun, DeterministicGrade, ExecutionLimits } from "../types";
import { FRAUD_ML_V1 } from "../registry";
import type { ExecJob, ExecResult } from "../executors/types";

/**
 * Business requirement (stated in the brief): flag at most 10% of orders, catch at least 40% of fraud.
 * Set from calibration (docs/assessment/CALIBRATION.md): sound models catch ~0.50 at ~8% flags on this
 * data; accuracy-optimised thresholds catch ~0.15 and trivial models 0. Leakage is NOT this bar's job:
 * no_target_leakage detects it exactly. A first bar at 0.45 wrongly failed sound solutions on ~1 in 8
 * hidden seed sets (sampling noise ~ +/-0.035 recall), so it was lowered to 0.40 to keep the margin.
 * 0.12 allows sampling noise around the 10% capacity.
 */
export const THRESHOLDS = { recall: 0.4, max_flag_rate: 0.12, auc: 0.8, balanced_accuracy: 0.65, robust_retention: 0.6, robust_floor: 0.3 };

interface Row { order_id: number; amount_inr: number | null; account_age_days: number | null; orders_last_30d: number; payment_method: string; device_change: number; night_order: number; city_tier: number; avg_basket_inr: number | null; chargeback_filed: number | null; is_fraud: number }

function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export function generateRows(seed: number, n: number, opts: { firstId: number; missing: number; leak: "train" | "blank" | "noise" }): Row[] {
  const r = rng(seed);
  const normal = () => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const u = r();
    const payment_method = u < 0.45 ? "card" : u < 0.8 ? "upi" : u < 0.92 ? "cod" : "wallet";
    const account_age_days = Math.min(3000, Math.floor(-Math.log(1 - r()) * 420));
    const logAmt = 7 + 0.6 * normal();
    const amount_inr = Math.round(Math.exp(logAmt));
    const orders_last_30d = Math.min(20, Math.floor(-Math.log(1 - r()) * 2.5));
    const device_change = r() < 0.08 ? 1 : 0;
    const night_order = r() < 0.15 ? 1 : 0;
    const t = r();
    const city_tier = t < 0.5 ? 1 : t < 0.8 ? 2 : 3;
    const avg_basket_inr = Math.round(amount_inr * (0.6 + 0.8 * r()));
    const logit = -4.9 + 2.6 * (account_age_days < 30 ? 1 : 0) + 1.8 * device_change + 1.1 * night_order + 1.3 * (payment_method === "cod" ? 1 : 0) + 0.7 * (payment_method === "wallet" ? 1 : 0)
      + 1.4 * (logAmt - 7) / 0.6 + 0.9 * (orders_last_30d >= 8 ? 1 : 0) - 0.4 * (city_tier === 1 ? 1 : 0) + 0.3 * normal();
    const is_fraud = r() < 1 / (1 + Math.exp(-logit)) ? 1 : 0;
    const cb = is_fraud ? (r() < 0.85 ? 1 : 0) : (r() < 0.01 ? 1 : 0);
    const noise = r() < 0.06 ? 1 : 0;
    const miss = () => r() < opts.missing;
    rows.push({
      order_id: opts.firstId + i, amount_inr: miss() && opts.missing > 0.1 ? null : amount_inr, account_age_days: miss() ? null : account_age_days, orders_last_30d, payment_method,
      device_change, night_order, city_tier, avg_basket_inr: r() < Math.max(0.08, opts.missing) ? null : avg_basket_inr,
      chargeback_filed: opts.leak === "train" ? cb : opts.leak === "noise" ? noise : null, is_fraud,
    });
  }
  return rows;
}

const COLS = ["order_id", "amount_inr", "account_age_days", "orders_last_30d", "payment_method", "device_change", "night_order", "city_tier", "avg_basket_inr", "chargeback_filed"];
const csv = (rows: Row[], withLabel: boolean) => [[...COLS, ...(withLabel ? ["is_fraud"] : [])].join(","), ...rows.map((x) => [...COLS, ...(withLabel ? ["is_fraud"] : [])].map((c) => (x as unknown as Record<string, unknown>)[c] ?? "").join(","))].join("\n");

interface Variant { key: "V0" | "V0r" | "V1" | "V2" | "V3"; train: Row[]; score: Row[] }

export function variants(seeds: number[]): Variant[] {
  const [s0, s1] = seeds;
  const train0 = generateRows(s0, 5000, { firstId: 100001, missing: 0.02, leak: "train" });
  const score0 = generateRows(s0 + 1, 4000, { firstId: 900001, missing: 0.02, leak: "blank" });
  const score0noise = generateRows(s0 + 1, 4000, { firstId: 900001, missing: 0.02, leak: "noise" });
  const score2 = generateRows(s0 + 2, 4000, { firstId: 700001, missing: 0.15, leak: "blank" });
  const train3 = generateRows(s1, 5000, { firstId: 200001, missing: 0.02, leak: "train" });
  const score3 = generateRows(s1 + 1, 4000, { firstId: 800001, missing: 0.02, leak: "blank" });
  return [
    { key: "V0", train: train0, score: score0 }, { key: "V0r", train: train0, score: score0 },
    { key: "V1", train: train0, score: score0noise }, { key: "V2", train: train0, score: score2 }, { key: "V3", train: train3, score: score3 },
  ];
}

export function buildJobs(code: string, seeds: number[], limits: ExecutionLimits): ExecJob[] {
  return variants(seeds).map((v) => ({
    id: v.key, language_id: FRAUD_ML_V1.language!.judge0_language_id!, instance: "extra_ce", limits, source: code,
    stdin: `${csv(v.train, true)}\n###SCORE###\n${csv(v.score, false)}\n`,
  }));
}

// ------------------------------------------------------------------ parsing and metrics
export interface Prediction { id: number; score: number; flag: number }

export function parsePredictions(stdout: string, ids: number[]): { ok: true; preds: Prediction[] } | { ok: false; reason: string } {
  const lines = stdout.trim().split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { ok: false, reason: "no output" };
  const head = lines[0].split(",").map((h) => h.trim());
  const ix = { id: head.indexOf("order_id"), s: head.indexOf("fraud_score"), f: head.indexOf("is_fraud") };
  if (ix.id < 0 || ix.s < 0 || ix.f < 0) return { ok: false, reason: "header must contain order_id,fraud_score,is_fraud" };
  const want = new Set(ids);
  const seen = new Map<number, Prediction>();
  for (const l of lines.slice(1)) {
    const p = l.split(",");
    const id = Number(p[ix.id]), s = Number(p[ix.s]), f = Number(p[ix.f]);
    if (!want.has(id) || seen.has(id)) return { ok: false, reason: "unknown or repeated order_id" };
    if (!(s >= 0 && s <= 1) || !(f === 0 || f === 1)) return { ok: false, reason: "fraud_score must be in [0,1] and is_fraud 0 or 1" };
    seen.set(id, { id, score: s, flag: f });
  }
  if (seen.size !== want.size) return { ok: false, reason: "a prediction is missing for some orders" };
  return { ok: true, preds: ids.map((i) => seen.get(i)!) };
}

export function metrics(preds: Prediction[], labels: number[]) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  preds.forEach((p, i) => { const y = labels[i]; if (p.flag && y) tp++; else if (p.flag && !y) fp++; else if (!p.flag && y) fn++; else tn++; });
  const recall = tp + fn ? tp / (tp + fn) : 0, precision = tp + fp ? tp / (tp + fp) : 0, specificity = tn + fp ? tn / (tn + fp) : 0;
  // ROC-AUC = P(score_pos > score_neg) with ties counted half (Mann-Whitney, average ranks).
  const order = preds.map((p, i) => ({ s: p.score, y: labels[i] })).sort((a, b) => a.s - b.s);
  let rankSumPos = 0;
  for (let i = 0; i < order.length;) {
    let j = i; while (j < order.length && order[j].s === order[i].s) j++;
    const avg = (i + 1 + j) / 2;
    for (let k = i; k < j; k++) if (order[k].y) rankSumPos += avg;
    i = j;
  }
  const nPos = tp + fn, nNeg = tn + fp;
  const auc = nPos && nNeg ? (rankSumPos - (nPos * (nPos + 1)) / 2) / (nPos * nNeg) : 0;
  const r4 = (x: number) => Math.round(x * 10000) / 10000;
  return { tp, fp, fn, tn, recall: r4(recall), precision: r4(precision), f1: r4(recall + precision ? (2 * recall * precision) / (recall + precision) : 0), auc: r4(auc), balanced_accuracy: r4((recall + specificity) / 2), accuracy: r4((tp + tn) / preds.length), flagged: tp + fp, flag_rate: r4((tp + fp) / preds.length) };
}

export const FRAUD_CASES: CaseMeta[] = [
  { id: "output_contract", title: "Predictions follow the contract", category: "contract", dimension: "contract", points: 1, competencies: ["python"], checks: "Every scoring order gets exactly one row with a score in [0,1] and a 0/1 flag, on every hidden set.", on_fail: "On at least one hidden set the output did not follow the contract (missing or repeated orders, wrong header, out-of-range values) or the script failed." },
  { id: "minority_detection", title: "Catches fraud at the chosen threshold", category: "functional", dimension: "minority_performance", points: 2, competencies: ["ml.model_evaluation"], checks: "At your threshold you flag at most ~10% of orders and catch at least 40% of fraud.", on_fail: "At your threshold you either catch too little fraud or flag more orders than the review team can handle. Choose the threshold on validation data against that constraint; accuracy is the wrong target." },
  { id: "ranking_quality", title: "Ranks risky orders above safe ones", category: "functional", dimension: "minority_performance", points: 1, competencies: ["machine_learning"], checks: "Fraud scores rank fraudulent orders above genuine ones (ROC-AUC).", on_fail: "Your scores do not rank fraudulent orders well above genuine ones; the model is barely using the informative features." },
  { id: "beats_trivial_baseline", title: "Better than flagging nothing", category: "edge_case", dimension: "minority_performance", points: 1, competencies: ["ml.model_evaluation"], checks: "The model flags some orders and beats a trivial baseline on balanced accuracy.", on_fail: "The predictions are close to a trivial baseline (for example flagging almost nothing); high accuracy hides this on a 5% minority class." },
  { id: "no_target_leakage", title: "No use of post-order information", category: "data_quality", dimension: "validity", points: 2, competencies: ["ml.feature_engineering"], checks: "Predictions do not depend on chargeback_filed, which is only known after the order.", on_fail: "Your predictions change when chargeback_filed changes, so the model uses information that does not exist at checkout (target leakage). Re-read the data dictionary." },
  { id: "missing_values", title: "Handles missing values", category: "robustness", dimension: "robustness", points: 1, competencies: ["data_cleaning"], checks: "With many missing values the model keeps at least 60% of its own fraud recall, within review capacity.", on_fail: "With many missing values the model failed or stopped catching fraud; impute deliberately (and fit the imputation on training data)." },
  { id: "generalisation", title: "Generalises to a fresh sample", category: "robustness", dimension: "robustness", points: 1, competencies: ["machine_learning"], checks: "Trained and scored on a fresh sample, the model meets the same minimums.", on_fail: "On a fresh training and scoring sample the model fell below the minimums: the result does not generalise." },
  { id: "reproducible", title: "Same input, same output", category: "contract", dimension: "reproducibility", points: 1, competencies: [], checks: "Running twice on identical input gives identical predictions.", on_fail: "Two runs on identical input gave different predictions. Fix random seeds (models, splits, sampling)." },
];

/** Per-case runs from the 5 executions; also returns raw metrics for the server-side record. */
export function evaluate(seeds: number[], results: ExecResult[]) {
  const vs = variants(seeds);
  const parsed = Object.fromEntries(vs.map((v) => {
    const res = results.find((r) => r.id === v.key);
    if (!res || res.verdict !== "ok") return [v.key, { ok: false as const, reason: res ? `execution: ${res.verdict}` : "missing result", verdict: res?.verdict ?? null }];
    const p = parsePredictions(res.stdout, v.score.map((x) => x.order_id));
    return [v.key, p.ok ? { ok: true as const, preds: p.preds, m: metrics(p.preds, v.score.map((x) => x.is_fraud)) } : { ok: false as const, reason: p.reason, verdict: "ok" }];
  })) as Record<string, { ok: true; preds: Prediction[]; m: ReturnType<typeof metrics> } | { ok: false; reason: string; verdict: string | null }>;
  const fail = (v: { ok: false; verdict: string | null }): CaseRun["failure"] => v.verdict === "compile_error" ? "compile_error" : v.verdict === "time_limit" ? "time_limit" : v.verdict === "memory_limit" ? "memory_limit" : v.verdict === "output_limit" ? "output_limit" : v.verdict === "runtime_error" ? "runtime_error" : "invalid_output";
  const one = (pass: boolean, failure: CaseRun["failure"] = "wrong_output"): CaseRun[] => [{ variant: 1, verdict: pass ? "pass" : "fail", failure: pass ? undefined : failure }];
  const need = (k: string, f: (m: ReturnType<typeof metrics>) => boolean): CaseRun[] => { const v = parsed[k]; return v.ok ? one(f(v.m)) : one(false, fail(v)); };
  const T = THRESHOLDS;
  const identical = (a: string, b: string) => { const x = parsed[a], y = parsed[b]; return x.ok && y.ok && x.preds.every((p, i) => p.score === y.preds[i].score && p.flag === y.preds[i].flag); };
  const runs = new Map<string, CaseRun[]>([
    ["output_contract", vs.map((v, i) => { const p = parsed[v.key]; return { variant: i + 1, verdict: p.ok ? "pass" : "fail", failure: p.ok ? undefined : fail(p) }; })],
    ["minority_detection", need("V0", (m) => m.recall >= T.recall && m.flag_rate <= T.max_flag_rate)],
    ["ranking_quality", need("V0", (m) => m.auc >= T.auc)],
    ["beats_trivial_baseline", need("V0", (m) => m.flagged > 0 && m.balanced_accuracy >= T.balanced_accuracy)],
    ["no_target_leakage", parsed.V0.ok && parsed.V1.ok && parsed.V0r.ok ? one(identical("V0", "V0r") && identical("V0", "V1")) : one(false, parsed.V0.ok ? fail(parsed.V1.ok ? parsed.V0r as never : parsed.V1 as never) : fail(parsed.V0 as never))],
    // Robustness is relative to the student's own standard-set result: missing data removes signal for
    // every model, so the case asks "does it degrade gracefully?", with an absolute floor.
    ["missing_values", parsed.V0.ok ? need("V2", (m) => m.flag_rate <= T.max_flag_rate && m.recall >= T.robust_floor && m.recall >= T.robust_retention * (parsed.V0 as { m: ReturnType<typeof metrics> }).m.recall) : one(false, fail(parsed.V0 as never))],
    ["generalisation", need("V3", (m) => m.recall >= T.recall && m.flag_rate <= T.max_flag_rate && m.auc >= T.auc)],
    ["reproducible", parsed.V0.ok && parsed.V0r.ok ? one(identical("V0", "V0r")) : one(false, fail((parsed.V0.ok ? parsed.V0r : parsed.V0) as never))],
  ]);
  const raw = Object.fromEntries(Object.entries(parsed).map(([k, v]) => [k, v.ok ? v.m : { error: v.reason }]));
  return { runs, raw };
}

export function gradeFraud(seeds: number[], results: ExecResult[], executor: string, gradedAt: string): { grade: DeterministicGrade; raw: Record<string, unknown> } {
  const { runs, raw } = evaluate(seeds, results);
  const cases = FRAUD_CASES.map((m) => {
    const o = caseOutcome(m, runs.get(m.id)!);
    // The leakage verdict needs reproducible output: say so instead of alleging leakage.
    if (m.id === "no_target_leakage" && o.status === "fail" && runs.get("reproducible")![0].verdict === "fail") return { ...o, feedback: "Leakage could not be ruled out because two runs on identical input differed; fix random seeds first." };
    return o;
  });
  const v = FRAUD_ML_V1;
  return { grade: grade({ assessment_id: v.assessment_id, version: v.version, suite_version: v.suite_version, dataset_version: v.dataset_version, executor, rules: v.grading, cases, graded_at: gradedAt }), raw };
}

// ------------------------------------------------------------------ public practice data
/**
 * Practice data from a fixed PUBLIC seed. Hidden seeds are HMAC-derived per attempt, so this never
 * reveals a graded dataset. Same generator and format as grading, so local runs are representative.
 */
export const PRACTICE_SEED = 1;
export function practiceFile(which: "train" | "stdin"): string {
  const train = generateRows(PRACTICE_SEED, 5000, { firstId: 100001, missing: 0.02, leak: "train" });
  if (which === "train") return csv(train, true) + "\n";
  const score = generateRows(PRACTICE_SEED + 1, 1000, { firstId: 900001, missing: 0.02, leak: "blank" });
  return `${csv(train, true)}\n###SCORE###\n${csv(score, false)}\n`;
}
