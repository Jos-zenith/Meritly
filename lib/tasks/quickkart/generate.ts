/**
 * QuickKart: a fictional quick-commerce startup. Deterministic dataset generator.
 *
 * Every dataset is a pure function of (seed, traps). Traps can be switched on
 * individually so that each hidden test isolates exactly one mistake
 * ("trap-isolated tests"), which is what makes diagnosis deterministic.
 */

export type RefundMode = "none" | "single" | "multi";

export interface Traps {
  /** Double-ingested order rows (exact duplicate rows in `orders`). */
  duplicates: boolean;
  /** Orders with NULL customer_id. */
  nullCustomer: boolean;
  /** Orders with NULL discount. */
  nullDiscount: boolean;
  /** Orders with status = 'cancelled'. */
  cancelled: boolean;
  /**
   * none   - no refunds at all
   * single - one refund row per refunded order, only on single-item orders (no fan-out possible)
   * multi  - several refund rows per order and refunds on multi-item orders (fan-out trap)
   */
  refunds: RefundMode;
  /** Exactly one order_items row with a negative unit_price (data-entry error). */
  negativePrice: boolean;
}

export const ALL_TRAPS: Traps = {
  duplicates: true,
  nullCustomer: true,
  nullDiscount: true,
  cancelled: true,
  refunds: "multi",
  negativePrice: true,
};

export const CLEAN: Traps = {
  duplicates: false,
  nullCustomer: false,
  nullDiscount: false,
  cancelled: false,
  refunds: "none",
  negativePrice: false,
};

export const withTraps = (t: Partial<Traps>): Traps => ({ ...CLEAN, ...t });

/** The visible dataset: every trap EXCEPT multi-row refunds (sample data rarely shows every edge case). Public. */
export const VISIBLE_TRAPS: Traps = { ...ALL_TRAPS, refunds: "single" };

export interface Customer { customer_id: number; name: string; city: string; signup_date: string }
export interface Product { product_id: number; name: string; category: string; list_price: number }
export interface Order { order_id: number; customer_id: number | null; status: string; created_at: string; discount: number | null }
export interface OrderItem { order_id: number; product_id: number; qty: number; unit_price: number }
export interface Refund { refund_id: number; order_id: number; amount: number; created_at: string }

export interface Dataset {
  seed: number;
  traps: Traps;
  customers: Customer[];
  products: Product[];
  orders: Order[];
  order_items: OrderItem[];
  refunds: Refund[];
}

/** The reporting month used by T2 and the audit. */
export const TARGET_MONTH = "2026-10";
export const PREV_MONTH = "2026-09";

/** mulberry32: small, fast, deterministic PRNG. */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const CATEGORIES = ["Fresh", "Snacks", "Personal Care", "Electronics"] as const;
const PRODUCTS: Record<(typeof CATEGORIES)[number], [string, number][]> = {
  Fresh: [["Bananas 1kg", 60], ["Paneer 200g", 90], ["Milk 1L", 68], ["Tomatoes 1kg", 40], ["Eggs x12", 84]],
  Snacks: [["Masala Chips", 20], ["Dark Chocolate", 120], ["Roasted Makhana", 150], ["Cold Coffee", 45], ["Granola Bar", 35]],
  "Personal Care": [["Shampoo 340ml", 245], ["Face Wash", 199], ["Toothpaste", 95], ["Sunscreen SPF50", 399], ["Hand Wash", 99]],
  Electronics: [["USB-C Cable", 299], ["Earbuds", 1299], ["Power Bank", 999], ["Phone Charger", 549], ["AA Batteries x4", 120]],
};
const FIRST = ["Aarav", "Diya", "Kabir", "Ananya", "Vihaan", "Ishita", "Arjun", "Meera", "Rohan", "Sana", "Kunal", "Nisha", "Dev", "Tara", "Yash", "Riya", "Neel", "Zoya", "Om", "Pooja"];
const CITIES = ["Bengaluru", "Pune", "Hyderabad", "Chennai", "Delhi", "Mumbai"];

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Generate a QuickKart dataset. Same (seed, traps) always yields byte-identical data.
 * Traps are guaranteed to appear in TARGET_MONTH when switched on, so every
 * hidden test is meaningful on every seed.
 */
