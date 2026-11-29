/**
 * Deterministic facts for T3 ("explain it to the ops head"), computed from the
 * student's own visible dataset with the oracle. The judge receives these as
 * ground truth so it never has to do arithmetic or guess the "actual driver".
 */
import { netRevenueByCategoryMonth } from "./quickkart/oracle";
import { Dataset, PREV_MONTH, TARGET_MONTH } from "./quickkart/generate";

export interface T3Facts {
  orders: { sep: number; oct: number; pct: number };
  net: { sep: number; oct: number; pct: number };
  net_per_order: { sep: number; oct: number; pct: number };
  components: { items: number; discount: number; refunds: number };
  by_category: { category: string; sep: number; oct: number; delta: number }[];
  driver: string;
  headline: string;
}

const r2 = (x: number) => Math.round(x * 100) / 100;
const pct = (a: number, b: number) => (a === 0 ? 0 : Math.round(((b - a) / Math.abs(a)) * 1000) / 10);

export function t3Facts(ds: Dataset): T3Facts {
  const neg = new Set(ds.order_items.filter((i) => i.unit_price < 0).map((i) => i.order_id));
  const seen = new Set<number>();
  const valid = ds.orders.filter((o) => !seen.has(o.order_id) && (seen.add(o.order_id), true)).filter((o) => o.status !== "cancelled" && !neg.has(o.order_id));
  const inMonth = (m: string) => valid.filter((o) => o.created_at.startsWith(m));
  const comp = (m: string) => {
    const ids = new Set(inMonth(m).map((o) => o.order_id));
    const items = ds.order_items.filter((i) => ids.has(i.order_id)).reduce((s, i) => s + i.qty * i.unit_price, 0);
    const discount = inMonth(m).reduce((s, o) => s + (o.discount ?? 0), 0);
    const refunds = ds.refunds.filter((r) => ids.has(r.order_id)).reduce((s, r) => s + r.amount, 0);
    return { items, discount, refunds, net: items - discount - refunds, n: ids.size };
  };
  const s = comp(PREV_MONTH), o = comp(TARGET_MONTH);
  const m = netRevenueByCategoryMonth(ds);
  const by_category = [...m.entries()].map(([category, mm]) => {
    const a = mm.get(PREV_MONTH) ?? 0, b = mm.get(TARGET_MONTH) ?? 0;
    return { category, sep: r2(a), oct: r2(b), delta: r2(b - a) };
  }).sort((x, y) => Math.abs(y.delta) - Math.abs(x.delta));

  const npoS = s.net / Math.max(1, s.n), npoO = o.net / Math.max(1, o.n);
  // Per-order decomposition: which component moved net revenue per order the most?
  const perOrder = {
    items: o.items / Math.max(1, o.n) - s.items / Math.max(1, s.n),
    discount: -(o.discount / Math.max(1, o.n) - s.discount / Math.max(1, s.n)),
    refunds: -(o.refunds / Math.max(1, o.n) - s.refunds / Math.max(1, s.n)),
  };
  const [k, v] = Object.entries(perOrder).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
  const what = k === "items" ? "average basket value (item revenue per order)" : k === "discount" ? "discounts per order" : "refunds per order";
  const driver = `${what} moved net revenue per order by ${v >= 0 ? "+" : ""}${r2(v)}; the category with the largest net revenue change was ${by_category[0]?.category} (${by_category[0]?.delta >= 0 ? "+" : ""}${by_category[0]?.delta}).`;
  const headline = `Orders went from ${s.n} in September to ${o.n} in October (${pct(s.n, o.n) >= 0 ? "+" : ""}${pct(s.n, o.n)}%), while net revenue per order went from ${r2(npoS)} to ${r2(npoO)} (${pct(npoS, npoO) >= 0 ? "+" : ""}${pct(npoS, npoO)}%).`;
  return {
    orders: { sep: s.n, oct: o.n, pct: pct(s.n, o.n) },
    net: { sep: r2(s.net), oct: r2(o.net), pct: pct(s.net, o.net) },
    net_per_order: { sep: r2(npoS), oct: r2(npoO), pct: pct(npoS, npoO) },
    components: { items: r2(perOrder.items), discount: r2(perOrder.discount), refunds: r2(perOrder.refunds) },
    by_category,
    driver,
    headline,
  };
}
