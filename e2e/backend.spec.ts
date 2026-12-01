import { expect, test, type Page } from "@playwright/test";

/**
 * Backend contracts over real HTTP (local store): attempt idempotency, passport link lifecycle,
 * unconfigured elevated endpoints refusing to act, read-only demo writes refused.
 */
async function onboard(page: Page) {
  await page.goto("/onboarding");
  await page.getByLabel(/describe yourself in one line/i).fill("BCA final year with SQL, 8 hours a week, goal Data Analyst");
  await page.getByRole("button", { name: "Fill" }).click();
  await page.getByRole("button", { name: "Continue as Data Analyst" }).first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
}

test("a graded attempt is idempotent and unknown attempts are refused", async ({ page }) => {
  await onboard(page);
  await page.goto("/assess/t1_clean");
  const html = await page.content();
  const attemptId = html.match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g)?.find(Boolean);
  // The page embeds the attempt id in the client props; hidden seeds never appear.
  expect(attemptId).toBeTruthy();
  const submit = (id: string, sql: string) => page.request.post("/api/sql/submit", { data: { attemptId: id, sql } });
  const r1 = await (await submit(attemptId!, "select order_id from orders")).json();
  const r2 = await (await submit(attemptId!, "select 1")).json();
  expect(r1.ok).toBe(true);
  expect(r2).toMatchObject({ ok: true, submissionId: r1.submissionId, replay: true });
  const bad = await submit("00000000-0000-4000-8000-000000000000", "select 1");
  expect(bad.status()).toBe(404);
  expect((await bad.json()).code).toBe("attempt_not_found");
  const invalid = await page.request.post("/api/sql/submit", { data: { taskId: "t1_clean", sql: "select 1", seed: 1, sig: "x" } });
  expect(invalid.status()).toBe(400); // the old seed+signature contract is gone
  expect(invalid.headers()["x-request-id"]).toBeTruthy();
});

test("passport links: consent, one-time token, public view without raw answers, revocation", async ({ page, browser }) => {
  await onboard(page);
  await page.goto("/assess/t1_clean");
  await page.getByRole("button", { name: "Plain editor" }).click();
  await page.getByLabel(/Clean the orders · SQLite/).fill("SELECT DISTINCT order_id FROM orders /* my-private-answer */");
  await page.getByRole("button", { name: "Submit for grading" }).click();
  await expect(page).toHaveURL(/\/results\//);

  expect((await (await page.request.post("/api/passport/share", { data: {} })).json()).code).toBe("passport_private");
  expect((await (await page.request.post("/api/passport/toggle", { data: { public: true } })).json()).ok).toBe(true);
  const created = await (await page.request.post("/api/passport/share", { data: { expiresInDays: 7 } })).json();
  expect(created.path).toMatch(/^\/p\/[A-Za-z0-9_-]{32}$/);
  expect(JSON.stringify(created)).not.toContain("token_hash");

  const visitor = await browser.newPage();
  await visitor.goto(created.path);
  await expect(visitor.getByText("Shared with you through a private link")).toBeVisible();
  await expect(visitor.getByText("Clean the orders").first()).toBeVisible();
  expect(await visitor.content()).not.toContain("my-private-answer");

  const del = await (await page.request.delete("/api/passport/share", { data: { shareId: created.share.id } })).json();
  expect(del.share.revoked_at).toBeTruthy();
  await visitor.goto(created.path);
  await expect(visitor.getByRole("heading", { name: "Link revoked" }).or(visitor.getByText("Link revoked"))).toBeVisible();
  await visitor.goto("/p/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  await expect(visitor.getByText("Link not found")).toBeVisible();
  await visitor.close();
});

test("elevated endpoints refuse to act when unconfigured or unauthenticated", async ({ request }) => {
  const hook = await request.post("/api/billing/razorpay/webhook", { data: { event: "payment.captured" }, headers: { "x-razorpay-signature": "00" } });
  expect([401, 503]).toContain(hook.status());
  const drain = await request.get("/api/jobs/drain", { headers: { authorization: "Bearer wrong" } });
  expect([401, 503]).toContain(drain.status());
});

test("the read-only demo cannot export, erase or submit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Try as Priya/ }).click();
  await expect(page).toHaveURL(/journey|passport|gaps/);
  expect((await page.request.post("/api/me/erase", { data: { confirm: "DELETE MY DATA" } })).status()).toBe(403);
  expect((await page.request.get("/api/me/export")).status()).toBe(403);
  expect((await page.request.post("/api/sql/submit", { data: { attemptId: "00000000-0000-4000-8000-000000000000", sql: "select 1" } })).status()).toBe(403);
});

test("code assessments: honest when execution is not configured; hidden harness never reaches the page", async ({ page }) => {
  await onboard(page);
  await page.goto("/assess");
  await expect(page.getByRole("heading", { name: "Code assessments" })).toBeVisible();
  await page.goto("/assess/code/be.order_api");
  await expect(page.getByRole("heading", { name: /Order Management service/ })).toBeVisible();
  await expect(page.getByText("Code execution is not switched on for this deployment")).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit for grading" })).toBeDisabled();
  const html = await page.content();
  for (const hidden of ["@@MERITLY_RESULT@@", "__meritly_main", "insufficient_stock\",\"status"]) expect(html).not.toContain(hidden);
  // the API refuses unknown attempts
  const r = await page.request.post("/api/assess/submit", { data: { attemptId: "00000000-0000-4000-8000-000000000000", code: "x" } });
  expect(r.status()).toBe(404);
  const poll = await page.request.get("/api/assess/attempts/00000000-0000-4000-8000-000000000000");
  expect(poll.status()).toBe(404);
  // public practice data for the ML task, from a fixed public seed
  const csv = await page.request.get("/api/assess/practice/ml.fraud_imbalanced?file=train");
  expect(csv.status()).toBe(200);
  expect((await csv.text()).split("\n")[0]).toContain("is_fraud");
});
