/**
 * Hidden tests for the QuickKart SQL tasks.
 *
 * Each test runs the student's query on a dataset where exactly ONE trap is
 * switched on (or all of them, for the end-to-end test), on 3 hidden seeds.
 * Because the trap is isolated, a failure points at one specific mistake, and
 * the competency tag on the test is what the evidence ladder uses.
 */
import { ALL_TRAPS, Dataset, Traps, withTraps } from "./generate";
import { oracleT1, oracleT2, T1Opts, T2Opts, Table, T2_STRETCH_COLUMNS } from "./oracle";

export interface Mistake {
  /** Deterministic hint shown when the result exactly matches this known mistake. */
  hint: string;
  table: (ds: Dataset) => Table;
}

export interface HiddenTest {
  id: string;
  title: string;
  /** What the test checks, shown on the results screen. */
  checks: string;
  traps: Traps;
  competencies: string[];
  oracle: (ds: Dataset) => Table;
  mistakes: Mistake[];
  /** Hint used when the result matches no known mistake. */
  genericHint: string;
  /** Optional stretch test: skipped (not failed) when the result lacks these columns. */
  requiresColumns?: string[];
}

const t1m = (o: Partial<T1Opts>) => (ds: Dataset) => oracleT1(ds, o);
const t2m = (o: Partial<T2Opts>) => (ds: Dataset) => oracleT2(ds, o);

const T1_MISTAKES: Record<string, Mistake> = {
  dedup: { hint: "Some order_ids appear twice: the double-ingested rows were not removed. Use SELECT DISTINCT or GROUP BY order_id.", table: t1m({ dedup: false }) },
  cancelled: { hint: "Cancelled orders are still in your result. Valid orders exclude status = 'cancelled'.", table: t1m({ excludeCancelled: false }) },
  nullCustomers: { hint: "Orders with a NULL customer_id disappeared. They should be kept and flagged (missing_customer = 1); an INNER JOIN to customers or a 'customer_id IS NOT NULL' filter drops them.", table: t1m({ keepNullCustomers: false }) },
  negative: { hint: "An order containing a negative unit_price is still present. Orders with any line where unit_price < 0 are data-entry errors and must be excluded.", table: t1m({ excludeNegative: false }) },
};

export const T1_TESTS: HiddenTest[] = [
  {
    id: "t1_dedup", title: "Double-ingested orders are de-duplicated", checks: "Dataset contains exact duplicate order rows; each order must appear once.",
    traps: withTraps({ duplicates: true }), competencies: ["data_cleaning.dedup"], oracle: (ds) => oracleT1(ds), mistakes: [T1_MISTAKES.dedup],
    genericHint: "Row count or contents differ on a dataset whose only problem is duplicated order rows. Check that each order_id appears exactly once.",
  },
  {
    id: "t1_null_customer", title: "NULL customers kept and flagged", checks: "Some orders have customer_id NULL; they must stay, with missing_customer = 1.",
    traps: withTraps({ nullCustomer: true }), competencies: ["sql.null_handling"], oracle: (ds) => oracleT1(ds), mistakes: [T1_MISTAKES.nullCustomers],
    genericHint: "Differences appear only on orders with a NULL customer_id. Check the missing_customer flag (1 when customer_id IS NULL, else 0) and that those orders are kept.",
  },
  {
    id: "t1_cancelled", title: "Cancelled orders excluded", checks: "Some orders are cancelled; they are not valid orders.",
    traps: withTraps({ cancelled: true }), competencies: ["business_logic.filters"], oracle: (ds) => oracleT1(ds), mistakes: [T1_MISTAKES.cancelled],
    genericHint: "Differences appear only on cancelled orders. Valid orders exclude status = 'cancelled'.",
  },
  {
    id: "t1_negative_price", title: "Data-entry errors excluded", checks: "One order line has a negative unit_price; that whole order is quarantined.",
    traps: withTraps({ negativePrice: true }), competencies: ["data_validation"], oracle: (ds) => oracleT1(ds), mistakes: [T1_MISTAKES.negative],
    genericHint: "Differences appear only on the order with a negative unit_price. Exclude any order that has a line with unit_price < 0.",
  },
  {
    id: "t1_full", title: "End-to-end on messy data", checks: "All traps at once, on 3 unseen datasets.",
    traps: ALL_TRAPS, competencies: [], oracle: (ds) => oracleT1(ds), mistakes: Object.values(T1_MISTAKES),
    genericHint: "Your result differs from the expected valid orders on the full messy dataset. Look at the single-trap tests above to see which rule is missing.",
  },
];

