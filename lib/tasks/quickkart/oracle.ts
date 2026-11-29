/**
 * Reference oracle for the QuickKart tasks, written in TypeScript (no SQL),
 * so it is independent of any student or reference query.
 *
 * Each function takes "mistake toggles". The defaults are the correct answer;
 * flipping one toggle reproduces a well-known mistake. The grader uses those
 * variants only to write precise, deterministic diagnosis hints.
 */
import { Dataset, Order, PREV_MONTH, TARGET_MONTH } from "./generate";

export type Cell = string | number | null;
export interface Table { columns: string[]; rows: Cell[][] }

const round2 = (x: number) => Math.round(x * 100) / 100;

function firstById(orders: Order[]): Order[] {
  const seen = new Set<number>();
  const out: Order[] = [];
  for (const o of orders) if (!seen.has(o.order_id)) (seen.add(o.order_id), out.push(o));
  return out;
}

function negativeOrderIds(ds: Dataset): Set<number> {
  return new Set(ds.order_items.filter((i) => i.unit_price < 0).map((i) => i.order_id));
}

// ---------------------------------------------------------------- T1 Clean

export interface T1Opts {
  dedup: boolean;
  excludeCancelled: boolean;
  keepNullCustomers: boolean;
  excludeNegative: boolean;
}
export const T1_CORRECT: T1Opts = { dedup: true, excludeCancelled: true, keepNullCustomers: true, excludeNegative: true };

export const T1_COLUMNS = ["order_id", "customer_id", "status", "created_at", "missing_customer"];

/** T1: valid, de-duplicated orders. NULL customers are kept and flagged. */
export function oracleT1(ds: Dataset, opts: Partial<T1Opts> = {}): Table {
  const o = { ...T1_CORRECT, ...opts };
  const neg = negativeOrderIds(ds);
  let orders = o.dedup ? firstById(ds.orders) : [...ds.orders];
  if (o.excludeCancelled) orders = orders.filter((x) => x.status !== "cancelled");
  if (!o.keepNullCustomers) orders = orders.filter((x) => x.customer_id !== null);
  if (o.excludeNegative) orders = orders.filter((x) => !neg.has(x.order_id));
  orders.sort((a, b) => a.order_id - b.order_id);
  return {
    columns: T1_COLUMNS,
    rows: orders.map((x) => [x.order_id, x.customer_id, x.status, x.created_at, x.customer_id === null ? 1 : 0]),
  };
}

// ---------------------------------------------------------------- T2 Revenue

export interface T2Opts {
  dedup: boolean;
  excludeCancelled: boolean;
  excludeNegative: boolean;
  /** coalesce = treat NULL discount as 0. drop_order = row arithmetic with NULL wipes the order out (SUM skips NULL). */
  nullDiscount: "coalesce" | "drop_order";
  /** per_order = refunds summed per order before joining. fanout = refunds joined at item grain. */
  refundGrain: "per_order" | "fanout";
  /** per_order = discount subtracted once per order. per_item = discount subtracted on every joined row. */
  discountGrain: "per_order" | "per_item";
}
export const T2_CORRECT: T2Opts = {
  dedup: true,
  excludeCancelled: true,
  excludeNegative: true,
  nullDiscount: "coalesce",
  refundGrain: "per_order",
  discountGrain: "per_order",
};

export const T2_COLUMNS = ["category", "net_revenue"];
export const T2_STRETCH_COLUMNS = ["prev_month_net_revenue", "mom_change"];

/** Net revenue per category per month: items - discount - refunds, attributed to the order's month. */
export function netRevenueByCategoryMonth(ds: Dataset, opts: Partial<T2Opts> = {}): Map<string, Map<string, number>> {
  const o = { ...T2_CORRECT, ...opts };
  const neg = negativeOrderIds(ds);
  const catOf = new Map(ds.products.map((p) => [p.product_id, p.category]));
  const refundsBy = new Map<number, number[]>();
  for (const rf of ds.refunds) refundsBy.set(rf.order_id, [...(refundsBy.get(rf.order_id) ?? []), rf.amount]);
  const itemsBy = new Map<number, typeof ds.order_items>();
  for (const it of ds.order_items) itemsBy.set(it.order_id, [...(itemsBy.get(it.order_id) ?? []), it]);

  let orders = o.dedup ? firstById(ds.orders) : [...ds.orders];
  if (o.excludeCancelled) orders = orders.filter((x) => x.status !== "cancelled");
  if (o.excludeNegative) orders = orders.filter((x) => !neg.has(x.order_id));

  const out = new Map<string, Map<string, number>>();
  for (const ord of orders) {
    const items = itemsBy.get(ord.order_id) ?? [];
    if (!items.length) continue;
    const month = ord.created_at.slice(0, 7);
    const category = catOf.get(items[0].product_id)!;
    const refunds = refundsBy.get(ord.order_id) ?? [];
    const nR = Math.max(1, refunds.length);
    const fan = o.refundGrain === "fanout";

    if (ord.discount === null && o.nullDiscount === "drop_order") continue;
    const discount = ord.discount ?? 0;

    const itemsTotal = items.reduce((s, it) => s + it.qty * it.unit_price, 0) * (fan ? nR : 1);
    const refundTotal = refunds.reduce((s, a) => s + a, 0) * (fan ? items.length : 1);
    const rowsJoined = items.length * (fan ? nR : 1);
    const discountTotal = discount * (o.discountGrain === "per_item" ? rowsJoined : 1);

    const net = itemsTotal - discountTotal - refundTotal;
    const byMonth = out.get(category) ?? new Map<string, number>();
    byMonth.set(month, (byMonth.get(month) ?? 0) + net);
    out.set(category, byMonth);
  }
  return out;
}

/** T2 expected answer: one row per category with valid orders in TARGET_MONTH. */
export function oracleT2(ds: Dataset, opts: Partial<T2Opts> = {}, withStretch = false): Table {
  const m = netRevenueByCategoryMonth(ds, opts);
  const rows: Cell[][] = [];
  for (const cat of [...m.keys()].sort()) {
    const cur = m.get(cat)!.get(TARGET_MONTH);
    if (cur === undefined) continue;
    const row: Cell[] = [cat, round2(cur)];
    if (withStretch) {
      const prev = m.get(cat)!.get(PREV_MONTH);
      row.push(prev === undefined ? null : round2(prev), prev === undefined ? null : round2(cur - prev));
    }
    rows.push(row);
  }
  return { columns: withStretch ? [...T2_COLUMNS, ...T2_STRETCH_COLUMNS] : T2_COLUMNS, rows };
}
