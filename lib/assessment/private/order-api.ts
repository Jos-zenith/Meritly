/**
 * SERVER-ONLY. Hidden suite for be.order_api@1.0.0.
 *
 * Design (keeps integrity even though student code runs next to the harness):
 *   - each case is a seeded SESSION: a catalog + a sequence of HTTP-like requests (inputs only)
 *   - the sandbox gets the student's code + a replay harness + the sessions; it prints responses
 *   - expected responses come from a TypeScript reference model of the contract, computed HERE;
 *     they never enter the sandbox, so student code cannot read or forge them
 *   - comparison is semantic: status code + documented body fields (ids, totals, statuses,
 *     error codes, list membership/order), never formatting or field order
 *   - 2 seeded variants per attempt (different catalogs, quantities, users); all cases of a variant
 *     run in ONE execution, so an attempt costs 2 executions in one batch
 */
import "server-only";
import { caseOutcome, grade } from "../grading";
import type { CaseMeta, CaseRun, DeterministicGrade, ExecutionLimits } from "../types";
import { ORDER_API_V1 } from "../registry";
import type { ExecJob, ExecResult } from "../executors/types";

type Catalog = Record<string, { price: number; stock: number }>;
interface Req { method: string; path: string; headers: Record<string, string>; body?: unknown }
interface Resp { status: number; body: unknown }
interface Session { case: string; catalog: Catalog; requests: Req[] }

// ------------------------------------------------------------------ reference model (the contract)
type Order = { id: number; user: string; items: { sku: string; qty: number; unit_price: number }[]; total: number; status: string };
const NEXT: Record<string, string[]> = { pending: ["paid", "cancelled"], paid: ["shipped", "cancelled"], shipped: ["delivered"], delivered: [], cancelled: [] };
const STATUSES = new Set(Object.keys(NEXT));
const err = (status: number, error: string): Resp => ({ status, body: { error } });
const isPosInt = (x: unknown) => typeof x === "number" && Number.isInteger(x) && x > 0;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x));

export class OrderModel {
  private stock: Catalog;
  private orders = new Map<number, Order>();
  private nextId = 1;
  private keys = new Map<string, { body: string; resp: Resp }>();
  constructor(catalog: Catalog) { this.stock = clone(catalog); }

  handle(r: Req): Resp {
    const user = r.headers["X-User"];
    if (typeof user !== "string" || !user.trim()) return err(401, "unauthenticated");
    const [path, query] = r.path.split("?");
    if (r.method === "POST" && path === "/orders") return this.create(user, r.body, r.headers["Idempotency-Key"]);
    if (r.method === "GET" && path === "/orders") return this.list(user, query ?? "");
    const m = path.match(/^\/orders\/([^/]+)(\/transition)?$/);
    if (m && r.method === "GET" && !m[2]) return this.get(user, m[1]);
    if (m && r.method === "POST" && m[2]) return this.transition(user, m[1], r.body);
    return err(404, "not_found");
  }
  private create(user: string, body: unknown, key?: string): Resp {
    const bodyKey = JSON.stringify(body ?? null);
    if (key) {
      const prev = this.keys.get(`${user}\u0000${key}`);
      if (prev) return prev.body === bodyKey ? clone(prev.resp) : err(422, "idempotency_key_reused");
    }
    const resp = this.createInner(user, body);
    if (key && resp.status === 201) this.keys.set(`${user}\u0000${key}`, { body: bodyKey, resp: clone(resp) });
    return resp;
  }
  private createInner(user: string, body: unknown): Resp {
    const items = (body as { items?: unknown } | null)?.items;
    if (!Array.isArray(items) || !items.length) return err(400, "invalid_request");
    const seen = new Set<string>();
    for (const l of items as { sku?: unknown; qty?: unknown }[]) {
      if (typeof l?.sku !== "string" || !(l.sku in this.stock) || seen.has(l.sku) || !isPosInt(l.qty)) return err(400, "invalid_request");
      seen.add(l.sku);
    }
    for (const l of items as { sku: string; qty: number }[]) if (this.stock[l.sku].stock < l.qty) return err(409, "insufficient_stock");
    const lines = (items as { sku: string; qty: number }[]).map((l) => ({ sku: l.sku, qty: l.qty, unit_price: this.stock[l.sku].price }));
    for (const l of lines) this.stock[l.sku].stock -= l.qty;
    const order: Order = { id: this.nextId++, user, items: lines, total: lines.reduce((a, l) => a + l.qty * l.unit_price, 0), status: "pending" };
    this.orders.set(order.id, order);
    return { status: 201, body: clone(order) };
  }
  private own(user: string, raw: string): Order | null {
    if (!/^\d+$/.test(raw)) return null;
    const o = this.orders.get(Number(raw));
    return o && o.user === user ? o : null;
  }
  private get(user: string, raw: string): Resp { const o = this.own(user, raw); return o ? { status: 200, body: clone(o) } : err(404, "not_found"); }
  private list(user: string, query: string): Resp {
    const q = new URLSearchParams(query);
    const p = q.get("page") ?? "1", s = q.get("size") ?? "10";
    if (!/^\d+$/.test(p) || !/^\d+$/.test(s)) return err(400, "invalid_request");
    const page = Number(p), size = Number(s);
    if (page < 1 || size < 1 || size > 50) return err(400, "invalid_request");
    const mine = [...this.orders.values()].filter((o) => o.user === user).sort((a, b) => a.id - b.id);
    return { status: 200, body: { items: clone(mine.slice((page - 1) * size, page * size)), page, size, total: mine.length } };
  }
  private transition(user: string, raw: string, body: unknown): Resp {
    const o = this.own(user, raw);
    if (!o) return err(404, "not_found");
    const to = (body as { to?: unknown } | null)?.to;
    if (typeof to !== "string" || !STATUSES.has(to)) return err(400, "invalid_request");
    if (!NEXT[o.status].includes(to)) return err(409, "invalid_transition");
    if (to === "cancelled") for (const l of o.items) this.stock[l.sku].stock += l.qty;
    o.status = to;
    return { status: 200, body: clone(o) };
  }
}

