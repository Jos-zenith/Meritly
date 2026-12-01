/**
 * Captures every student-facing page in four states (anonymous, freshly onboarded, active after a
 * T1 submission, demo account) at desktop / tablet / mobile. For each capture it records measured
 * facts (no opinions): horizontal overflow, unnamed interactive elements, images without alt, h1
 * count and skipped heading levels, interactive targets under 24 px on mobile, console errors.
 */
import fs from "node:fs";
import path from "node:path";
import { test, type Browser, type Page } from "@playwright/test";

const LABEL = process.env.UX_LABEL ?? "baseline";
const OUT = path.join(process.cwd(), "docs", "ux", LABEL);
const VIEWPORTS = { desktop: { width: 1280, height: 800 }, tablet: { width: 820, height: 1180 }, mobile: { width: 390, height: 844 } } as const;
const T1_SQL = `SELECT DISTINCT order_id, customer_id, status, created_at,
  CASE WHEN customer_id IS NULL THEN 1 ELSE 0 END AS missing_customer
FROM orders
WHERE status <> 'cancelled'
  AND order_id NOT IN (SELECT order_id FROM order_items WHERE unit_price < 0)`;

interface Facts { page: string; state: string; viewport: string; url: string; status: number | null; overflow_x: boolean; unnamed: string[]; img_no_alt: number; h1: number; heading_skips: string[]; small_targets: string[]; console_errors: string[]; title: string }
const facts: Facts[] = [];

async function measure(page: Page, viewport: string) {
  return page.evaluate((vp) => {
    const name = (el: Element) => {
      const h = el as HTMLElement;
      const label = h.getAttribute("aria-label") || h.getAttribute("title") || (h.getAttribute("aria-labelledby") ? document.getElementById(h.getAttribute("aria-labelledby")!)?.textContent : "") || "";
      const id = h.id; const forLabel = id ? document.querySelector(`label[for="${id}"]`)?.textContent ?? "" : "";
      const wrapped = h.closest("label")?.textContent ?? "";
      const imgs = [...h.querySelectorAll("img")].map((i) => i.getAttribute("alt") ?? "").join(" ");
      return (label + (h.textContent ?? "") + forLabel + wrapped + imgs + ((h as HTMLInputElement).placeholder ?? "")).trim();
    };
    const visible = (el: Element) => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none"; };
    const interactive = [...document.querySelectorAll("a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=tab]")].filter(visible);
    const unnamed = interactive.filter((el) => !name(el) && !el.classList.contains("ime-text-area")).map((el) => `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}.${(el.getAttribute("class") ?? "").split(" ").slice(0, 2).join(".")}`);
    const levels = [...document.querySelectorAll("h1,h2,h3,h4,h5,h6")].filter(visible).map((h) => Number(h.tagName[1]));
    const skips: string[] = [];
    for (let i = 1; i < levels.length; i++) if (levels[i] > levels[i - 1] + 1) skips.push(`h${levels[i - 1]}→h${levels[i]}`);
    const small = vp === "mobile" ? interactive.filter((el) => { const r = el.getBoundingClientRect(); return (r.height < 24 || r.width < 24) && !el.closest("p, li, td"); }).map((el) => `${el.tagName.toLowerCase()} "${(el.textContent ?? "").trim().slice(0, 30)}" ${Math.round(el.getBoundingClientRect().width)}x${Math.round(el.getBoundingClientRect().height)}`) : [];
    return {
      overflow_x: document.documentElement.scrollWidth > window.innerWidth + 1,
      unnamed: [...new Set(unnamed)].slice(0, 12),
      img_no_alt: [...document.querySelectorAll("img")].filter((i) => !i.hasAttribute("alt")).length,
      h1: [...document.querySelectorAll("h1")].filter(visible).length,
      heading_skips: [...new Set(skips)],
      small_targets: small.slice(0, 12),
      title: document.title,
    };
  }, viewport);
}