const T2_MISTAKES: Record<string, Mistake> = {
  fanout: { hint: "Revenue is inflated by exactly the rows a join fan-out creates: each item row was repeated once per refund row, and each refund once per item row. Sum refunds per order in a CTE before joining them to items.", table: t2m({ refundGrain: "fanout" }) },
  fanoutPerRowDiscount: { hint: "Join fan-out: refunds were joined at item grain (items repeated per refund row, refunds repeated per item), and the discount was also subtracted on every joined row. Aggregate items and refunds to one row per order first.", table: t2m({ refundGrain: "fanout", discountGrain: "per_item" }) },
  discountPerItem: { hint: "Revenue is lower than expected by exactly (items per order - 1) x discount: the order-level discount was subtracted on every item row. Subtract it once per order.", table: t2m({ discountGrain: "per_item" }) },
  nullDiscount: { hint: "Orders with a NULL discount vanished from the totals: 'value - discount' is NULL when discount is NULL, and SUM skips NULLs. Use COALESCE(discount, 0).", table: t2m({ nullDiscount: "drop_order" }) },
  dedup: { hint: "Revenue is higher than expected by exactly the value of the double-ingested orders. De-duplicate orders before joining.", table: t2m({ dedup: false }) },
  cancelled: { hint: "Revenue includes cancelled orders. Exclude status = 'cancelled'.", table: t2m({ excludeCancelled: false }) },
  negative: { hint: "The order with a negative unit_price is still counted. Exclude orders that contain a line with unit_price < 0 (as in T1).", table: t2m({ excludeNegative: false }) },
  noRefunds: { hint: "Refunds were not subtracted. Net revenue = items - discount - refunds, with refunds attributed to the order's month.", table: (ds) => oracleT2({ ...ds, refunds: [] }) },
};

export const T2_TESTS: HiddenTest[] = [
  {
    id: "t2_join_grain", title: "Correct join grain for discounts", checks: "Clean data with multi-item orders and order-level discounts, for October 2026 only.",
    traps: withTraps({}), competencies: ["sql.joins"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.discountPerItem],
    genericHint: "Even on clean data the totals differ. Check the month filter (October 2026 only), the join from order_items to products, and that each order's discount is subtracted once.",
  },
  {
    id: "t2_null_discount", title: "NULL discounts handled", checks: "Some orders have discount NULL, meaning no discount.",
    traps: withTraps({ nullDiscount: true }), competencies: ["sql.null_handling"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.nullDiscount],
    genericHint: "Differences appear only on orders with a NULL discount. Treat NULL discount as 0 with COALESCE(discount, 0).",
  },
  {
    id: "t2_refunds", title: "Refunds subtracted per order", checks: "Single refunds on single-item orders; refunds count in the order's month.",
    traps: withTraps({ refunds: "single" }), competencies: ["sql.aggregation"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.noRefunds],
    genericHint: "Differences appear only on refunded orders. Sum refunds per order and attribute them to the month the order was created (not the refund date).",
  },
  {
    id: "t2_refund_fanout", title: "No refund fan-out", checks: "Orders with several refund rows and several items: the classic fan-out trap.",
    traps: withTraps({ refunds: "multi" }), competencies: ["sql.aggregation_grain"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.fanout, T2_MISTAKES.fanoutPerRowDiscount],
    genericHint: "Totals are wrong only on orders that have several refund rows or several items. That is the signature of a join fan-out: aggregate refunds to one row per order before joining.",
  },
  {
    id: "t2_dedup", title: "Double-ingested orders counted once", checks: "Some orders appear twice in the orders table.",
    traps: withTraps({ duplicates: true }), competencies: ["data_cleaning.dedup"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.dedup],
    genericHint: "Differences appear only on duplicated orders. De-duplicate orders first.",
  },
  {
    id: "t2_cancelled", title: "Cancelled orders excluded", checks: "Some October orders are cancelled.",
    traps: withTraps({ cancelled: true }), competencies: ["business_logic.filters"], oracle: (ds) => oracleT2(ds), mistakes: [T2_MISTAKES.cancelled],
    genericHint: "Differences appear only on cancelled orders. Exclude status = 'cancelled'.",
  },
  {
    id: "t2_full", title: "End-to-end on messy data", checks: "All traps at once, on 3 unseen datasets.",
    traps: ALL_TRAPS, competencies: [], oracle: (ds) => oracleT2(ds),
    mistakes: [T2_MISTAKES.fanout, T2_MISTAKES.fanoutPerRowDiscount, T2_MISTAKES.nullDiscount, T2_MISTAKES.dedup, T2_MISTAKES.cancelled, T2_MISTAKES.negative, T2_MISTAKES.discountPerItem],
    genericHint: "Your totals differ on the full messy dataset. The single-trap tests above show which rule is missing.",
  },
  {
    id: "t2_stretch_mom", title: "Stretch: month-over-month with a window function", checks: "Optional columns prev_month_net_revenue and mom_change (October minus September), e.g. with LAG().",
    traps: ALL_TRAPS, competencies: ["sql.window_functions"], oracle: (ds) => oracleT2(ds, {}, true), mistakes: [],
    genericHint: "prev_month_net_revenue should be the same category's September net revenue, and mom_change = net_revenue - prev_month_net_revenue. LAG(net_revenue) OVER (PARTITION BY category ORDER BY month) computes this.",
    requiresColumns: T2_STRETCH_COLUMNS,
  },
];

/** The visible seed's dataset: every trap EXCEPT multi-row refunds (sample data rarely shows every edge case). */
export const VISIBLE_TRAPS: Traps = { ...ALL_TRAPS, refunds: "single" };
