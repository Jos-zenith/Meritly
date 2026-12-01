import { PageHeader, Section, Tag } from "@/components/ui/kit";
import { MODELS, llmEnabled } from "@/lib/llm/config";
import { llmStats } from "@/lib/services/llm-stats";
import { AiCheck } from "@/components/ai-check";
import { SAMPLE_JD } from "@/lib/llm/live-check";

export const dynamic = "force-dynamic";

const ROWS: [string, string, string, string][] = [
  ["Read job descriptions into structured requirements", "LLM (FAST tier)", "Every skill must quote the JD verbatim or it is dropped; batch job, cached, never re-run at runtime. Rule-based extractor when no key.", "llm"],
  ["Paste-a-JD (live)", "LLM (FAST tier)", "Same extraction + substring guard; your evidence match is computed deterministically.", "llm"],
  ["Traceable JD reading (eligibility, fresher fit, contradictions)", "Rules + LLM (FAST tier)", "Competency mapping by the canonical matcher; the AI may only suggest (shown as \u201cneeds review\u201d) or leave a phrase unresolved. Fresher fit and contradictions are rules.", "llm"],
  ["Roadmap wording, project briefs, taste recommendation text", "LLM (FAST tier)", "May not add, remove or reorder items (IDs validated one-to-one); a roadmap reason must cite the check you actually failed and may not invent one or recommend outside courses. Template text when unavailable.", "llm"],
  ["T3 written explanation, audit explanations", "LLM (JUDGE tier)", "Analytic rubric 0–2, verbatim evidence quotes, two independent runs, low confidence on disagreement → no evidence upgrade.", "llm"],
  ["Viva questions and scoring", "LLM (JUDGE tier) + rules", "Code picks the next question (deeper after strong answers, one follow-up after partial ones, rephrased when unclear); the AI writes it quoting your submission (verified). Answers double-judged against a versioned rubric; clarity never counts; the hidden-test results are authoritative; the pass mark is a rule.", "llm"],
  ["Review of your explanation of graded work", "LLM (JUDGE tier)", "Reviews your reasoning only; cannot call failing work correct (checked); stored apart from your score and never changes it.", "llm"],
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
      <Section title="See one live AI operation" kicker="Not a recording">
        <AiCheck sample={SAMPLE_JD} />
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
          <li><b className="text-ink">L0 No accepted evidence</b>: nothing accepted yet. Self-reported skills are context, never evidence. No evidence is not evidence of inability.</li>
          <li><b className="text-ink">L1 Foundational demonstration</b>: passed every hidden check for the competency in a foundation assessment (e.g. T1), or in an assessment that covers only a narrow slice of a broad competency.</li>
          <li><b className="text-ink">L2 Independent application</b>: passed every hidden check for it in a representative, intermediate assessment (e.g. T2) on unseen data. A score never becomes a level by itself.</li>
          <li><b className="text-ink">L3 Strong and transferable</b>: L2 plus a passed viva defending the same work, accepted by a human reviewer.</li>
          <li><b className="text-ink">Confidence</b> is separate from level: two independent passes raise it; a later failure on an equally hard assessment lowers it and is shown as a conflict; two such failures mean the level needs reassessment.</li>
          <li><b className="text-ink">Freshness</b> depends on the competency: fundamentals stay valid (a reassessment is suggested after three years); faster-moving areas sooner. Age alone never removes a level.</li>
          <li><b className="text-ink">AI-output audit ✓</b>: a separate badge (all 3 planted defects fixed, at least 2 found unaided), never a level.</li>
          <li><b className="text-ink">Readiness</b> is a state per pathway (e.g. “Developing capability”), gated by critical requirements, explained in counts and named requirements. Never a percentage, never a hiring guarantee.</li>
        </ul>
      </Section>
    </div>
  );
}