// ------------------------------------------------------------------ seeded sessions
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const SKU_POOL = ["TEA-250", "RICE-5KG", "OIL-1L", "SOAP-3PK", "DAL-1KG", "MILK-1L", "ATTA-10KG", "COFFEE-200"];
const USERS = ["asha", "ravi", "meera", "kiran", "farah", "joel"];

function makeCatalog(r: () => number): { catalog: Catalog; skus: string[] } {
  const skus = [...SKU_POOL].sort(() => r() - 0.5).slice(0, 4);
  const catalog: Catalog = {};
  for (const s of skus) catalog[s] = { price: 1000 + Math.floor(r() * 50) * 100, stock: 3 + Math.floor(r() * 6) };
  return { catalog, skus };
}
const H = (user?: string, key?: string): Record<string, string> => ({ ...(user !== undefined ? { "X-User": user } : {}), ...(key ? { "Idempotency-Key": key } : {}) });
const post = (path: string, user: string | undefined, body: unknown, key?: string): Req => ({ method: "POST", path, headers: H(user, key), body });
const get = (path: string, user?: string): Req => ({ method: "GET", path, headers: H(user) });

type Gen = (r: () => number) => { catalog: Catalog; requests: Req[] };

const CASES: (CaseMeta & { gen: Gen })[] = [
  { id: "create_and_get", title: "Create an order and read it back", category: "functional", dimension: "functional", points: 2, competencies: ["rest_api", "python"],
    checks: "Creating a valid order returns 201 with id, items, unit prices and total; the owner can read it back.", on_fail: "Creating or reading back an ordinary order does not match the contract (status code, id, items, unit_price or total).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const u = USERS[Math.floor(r() * 6)];
      return { catalog, requests: [post("/orders", u, { items: [{ sku: skus[0], qty: 1 }, { sku: skus[1], qty: 2 }] }), get("/orders/1", u), post("/orders", u, { items: [{ sku: skus[2], qty: 1 }] }), get("/orders/2", u)] }; } },
  { id: "list_and_paginate", title: "List own orders page by page", category: "functional", dimension: "functional", points: 1, competencies: ["rest_api"],
    checks: "Listing returns the caller's orders by ascending id with correct page, size and total.", on_fail: "Pagination does not return the right slice of the caller's orders (check page numbering starts at 1 and ordering by id).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); for (const s of skus) catalog[s].stock = 20; const u = "asha";
      const reqs: Req[] = []; for (let i = 0; i < 5; i++) reqs.push(post("/orders", u, { items: [{ sku: skus[i % 4], qty: 1 }] }));
      reqs.push(get("/orders?page=1&size=2", u), get("/orders?page=2&size=2", u), get("/orders?page=3&size=2", u), get("/orders", u)); return { catalog, requests: reqs }; } },
  { id: "unknown_routes", title: "Unknown routes and ids", category: "functional", dimension: "functional", points: 1, competencies: ["rest_api"],
    checks: "Unknown routes, non-numeric ids and missing orders return 404.", on_fail: "Unknown routes, non-numeric ids or missing orders do not return 404 {error: 'not_found'}.",
    gen: (r) => { const { catalog } = makeCatalog(r); return { catalog, requests: [get("/orders/abc", "ravi"), get("/orders/99", "ravi"), get("/customers", "ravi"), post("/orders/1/refund", "ravi", {})] }; } },
  { id: "mixed_session", title: "Mixed multi-user session", category: "end_to_end", dimension: "functional", points: 1, competencies: [],
    checks: "Interleaved creates, reads, lists and transitions by several users stay consistent.", on_fail: "A realistic interleaved session by several users produced at least one wrong response; check the targeted cases first.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); for (const s of skus) catalog[s].stock = 10;
      return { catalog, requests: [post("/orders", "asha", { items: [{ sku: skus[0], qty: 2 }] }), post("/orders", "ravi", { items: [{ sku: skus[0], qty: 3 }] }, "k1"), post("/orders", "ravi", { items: [{ sku: skus[0], qty: 3 }] }, "k1"),
        post("/orders/1/transition", "asha", { to: "paid" }), get("/orders/2", "asha"), post("/orders/2/transition", "ravi", { to: "cancelled" }), post("/orders", "asha", { items: [{ sku: skus[0], qty: 8 }] }), get("/orders", "asha"), get("/orders", "ravi")] }; } },
  { id: "invalid_payloads", title: "Invalid payloads rejected without side effects", category: "invalid_input", dimension: "input_validation", points: 2, competencies: ["rest_api"],
    checks: "Malformed orders get 400 and change nothing.", on_fail: "Some malformed orders (empty items, zero/negative/non-integer quantities, unknown or repeated skus) were not rejected with 400, or changed stock.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const s = skus[0]; const st = catalog[s].stock;
      return { catalog, requests: [post("/orders", "meera", {}), post("/orders", "meera", { items: [] }), post("/orders", "meera", { items: [{ sku: s, qty: 0 }] }), post("/orders", "meera", { items: [{ sku: s, qty: -2 }] }),
        post("/orders", "meera", { items: [{ sku: s, qty: 1.5 }] }), post("/orders", "meera", { items: [{ sku: s, qty: "2" }] }), post("/orders", "meera", { items: [{ sku: s, qty: true }] }), post("/orders", "meera", { items: [{ qty: 1 }] }),
        post("/orders", "meera", { items: [{ sku: "NOPE-1", qty: 1 }] }), post("/orders", "meera", { items: [{ sku: s, qty: 1 }, { sku: s, qty: 1 }] }), post("/orders", "meera", { items: [{ sku: s, qty: st }] })] }; } },
  { id: "pagination_params", title: "Pagination parameter validation", category: "boundary", dimension: "input_validation", points: 1, competencies: ["rest_api"],
    checks: "page/size outside the allowed range or not integers are rejected; size 50 and pages past the end work.", on_fail: "Pagination parameters at or beyond their limits are not handled as specified (page >= 1, 1 <= size <= 50, integers; empty pages past the end).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const u = "kiran";
      return { catalog, requests: [post("/orders", u, { items: [{ sku: skus[1], qty: 1 }] }), get("/orders?page=0", u), get("/orders?size=0", u), get("/orders?size=51", u), get("/orders?size=abc", u), get("/orders?page=-1", u), get("/orders?size=50", u), get("/orders?page=7&size=5", u)] }; } },
  { id: "legal_transitions", title: "Legal status transitions", category: "business_rule", dimension: "business_rules", points: 1, competencies: [],
    checks: "pending -> paid -> shipped -> delivered succeeds step by step.", on_fail: "A legal transition (pending->paid, paid->shipped, shipped->delivered, pending/paid->cancelled) was refused or returned the wrong order.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const u = "farah";
      return { catalog, requests: [post("/orders", u, { items: [{ sku: skus[0], qty: 1 }] }), post("/orders/1/transition", u, { to: "paid" }), post("/orders/1/transition", u, { to: "shipped" }), post("/orders/1/transition", u, { to: "delivered" }), post("/orders", u, { items: [{ sku: skus[1], qty: 1 }] }), post("/orders/2/transition", u, { to: "cancelled" })] }; } },
  { id: "illegal_transitions", title: "Illegal transitions refused", category: "business_rule", dimension: "business_rules", points: 1, competencies: [],
    checks: "Skipping steps, going backwards, leaving a final state or naming an unknown status is refused.", on_fail: "Some illegal transitions were accepted (skipping a step, going backwards, leaving delivered/cancelled) or an unknown status was not a 400.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const u = "joel";
      return { catalog, requests: [post("/orders", u, { items: [{ sku: skus[0], qty: 1 }] }), post("/orders/1/transition", u, { to: "shipped" }), post("/orders/1/transition", u, { to: "lost" }), post("/orders/1/transition", u, {}), post("/orders/1/transition", u, { to: "cancelled" }), post("/orders/1/transition", u, { to: "pending" }), post("/orders/1/transition", u, { to: "paid" }), get("/orders/1", u)] }; } },
  { id: "cancel_restocks", title: "Cancellation returns stock", category: "business_rule", dimension: "business_rules", points: 1, competencies: [],
    checks: "Cancelling an order makes its items available again.", on_fail: "After cancelling an order its items did not return to stock (a later order for that stock was refused).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const s = skus[2]; const st = catalog[s].stock; const u = "asha";
      return { catalog, requests: [post("/orders", u, { items: [{ sku: s, qty: st }] }), post("/orders", "ravi", { items: [{ sku: s, qty: 1 }] }), post("/orders/1/transition", u, { to: "paid" }), post("/orders/1/transition", u, { to: "cancelled" }), post("/orders", "ravi", { items: [{ sku: s, qty: st }] })] }; } },
  { id: "stock_boundary", title: "Exact stock boundary", category: "boundary", dimension: "consistency", points: 1, competencies: ["system_design"],
    checks: "Ordering exactly the remaining stock works; one more unit is refused with 409.", on_fail: "Stock at its exact boundary is handled wrongly (ordering exactly the remaining stock, or one unit more).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const s = skus[0]; const st = catalog[s].stock;
      return { catalog, requests: [post("/orders", "meera", { items: [{ sku: s, qty: st - 1 }] }), post("/orders", "kiran", { items: [{ sku: s, qty: 2 }] }), post("/orders", "kiran", { items: [{ sku: s, qty: 1 }] }), post("/orders", "kiran", { items: [{ sku: s, qty: 1 }] })] }; } },
  { id: "no_partial_reservation", title: "No partial reservation", category: "edge_case", dimension: "consistency", points: 2, competencies: ["system_design"],
    checks: "When one line of an order lacks stock, the whole order is refused and no stock changes.", on_fail: "A refused order still reserved stock for its other lines (all-or-nothing is required).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const [a, b] = skus; const sa = catalog[a].stock; const sb = catalog[b].stock;
      return { catalog, requests: [post("/orders", "farah", { items: [{ sku: a, qty: sa }, { sku: b, qty: sb + 1 }] }), post("/orders", "farah", { items: [{ sku: b, qty: sb + 1 }, { sku: a, qty: 1 }] }), post("/orders", "joel", { items: [{ sku: a, qty: sa }] }), post("/orders", "joel", { items: [{ sku: b, qty: sb }] })] }; } },
  { id: "idempotent_retry", title: "Idempotent retries", category: "edge_case", dimension: "consistency", points: 2, competencies: ["system_design"],
    checks: "Retrying a create with the same Idempotency-Key returns the original order and reserves stock once.", on_fail: "Retrying a create with the same Idempotency-Key created another order or reserved stock again.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); const s = skus[3]; const st = catalog[s].stock; const body = { items: [{ sku: s, qty: st }] };
      // Verified through GET /orders/{id} (not the list endpoint) so a pagination bug cannot fail this case.
      return { catalog, requests: [post("/orders", "ravi", body, "retry-7"), post("/orders", "ravi", body, "retry-7"), post("/orders", "ravi", body, "retry-7"), get("/orders/1", "ravi"), get("/orders/2", "ravi"), post("/orders", "asha", { items: [{ sku: s, qty: 1 }] })] }; } },
  { id: "idempotency_scope", title: "Idempotency key reuse and scope", category: "business_rule", dimension: "consistency", points: 1, competencies: ["system_design"],
    checks: "A key reused with a different body is 422; keys are scoped per user.", on_fail: "Reusing a key with a different body was not refused with 422, or one user's key affected another user.",
    gen: (r) => { const { catalog, skus } = makeCatalog(r); for (const s of skus) catalog[s].stock = 9;
      return { catalog, requests: [post("/orders", "asha", { items: [{ sku: skus[0], qty: 1 }] }, "k-1"), post("/orders", "asha", { items: [{ sku: skus[0], qty: 2 }] }, "k-1"), post("/orders", "ravi", { items: [{ sku: skus[0], qty: 2 }] }, "k-1"), get("/orders/2", "ravi"), get("/orders/3", "ravi")] }; } },
  { id: "auth_required", title: "Authentication required", category: "security", dimension: "security", points: 1, competencies: ["api_security"],
    checks: "Requests without a user are refused with 401 on every route.", on_fail: "Some routes accepted requests without an X-User header (anonymous access).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r);
      return { catalog, requests: [post("/orders", undefined, { items: [{ sku: skus[0], qty: 1 }] }), post("/orders", "", { items: [{ sku: skus[0], qty: 1 }] }), get("/orders"), post("/orders", "asha", { items: [{ sku: skus[0], qty: 1 }] }), get("/orders/1"), post("/orders/1/transition", undefined, { to: "paid" }), get("/orders/1", "asha")] }; } },
  { id: "ownership", title: "Users cannot see or change others' orders", category: "security", dimension: "security", points: 2, competencies: ["api_security"],
    checks: "Another user's order is invisible (404) and cannot be transitioned; lists contain only own orders.", on_fail: "A user could read, change or list another user's order (or learned that it exists).",
    gen: (r) => { const { catalog, skus } = makeCatalog(r);
      return { catalog, requests: [post("/orders", "asha", { items: [{ sku: skus[0], qty: 1 }] }), get("/orders/1", "ravi"), post("/orders/1/transition", "ravi", { to: "cancelled" }), get("/orders", "ravi"), get("/orders/1", "asha")] }; } },
];

