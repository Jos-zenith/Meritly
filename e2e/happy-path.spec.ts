import { expect, test } from "@playwright/test";

const T1_SQL = `SELECT DISTINCT order_id, customer_id, status, created_at,
  CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer
FROM orders
WHERE status <> 'cancelled'
  AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)`;

test("core loop: onboarding → work sample → hidden tests → gaps → roadmap → viva", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  await page.goto("/");
  await expect(page.getByRole("heading", { name: /Meritly shows you whether you are/ })).toBeVisible();
  await page.getByRole("link", { name: "Start", exact: true }).click();

  // Onboarding with the one-line parser (deterministic)
  await page.getByLabel(/describe yourself in one line/i).fill("BCA final year with SQL and Excel, 8 hours a week, goal Data Analyst");
  await page.getByRole("button", { name: "Fill" }).click();
  await expect(page.getByRole("status")).toContainText("Filled");
  await page.getByRole("button", { name: "Continue as Data Analyst" }).first().click();

  // Home: where you stand (nothing yet, said plainly), the next step, nav marks the page
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Not assessed yet");
  await expect(page.getByText("No assessment activity yet")).toBeVisible();
  await expect(page.getByText("Your next step")).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" })).toHaveAttribute("aria-current", "page");

  // T1 work sample: run on the visible seed, then submit for hidden tests
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Assess" }).click();
  await page.getByRole("link", { name: /Clean the orders/ }).click();
  await page.getByRole("button", { name: "Plain editor" }).click();
  await page.getByLabel(/Clean the orders · SQLite/).fill(T1_SQL);
  await page.getByRole("button", { name: /Run \(visible data\)/ }).click();
  await expect(page.getByText("Matches the expected answer on the visible dataset")).toBeVisible();
  await page.getByRole("button", { name: "Submit for grading" }).click();
  await expect(page).toHaveURL(/\/results\//);
  await expect(page.getByRole("heading", { name: /5 of 5\s*hidden tests passed/ })).toBeVisible();
  await expect(page.getByText("L1 Foundational demonstration").first()).toBeVisible();
  const resultsUrl = page.url();

  // Gap map: a pathway readiness STATE explained by counts, never a percentage. T1 is a foundation
  // assessment, so it evidences L1: the critical L2 requirements stay below target.
  await page.goto("/gaps");
  await expect(page.getByRole("heading", { name: "Building foundations" })).toBeVisible();
  await expect(page.getByText(/0 of 5 critical requirements met/).first()).toBeVisible();
  await expect(page.getByText("Demonstrated below the target level").first()).toBeVisible();
  expect(await page.getByRole("heading", { level: 1 }).innerText()).not.toMatch(/%/);

  // Roadmap renders the week-by-week table
  await page.goto("/roadmap");
  await expect(page.getByRole("columnheader", { name: "Evidence required" })).toBeVisible();
  await expect(page.getByText(/Week 1/).first()).toBeVisible();

  // Viva: a question that quotes the submission (AI or grounded template fallback)
  await page.goto(resultsUrl);
  await page.getByRole("button", { name: "Defend this work" }).click();
  await expect(page).toHaveURL(/\/viva\//);
  await page.getByRole("button", { name: "Start the viva" }).click();
  // viva@2: adaptive, so no fixed "of 3"; the policy explains why this question was chosen.
  await expect(page.getByText("Question 1", { exact: true })).toBeVisible();
  await expect(page.getByText(/Why this question:/)).toBeVisible();
  // AI is off in e2e: the answer is saved and shown as not scored, never as a fabricated score.
  await page.getByLabel("Your answer").fill("My WHERE clause removes cancelled orders before DISTINCT, so each order is counted once.");
  // A draft answer survives a reload (session continuity)
  await page.reload();
  await expect(page.getByLabel("Your answer")).toHaveValue(/My WHERE clause removes cancelled orders/);
  await page.getByRole("button", { name: "Submit answer" }).click();
  await expect(page.getByText(/AI features are switched off/).first()).toBeVisible();

  expect(errors).toEqual([]);
});

test("demo persona is read-only and produced by the engine", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as Priya" }).click();
  await expect(page).toHaveURL(/\/journey/);
  await expect(page.getByText(/7\/7 hidden tests/)).toBeVisible();
  await expect(page.getByText(/is now Applied \(was weakness\)/).first()).toBeVisible();
  await expect(page.getByText(/viewing\s*Priya/)).toBeVisible();
  await page.goto("/passport/priya");
  await expect(page.getByText(/hidden tests/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Verified claims" })).toBeVisible();
});

test("passport claims verify on the server; unknown claims do not", async ({ page }) => {
  await page.goto("/passport/priya");
  const ids = (await page.locator("text=/claim [0-9a-f]{20}/").allInnerTexts()).map((t) => t.match(/claim ([0-9a-f]{20})/)?.[1]).filter(Boolean) as string[];
  expect(ids.length).toBeGreaterThan(0);
  const ok = await page.request.get(`/api/passport/verify?handle=priya&claim=${ids[0]}`);
  expect(ok.status()).toBe(200);
  const body = await ok.json();
  expect(body).toMatchObject({ status: "valid", holder: { handle: "priya" } });
  expect(JSON.stringify(body)).not.toMatch(/SELECT|answer|hidden_seed|expected_sample/i);
  const bad = await page.request.get(`/api/passport/verify?handle=priya&claim=${"0".repeat(20)}`);
  expect(bad.status()).toBe(404);
  expect((await bad.json()).status).toBe("not_verified");
});

test("a private passport stays hidden", async ({ request }) => {
  const r = await request.get("/passport/does-not-exist-xyz");
  expect(r.status()).toBe(404);
});
