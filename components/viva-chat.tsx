"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Button, PillCard, Tag, ButtonLink } from "@/components/ui/kit";
import type { VivaTurn } from "@/lib/db/types";
import { cn } from "@/lib/ui";

const PLABEL: Record<string, string> = {
  change_constraint: "Change a constraint", predict_output: "Predict the output", explain_failure: "Explain a failure",
  understanding: "Understanding", reasoning: "Reasoning", application: "Apply to a new scenario", debugging: "Debugging", tradeoffs: "Trade-offs", depth: "Edge cases",
};
const MODE_LABEL: Record<string, string> = { clarify: "Follow-up: clarify", diagnostic: "Follow-up: diagnostic", rephrase: "Rephrased (not counted against you)" };
const OUTCOME: Record<string, { text: string; tone: "teal" | "amber" | "orange" | "ink" | "stale" }> = {
  strong: { text: "Strong", tone: "teal" }, partial: { text: "Partly right", tone: "amber" }, incorrect: { text: "Has an error", tone: "orange" },
  unclear: { text: "Unclear (not counted)", tone: "stale" }, uncertain: { text: "Held for review", tone: "orange" }, unavailable: { text: "Not scored (AI unavailable)", tone: "stale" },
};
const DLABEL: Record<string, string> = { conceptual_correctness: "Correctness", technical_reasoning: "Reasoning", application_to_work: "Your code", debugging: "Debugging", tradeoffs: "Trade-offs" };
interface Evaluation { dimensions: { id: string; score: number | null; rationale: string }[]; clarity: number | null; technical: { score: number; max: number }; reasons: string[]; misconception: string | null }

interface TurnScore { total?: number; max?: number; confidence?: string; reasons?: string[]; criteria?: { id: string; score: number | null; scores: (number | null)[]; rationale: string; evidence_quotes: string[] }[]; unavailable?: string }
interface Result { total: number; max: number; passed: boolean; confidence: string; needs_review: boolean; unavailable: boolean; granted?: string[]; version?: string; rule?: string; clarity_avg?: number | null; scored_turns?: number }