async function capture(browser: Browser, storage: string | undefined, state: string, pages: [string, string][]) {
  for (const [vp, size] of Object.entries(VIEWPORTS)) {
    const ctx = await browser.newContext({ viewport: size, storageState: storage, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    for (const [name, url] of pages) {
      const errors: string[] = [];
      const onConsole = (m: { type(): string; text(): string }) => { if (m.type() === "error") errors.push(m.text().slice(0, 160)); };
      page.on("console", onConsole);
      page.on("pageerror", (e) => errors.push(`pageerror: ${e.message.slice(0, 160)}`));
      const res = await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForTimeout(300);
      const m = await measure(page, vp);
      fs.mkdirSync(OUT, { recursive: true });
      await page.screenshot({ path: path.join(OUT, `${state}-${name}-${vp}.png`), fullPage: true });
      facts.push({ page: name, state, viewport: vp, url: page.url().replace(/^https?:\/\/[^/]+/, ""), status: res?.status() ?? null, console_errors: errors, ...m });
      page.off("console", onConsole);
    }
    await ctx.close();
  }
}

test("capture every page", async ({ browser }) => {
  // ---- anonymous
  await capture(browser, undefined, "anon", [["home", "/"], ["how-it-works", "/how-it-works"], ["onboarding", "/onboarding"], ["discover", "/discover"], ["market", "/market/data_analyst"], ["passport-missing", "/passport/does-not-exist"]]);

  // ---- fresh student (onboarded, no evidence)
  const ctx = await browser.newContext({ viewport: VIEWPORTS.desktop });
  const p = await ctx.newPage();
  await p.goto("/onboarding");
  await p.getByLabel(/describe yourself in one line/i).fill("BCA final year with SQL and Excel, 8 hours a week, goal Data Analyst");
  await p.getByRole("button", { name: "Fill" }).click();
  await p.getByRole("button", { name: "Continue as Data Analyst" }).first().click();
  await p.waitForURL(/\/dashboard$/);
  const fresh = path.join(OUT, ".fresh.json");
  fs.mkdirSync(OUT, { recursive: true });
  await ctx.storageState({ path: fresh });
  await capture(browser, fresh, "fresh", [["dashboard", "/dashboard"], ["assess", "/assess"], ["gaps", "/gaps"], ["roadmap", "/roadmap"], ["passport", "/passport/me"], ["profile", "/profile"], ["journey", "/journey"], ["discover", "/discover"], ["t1-workspace", "/assess/t1_clean"], ["code-api", "/assess/code/be.order_api"], ["code-ml", "/assess/code/ml.fraud_imbalanced"]]);

  // ---- active student: one T1 submission, then a viva started
  await p.goto("/assess/t1_clean");
  const attemptId = (await p.content()).match(/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/)![0];
  const sub = await (await p.request.post("/api/sql/submit", { data: { attemptId, sql: T1_SQL } })).json();
  const viva = await (await p.request.post("/api/viva/start", { data: { submissionId: sub.submissionId } })).json();
  await ctx.storageState({ path: fresh });
  await capture(browser, fresh, "active", [["dashboard", "/dashboard"], ["results", `/results/${sub.submissionId}`], ["gaps", "/gaps"], ["roadmap", "/roadmap"], ["passport", "/passport/me"], ["viva", `/viva/${sub.submissionId}?v=${viva.vivaId}`], ["assess", "/assess"], ["journey", "/journey"]]);
  await ctx.close();

  // ---- demo account (read-only, populated by the real engine)
  const d = await browser.newContext({ viewport: VIEWPORTS.desktop });
  const dp = await d.newPage();
  await dp.goto("/");
  await dp.getByRole("button", { name: "Try as Priya" }).click();
  await dp.waitForURL(/\/journey/);
  const demo = path.join(OUT, ".demo.json");
  await d.storageState({ path: demo });
  const subs = await dp.goto("/assess").then(() => dp.locator("a[href^='/results/']").first().getAttribute("href"));
  await d.close();
  await capture(browser, demo, "demo", [["dashboard", "/dashboard"], ["journey", "/journey"], ["passport", "/passport/priya"], ["gaps", "/gaps"], ["roadmap", "/roadmap"], ["assess", "/assess"], ...(subs ? [["results", subs] as [string, string]] : [])]);

  fs.writeFileSync(path.join(OUT, "facts.json"), JSON.stringify(facts, null, 1));
  for (const f of [fresh, demo]) fs.rmSync(f, { force: true });
});
