/** Diagnostic: elements that make the PAGE scroll sideways at 390 px (run with UX_DIAG=1 UX_URLS=/a,/b). */
import { test } from "@playwright/test";

test.skip(!process.env.UX_DIAG, "diagnostic only");
test("find overflow sources", async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const p = await ctx.newPage();
  if (process.env.UX_ONBOARD) {
    await p.goto("http://localhost:3200/onboarding");
    await p.getByLabel(/describe yourself in one line/i).fill("BCA final year with SQL and Excel, 8 hours a week, goal Data Analyst");
    await p.getByRole("button", { name: "Fill" }).click();
    await p.getByRole("button", { name: "Continue as Data Analyst" }).first().click();
    await p.waitForURL(/dashboard/);
  }
  if (process.env.UX_VIVA) {
    await p.goto("http://localhost:3200/assess/t1_clean");
    const attemptId = (await p.content()).match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/)![0];
    const sql = "SELECT DISTINCT order_id, customer_id, status, created_at, CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer FROM orders WHERE status <> 'cancelled' AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)";
    const sub = await (await p.request.post("http://localhost:3200/api/sql/submit", { data: { attemptId, sql } })).json();
    await p.request.post("http://localhost:3200/api/viva/start", { data: { submissionId: sub.submissionId } });
    process.env.UX_URLS = `/viva/${sub.submissionId}`;
  }
  for (const url of (process.env.UX_URLS ?? "/discover").split(",")) {
    await p.goto(`http://localhost:3200${url}`, { waitUntil: "networkidle" });
    const out = await p.evaluate(() => {
      const W = window.innerWidth;
      const contained = (el: Element) => { for (let a = el.parentElement; a; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === "auto" || o === "scroll" || o === "hidden") return true; } return false; };
      const hits: string[] = [];
      for (const el of document.querySelectorAll("body *")) {
        const r = el.getBoundingClientRect();
        if (r.right <= W + 1 || r.width === 0 || contained(el)) continue;
        const kids = [...el.children].some((c) => c.getBoundingClientRect().right > W + 1 && !contained(c));
        if (!kids) hits.push(`${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").slice(0, 80)} right=${Math.round(r.right)} w=${Math.round(r.width)} "${(el.textContent ?? "").trim().slice(0, 40)}"`);
      }
      return { scrollWidth: document.documentElement.scrollWidth, hits: hits.slice(0, 8) };
    });
    console.log(url, out.scrollWidth, "\n  " + out.hits.join("\n  "));
  }
});