export function VivaChat({ vivaId, submission, initialTurns, initialResult, readOnly }: { vivaId: string; submission: string; initialTurns: VivaTurn[]; initialResult: Result | null; readOnly: boolean }) {
  const [turns, setTurns] = useState<VivaTurn[]>(initialTurns);
  const [result, setResult] = useState<Result | null>(initialResult);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const open = turns.length && !turns[turns.length - 1].answer ? turns[turns.length - 1] : null;
  const draftKey = open ? `viva-draft-${vivaId}-${open.n}` : null;
  useEffect(() => { if (draftKey) { const d = localStorage.getItem(draftKey); if (d) setAnswer(d); } }, [draftKey]);
  useEffect(() => { if (draftKey && answer) localStorage.setItem(draftKey, answer); }, [draftKey, answer]);
  const v2 = !turns.length || turns[0].version === "viva@2";
  const canAsk = !result && !open && (v2 ? true : turns.length < 3) && !readOnly;

  async function ask() {
    setErr(null); setStalled(false); setStreaming("");
    try {
      const res = await fetch(`/api/viva/${vivaId}/question`, { method: "POST" });
      if (!res.ok || !res.body) { setStreaming(null); const j = await res.json().catch(() => ({})); setStalled(res.status === 400); return setErr(j.error ?? "Could not get a question."); }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const i = buf.indexOf("\u0000");
        setStreaming(i >= 0 ? buf.slice(0, i) : buf);
      }
      const i = buf.indexOf("\u0000");
      if (i < 0) throw new Error("incomplete response");
      const turn = JSON.parse(buf.slice(i + 1)) as VivaTurn;
      setTurns((t) => [...t, turn]);
      setStreaming(null);
    } catch {
      // The server may already have recorded the question; reloading shows the session as it is.
      setStreaming(null);
      setStalled(true);
      setErr("The next question did not arrive (connection problem). Nothing you wrote is lost.");
    }
  }

  async function send() {
    setBusy(true); setErr(null);
    const r = await fetch(`/api/viva/${vivaId}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ answer }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Connection problem: your answer was not sent. It is still in the box; try again." }));
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    setTurns((t) => t.map((x) => (x.n === r.turn.n ? r.turn : x)));
    setAnswer("");
    if (open) localStorage.removeItem(`viva-draft-${vivaId}-${open.n}`);
    if (r.result) setResult(r.result);
  }

  return (
    <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.3fr)]">
      <aside className="min-w-0">
        <p className="eyebrow mb-2 text-ink">Your submission</p>
        <pre className="mono max-h-[520px] overflow-auto rounded-[24px] bg-white p-5 text-xs leading-relaxed">{submission.split("\n").map((l, i) => {
          const quoted = turns.some((t) => t.quote && l.includes(t.quote.trim().slice(0, 40)));
          return <div key={i} className={cn(quoted && "bg-amber/25")}><span className="mr-3 inline-block w-5 text-right text-stale">{i + 1}</span>{l}</div>;
        })}</pre>
      </aside>

      <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-6">
        {turns.map((t) => {
          const s = t.score as TurnScore | null;
          return (
            <PillCard key={t.n} tone="purple" size="sm" className="px-7 py-6">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <span className="eyebrow">Question {t.n}{t.version ? "" : " of 3"}</span>
                <Tag tone="purple">{PLABEL[t.perturbation] ?? t.perturbation}</Tag>
                {t.mode && t.mode !== "primary" && <Tag tone="ink">{MODE_LABEL[t.mode]}</Tag>}
                <Tag tone={t.question_source === "llm" ? "purple" : "teal"} title={t.question_source === "template" ? "AI unavailable or its quote could not be verified, so a grounded template question was used." : "Generated by the JUDGE-tier model; its quote was verified against your submission."}>{t.question_source === "llm" ? "AI question, quote verified" : "Template question"}</Tag>
              </div>
              <p className="mono mb-2 rounded-[14px] bg-peach px-3 py-2 text-xs">“{t.quote}”</p>
              <p className="font-medium">{t.question}</p>
              {t.answer && <p className="mt-3 whitespace-pre-wrap rounded-[18px] bg-white px-4 py-3 text-sm ring-1 ring-line">{t.answer}</p>}
              {t.version && t.policy_reason && <p className="mb-2 text-xs text-ink-soft">Why this question: {t.policy_reason}</p>}
              {t.version && t.outcome && t.outcome !== "unavailable" && (() => {
                const e = t.evaluation as Evaluation | null;
                const o = OUTCOME[t.outcome];
                return (
                  <div className="mt-3 grid gap-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Tag tone={o.tone} solid>{o.text}</Tag>
                      {e && <Tag tone="ink">{e.technical.score}/{e.technical.max} technical</Tag>}
                      {e?.dimensions.map((d) => <Tag key={d.id} tone="ink" title={d.rationale}>{DLABEL[d.id] ?? d.id} {d.score ?? "–"}/2</Tag>)}
                      {e && e.clarity !== null && <Tag tone="stale" title="Reported only: clarity never changes the technical score.">clarity {e.clarity}/2 (not scored)</Tag>}
                    </div>
                    {e?.reasons?.length ? <p className="text-orange-ink">{e.reasons.join(" ")}</p> : null}
                  </div>
                );
              })()}
              {!t.version && s && (s.unavailable ? <p className="mt-2 text-sm text-orange-ink">{s.unavailable}</p> : (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
                  <Tag tone={s.confidence === "low" ? "orange" : "teal"} solid>{s.total}/6</Tag>
                  {s.criteria?.map((c) => <Tag key={c.id} tone="ink">{c.id} {c.score ?? "–"}/2</Tag>)}
                  {s.confidence === "low" && <span className="text-orange-ink">Needs review: {s.reasons?.join(" ")}</span>}
                </div>
              ))}
              {t.version && t.outcome === "unavailable" && s?.unavailable && <p className="mt-2 text-sm text-orange-ink">{s.unavailable}</p>}
            </PillCard>
          );
        })}

        {streaming !== null && (
          <PillCard tone="purple" size="sm" className="px-7 py-6"><p className="eyebrow mb-2">Choosing question {turns.length + 1}…</p><p className="mono whitespace-pre-wrap text-sm">{streaming || "…"}</p></PillCard>
        )}

        {open && !readOnly && (
          <div className="grid gap-3">
            <label htmlFor="ans" className="eyebrow text-ink">Your answer</label>
            <textarea id="ans" className="soft-input min-h-[140px] rounded-[28px] p-5" value={answer} onChange={(e) => setAnswer(e.target.value)} placeholder="Explain what your query does and why. Refer to rows, grain, NULLs…" />
            <div><Button onClick={send} disabled={busy || answer.trim().length < 5}>{busy ? "Evaluating (two independent judgements)…" : "Submit answer"}</Button></div>
          </div>
        )}
        {canAsk && streaming === null && <div><Button size="lg" onClick={ask}>{turns.length ? "Next question" : "Start the viva"}</Button></div>}
        {err && <p className="text-orange-ink" role="alert">{err} {stalled && <button className="inline-flex min-h-6 items-center underline" onClick={() => location.reload()}>Reload this viva</button>}</p>}

        {result && (
          <PillCard tone={result.passed ? "teal" : "orange"} size="md" className="px-9 py-9 text-center">
            <p className="eyebrow">Viva result · AI-assessed ({result.version ? "beta, not yet calibrated against expert labels" : "uncalibrated beta"})</p>
            <p className="display card-title mt-2 text-4xl">{result.unavailable ? "Not scored" : `${result.total} / ${result.max}`}</p>
            <p className="mt-2 text-ink-soft">
              {result.unavailable ? "Too few answers could be scored (AI unavailable), so no level changed." : result.passed ? `Passed. L3 Defended for: ${(result.granted ?? []).join(", ") || "no L2 competencies on this submission"}.` : result.needs_review ? "Held for human review: the two judgements disagreed, a quote could not be verified, or an answer addressed the examiner. No level changed." : result.version ? "Below the pass mark: no level changed. Fix what the questions exposed, then defend again." : "Below 12/18: no level changed. Fix the failing test, then defend again."}
            </p>
            {result.rule && <p className="mx-auto mt-3 max-w-xl text-xs text-ink-soft">{result.rule}{result.clarity_avg != null ? ` Average clarity ${result.clarity_avg}/2 (reported only).` : ""}</p>}
            <div className="mt-6 flex justify-center gap-3">
              {result.passed ? <ButtonLink href="/gaps">See your gap map</ButtonLink> : <ButtonLink href="/roadmap">See your next step</ButtonLink>}
            </div>
          </PillCard>
        )}
        {readOnly && <p className="text-sm text-ink-soft">Read-only demo. <Link className="underline" href="/onboarding">Start your own</Link> to run a viva.</p>}
      </section>
    </div>
  );
}
