/**
 * Versioned assessment definitions (PUBLIC: shipped to students). Hidden cases, oracles and
 * datasets for each version live in lib/assessment/private (server-only).
 *
 * Authoring: definitions are code. A change is a new version (never an edit of a published one);
 * review happens in pull requests; `pnpm assess:validate` checks every version and
 * `pnpm assess:calibrate` runs reference, alternative and defective solutions against it.
 * Attempts pin (assessment_id, version) at issue, so a version can never change mid-attempt.
 */
import { T1, T2 } from "@/lib/tasks/catalog";
import { ORDER_API_STARTER } from "./content/order-api-starter";
import { FRAUD_STARTER } from "./content/fraud-starter";
import type { AssessmentVersion } from "./types";

const QK_DATASET = "quickkart-gen@1.0.0";
const SQL_LIMITS = { cpu_seconds: 2, wall_seconds: 2, memory_kb: 0, output_kb: 0 };

export const QK_CLEAN_V1: AssessmentVersion = {
  assessment_id: "da.quickkart.clean", version: "1.0.0", status: "published", validity: "internal_pilot", pathway: "data_analyst", kind: "sql",
  title: T1.title,
  objective: "Produce a trustworthy order list from raw operational data: de-duplicate, apply business validity rules, keep and flag incomplete records.",
  context: "QuickKart's ops team wants a clean list of orders before anyone builds a dashboard on it.",
  difficulty: "foundation", prerequisites: ["sql"], competencies: T1.competencies,
  instructions: [...T1.brief, ...T1.rules], io_contract: `One SELECT/WITH statement (SQLite). Result columns: ${T1.expectedColumns.join(", ")}; row order is not graded.`,
  examples: [], time_minutes: T1.est_minutes, executor: "sqljs", language: { name: "SQLite (sql.js)", judge0_language_id: null, judge0_instance: null }, limits: SQL_LIMITS,
  suite_version: "qk-t1-suite@1.0.0", dataset_version: QK_DATASET, starter: T1.starter, legacy_task_id: T1.id,
  grading: {
    version: "qk-t1-grading@1.0.0", pass_threshold: 80,
    rationale: "A cleaning task: most of the value is in data-quality handling; one business rule; an end-to-end check that the rules compose.",
    dimensions: [
      { id: "data_quality", label: "Data-quality handling", weight: 0.6, rationale: "Duplicates, NULL customers and invalid prices are the point of the task." },
      { id: "business_rules", label: "Business rules", weight: 0.2, rationale: "Cancelled orders are not valid orders." },
      { id: "end_to_end", label: "End-to-end correctness", weight: 0.2, rationale: "All rules together on fully messy data." },
    ],
  },
};

export const QK_REVENUE_V1: AssessmentVersion = {
  assessment_id: "da.quickkart.revenue", version: "1.0.0", status: "published", validity: "internal_pilot", pathway: "data_analyst", kind: "sql",
  title: T2.title,
  objective: "Compute refund-adjusted net revenue at the correct grain from orders, items, discounts and refunds.",
  context: "Finance needs October 2026 net revenue by product category for the monthly review.",
  difficulty: "intermediate", prerequisites: ["sql", "da.quickkart.clean"], competencies: T2.competencies,
  instructions: [...T2.brief, ...T2.rules], io_contract: `One SELECT/WITH statement (SQLite). Result columns: ${T2.expectedColumns.join(", ")} (+ optional stretch columns); row order is not graded; 0.01 tolerance.`,
  examples: [], time_minutes: T2.est_minutes, executor: "sqljs", language: { name: "SQLite (sql.js)", judge0_language_id: null, judge0_instance: null }, limits: SQL_LIMITS,
  suite_version: "qk-t2-suite@1.0.0", dataset_version: QK_DATASET, starter: T2.starter, legacy_task_id: T2.id,
  grading: {
    version: "qk-t2-grading@1.0.0", pass_threshold: 80,
    rationale: "Join grain and refund aggregation are where analysts most often produce confidently wrong numbers, so they carry most weight; data quality and filters follow.",
    dimensions: [
      { id: "functional", label: "Functional correctness", weight: 0.3, rationale: "Correct join grain for discounts; refunds subtracted per order." },
      { id: "aggregation_integrity", label: "Aggregation integrity (no fan-out)", weight: 0.25, rationale: "Multi-refund, multi-item orders: the classic silent error." },
      { id: "data_quality", label: "Data-quality handling", weight: 0.2, rationale: "NULL discounts and double-ingested orders." },
      { id: "business_rules", label: "Business rules", weight: 0.1, rationale: "Cancelled orders excluded." },
      { id: "end_to_end", label: "End-to-end correctness", weight: 0.15, rationale: "All traps at once." },
    ],
  },
};

