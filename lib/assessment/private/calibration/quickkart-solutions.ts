/**
 * SERVER-ONLY calibration material for the QuickKart SQL suites (answer keys: keep private).
 * Alternatives are structurally different correct queries; mutants are realistic wrong ones.
 */
import "server-only";
import { PRIYA_T2, REF_T1, REF_T2_STRETCH } from "@/lib/tasks/quickkart/reference";

const VALID_ORDERS_EXISTS = `
SELECT o.order_id, o.customer_id, o.status, o.created_at, o.discount
FROM orders o
WHERE o.status <> 'cancelled'
  AND NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.order_id AND oi.unit_price < 0)
GROUP BY o.order_id`;

export const T1_SOLUTIONS = {
  reference: REF_T1,
  alternatives: [
    { id: "group_by_not_exists", source: `SELECT order_id, customer_id, status, created_at, customer_id IS NULL AS missing_customer FROM (${VALID_ORDERS_EXISTS})` },
    { id: "row_number_dedup", source: `WITH ranked AS (SELECT *, ROW_NUMBER() OVER (PARTITION BY order_id ORDER BY created_at) AS rn FROM orders)
SELECT order_id, customer_id, status, created_at, IIF(customer_id IS NULL, 1, 0) AS missing_customer
FROM ranked r WHERE rn = 1 AND status != 'cancelled'
AND order_id NOT IN (SELECT DISTINCT order_id FROM order_items WHERE unit_price < 0)` },
  ],
  mutants: [
    { id: "no_dedup", targets: ["t1_dedup"], source: REF_T1.replace("SELECT DISTINCT", "SELECT") },
    { id: "drops_null_customers", targets: ["t1_null_customer"], source: REF_T1.replace("WHERE status <> 'cancelled'", "WHERE status <> 'cancelled' AND customer_id IS NOT NULL") },
    { id: "keeps_cancelled", targets: ["t1_cancelled"], source: REF_T1.replace("WHERE status <> 'cancelled'\n  AND", "WHERE") },
    { id: "keeps_negative_price", targets: ["t1_negative_price"], source: REF_T1.replace("\n  AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)", "") },
  ],
};

export const T2_SOLUTIONS = {
  reference: REF_T2_STRETCH,
  alternatives: [
    { id: "subquery_aggregates", source: `SELECT p.category,
  ROUND(SUM(i.items - COALESCE(o.discount, 0) - COALESCE(rf.r, 0)), 2) AS net_revenue
FROM (${VALID_ORDERS_EXISTS}) o
JOIN (SELECT order_id, MIN(product_id) AS pid, SUM(qty * unit_price) AS items FROM order_items GROUP BY order_id) i ON i.order_id = o.order_id
JOIN products p ON p.product_id = i.pid
LEFT JOIN (SELECT order_id, SUM(amount) AS r FROM refunds GROUP BY order_id) rf ON rf.order_id = o.order_id
WHERE substr(o.created_at, 1, 7) = '2026-10'
GROUP BY p.category` },
  ],
  mutants: [
    { id: "refund_fanout", targets: ["t2_refund_fanout"], source: PRIYA_T2 },
    { id: "discount_null_drops", targets: ["t2_null_discount"], source: REF_T2_STRETCH.replace("COALESCE(o.discount, 0)", "o.discount") },
    { id: "no_refunds", targets: ["t2_refunds"], source: REF_T2_STRETCH.replace("COALESCE(r.refunds, 0)", "0") },
    { id: "keeps_cancelled", targets: ["t2_cancelled"], source: REF_T2_STRETCH.replace("WHERE status <> 'cancelled'\n    AND", "WHERE") },
  ],
};