export function generate(seed: number, traps: Traps = ALL_TRAPS): Dataset {
  const r = rng(seed * 7919 + 17);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const int = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));

  const customers: Customer[] = Array.from({ length: 30 }, (_, i) => ({
    customer_id: i + 1,
    name: `${pick(FIRST)} ${String.fromCharCode(65 + int(0, 25))}.`,
    city: pick(CITIES),
    signup_date: `2026-0${int(1, 8)}-${pad(int(1, 28))}`,
  }));

  const products: Product[] = [];
  let pid = 101;
  for (const c of CATEGORIES) for (const [name, price] of PRODUCTS[c]) products.push({ product_id: pid++, name, category: c, list_price: price });

  // ---- orders: ~30 in Sep, ~40 in Oct. Each order is fulfilled by one category store.
  type Draft = { order: Order; items: OrderItem[] };
  const drafts: Draft[] = [];
  let oid = 5001 + int(0, 50) * 10;
  const months: [string, number][] = [[PREV_MONTH, int(26, 32)], [TARGET_MONTH, int(36, 44)]];
  for (const [month, n] of months) {
    for (let i = 0; i < n; i++) {
      const cat = CATEGORIES[(i + int(0, 3)) % CATEGORIES.length];
      const catProducts = products.filter((p) => p.category === cat);
      const nItems = int(1, 3);
      const chosen = [...catProducts].sort(() => r() - 0.5).slice(0, nItems);
      const items = chosen.map((p) => ({ order_id: oid, product_id: p.product_id, qty: int(1, 3), unit_price: p.list_price }));
      const itemsTotal = items.reduce((s, it) => s + it.qty * it.unit_price, 0);
      const discount = r() < 0.45 ? Math.min(int(1, 8) * 5, Math.floor(itemsTotal * 0.3)) : 0;
      drafts.push({
        order: {
          order_id: oid,
          customer_id: int(1, customers.length),
          status: r() < 0.7 ? "delivered" : "shipped",
          created_at: `${month}-${pad(int(1, 28))} ${pad(int(7, 22))}:${pad(int(0, 59))}:00`,
          discount,
        },
        items,
      });
      oid += int(1, 3);
    }
  }

  const inTarget = drafts.filter((d) => d.order.created_at.startsWith(TARGET_MONTH));
  const used = new Set<number>();
  /** Pick k distinct target-month orders matching pred that no other trap has claimed. */
  const claim = (k: number, pred: (d: Draft) => boolean = () => true): Draft[] => {
    const pool = inTarget.filter((d) => !used.has(d.order.order_id) && pred(d));
    const out: Draft[] = [];
    while (out.length < k && pool.length) {
      const d = pool.splice(Math.floor(r() * pool.length), 1)[0];
      used.add(d.order.order_id);
      out.push(d);
    }
    return out;
  };
  // Also sprinkle some traps into the previous month (realism + MoM stretch).
  const prev = drafts.filter((d) => d.order.created_at.startsWith(PREV_MONTH));
  const claimPrev = (k: number): Draft[] => prev.filter((d) => !used.has(d.order.order_id)).slice(0, k).map((d) => (used.add(d.order.order_id), d));

  if (traps.cancelled) for (const d of [...claim(3), ...claimPrev(1)]) d.order.status = "cancelled";
  if (traps.nullCustomer) for (const d of [...claim(3), ...claimPrev(1)]) d.order.customer_id = null;
  if (traps.nullDiscount) for (const d of [...claim(4), ...claimPrev(2)]) d.order.discount = null;
  if (traps.negativePrice) {
    const [d] = claim(1, (x) => x.items.length >= 2);
    if (d) d.items[d.items.length - 1].unit_price = -Math.abs(d.items[d.items.length - 1].unit_price);
  }

  // ---- refunds
  const refunds: Refund[] = [];
  let rid = 9001;
  const addRefund = (d: Draft, share: number) => {
    const total = d.items.reduce((s, it) => s + it.qty * Math.abs(it.unit_price), 0);
    const day = Math.min(28, Number(d.order.created_at.slice(8, 10)) + int(1, 5));
    // Refunds may land in the following month; attribution is by ORDER month (stated in the brief).
    const [y, m] = d.order.created_at.slice(0, 7).split("-").map(Number);
    const rollover = day >= 27 && r() < 0.5;
    const rm = rollover ? m + 1 : m;
    refunds.push({ refund_id: rid++, order_id: d.order.order_id, amount: Math.max(5, Math.round(total * share)), created_at: `${y}-${pad(rm)}-${pad(rollover ? 2 : day)} 12:00:00` });
  };
  if (traps.refunds === "single") {
    for (const d of claim(4, (x) => x.items.length === 1)) addRefund(d, 0.3 + r() * 0.3);
    for (const d of prev.filter((x) => !used.has(x.order.order_id) && x.items.length === 1).slice(0, 2)) { used.add(d.order.order_id); addRefund(d, 0.4); }
  } else if (traps.refunds === "multi") {
    // Orders with 2-3 refund rows on multi-item orders: the fan-out trap.
    for (const d of claim(3, (x) => x.items.length >= 2)) {
      const n = int(2, 3);
      for (let i = 0; i < n; i++) addRefund(d, 0.1 + r() * 0.1);
    }
    // Single refund on a multi-item order (refund amount fans out across item rows).
    for (const d of claim(2, (x) => x.items.length >= 2)) addRefund(d, 0.25);
    for (const d of claim(1, (x) => x.items.length === 1)) addRefund(d, 0.5);
    for (const d of claimPrev(2)) addRefund(d, 0.3);
  }

  // ---- assemble, then double-ingest some order rows
  const orders: Order[] = drafts.map((d) => ({ ...d.order }));
  if (traps.duplicates) {
    const dupIds = new Set([...claim(3), ...claimPrev(1)].map((d) => d.order.order_id));
    // Duplicates go to orders carrying no other trap, so the dedup test isolates dedup only.
    for (const o of drafts.map((d) => d.order)) if (dupIds.has(o.order_id)) orders.push({ ...o });
  }
  // Physical row order should not hint at anything.
  orders.sort((a, b) => (a.created_at < b.created_at ? -1 : a.created_at > b.created_at ? 1 : a.order_id - b.order_id));
  const order_items = drafts.flatMap((d) => d.items.map((it) => ({ ...it })));

  return { seed, traps, customers, products, orders, order_items, refunds };
}