export const ORDER_API_V1: AssessmentVersion = {
  assessment_id: "be.order_api", version: "1.0.0", status: "published", validity: "internal_pilot", pathway: "backend_dev", kind: "code",
  title: "Fix and finish the Order Management service",
  objective: "Make an order service correct, consistent and safe: validation, inventory consistency, idempotent creation, legal status transitions, ownership and pagination.",
  context: "QuickKart's order service was written in a hurry. Support tickets report duplicate orders on retries, stock going negative, customers seeing other customers' orders and cancelled orders never returning stock. You own the fix.",
  difficulty: "intermediate", prerequisites: ["python", "rest_api"], competencies: ["rest_api", "api_security", "system_design", "python"],
  instructions: [
    "The starter is the current service. It runs, but it has defects. Fix it so it meets the contract below; you may restructure it freely.",
    "Implement class OrderService(catalog) with method handle(request) -> response. request = {method, path, headers, body}; response = {status, body}.",
    "catalog maps sku -> {price (integer paise), stock (integer)}. Keep all state in memory; one OrderService instance serves one test session.",
    "Every request needs header X-User (non-empty string); otherwise 401 {error: 'unauthenticated'}.",
    "POST /orders {items: [{sku, qty}]} (optional header Idempotency-Key): 201 with the order {id, user, items: [{sku, qty, unit_price}], total, status: 'pending'}. 400 {error: 'invalid_request'} when items is missing or empty, a sku is unknown or repeated, or qty is not a positive integer. 409 {error: 'insufficient_stock'} when any line exceeds stock; then NO stock changes. Order ids start at 1 and increase by 1 per order actually created.",
    "Idempotency: the same user repeating the same Idempotency-Key with the same body gets the original response and nothing new happens; the same key with a different body is 422 {error: 'idempotency_key_reused'}. Keys are per user.",
    "GET /orders/{id}: 200 with the order if the caller owns it; otherwise 404 {error: 'not_found'} (never reveal that another user's order exists).",
    "GET /orders?page=&size=: the caller's orders by ascending id. Defaults page=1, size=10; page >= 1 and 1 <= size <= 50 (integers) else 400. Body {items, page, size, total} where total counts all the caller's orders.",
    "POST /orders/{id}/transition {to}: allowed pending->paid, pending->cancelled, paid->shipped, paid->cancelled, shipped->delivered. 200 with the order. Other transitions 409 {error: 'invalid_transition'}; an unknown status 400 {error: 'invalid_request'}; not found or not owned 404. Cancelling returns the items to stock.",
    "Any other route: 404 {error: 'not_found'}. Your handle() must not raise: an exception counts as a 500 for that request.",
  ],
  io_contract: "Python 3.12, standard library only. The grader imports your OrderService and replays request sessions; it compares status codes and the documented body fields (not formatting).",
  examples: [
    { title: "Create", input: "POST /orders  X-User: asha  {items: [{sku: 'TEA-250', qty: 2}]}", output: "201 {id: 1, user: 'asha', items: [{sku: 'TEA-250', qty: 2, unit_price: 24900}], total: 49800, status: 'pending'}" },
    { title: "Someone else's order", input: "GET /orders/1  X-User: ravi", output: "404 {error: 'not_found'}" },
  ],
  time_minutes: 45, executor: "judge0", language: { name: "Python 3.12", judge0_language_id: 100, judge0_instance: "ce" },
  limits: { cpu_seconds: 5, wall_seconds: 10, memory_kb: 256000, output_kb: 1024 },
  suite_version: "order-api-suite@1.0.0", dataset_version: "order-api-sessions@1.0.0", starter: ORDER_API_STARTER,
  grading: {
    version: "order-api-grading@1.0.0", pass_threshold: 80,
    rationale: "Weighted toward the failures that hurt users and the business (consistency, security), not the happy path. Coding style is not graded.",
    dimensions: [
      { id: "functional", label: "Functional correctness", weight: 0.25, rationale: "Create, read and list work for ordinary requests." },
      { id: "input_validation", label: "Request validation", weight: 0.15, rationale: "Bad payloads are rejected without side effects." },
      { id: "business_rules", label: "Business rules", weight: 0.2, rationale: "Only legal status transitions; cancellation restocks." },
      { id: "consistency", label: "Data consistency", weight: 0.2, rationale: "No partial reservations, exact stock boundaries, idempotent retries." },
      { id: "security", label: "Authentication and authorisation", weight: 0.2, rationale: "No anonymous access; no access to other users' orders." },
    ],
  },
};

