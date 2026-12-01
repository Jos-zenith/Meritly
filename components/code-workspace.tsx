"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, Notice, Tag } from "@/components/ui/kit";
import { SqlEditor } from "@/components/sql-editor";

type View = { status: string; submissionId: string | null; message: string | null };

/**
 * Code assessment workspace: edit, submit, then poll the server-owned attempt. The browser never
 * sees hidden sessions, expected responses or scores until the server has graded the attempt.
 */
export function CodeWorkspace({ assessmentId, attemptId, starter, readOnly, available, initialStatus, executionLabel }: {
  assessmentId: string; attemptId: string; starter: string; readOnly: boolean; available: boolean; initialStatus: string; executionLabel: string;
}) {
  const router = useRouter();
  const draftKey = `mr-code-${assessmentId}`;
  const [code, setCode] = useState(starter);
  const [view, setView] = useState<View | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const polling = useRef(false);

  useEffect(() => { const d = localStorage.getItem(draftKey); if (d) setCode(d); }, [draftKey]);
  useEffect(() => { localStorage.setItem(draftKey, code); }, [code, draftKey]);

  const poll = async () => {
    if (polling.current) return;
    polling.current = true;
    const t0 = Date.now();
    let wait = 2000;
    while (Date.now() - t0 < 5 * 60_000) {
      await new Promise((r) => setTimeout(r, wait));
      const r = await fetch(`/api/assess/attempts/${attemptId}`).then((x) => x.json()).catch(() => null);
      if (r?.ok) {
        setView(r);
        if (r.status === "graded" && r.submissionId) { localStorage.removeItem(draftKey); router.push(`/results/${r.submissionId}`); break; }
        if (r.status !== "queued" && r.status !== "executing") break;
      }
      wait = Math.min(6000, Math.round(wait * 1.3));
    }
    polling.current = false;
    setBusy(false);
  };
  useEffect(() => {
    if (initialStatus === "queued" || initialStatus === "executing") { setBusy(true); void poll(); }
    if (initialStatus === "grading_failed") setView({ status: "grading_failed", submissionId: null, message: "Your code is saved. Running it hit a technical problem on our side (not your code). Submit again to retry this same attempt." });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    setBusy(true); setErr(null);
    const r = await fetch("/api/assess/submit", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ attemptId, code }) }).then((x) => x.json()).catch(() => ({ ok: false, error: "Network error: nothing was submitted." }));
    if (!r.ok) { setBusy(false); return setErr(r.error); }
    setView(r);
    if (r.status === "graded" && r.submissionId) return router.push(`/results/${r.submissionId}`);
    router.replace(`?attempt=${attemptId}`, { scroll: false });
    void poll();
  };

  const running = view?.status === "queued" || view?.status === "executing";
  return (
    <section className="grid min-w-0 grid-cols-1 content-start *:min-w-0 gap-4">
      {!available && (
        <Notice tone="amber" title="Code execution is not switched on for this deployment">
          You can read the brief and write your solution (your draft is kept in this browser), but submitting is disabled until an execution provider is configured. Nothing is graded and no result is invented.
        </Notice>
      )}
      <SqlEditor label={`solution.py · ${executionLabel}`} language="python" value={code} onChange={setCode} height={520} readOnly={readOnly} />
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={submit} disabled={busy || readOnly || !available || !attemptId}>{running ? "Running on hidden sessions…" : busy ? "Submitting…" : view?.status === "grading_failed" ? "Retry this attempt" : "Submit for grading"}</Button>
        <Button variant="outline" onClick={() => { if (confirm("Replace your code with the original starter?")) setCode(starter); }} disabled={busy}>Reset to starter</Button>
        <Tag tone="ink">{new Blob([code]).size.toLocaleString()} / 65,536 bytes</Tag>
      </div>
      {view?.message && <Notice tone={view.status === "grading_failed" ? "amber" : "ink"}>{view.message}</Notice>}
      {err && <div role="alert"><Notice tone="orange" title="Not submitted">{err}</Notice></div>}
      <p className="text-xs text-ink-soft">Submitting runs your code in an isolated sandbox with no network, against hidden test sessions generated for this attempt only. Re-submitting while it runs does nothing; if our infrastructure fails, your saved code is retried and it never counts against you.</p>
    </section>
  );
}
