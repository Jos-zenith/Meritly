import { describe, expect, it } from "vitest";
import { combineRuns, isVerbatim, quoteGuard } from "@/lib/llm/guards";
import { parseVivaQuestion, templateQuestion, vivaSchedule } from "@/lib/llm/prompts/viva";
import { PRIYA_T2 } from "@/lib/tasks/quickkart/reference";

const answer = "Net revenue per order fell because refunds per order doubled, mostly in Electronics. I assume refunds belong to the order month. Next, audit the 3 Electronics orders with repeated refunds.";

describe("quote guard (6.6)", () => {
  it("accepts verbatim quotes (whitespace and quote-style normalised)", () => {
    expect(isVerbatim("refunds per order   doubled", answer)).toBe(true);
    expect(isVerbatim("“I assume refunds belong to the order month”", answer)).toBe(true);
  });
  it("rejects a fabricated quote and discards that criterion's score", () => {
    const g = quoteGuard([
      { id: "driver", score: 2, evidence_quotes: ["refunds per order doubled"], rationale: "" },
      { id: "action", score: 2, evidence_quotes: ["cap goodwill refunds at 20%"], rationale: "" }, // not in the text
    ], answer);
    expect(g.criteria[0].score).toBe(2);
    expect(g.criteria[1].score).toBeNull();
    expect(g.anyFailed).toBe(true);
  });
  it("a fabricated quote makes the combined result low confidence", () => {
    const run = [{ id: "driver", score: 2, evidence_quotes: ["refunds tripled in Fresh"], rationale: "" }];
    const r = combineRuns(run, run, answer, ["driver"]);
    expect(r.confidence).toBe("low");
    expect(r.needs_review).toBe(true);
    expect(r.criteria[0].score).toBeNull();
  });
});

describe("double judge (6.6)", () => {
  const ok = (id: string, score: number) => ({ id, score, evidence_quotes: score ? ["refunds per order doubled"] : [], rationale: "" });
  it("agreement keeps confidence and takes the lower score", () => {
    const r = combineRuns([ok("a", 2), ok("b", 1)], [ok("b", 2), ok("a", 1)], answer, ["a", "b"]);
    expect(r.confidence).toBe("medium");
    expect(r.criteria.map((c) => c.score)).toEqual([1, 1]);
  });
  it("a criterion differing by more than 1 point flags low confidence", () => {
    const r = combineRuns([ok("a", 2), ok("b", 1)], [ok("a", 0), ok("b", 1)], answer, ["a", "b"]);
    expect(r.confidence).toBe("low");
    expect(r.reasons.join(" ")).toMatch(/disagreed/);
  });
  it("totals differing by more than 2 flag low confidence", () => {
    const r = combineRuns([ok("a", 2), ok("b", 2), ok("c", 2)], [ok("a", 1), ok("b", 1), ok("c", 1)], answer, ["a", "b", "c"]);
    expect(r.confidence).toBe("low");
  });
});

describe("viva grounding (6.7)", () => {
  it("accepts a question whose quote is in the submission, rejects one that is not", () => {
    expect(parseVivaQuestion("QUOTE: LEFT JOIN refunds r ON r.order_id = o.order_id\nQUESTION: If an order has two refund rows, how many rows does this join produce per item?", PRIYA_T2)).not.toBeNull();
    expect(parseVivaQuestion("QUOTE: SELECT * FROM refunds_by_order\nQUESTION: What does this CTE do for orders?", PRIYA_T2)).toBeNull();
  });
  it("template fallback questions always quote the submission", () => {
    const ctx = { submission: PRIYA_T2, taskTitle: "T2", rules: [], tests: [{ title: "No refund fan-out", status: "fail", hint: "fan-out" }] };
    for (const p of vivaSchedule(["No refund fan-out"])) {
      const q = templateQuestion(ctx, p);
      expect(isVerbatim(q.quote, PRIYA_T2)).toBe(true);
    }
    expect(vivaSchedule(["x"])[0]).toBe("explain_failure");
  });
});