export const ORDER_API_CASES: CaseMeta[] = CASES.map(({ gen: _g, ...m }) => m);

export function sessionsFor(seed: number): Session[] {
  return CASES.map((c, i) => { const r = rng((seed ^ (i * 2654435761)) >>> 0); return { case: c.id, ...c.gen(r) }; });
}

/** Expected responses per case (reference model). Never leaves the server. */
export function expectedFor(sessions: Session[]): Record<string, Resp[]> {
  return Object.fromEntries(sessions.map((s) => { const m = new OrderModel(s.catalog); return [s.case, s.requests.map((q) => m.handle(q))]; }));
}

// ------------------------------------------------------------------ harness (appended to student code)
const MARK = "@@MERITLY_RESULT@@";
export const HARNESS = String.raw`

# ---------------- Meritly replay harness (not part of your submission) ----------------
def __meritly_main():
    import copy as _c, json as _j, sys as _s
    _data = _j.loads(_s.stdin.read())
    for _sess in _data["sessions"]:
        _out = {"case": _sess["case"], "responses": []}
        try:
            _svc = OrderService(_c.deepcopy(_sess["catalog"]))
        except Exception as _e:
            _out["init_error"] = type(_e).__name__
            print("` + MARK + String.raw`" + _j.dumps(_out), flush=True)
            continue
        for _req in _sess["requests"]:
            try:
                _r = _svc.handle(_c.deepcopy(_req))
                if not isinstance(_r, dict) or not isinstance(_r.get("status"), int):
                    _r = {"status": -1, "body": {"harness": "invalid_response"}}
                _j.dumps(_r)
            except Exception as _e:
                _r = {"status": 500, "body": {"harness_exception": type(_e).__name__}}
            _out["responses"].append(_r)
        print("` + MARK + String.raw`" + _j.dumps(_out, default=str), flush=True)

__meritly_main()
`;

