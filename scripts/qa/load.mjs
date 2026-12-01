/**
 * pnpm qa:load — controlled load test (Persona 08). LOCAL ONLY: refuses any target that is not
 * localhost / 127.0.0.1. Simulates N students, each with its own session cookie and client address:
 *   onboard (POST /api/profile) → open the assessment → submit T1 → read results → Home, gaps,
 *   roadmap, Passport, Discover — repeated R rounds, all students concurrently.
 * Reports latency percentiles per step, throughput and error rate. Never run against production.
 *
 * Usage: node scripts/qa/load.mjs [--url http://localhost:3200] [--users 20] [--rounds 3]
 */
const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const BASE = args.url ?? "http://localhost:3200";
const USERS = Number(args.users ?? 20), ROUNDS = Number(args.rounds ?? 3);
const host = new URL(BASE).hostname;
if (!["localhost", "127.0.0.1", "::1"].includes(host)) { console.error(`Refusing to load-test ${host}: local targets only.`); process.exit(2); }

const REF = "SELECT DISTINCT order_id, customer_id, status, created_at, CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer FROM orders WHERE status <> 'cancelled' AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;
const samples = new Map(); // step -> ms[]
const errors = new Map(); // step -> [status...]

async function timed(step, fn) {
  const t0 = performance.now();
  let status = 0;
  try { const r = await fn(); status = r.status; return r; } catch (e) { status = `ERR:${e?.cause?.code ?? e?.code ?? e?.name}`; return null; }
  finally {
    const ms = performance.now() - t0;
    (samples.get(step) ?? samples.set(step, []).get(step)).push(ms);
    if (!(typeof status === "number" && status >= 200 && status < 400)) (errors.get(step) ?? errors.set(step, []).get(step)).push(status);
  }
}

async function student(i) {
  const ip = `198.51.100.${(i % 250) + 1}`;
  let cookie = "";
  const req = async (path, init = {}) => {
    const r = await fetch(BASE + path, { ...init, redirect: "manual", headers: { "x-forwarded-for": ip, ...(cookie ? { cookie } : {}), ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers } });
    const set = r.headers.get("set-cookie");
    if (set && !cookie) cookie = set.split(";")[0];
    return r;
  };
  await timed("GET / (landing)", () => req("/").then(async (r) => (await r.text(), r)));
  await timed("POST /api/profile (onboard)", () => req("/api/profile", { method: "POST", body: JSON.stringify({ education: "BCA", year: 3, interests: [], claimed_skills: ["sql"], hours_per_week: 8, target_weeks: 12, target_role: "data_analyst" }) }));
  for (let r = 0; r < ROUNDS; r++) {
    const page = await timed("GET /assess/t1_clean (start attempt)", () => req("/assess/t1_clean"));
    const attemptId = page ? (await page.text()).match(UUID)?.[0] : null;
    if (!attemptId) { (errors.get("attempt id") ?? errors.set("attempt id", []).get("attempt id")).push(0); continue; }
    const sub = await timed("POST /api/sql/submit (grade)", () => req("/api/sql/submit", { method: "POST", body: JSON.stringify({ attemptId, sql: REF }) }));
    const id = sub ? (await sub.json().catch(() => ({}))).submissionId : null;
    if (id) await timed("GET /results/:id", () => req(`/results/${id}`).then(async (x) => (await x.text(), x)));
    for (const p of ["/dashboard", "/gaps", "/roadmap", "/profile", "/discover"]) await timed(`GET ${p}`, () => req(p).then(async (x) => (await x.text(), x)));
  }
}

const pct = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]; };
const t0 = performance.now();
await Promise.all(Array.from({ length: USERS }, (_, i) => student(i)));
const wall = (performance.now() - t0) / 1000;
let total = 0, failed = 0;
console.log(`target ${BASE} · ${USERS} concurrent students × ${ROUNDS} rounds · wall ${wall.toFixed(1)} s`);
console.log("step".padEnd(40), "n".padStart(5), "p50".padStart(7), "p95".padStart(7), "p99".padStart(7), "max".padStart(7), "errors");
for (const [step, xs] of samples) {
  const e = errors.get(step) ?? [];
  total += xs.length; failed += e.length;
  console.log(step.padEnd(40), String(xs.length).padStart(5), ...[50, 95, 99].map((p) => `${Math.round(pct(xs, p))}`.padStart(7)), `${Math.round(Math.max(...xs))}`.padStart(7), e.length ? `${e.length} (${[...new Set(e)].join(",")})` : "0");
}
console.log(`requests ${total} · throughput ${(total / wall).toFixed(1)} req/s · error rate ${((failed / total) * 100).toFixed(2)}%`);
