import { describe, expect, it } from "vitest";
import { ALL_TRAPS, CLEAN, Dataset, generate, hiddenSeeds, withTraps } from "@/lib/tasks/quickkart/generate";
import { oracleT1, oracleT2 } from "@/lib/tasks/quickkart/oracle";

/** Tiny hand-built dataset so expected values can be computed by hand. */
function hand(): Dataset {
  return {
    seed: 0,
    traps: CLEAN,
    customers: [{ customer_id: 1, name: "A", city: "Pune", signup_date: "2026-01-01" }],
    products: [
      { product_id: 1, name: "Milk", category: "Fresh", list_price: 50 },
      { product_id: 2, name: "Eggs", category: "Fresh", list_price: 80 },
      { product_id: 3, name: "Cable", category: "Electronics", list_price: 300 },
    ],
    orders: [
      { order_id: 10, customer_id: 1, status: "delivered", created_at: "2026-10-03 10:00:00", discount: 10 },
      { order_id: 10, customer_id: 1, status: "delivered", created_at: "2026-10-03 10:00:00", discount: 10 }, // duplicate
      { order_id: 11, customer_id: null, status: "shipped", created_at: "2026-10-05 10:00:00", discount: null },
      { order_id: 12, customer_id: 1, status: "cancelled", created_at: "2026-10-06 10:00:00", discount: 0 },
      { order_id: 13, customer_id: 1, status: "delivered", created_at: "2026-10-07 10:00:00", discount: 5 },
      { order_id: 14, customer_id: 1, status: "delivered", created_at: "2026-09-20 10:00:00", discount: 0 },
      { order_id: 15, customer_id: 1, status: "delivered", created_at: "2026-10-09 10:00:00", discount: 0 },
    ],
    order_items: [
      { order_id: 10, product_id: 1, qty: 2, unit_price: 50 }, // 100
      { order_id: 10, product_id: 2, qty: 1, unit_price: 80 }, // 80 -> order 10 items 180
      { order_id: 11, product_id: 3, qty: 1, unit_price: 300 }, // 300
      { order_id: 12, product_id: 1, qty: 1, unit_price: 50 },
      { order_id: 13, product_id: 3, qty: 2, unit_price: 300 }, // 600
      { order_id: 14, product_id: 1, qty: 3, unit_price: 50 }, // Sept 150
      { order_id: 15, product_id: 1, qty: 1, unit_price: 50 },
      { order_id: 15, product_id: 2, qty: 1, unit_price: -80 }, // negative -> exclude order 15
    ],
    refunds: [
      { refund_id: 1, order_id: 10, amount: 20, created_at: "2026-10-10 12:00:00" },
      { refund_id: 2, order_id: 10, amount: 30, created_at: "2026-11-02 12:00:00" }, // Nov refund still counts in Oct
      { refund_id: 3, order_id: 13, amount: 100, created_at: "2026-10-12 12:00:00" },
    ],
  };
}

describe("oracle: 5 hand-computed cases", () => {
  it("case 1 - T1 keeps valid de-duplicated orders, flags NULL customer", () => {
    const t = oracleT1(hand());
    expect(t.rows.map((r) => r[0])).toEqual([10, 11, 13, 14]); // 12 cancelled, 15 negative price, 10 once
    expect(t.rows.find((r) => r[0] === 11)![4]).toBe(1);
    expect(t.rows.find((r) => r[0] === 10)![4]).toBe(0);
  });

  it("case 2 - T2 Fresh = 180 - 10 - (20+30) = 120 (dup counted once, Nov refund attributed to Oct)", () => {
    const t = oracleT2(hand());
    expect(t.rows.find((r) => r[0] === "Fresh")![1]).toBe(120);
  });

  it("case 3 - T2 Electronics = (300 - NULL->0 - 0) + (600 - 5 - 100) = 795", () => {
    const t = oracleT2(hand());
    expect(t.rows.find((r) => r[0] === "Electronics")![1]).toBe(795);
  });

  it("case 4 - fan-out variant: order 10 has 2 items x 2 refunds -> items 360, refunds 100 => Fresh 250", () => {
    const t = oracleT2(hand(), { refundGrain: "fanout" });
    expect(t.rows.find((r) => r[0] === "Fresh")![1]).toBe(360 - 10 - 100);
  });

  it("case 5 - stretch: Fresh Sept = 150, mom_change = 120 - 150 = -30; Electronics has no Sept", () => {
    const t = oracleT2(hand(), {}, true);
    expect(t.columns).toEqual(["category", "net_revenue", "prev_month_net_revenue", "mom_change"]);
    expect(t.rows.find((r) => r[0] === "Fresh")).toEqual(["Fresh", 120, 150, -30]);
    expect(t.rows.find((r) => r[0] === "Electronics")).toEqual(["Electronics", 795, null, null]);
  });
});

describe("generator", () => {
  it("is deterministic per (seed, traps)", () => {
    expect(JSON.stringify(generate(42))).toEqual(JSON.stringify(generate(42)));
    expect(JSON.stringify(generate(42))).not.toEqual(JSON.stringify(generate(43)));
  });

  it("plants every trap when all are on", () => {
    const ds = generate(7, ALL_TRAPS);
    const ids = ds.orders.map((o) => o.order_id);
    expect(ids.length).toBeGreaterThan(new Set(ids).size); // duplicates
    expect(ds.orders.some((o) => o.customer_id === null)).toBe(true);
    expect(ds.orders.some((o) => o.discount === null)).toBe(true);
    expect(ds.orders.some((o) => o.status === "cancelled")).toBe(true);
    expect(ds.order_items.filter((i) => i.unit_price < 0)).toHaveLength(1);
    const perOrder = new Map<number, number>();
    for (const r of ds.refunds) perOrder.set(r.order_id, (perOrder.get(r.order_id) ?? 0) + 1);
    expect([...perOrder.values()].some((n) => n >= 2)).toBe(true);
  });

  it("isolates traps: clean data has none, single-trap data has only that trap", () => {
    const c = generate(9, CLEAN);
    expect(new Set(c.orders.map((o) => o.order_id)).size).toBe(c.orders.length);
    expect(c.refunds).toHaveLength(0);
    expect(c.orders.every((o) => o.discount !== null && o.customer_id !== null && o.status !== "cancelled")).toBe(true);
    const d = generate(9, withTraps({ nullDiscount: true }));
    expect(d.orders.some((o) => o.discount === null)).toBe(true);
    expect(d.orders.every((o) => o.status !== "cancelled")).toBe(true);
  });

  it("derives distinct hidden seeds per attempt", () => {
    const s = hiddenSeeds(1234);
    expect(s).toHaveLength(3);
    expect(new Set(s).size).toBe(3);
    expect(hiddenSeeds(1234)).toEqual(s);
  });
});
