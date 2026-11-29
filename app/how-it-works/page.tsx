import { PageHeader, Section, Tag } from "@/components/ui/kit";
import { MODELS, llmEnabled } from "@/lib/llm/config";
import { llmStats } from "@/lib/services/llm-stats";

export const dynamic = "force-dynamic";

const ROWS: [string, string, string, string][] = [
  ["Read job descriptions into structured requirements", "LLM (FAST tier)", "Every skill must quote the JD verbatim or it is dropped; batch job, cached, never re-run at runtime. Rule-based extractor when no key.", "llm"],
  ["Paste-a-JD (live)", "LLM (FAST tier)", "Same extraction + substring guard; your evidence match is computed deterministically.", "llm"],
  ["Roadmap wording, project briefs, taste recommendation text", "LLM (FAST tier)", "May not add, remove or reorder items (IDs validated one-to-one). Template text when unavailable.", "llm"],
  ["T3 written explanation, audit explanations", "LLM (JUDGE tier)", "Analytic rubric 0–2, verbatim evidence quotes, two independent runs, low confidence on disagreement → no evidence upgrade.", "llm"],
  ["Viva questions and scoring", "LLM (JUDGE tier)", "Questions must quote your submission (verified); grounded template fallback; scoring double-judged.", "llm"],
  ["SQL grading (hidden tests on 3 unseen datasets)", "Deterministic", "sql.js + TypeScript oracle; trap-isolated tests; signature-matched diagnosis hints.", "det"],
  ["Defect detection in the AI-output audit", "Deterministic", "Witness datasets on which only one defect changes the output.", "det"],
  ["Dataset generation", "Deterministic", "Seeded generator; hidden seeds derived per attempt; seeds are HMAC-signed.", "det"],
  ["Market weights and snapshots", "Deterministic", "r × a × exp(−age/90) over JDs, normalised 0–100; every weight links to its JDs.", "det"],
  ["Evidence levels, gaps, readiness", "Deterministic", "Append-only ledger; L2 needs every tagged hidden test; demonstrated/coverage/critical are formulas.", "det"],
  ["Roadmap scheduling", "Deterministic", "Priority × prerequisites × hours/week packing; recomputed on new evidence.", "det"],
];

export default async function HowItWorks() {
  const stats = await llmStats();
  return (
    <div>
      <PageHeader eyebrow="Methodology" title="Where AI is used, and where it deliberately isn't" lead="AI reads and writes language. Code grades. Every AI-produced score is labelled, guarded, and never the only thing that moves your level." />
      <Section title="The split" kicker="Transparency">
        <div className="overflow-x-auto rounded-[28px] bg-white p-2">
          <table className="data-table">
            <thead><tr><th>Job</th><th>Who does it</th><th>Guard</th></tr></thead>
            <tbody>{ROWS.map(([job, who, guard, k]) => <tr key={job}><td className="font-medium">{job}</td><td><Tag tone={k === "det" ? "teal" : "purple"}>{who}</Tag></td><td className="text-ink-soft">{guard}</td></tr>)}</tbody>
          </table>
        </div>
        <p className="mt-4 text-sm text-ink-soft">Models on this deployment: FAST = <span className="mono">{MODELS.fast}</span>, JUDGE = <span className="mono">{MODELS.judge}</span>. AI features are currently <b>{llmEnabled() ? "on" : "off (no API key): rule-based and template fallbacks are in use, and nothing pretends otherwise"}</b>. Note: these models don&apos;t accept a temperature setting, so the double judge uses two independent runs with shuffled criterion order instead of temperature 0.</p>
      </Section>
      <Section title="Cost and latency, measured" kicker="Call log">
        {stats.length ? (
          <div className="overflow-x-auto rounded-[28px] bg-white p-2">
            <table className="data-table">
              <thead><tr><th>Call type</th><th>Model</th><th>Calls</th><th>Cache hits</th><th>p50 latency</th><th>Avg tokens in/out</th><th>Est. cost / call</th></tr></thead>
              <tbody>{stats.map((s) => <tr key={s.call_type + s.model}><td>{s.call_type}</td><td className="mono">{s.model}</td><td className="mono">{s.calls}</td><td className="mono">{s.cache_hits}</td><td className="mono">{s.p50_ms} ms</td><td className="mono">{s.avg_in}/{s.avg_out}</td><td className="mono">${s.cost_per_call.toFixed(5)}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <p className="text-ink-soft">No LLM calls logged on this deployment yet.</p>}
      </Section>
      <Section title="Evidence ladder" kicker="Rules">
        <ul className="grid gap-2 text-ink-soft">
          <li><b className="text-ink">L0 Claimed</b>: listed in your profile. Display only.</li>
          <li><b className="text-ink">L1 Recalled</b>: reserved for concept checks (cut from this MVP; nothing grants it yet).</li>
          <li><b className="text-ink">L2 Applied</b>: passed every hidden test tagged with the competency in at least one submission.</li>
          <li><b className="text-ink">L3 Defended</b>: L2 plus a passed viva (≥ 12/18, confidence not low) on that same submission.</li>
          <li><b className="text-ink">AI-verified ✓</b>: a separate badge: all 3 planted defects fixed and at least 2 found unaided.</li>
          <li>Unassessed, failed (demonstrated weakness) and stale (&gt; 60 days) are different states. Missing evidence is not zero.</li>
        </ul>
      </Section>
    </div>
  );
}
