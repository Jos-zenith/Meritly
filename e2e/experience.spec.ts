import { expect, test, type Page } from "@playwright/test";

/**
 * Product experience (Persona 07): mobile layout, navigation, empty/error states, Home for each
 * student state. Visual identity is guarded separately (tests/ux/design-freeze.test.ts).
 */
async function onboard(page: Page) {
  await page.goto("/onboarding");
  await page.getByLabel(/describe yourself in one line/i).fill("BCA final year with SQL and Excel, 8 hours a week, goal Data Analyst");
  await page.getByRole("button", { name: "Fill" }).click();
  await page.getByRole("button", { name: "Continue as Data Analyst" }).first().click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
const overflowX = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);

test.describe("mobile (390 px)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("no page scrolls sideways and every main destination is reachable without hidden scrolling", async ({ page }) => {
    for (const url of ["/", "/onboarding", "/discover", "/how-it-works"]) {
      await page.goto(url);
      expect(await overflowX(page), url).toBe(false);
    }
    await onboard(page);
    for (const url of ["/dashboard", "/assess", "/assess/t1_clean", "/gaps", "/roadmap", "/profile", "/discover", "/assess/code/be.order_api"]) {
      await page.goto(url);
      expect(await overflowX(page), url).toBe(false);
    }
    // A viva with real data (long SQL lines must scroll inside their box, not widen the page)
    await page.goto("/assess/t1_clean");
    const attemptId = (await page.content()).match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/)![0];
    const sql = "SELECT DISTINCT order_id, customer_id, status, created_at, CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer FROM orders WHERE status <> 'cancelled' AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)";
    const sub = await (await page.request.post("/api/sql/submit", { data: { attemptId, sql } })).json();
    await page.request.post("/api/viva/start", { data: { submissionId: sub.submissionId } });
    for (const url of [`/viva/${sub.submissionId}`, `/results/${sub.submissionId}`, "/dashboard", "/gaps"]) {
      await page.goto(url);
      expect(await overflowX(page), url).toBe(false);
    }
    const nav = page.getByRole("navigation", { name: "Main" });
    for (const name of ["Home", "Discover", "Market", "Assess", "Gaps", "Roadmap", "Passport", "Profile"]) {
      const box = await nav.getByRole("link", { name, exact: true }).boundingBox();
      expect(box, name).not.toBeNull();
      expect(box!.x + box!.width, name).toBeLessThanOrEqual(390);
      expect(box!.height, name).toBeGreaterThanOrEqual(24);
    }
  });
});

test("Home reflects real activity: after a T1 submission it shows the result and the capped level", async ({ page }) => {
  await onboard(page);
  await page.goto("/assess/t1_clean");
  const attemptId = (await page.content()).match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/)![0];
  const sql = "SELECT DISTINCT order_id, customer_id, status, created_at, CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer FROM orders WHERE status <> 'cancelled' AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)";
  expect((await (await page.request.post("/api/sql/submit", { data: { attemptId, sql } })).json()).ok).toBe(true);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Building foundations");
  await expect(page.getByText("5/5 hidden tests passed")).toBeVisible();
  await expect(page.getByText(/L1 Foundational demonstration/).first()).toBeVisible();
  await expect(page.getByRole("link", { name: "Start a viva" })).toBeVisible();
  expect(await page.getByRole("heading", { level: 1 }).innerText()).not.toMatch(/%/);
});

test("levels are explained in plain language where they appear", async ({ page }) => {
  await onboard(page);
  await page.goto("/gaps");
  await page.getByText("What the levels mean").click();
  await expect(page.getByText(/This is not a sign that you can't do it/)).toBeVisible();
  await expect(page.getByText(/Level 0 now · level 2 required/).first()).toBeVisible();
});

test("not-found pages use Meritly's own design and point home", async ({ page }) => {
  const r = await page.goto("/passport/does-not-exist-xyz");
  expect(r?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "There's nothing here" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Go to Home" })).toBeVisible();
});

test("keyboard: the first tab stops reach the brand link and the main navigation with a visible focus ring", async ({ page }) => {
  await onboard(page);
  await page.goto("/dashboard");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: /Meritly: Aptitude meets applicability/ })).toBeFocused();
  await page.keyboard.press("Tab");
  const home = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Home" });
  await expect(home).toBeFocused();
  const outline = await home.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe("solid");
});
