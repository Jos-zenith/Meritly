/**
 * AI-Output Audit: a plausible, nicely commented "AI-generated" T2 query with
 * three planted defects. Each defect has a WITNESS dataset on which only that
 * defect changes the output, so "fixed" is fully deterministic: the student's
 * corrected query must match the oracle on that witness.
 */
import { Traps, withTraps } from "./quickkart/generate";

export const AUDIT_ID = "a1_revenue_audit";

export const AI_QUERY = `-- Net revenue by category for October 2026
-- net revenue = item value - order discount - refunds
WITH valid_orders AS (
  -- remove double-ingested rows and orders with data-entry errors
  SELECT DISTINCT order_id, status, created_at, discount
  FROM orders
  WHERE strftime('%Y-%m', created_at) = '2026-10'
    AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)
),
order_lines AS (
  -- bring items and refunds together for each order
  SELECT o.order_id, o.discount, p.category,
         oi.qty * oi.unit_price AS line_value,
         r.amount AS refund_amount
  FROM valid_orders o
  JOIN order_items oi ON oi.order_id = o.order_id
  JOIN products p ON p.product_id = oi.product_id
  LEFT JOIN refunds r ON r.order_id = o.order_id
),
order_net AS (
  -- one row per order
  SELECT order_id, category,
         SUM(line_value) - discount - COALESCE(SUM(refund_amount), 0) AS net
  FROM order_lines
  GROUP BY order_id, category, discount
)
SELECT category, ROUND(SUM(net), 2) AS net_revenue
FROM order_net
GROUP BY category
ORDER BY category;`;

export interface Defect {
  id: "D1" | "D2" | "D3";
  title: string;
  /** 1-based inclusive line ranges in AI_QUERY where marking the defect counts as finding it. */
  lines: [number, number][];
  witness: Traps;
  competencies: string[];
  /** Ground truth for the LLM judge: the consequence a correct explanation must state. */
  consequence: string;
  /** Optional hint (costs credit). */
  hint: string;
}

const lineOf = (needle: string) => AI_QUERY.split("\n").findIndex((l) => l.includes(needle)) + 1;

export const DEFECTS: Defect[] = [
  {
    id: "D1",
    title: "NULL discount not handled",
    lines: [[lineOf("SUM(line_value) - discount"), lineOf("SUM(line_value) - discount")]],
    witness: withTraps({ nullDiscount: true }),
    competencies: ["sql.null_handling"],
    consequence: "When discount is NULL, 'SUM(line_value) - discount' evaluates to NULL, so the whole order's net is NULL and SUM skips it: orders with no recorded discount silently disappear from revenue (revenue understated). Fix with COALESCE(discount, 0).",
    hint: "Look at what happens to arithmetic when one operand is NULL.",
  },
  {
    id: "D2",
    title: "Refunds joined before aggregation (fan-out)",
    lines: [[lineOf("r.amount AS refund_amount"), lineOf("r.amount AS refund_amount")], [lineOf("LEFT JOIN refunds r"), lineOf("LEFT JOIN refunds r")]],
    witness: withTraps({ refunds: "multi" }),
    competencies: ["sql.aggregation_grain"],
    consequence: "Joining refunds at item grain multiplies rows: each item line repeats once per refund row (inflating item value) and each refund repeats once per item line (inflating refunds), so net revenue is wrong for orders with several items or several refunds. Fix by summing refunds per order in a separate CTE before joining.",
    hint: "Count how many rows order_lines has for an order with 2 items and 2 refunds.",
  },
  {
    id: "D3",
    title: "Cancelled orders included",
    lines: [[lineOf("WHERE strftime"), lineOf("AND order_id NOT IN")], [lineOf("SELECT DISTINCT order_id, status"), lineOf("SELECT DISTINCT order_id, status")]],
    witness: withTraps({ cancelled: true }),
    competencies: ["business_logic.filters"],
    consequence: "valid_orders never filters on status, so cancelled orders are counted as revenue (revenue overstated). Fix with AND status <> 'cancelled'.",
    hint: "Read the business rules for a valid order again, then read the WHERE clause.",
  },
];

/** L4 "AI-verified" rule (6.5): all 3 defects fixed and at least 2 found unaided. */
export function auditVerified(fixed: Record<string, boolean>, foundUnaided: Record<string, boolean>): boolean {
  const allFixed = DEFECTS.every((d) => fixed[d.id]);
  const unaided = DEFECTS.filter((d) => foundUnaided[d.id]).length;
  return allFixed && unaided >= 2;
}

/** A defect is "found" when any marked line falls in one of its ranges. */
export function defectFound(defect: Defect, markedLines: number[]): boolean {
  return markedLines.some((n) => defect.lines.some(([a, b]) => n >= a && n <= b));
}