/** Column definitions, used to build the SQLite schema and the schema viewer. */
export const SCHEMA = {
  customers: [["customer_id", "INTEGER"], ["name", "TEXT"], ["city", "TEXT"], ["signup_date", "TEXT"]],
  products: [["product_id", "INTEGER"], ["name", "TEXT"], ["category", "TEXT"], ["list_price", "REAL"]],
  orders: [["order_id", "INTEGER"], ["customer_id", "INTEGER"], ["status", "TEXT"], ["created_at", "TEXT"], ["discount", "REAL"]],
  order_items: [["order_id", "INTEGER"], ["product_id", "INTEGER"], ["qty", "INTEGER"], ["unit_price", "REAL"]],
  refunds: [["refund_id", "INTEGER"], ["order_id", "INTEGER"], ["amount", "REAL"], ["created_at", "TEXT"]],
} as const;

export type TableName = keyof typeof SCHEMA;

/** Plain row arrays per table, in SCHEMA column order (structured-clone friendly). */
export function toTables(ds: Dataset): Record<TableName, (string | number | null)[][]> {
  const out = {} as Record<TableName, (string | number | null)[][]>;
  for (const t of Object.keys(SCHEMA) as TableName[]) {
    const cols = SCHEMA[t].map(([c]) => c);
    out[t] = (ds[t] as unknown as Record<string, string | number | null>[]).map((row) => cols.map((c) => row[c] ?? null));
  }
  return out;
}

/** Derive the hidden seeds for an attempt. A hard-coded answer for the visible seed fails these. */
export function hiddenSeeds(variantSeed: number, n = 3): number[] {
  const r = rng(variantSeed ^ 0x5bd1e995);
  return Array.from({ length: n }, () => 1 + Math.floor(r() * 2_000_000_000));
}
