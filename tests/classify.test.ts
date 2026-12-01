import { describe, expect, it } from "vitest";
import { classifyRole } from "@/lib/market/normalise";

describe("role classification (titles that were missed before)", () => {
  it.each([
    ["REACTJS DEVELOPER", "frontend_fullstack"],
    ["Associate Data Scientist", "ml_engineer"],
    ["Trainee Data Sceintist", "ml_engineer"],
    ["AI Developer 1", "ml_engineer"],
    ["Applied Scientist I, Buyer Risk Prevention (BRP)", "ml_engineer"],
    ["Management Information System Executive", "data_analyst"],
    ["Associate Analyst - Insights", "data_analyst"],
    ["Junior Analyst – Data Process & Automation", "data_analyst"],
    ["Product Analyst", "data_analyst"],
    ["Software Development Engineer I, FinOps FP&A", "backend_dev"],
    ["Associate Developer, JAVA", "backend_dev"],
    ["IN_Associate _Node JS_Advisory Corporate_Advisory _Bangalore", "backend_dev"],
  ])("%s → %s", (title, role) => expect(classifyRole(title)).toBe(role));

  it("leaves genuinely out-of-scope titles as other", () => {
    for (const t of ["ESG Analyst", "Media Analyst", "Emerging Artisan", "Cognitive Engineer"]) expect(classifyRole(t)).toBe("other");
  });
  it("bare 'Analyst' counts as Data Analyst only when found by a data-analyst query", () => {
    expect(classifyRole("Associate Analyst", "data_analyst")).toBe("data_analyst");
    expect(classifyRole("Associate Analyst")).toBe("other");
  });
});
