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
  await page.getByRole("button", { name: /Data Analyst/ }).first().click();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).toHaveURL(/\/assess$/);

  // T1 work sample: run on the visible seed, then submit for hidden tests
  await page.getByRole("link", { name: /Clean the orders/ }).click();
  await page.getByRole("button", { name: "Plain editor" }).click();
  await page.getByLabel(/Clean the orders · SQLite/).fill(T1_SQL);
  await page.getByRole("button", { name: /Run \(visible data\)/ }).click();
  await expect(page.getByText("Matches the expected answer on the visible dataset")).toBeVisible();
  await page.getByRole("button", { name: "Submit for grading" }).click();
  await expect(page).toHaveURL(/\/results\//);
  await expect(page.getByRole("heading", { name: /5 of 5\s*hidden tests passed/ })).toBeVisible();
  await expect(page.getByText("L2 Applied").first()).toBeVisible();
  const resultsUrl = page.url();

  // Gap map shows the readiness triple, not a single %
  await page.goto("/gaps");
  await expect(page.getByRole("heading", { name: /Demonstrated\s*\d+.*Coverage\s*\d+%/ })).toBeVisible();

  // Roadmap renders the week-by-week table
  await page.goto("/roadmap");
  await expect(page.getByRole("columnheader", { name: "Evidence required" })).toBeVisible();
  await expect(page.getByText(/Week 1/).first()).toBeVisible();

  // Viva: a question that quotes the submission (AI or grounded template fallback)
  await page.goto(resultsUrl);
  await page.getByRole("button", { name: "Defend this work" }).click();
  await expect(page).toHaveURL(/\/viva\//);
  await page.getByRole("button", { name: "Start the viva" }).click();
  await expect(page.getByText("Question 1 of 3")).toBeVisible();

  expect(errors).toEqual([]);
});

test("demo persona is read-only and produced by the engine", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Try as Priya" }).click();
  await expect(page).toHaveURL(/\/gaps/);
  await expect(page.getByText(/viewing\s*Priya/)).toBeVisible();
  await page.goto("/passport/priya");
  await expect(page.getByText(/hidden tests/).first()).toBeVisible();
});

test("a private passport stays hidden", async ({ request }) => {
  const r = await request.get("/passport/does-not-exist-xyz");
  expect(r.status()).toBe(404);
});