export const FRAUD_ML_V1: AssessmentVersion = {
  assessment_id: "ml.fraud_imbalanced", version: "1.0.0", status: "published", validity: "internal_pilot", pathway: "ml_engineer", kind: "code",
  title: "Catch fraudulent orders (imbalanced classification)",
  objective: "Build a fraud classifier on an imbalanced dataset without leaking future information, choose a decision threshold deliberately, and produce reproducible predictions.",
  context: "About 1 in 20 QuickKart orders is fraudulent. The risk team needs a model that flags orders at checkout so they can be reviewed before dispatch. Reviewing a genuine order costs little; missing a fraud costs the full order value.",
  difficulty: "intermediate", prerequisites: ["python", "pandas", "machine_learning"], competencies: ["ml.model_evaluation", "ml.feature_engineering", "machine_learning", "data_cleaning", "python"],
  instructions: [
    "Your script reads training and scoring data from standard input (format below) and prints predictions as CSV with header order_id,fraud_score,is_fraud: one row per scoring order, fraud_score in [0, 1], is_fraud 0 or 1.",
    "Training columns: order_id, amount_inr, account_age_days, orders_last_30d, payment_method (card|upi|cod|wallet), device_change (0/1), night_order (0/1), city_tier (1|2|3), avg_basket_inr (may be missing), chargeback_filed (0/1), is_fraud (label).",
    "Data dictionary: chargeback_filed is recorded 30-60 days AFTER the order. It is not known at checkout; in the scoring data it is blank.",
    "Scoring data has the same columns without is_fraud. Expect missing values in any numeric column.",
    "Business constraint: the review team can check at most 10% of orders. Flag at most 10% of scoring orders and catch at least 40% of the fraud among them (more is better: the fraud caught within capacity is what the business values). Accuracy is reported but not graded.",
    "You are graded on hidden scoring sets: fraud caught within the review capacity, ranking quality (fraud_score), no leakage, robustness to missing values, a fresh sample, and reproducibility.",
    "Identical input must give identical output: fix every random seed.",
    "Libraries available: pandas, numpy, scikit-learn. No network or files beyond standard input.",
  ],
  io_contract: "stdin: training CSV (with header), a line ###SCORE###, scoring CSV (with header). stdout: CSV header order_id,fraud_score,is_fraud then one row per scoring order. Limits: 20 s CPU, 512 MB.",
  examples: [{ title: "Output", input: "(see starter for parsing)", output: "order_id,fraud_score,is_fraud\n100001,0.031,0\n100002,0.884,1" }],
  time_minutes: 60, executor: "judge0_extra", language: { name: "Python 3.12 for ML (pandas, numpy, scikit-learn)", judge0_language_id: 31, judge0_instance: "extra_ce" },
  limits: { cpu_seconds: 20, wall_seconds: 30, memory_kb: 512000, output_kb: 2048 },
  suite_version: "fraud-suite@1.0.0", dataset_version: "fraud-gen@1.0.0", starter: FRAUD_STARTER,
  grading: {
    version: "fraud-grading@1.0.0", pass_threshold: 75,
    rationale: "Minority-class performance and validity (no leakage) decide whether the model is usable; accuracy is reported but never scored because predicting 'not fraud' for everything is ~95% accurate.",
    dimensions: [
      { id: "contract", label: "Output contract", weight: 0.1, rationale: "Predictions must be consumable by the review queue." },
      { id: "minority_performance", label: "Fraud-class performance", weight: 0.35, rationale: "Recall and precision of the fraud class at the chosen threshold, and ranking quality." },
      { id: "validity", label: "No target leakage", weight: 0.25, rationale: "A model using post-order information looks great offline and fails in production." },
      { id: "robustness", label: "Robustness", weight: 0.15, rationale: "Missing values and a fresh sample must not break the model." },
      { id: "reproducibility", label: "Reproducibility", weight: 0.15, rationale: "The same input must give the same flags." },
    ],
  },
};

export const ASSESSMENTS: AssessmentVersion[] = [QK_CLEAN_V1, QK_REVENUE_V1, ORDER_API_V1, FRAUD_ML_V1];

export function getVersion(assessmentId: string, version: string): AssessmentVersion | null {
  return ASSESSMENTS.find((a) => a.assessment_id === assessmentId && a.version === version) ?? null;
}

/** Latest published version of an assessment (by registry order). */
export function latestPublished(assessmentId: string): AssessmentVersion | null {
  return [...ASSESSMENTS].reverse().find((a) => a.assessment_id === assessmentId && a.status === "published") ?? null;
}

/** Resolve a legacy task id (t1_clean, t2_revenue) or an assessment id. */
export function resolveAssessment(idOrTask: string): AssessmentVersion | null {
  const byTask = [...ASSESSMENTS].reverse().find((a) => a.legacy_task_id === idOrTask && a.status === "published");
  return byTask ?? latestPublished(idOrTask);
}

export const codeAssessments = () => ASSESSMENTS.filter((a) => a.kind === "code" && a.status === "published");
