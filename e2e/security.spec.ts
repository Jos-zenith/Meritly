import { localOrStagingOnly } from "./support/local-only";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

/**
 * Adversarial tests (Persona 08) against the local test server only: two controlled test students,
 * A (victim) and B (attacker). Every request goes straight to the API, bypassing the UI.
 */
const T1_SQL = "SELECT DISTINCT order_id, customer_id, status, created_at, CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer FROM orders WHERE status <> 'cancelled' AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)";
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/;

async function student(browser: Browser, name: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto("/onboarding");
  await page.getByLabel(/describe yourself in one line/i).fill(`${name}: BCA final year with SQL, 8 hours a week, goal Data Analyst`);
  await page.getByRole("button", { name: "Fill" }).click();
  await page.getByRole("button", { name: "Continue as Data Analyst" }).first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
  const me = await (await page.request.get("/api/me/export")).json();
  expect(me.user_id).toMatch(UUID);
  expect(me.profile.id).toBe(me.user_id);
  return { ctx, page, req: page.request, id: me.user_id as string, handle: me.profile.handle as string };
}
async function attemptOf(page: Page, task = "t1_clean") {
  await page.goto(`/assess/${task}`);
  return (await page.content()).match(UUID)![0];
}
/** Server-rendered text with tags (and React's text-split comments) removed: "<span>5<!-- --> of <!-- -->5</span> hidden" reads "5 of 5 hidden". */
const html = async (r: { text(): Promise<string> }) => (await r.text()).replace(/<[^>]*>/g, "");
async function submit(req: APIRequestContext, attemptId: string, sql = T1_SQL, extra: Record<string, unknown> = {}) {
  const r = await req.post("/api/sql/submit", { data: { attemptId, sql, ...extra } });
  return { status: r.status(), body: await r.json() };
}

localOrStagingOnly();
test.describe.configure({ mode: "serial" });

test("cross-user access is refused by the server, not just hidden in the UI", async ({ browser }) => {
  const A = await student(browser, "Asha");
  const B = await student(browser, "Ravi");
  const aAttempt = await attemptOf(A.page);
  const s = await submit(A.req, aAttempt);
  expect(s.body.ok).toBe(true);
  const aSub = s.body.submissionId as string;
  const viva = await (await A.req.post("/api/viva/start", { data: { submissionId: aSub } })).json();

  // B reads A's private pages and records
  expect((await B.req.get(`/results/${aSub}`)).status()).toBe(404);
  expect((await B.req.get(`/viva/${aSub}`)).status()).toBe(404);
  // B acts on A's records
  expect((await submit(B.req, aAttempt, "select 1")).status).toBe(404);
  expect((await B.req.post("/api/viva/start", { data: { submissionId: aSub } })).ok()).toBe(false);
  expect((await B.req.post(`/api/viva/${viva.vivaId}/answer`, { data: { answer: "an answer that should never be stored" } })).status()).toBe(404);
  expect((await B.req.post(`/api/viva/${viva.vivaId}/question`)).status()).toBe(404);
  expect((await B.req.post("/api/ai/explain", { data: { submissionId: aSub, explanation: "x".repeat(60) } })).status()).toBe(404);
  // B's data export contains nothing of A's
  const bExport = JSON.stringify(await (await B.req.get("/api/me/export")).json());
  expect(bExport).not.toContain(A.id);
  expect(bExport).not.toContain(aSub);
  // A's private passport is invisible to B and unverifiable
  expect(await (await B.req.get(`/passport/${A.handle}`)).text()).toContain("This passport is private");
  expect((await B.req.get(`/api/passport/verify?handle=${A.handle}&claim=${"a".repeat(20)}`)).status()).toBe(404);
  // A's grade is unchanged by any of the above
  expect(await html(await A.req.get(`/results/${aSub}`))).toContain("5 of 5 hidden tests passed");
  await A.ctx.close(); await B.ctx.close();
});