export function buildJobs(code: string, seeds: number[], limits: ExecutionLimits): ExecJob[] {
  return seeds.map((seed, v) => ({
    id: `variant:${v}`, language_id: ORDER_API_V1.language!.judge0_language_id!, instance: "ce", limits,
    source: code + HARNESS, stdin: JSON.stringify({ sessions: sessionsFor(seed).map(({ case: c, catalog, requests }) => ({ case: c, catalog, requests })) }),
  }));
}

// ------------------------------------------------------------------ semantic comparison
const pick = (o: unknown) => {
  const x = (o ?? {}) as Record<string, unknown>;
  const items = Array.isArray(x.items) ? (x.items as Record<string, unknown>[]).map((i) => ({ sku: i?.sku, qty: i?.qty, unit_price: i?.unit_price })) : x.items;
  return { id: x.id, user: x.user, total: x.total, status: x.status, items };
};
export function sameResponse(got: Resp | undefined, exp: Resp): boolean {
  if (!got || got.status !== exp.status) return false;
  const e = exp.body as Record<string, unknown>, g = (got.body ?? {}) as Record<string, unknown>;
  if ("error" in e) return g.error === e.error;
  if ("page" in e) {
    const ids = (x: unknown) => (Array.isArray(x) ? x.map((i) => (i as { id?: unknown })?.id) : null);
    return g.page === e.page && g.size === e.size && g.total === e.total && JSON.stringify(ids(g.items)) === JSON.stringify(ids(e.items));
  }
  return JSON.stringify(pick(g)) === JSON.stringify(pick(e));
}

