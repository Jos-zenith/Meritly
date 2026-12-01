/**
 * Fixture queries used by tests and the demo seed (scripts/demo/seed-demo.ts).
 * Never shown to users and never used for grading: the oracle is TypeScript.
 */

export const REF_T1 = `
SELECT DISTINCT order_id, customer_id, status, created_at,
       CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer
FROM orders
WHERE status <> 'cancelled'
  AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)`;

export const REF_T2_STRETCH = `
WITH valid_orders AS (
  SELECT DISTINCT order_id, status, created_at, discount
  FROM orders
  WHERE status <> 'cancelled'
    AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)
),
items AS (
  SELECT oi.order_id, MIN(p.category) AS category, SUM(oi.qty * oi.unit_price) AS items_total
  FROM order_items oi JOIN products p ON p.product_id = oi.product_id
  GROUP BY oi.order_id
),
refunds_per_order AS (
  SELECT order_id, SUM(amount) AS refunds FROM refunds GROUP BY order_id
),
monthly AS (
  SELECT i.category, strftime('%Y-%m', o.created_at) AS month,
         SUM(i.items_total - COALESCE(o.discount, 0) - COALESCE(r.refunds, 0)) AS net
  FROM valid_orders o
  JOIN items i ON i.order_id = o.order_id
  LEFT JOIN refunds_per_order r ON r.order_id = o.order_id
  GROUP BY i.category, month
),
with_prev AS (
  SELECT category, month, net, LAG(net) OVER (PARTITION BY category ORDER BY month) AS prev
  FROM monthly
)
SELECT category, ROUND(net, 2) AS net_revenue,
       ROUND(prev, 2) AS prev_month_net_revenue, ROUND(net - prev, 2) AS mom_change
FROM with_prev
WHERE month = '2026-10'`;

/**
 * Demo persona Priya's T2, written the way a chat assistant typically writes it:
 * correct de-dup, filters and COALESCE, but refunds joined at item grain (fan-out).
 * It passes the visible seed (which has no multi-refund orders) and fails the hidden fan-out test.
 */
export const PRIYA_T2 = `-- October 2026 net revenue by category
WITH clean_orders AS (
  SELECT DISTINCT order_id, status, created_at, COALESCE(discount, 0) AS discount
  FROM orders
  WHERE status <> 'cancelled'
    AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)
    AND strftime('%Y-%m', created_at) = '2026-10'
),
order_totals AS (
  SELECT o.order_id, p.category,
         SUM(oi.qty * oi.unit_price) AS items_total,
         o.discount,
         SUM(COALESCE(r.amount, 0)) AS refunds
  FROM clean_orders o
  JOIN order_items oi ON oi.order_id = o.order_id
  JOIN products p ON p.product_id = oi.product_id
  LEFT JOIN refunds r ON r.order_id = o.order_id
  GROUP BY o.order_id, p.category, o.discount
)
SELECT category, ROUND(SUM(items_total - discount - refunds), 2) AS net_revenue
FROM order_totals
GROUP BY category
ORDER BY category;`;

export const PRIYA_T1 = REF_T1;
