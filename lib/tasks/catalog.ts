/**
 * Task definitions (data only). Grading logic lives in lib/grader.
 */
/* PUBLIC task definitions (shipped to the browser). Hidden tests live server-side in lib/assessment/suites. */
import { T1_COLUMNS, T2_COLUMNS } from "./quickkart/columns";


export type TaskKind = "sql" | "writing" | "audit" | "taste";
export type RoleId = "data_analyst" | "backend_dev" | "ml_engineer" | "frontend_fullstack";

export interface SqlTask {
  id: string;
  role: RoleId;
  kind: "sql";
  title: string;
  short: string;
  est_minutes: number;
  competencies: string[];
  brief: string[];
  rules: string[];
  expectedColumns: string[];
  starter: string;
  /** number of scored hidden tests (count only; the tests themselves are server-only) */
  hiddenTestCount: number;
}

export interface WritingTask {
  id: string;
  role: RoleId;
  kind: "writing";
  title: string;
  short: string;
  est_minutes: number;
  competencies: string[];
  dependsOn: string;
  maxWords: number;
  criteria: { id: string; label: string; competency: string }[];
}

export interface AuditTask {
  id: string;
  role: RoleId;
  kind: "audit";
  title: string;
  short: string;
  est_minutes: number;
  competencies: string[];
}

export type Task = SqlTask | WritingTask | AuditTask;

const VALID_ORDER_RULES = [
  "An order is valid when it is not cancelled (status <> 'cancelled').",
  "Orders containing any line with unit_price < 0 are data-entry errors: exclude the whole order.",
  "Some orders were ingested twice (identical rows): count each order_id once.",
];

export const T1: SqlTask = {
  id: "t1_clean",
  role: "data_analyst",
  kind: "sql",
  title: "Clean the orders",
  short: "Return valid, de-duplicated orders",
  est_minutes: 8,
  competencies: ["data_cleaning.dedup", "sql.null_handling", "business_logic.filters", "data_validation"],
  brief: [
    "QuickKart's ops team wants a clean list of orders before anyone builds a dashboard on it.",
    "Return one row per valid order. Keep orders whose customer_id is missing, but flag them.",
  ],
  rules: [
    ...VALID_ORDER_RULES,
    "Keep orders with customer_id NULL and set missing_customer = 1 for them (0 otherwise).",
    "Columns: order_id, customer_id, status, created_at, missing_customer (any row order).",
  ],
  expectedColumns: T1_COLUMNS,
  starter: `-- Return one row per valid order\nSELECT order_id, customer_id, status, created_at\nFROM orders;\n`,
  hiddenTestCount: 5,
};

export const T2: SqlTask = {
  id: "t2_revenue",
  role: "data_analyst",
  kind: "sql",
  title: "Net revenue by category",
  short: "Items - discount - refunds, October 2026",
  est_minutes: 12,
  competencies: ["sql.joins", "sql.aggregation_grain", "sql.null_handling", "sql.aggregation", "data_cleaning.dedup", "business_logic.filters", "sql.window_functions"],
  brief: [
    "Finance needs October 2026 net revenue by product category.",
    "Each order is fulfilled by a single category store, so all items in an order share one category.",
  ],
  rules: [
    ...VALID_ORDER_RULES,
    "Net revenue per order = SUM(qty x unit_price) - discount - SUM(refunds for that order).",
    "A NULL discount means no discount.",
    "Attribute discounts and refunds to the month the ORDER was created, whatever the refund date.",
    "Columns: category, net_revenue (rounded to 2 decimals is fine).",
    "Stretch (optional): add prev_month_net_revenue (September) and mom_change = net_revenue - prev_month_net_revenue using a window function.",
  ],
  expectedColumns: T2_COLUMNS,
  starter: `-- October 2026 net revenue by category\nSELECT p.category, SUM(oi.qty * oi.unit_price) AS net_revenue\nFROM order_items oi\nJOIN products p ON p.product_id = oi.product_id\nGROUP BY p.category;\n`,
  hiddenTestCount: 7,
};

export const T3: WritingTask = {
  id: "t3_explain",
  role: "data_analyst",
  kind: "writing",
  title: "Explain it to the ops head",
  short: "150 words, your own numbers",
  est_minutes: 8,
  competencies: ["communication.stakeholder", "problem_framing"],
  dependsOn: "t2_revenue",
  maxWords: 150,
  criteria: [
    { id: "driver", label: "Names the actual driver, using the student's own numbers", competency: "problem_framing" },
    { id: "figures", label: "Supports it with specific figures", competency: "problem_framing" },
    { id: "limitation", label: "States a limitation or assumption", competency: "problem_framing" },
    { id: "action", label: "Recommends a concrete next action", competency: "communication.stakeholder" },
    { id: "audience", label: "Keeps to 150 words and suits an ops lead", competency: "communication.stakeholder" },
  ],
};

export const A1: AuditTask = {
  id: "a1_revenue_audit",
  role: "data_analyst",
  kind: "audit",
  title: "Audit an AI-written query",
  short: "Find and fix 3 planted bugs",
  est_minutes: 10,
  competencies: ["sql.null_handling", "sql.aggregation_grain", "business_logic.filters"],
};

export const TASKS: Record<string, Task> = { [T1.id]: T1, [T2.id]: T2, [T3.id]: T3, [A1.id]: A1 };
export const SQL_TASKS: Record<string, SqlTask> = { [T1.id]: T1, [T2.id]: T2 };

export const DA_PATHWAY = [T1.id, T2.id, T3.id, A1.id];

/** Competencies the Data Analyst pathway can assess, with human labels. */
export const COMPETENCY_LABELS: Record<string, string> = {
  "sql.joins": "SQL joins & join grain",
  "sql.aggregation": "SQL aggregation",
  "sql.aggregation_grain": "Aggregation grain (no fan-out)",
  "sql.null_handling": "NULL handling",
  "sql.window_functions": "Window functions",
  "data_cleaning.dedup": "De-duplication",
  data_validation: "Data validation",
  "business_logic.filters": "Business rules (filters)",
  "communication.stakeholder": "Stakeholder communication",
  problem_framing: "Problem framing",
};