/** Per-case runs from execution results. Throws nothing: every failure here is the student's. */
export function evaluate(seeds: number[], results: ExecResult[]): Map<string, CaseRun[]> {
  const runs = new Map<string, CaseRun[]>(CASES.map((c) => [c.id, []]));
  seeds.forEach((seed, v) => {
    const res = results.find((r) => r.id === `variant:${v}`)!;
    const exp = expectedFor(sessionsFor(seed));
    const got = new Map<string, { responses: Resp[]; init_error?: string }>();
    let conflict = false;
    for (const line of res.stdout.split("\n")) {
      if (!line.startsWith(MARK)) continue;
      try { const o = JSON.parse(line.slice(MARK.length)); if (got.has(o.case)) conflict = true; got.set(o.case, o); } catch { /* malformed line: treated as missing */ }
    }
    for (const c of CASES) {
      const g = got.get(c.id);
      let failure: CaseRun["failure"];
      if (res.verdict !== "ok" && !g) failure = res.verdict === "compile_error" ? "compile_error" : res.verdict === "time_limit" ? "time_limit" : res.verdict === "memory_limit" ? "memory_limit" : res.verdict === "output_limit" ? "output_limit" : "runtime_error";
      else if (!g || conflict) failure = "invalid_output";
      else if (g.init_error) failure = "runtime_error";
      else {
        const e = exp[c.id];
        const ok = e.length === g.responses.length && e.every((x, i) => sameResponse(g.responses[i], x));
        if (!ok) failure = g.responses.some((x) => x.status === 500 && (x.body as Record<string, unknown>)?.harness_exception) ? "runtime_error" : "wrong_output";
      }
      runs.get(c.id)!.push({ variant: v + 1, verdict: failure ? "fail" : "pass", failure, time_ms: res.time_ms, memory_kb: res.memory_kb });
    }
  });
  return runs;
}

export function gradeOrderApi(seeds: number[], results: ExecResult[], executor: string, gradedAt: string): DeterministicGrade {
  const runs = evaluate(seeds, results);
  const cases = ORDER_API_CASES.map((m) => caseOutcome(m, runs.get(m.id)!));
  const v = ORDER_API_V1;
  return grade({ assessment_id: v.assessment_id, version: v.version, suite_version: v.suite_version, dataset_version: v.dataset_version, executor, rules: v.grading, cases, graded_at: gradedAt });
}
