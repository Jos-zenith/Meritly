/**
 * One live, uncached AI operation used to prove the AI layer works end to end:
 * FAST-tier JD extraction on a fixed sample JD, then the server-side substring guard.
 */
import { extractJdLLM } from "./prompts/extract-jd";
import { spanGuard } from "@/lib/market/extract";
import { llmEnabled, MODELS } from "./config";
import { FRIENDLY, LlmUnavailable } from "./client";

export const SAMPLE_JD = `Junior Data Analyst - QuickKart (fictional company)
Location: Pune

What you'll do:
- Write SQL queries to build weekly revenue and refund reports for the operations team.
- Maintain Power BI dashboards and explain trends to non-technical stakeholders.

Requirements:
- Strong SQL (joins, GROUP BY, window functions).
- Working knowledge of Excel.
- 0-1 years of experience; final-year students welcome.

Nice to have:
- Python (pandas) for data cleaning.

Selection includes a 45-minute SQL assessment. Stipend: Rs 25,000 per month.`;

export async function liveAiCheck(sessionId?: string | null) {
  if (!llmEnabled()) return { ok: false as const, reason: "no_key", message: FRIENDLY.no_key, model: MODELS.fast };
  const t0 = Date.now();
  try {
    const r = await extractJdLLM(SAMPLE_JD, sessionId, { cache: false });
    const g = spanGuard(r.data, SAMPLE_JD);
    return {
      ok: true as const,
      model: r.meta.model,
      latency_ms: Date.now() - t0,
      input_tokens: r.meta.input_tokens,
      output_tokens: r.meta.output_tokens,
      fallback: r.meta.fallback,
      required: g.ex.required_skills,
      preferred: g.ex.preferred_skills,
      assessments: r.data.assessments_disclosed,
      salary_text: r.data.salary_text,
      experience_min_years: r.data.experience_min_years,
      dropped_by_guard: g.dropped,
    };
  } catch (e) {
    if (e instanceof LlmUnavailable) return { ok: false as const, reason: e.reason, message: e.message, model: MODELS.fast };
    throw e;
  }
}