test("client-supplied scores, levels and identities are ignored (no mass assignment)", async ({ browser }) => {
  const A = await student(browser, "Meena");
  const B = await student(browser, "Kiran");
  const attempt = await attemptOf(A.page);
  const r = await submit(A.req, attempt, "select order_id from orders", { grading: { passed: 5, total: 5 }, score: 100, passed: true, user_id: B.id, level: 3, evidence: [{ competency: "sql.joins", level: 3 }] });
  expect(r.body.ok).toBe(true);
  const page = await html(await A.req.get(`/results/${r.body.submissionId}`));
  expect(page).toContain(" of 5");
  expect(page).toContain("0 of 5 hidden tests passed");
  // the forged evidence did not create a claim; B received nothing
  const aPassport = await (await A.req.get(`/passport/${A.handle}`)).text();
  expect(aPassport).not.toMatch(/SQL joins[^<]*<\/span><span[^>]*>L3/);
  expect(JSON.stringify(await (await B.req.get("/api/me/export")).json())).not.toContain(r.body.submissionId);
  // a valid profile update carrying forged identity/evidence fields: only claims (L0, display-only) are written, to A only
  const bBefore = JSON.stringify((await (await B.req.get("/api/me/export")).json()).profile);
  const pr = await A.req.post("/api/profile", { data: { education: "BCA", year: 3, interests: [], claimed_skills: ["sql", "python"], hours_per_week: 8, target_weeks: 12, target_role: "data_analyst", id: B.id, user_id: B.id, level: 3, evidence: [{ competency: "python", level: 2, outcome: "pass" }] } });
  expect(pr.ok(), await pr.text()).toBe(true);
  const ax = await (await A.req.get("/api/me/export")).json();
  expect(ax.profile.id).toBe(A.id);
  const py = ax.evidence.filter((e: { competency: string }) => e.competency === "python");
  expect(py.length).toBeGreaterThan(0);
  expect(py.every((e: { level: number; source_kind: string }) => e.level === 0 && e.source_kind === "claim")).toBe(true);
  expect(JSON.stringify((await (await B.req.get("/api/me/export")).json()).profile)).toBe(bBefore);
  await A.ctx.close(); await B.ctx.close();
});

test("concurrent duplicate submissions of one attempt produce exactly one graded submission", async ({ browser }) => {
  const A = await student(browser, "Zoya");
  const attempt = await attemptOf(A.page);
  const results = await Promise.all(Array.from({ length: 6 }, () => submit(A.req, attempt)));
  const ids = new Set(results.filter((x) => x.body.ok).map((x) => x.body.submissionId));
  expect(ids.size).toBe(1);
  expect(results.every((x) => x.status < 500)).toBe(true);
  const data = await (await A.req.get("/api/me/export")).json();
  expect(data.submissions.filter((s: { task_id: string }) => s.task_id === "t1_clean")).toHaveLength(1);
  // evidence for that submission exists once per competency
  const rows = data.evidence.filter((e: { source_submission: string }) => e.source_submission === [...ids][0]);
  expect(new Set(rows.map((e: { competency: string }) => e.competency)).size).toBe(rows.length);
  await A.ctx.close();
});

test("malicious SQL is rejected or contained and the server stays responsive", async ({ browser }) => {
  const A = await student(browser, "Dev");
  const attacks = [
    "ATTACH DATABASE '/tmp/x.db' AS x",
    "PRAGMA table_info(orders)",
    "SELECT 1; DROP TABLE orders",
    "DELETE FROM orders",
    "SELECT load_extension('x')",
    "WITH RECURSIVE r(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM r) SELECT x FROM r",
    "SELECT * FROM orders a, orders b, orders c, orders d, orders e",
  ];
  for (const sql of attacks) {
    const attempt = await attemptOf(A.page);
    const t0 = Date.now();
    const r = await submit(A.req, attempt, sql);
    expect(r.status, sql).toBeLessThan(500);
    const res = r.body.ok ? await html(await A.req.get(`/results/${r.body.submissionId}`)) : "";
    test.info().annotations.push({ type: "sql-attack", description: `${sql.slice(0, 40)} -> ${r.status} ${JSON.stringify(r.body).slice(0, 120)} | ${(res.match(/\d+ of \d+ hidden tests passed|Query (?:rejected|blocked|stopped)[^.]{0,80}|guard[^.]{0,80}|timed? out[^.]{0,60}/i) ?? ["-"])[0]} | ${Date.now() - t0}ms` });
    expect(Date.now() - t0, sql).toBeLessThan(45_000);
    // another request is served promptly afterwards (no event-loop starvation)
    const p0 = Date.now();
    expect((await A.req.get("/how-it-works")).ok()).toBe(true);
    expect(Date.now() - p0, `server responsive after: ${sql}`).toBeLessThan(5_000);
  }
  // the dataset is untouched: a correct query still passes on a fresh attempt
  const ok = await submit(A.req, await attemptOf(A.page));
  expect(await html(await A.req.get(`/results/${ok.body.submissionId}`))).toContain("5 of 5 hidden tests passed");
  await A.ctx.close();
});

test("oversized request bodies are refused without crashing the server", async ({ browser }) => {
  const A = await student(browser, "Ira");
  const attempt = await attemptOf(A.page);
  const big = "x".repeat(8 * 1024 * 1024);
  const r = await A.req.post("/api/sql/submit", { data: { attemptId: attempt, sql: big }, timeout: 60_000 });
  expect(r.status()).toBe(413);
  expect((await r.json()).code).toBe("too_large");
  expect((await A.req.get("/how-it-works")).ok()).toBe(true);
  await A.ctx.close();
});

test("public surfaces never expose a student's account id (it is the local-mode recovery key)", async ({ browser, request }) => {
  const A = await student(browser, "Neel");
  await submit(A.req, await attemptOf(A.page));
  await A.req.post("/api/passport/toggle", { data: { public: true } });
  const share = await (await A.req.post("/api/passport/share", { data: { expiresInDays: 7 } })).json();
  expect(share.path, JSON.stringify(share)).toMatch(/^\/p\//);
  const pubRes = await request.get(`/passport/${A.handle}`);
  const pub = await pubRes.text();
  const pubText = pub.replace(/<[^>]*>/g, "");
  expect(pub, "public passport HTML").not.toContain(A.id);
  const linkRes = await request.get(share.path);
  expect(linkRes.ok(), "share link opens").toBe(true);
  const link = await linkRes.text();
  expect(link, "share-link HTML").not.toContain(A.id);
  const claimIds = [...new Set([...pubText.matchAll(/claim ([0-9a-f]{12,64})/g)].map((m) => m[1]))];
  expect(claimIds.length, "the public passport carries at least one verifiable claim").toBeGreaterThan(0);
  for (const c of claimIds) expect(await (await request.get(`/api/passport/verify?handle=${A.handle}&claim=${c}`)).text()).not.toContain(A.id);
  await A.ctx.close();
});

test("security response headers and session-cookie attributes", async ({ request, browser }) => {
  const r = await request.get("/");
  const h = r.headers();
  expect(h["x-content-type-options"]).toBe("nosniff");
  expect(h["x-frame-options"]).toBe("DENY");
  expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(h["content-security-policy"]).toContain("object-src 'none'");
  expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  expect(h["strict-transport-security"]).toContain("max-age=");
  expect(h["x-powered-by"]).toBeUndefined();
  const ctx = await browser.newContext();
  await (await ctx.newPage()).goto("/");
  const uid = (await ctx.cookies()).find((c) => c.name === "pp_uid");
  expect(uid?.httpOnly).toBe(true);
  expect(uid?.sameSite).toBe("Lax");
  await ctx.close();
});

test("paid AI endpoints cannot be called without limit by dropping cookies", async ({ playwright, baseURL }) => {
  const statuses: number[] = [];
  for (let i = 0; i < 14; i++) {
    const fresh = await playwright.request.newContext({ baseURL, extraHTTPHeaders: { "x-forwarded-for": "203.0.113.77" } });
    statuses.push((await fresh.post("/api/ai/check")).status());
    await fresh.dispose();
  }
  expect(statuses.slice(0, 2).every((s) => s === 200)).toBe(true);
  expect(statuses).toContain(429);
});
