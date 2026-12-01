import { adminRepo } from "@/lib/db";
import type { Profile } from "@/lib/db/types";
import { PassportShares } from "@/components/passport-shares";
import { DetLabel, Notice, PageHeader, Section, Tag, AiLabel } from "@/components/ui/kit";
import { userState } from "@/lib/services/state";
import { ROLE_LABELS } from "@/lib/market/types";
import { latestSnapshot, sourceInfo } from "@/lib/services/market";
import { SourceLine } from "@/components/source-line";
import { sourceText } from "@/lib/source-text";
import { LEVEL_NAMES } from "@/lib/engine/evidence";
import { codeAssessments } from "@/lib/assessment/registry";
import type { DeterministicGrade } from "@/lib/assessment/types";
import type { SqlGrading } from "@/lib/grader/harness";
import type { AuditGrading, WritingGrading } from "@/lib/services/actions";
import { SQL_TASKS, T3, A1, COMPETENCY_LABELS } from "@/lib/tasks/catalog";
import { cn, fmtDate } from "@/lib/ui";
import { PassportToggle } from "@/components/passport-toggle";
import { LevelLegend } from "@/components/level-legend";

type CodeGrading = { kind: "code"; assessment: DeterministicGrade };

/**
 * Passport body, shared by /passport/[handle] and /p/[token]. Data is read with the elevated repo
 * ONLY after the caller checked ownership or consent. Raw submissions (SQL answers, written text)
 * are rendered for the owner only; public viewers see results.
 */
export async function PassportView({ profile, isOwner, readOnly, via }: { profile: Profile; isOwner: boolean; readOnly: boolean; via: "handle" | "link" }) {
  const viewer = { readOnly };
  const repo = adminRepo();
  const st = await userState(repo, profile);
  const subs = (await repo.listSubmissions(profile.id)).filter((s) => s.grading && s.kind !== "taste");
  const vivas = await repo.listVivas(profile.id);
  const r = st.readiness;
  const lbl = (c: string) => COMPETENCY_LABELS[c] ?? st.nodes.find((n) => n.id === c)?.label ?? c;
  // Everything below is computed by the evidence engine on the server; nothing is written by hand.
  const claims = st.claims;
  const pendingReview = st.evaluations.filter((e) => e.pending.length > 0).map((e) => `${e.label} (${[...new Set(e.pending.map((p) => (p.source_kind === "viva" ? "viva" : "written rubric")))].join(", ")})`);
  const auditBadge = [...new Set(st.ledger.filter((e) => e.outcome === "verified" && e.confidence !== "low").map((e) => lbl(e.competency)))];
  const claimedLabels = profile.claimed_skills.map((x) => st.nodes.find((n) => n.skill === x)?.skill_label ?? x);
  const notAssessable = r.requirements.filter((q) => !q.in_scope).map((q) => q.label);
  const verifyBase = via === "handle" ? `/api/passport/verify?handle=${encodeURIComponent(profile.handle)}&claim=` : null;

  return (
    <div>
      {via === "link" && <p className="mb-6 text-sm text-ink-soft">Shared with you through a private link from the owner. Links can expire or be revoked.</p>}
      {isOwner && (
        <div className="mb-10 flex flex-wrap items-center gap-4 rounded-full bg-white px-6 py-3 text-sm">
          <span>{profile.passport_public ? "Public: anyone with the link can see this page." : "Private preview: only you can see this page."}</span>
          {!viewer.readOnly && <PassportToggle isPublic={profile.passport_public} />}
          {!viewer.readOnly && <PassportShares enabled={profile.passport_public} />}
        </div>
      )}
      <PageHeader eyebrow={`Evidence passport · ${profile.display_name ?? profile.handle}${profile.education ? ` · ${profile.education}` : ""}`}
        title={<>Target: {r.label}<br /><span className="text-orange">{r.state_label}</span></>}
        lead={`${r.counts.critical.met} of ${r.counts.critical.in_scope} critical and ${r.counts.important.met} of ${r.counts.important.in_scope} important requirements met, by evidence that is listed below with what was assessed and when. Self-reported skills are not counted. ${r.claim}`}>
        <div className="flex flex-wrap gap-2"><DetLabel /><Tag tone="ink">{claims.length} verified claim{claims.length === 1 ? "" : "s"}</Tag>{auditBadge.length > 0 && <Tag tone="purple">AI-output audit badge ✓</Tag>}<Tag tone="ink" title={JSON.stringify(r.versions)}>{r.versions.readiness} · {r.versions.evaluation}</Tag></div>
        <SourceLine text={`Requirements: curated pathways ${r.versions.pathways}. Market demand (priority signal only): ${sourceText(sourceInfo(st.role as never))}`} />
      </PageHeader>

      <Section title="Verified claims" kicker="Each claim is traceable to the assessments that established it">
        <LevelLegend className="mb-6" compact />
        <div className="grid gap-4">
          {claims.map((c) => (
            <div key={c.claim_id} className="rounded-[28px] bg-white px-6 py-5 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="card-title font-semibold">{c.label}</span>
                <Tag tone={c.level === 3 ? "purple" : "teal"} solid>L{c.level} {c.level_name}</Tag>
                <Tag tone={c.confidence === "low" ? "amber" : "ink"}>confidence {c.confidence}</Tag>
                <Tag tone="ink">{c.verification === "hidden_tests" ? "Verified by hidden tests" : c.verification === "hidden_tests_and_reviewed_viva" ? "Hidden tests + reviewed viva" : "Reviewed rubric"}</Tag>
              </div>
              <p className="mt-2"><b>What it means:</b> {c.behaviour} <span className="text-ink-soft">({c.level_meaning})</span></p>
              <ul className="mt-2 grid gap-1 text-ink-soft">{c.evidence.map((e, i) => <li key={i}>{e.date} · {e.assessment_title}{e.assessment_version ? ` v${e.assessment_version}` : ""}{e.difficulty ? ` (${e.difficulty})` : ""} · {e.method}</li>)}</ul>
              {c.limitations.length > 0 && <p className="mt-2 text-xs text-amber-ink">{c.limitations.join(" ")}</p>}
              <p className="mono mt-2 text-xs text-ink-soft">claim {c.claim_id}{verifyBase && profile.passport_public ? <> · <a className="underline" href={`${verifyBase}${c.claim_id}`}>verify</a></> : null}</p>
            </div>
          ))}
          {!claims.length && <p className="text-ink-soft">No verified claims yet.</p>}
        </div>
      </Section>

      <Section title="Readiness, explained" kicker={`${r.label} · ${r.state_label}`}>
        <ul className="grid list-disc gap-1 pl-5 text-sm">{r.explanation.map((x) => <li key={x}>{x}</li>)}</ul>
        {isOwner && <p className="mt-3 text-sm"><a className="underline" href="/gaps">Open the full requirement-by-requirement breakdown</a></p>}
      </Section>

      <Section title="What this passport does not verify" kicker="Read this first">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="pill-card sm tone-purple px-7 py-6 text-sm">
            <p className="card-title font-semibold">Pending review: not counted</p>
            <p className="mt-1 text-ink-soft">AI-assessed results (viva, written rubric) are provisional until a person reviews them. They never raise a level or a claim on their own.</p>
            <ul className="mt-3 grid gap-1">{pendingReview.length ? pendingReview.map((c) => <li key={c}>◐ {c}</li>) : <li className="text-ink-soft">Nothing pending.</li>}</ul>
          </div>
          <div className="pill-card sm tone-orange px-7 py-6 text-sm">
            <p className="card-title font-semibold">Not verified</p>
            <ul className="mt-2 grid gap-1.5 text-ink-soft">
              <li><b className="text-ink">Self-reported skills:</b> {claimedLabels.length ? claimedLabels.join(", ") : "none"}. Context only.</li>
              <li><b className="text-ink">Identity and education</b> (“{profile.education ?? "not given"}”): self-reported; the handle is not tied to a person or college.</li>
              <li><b className="text-ink">Who did the work:</b> tasks are unproctored. A viva checks understanding of the submitted work, not identity or authorship.</li>
              <li><b className="text-ink">Requirements Meritly can&apos;t assess yet:</b> {notAssessable.join(", ") || "none"}.</li>
              <li><b className="text-ink">Employment:</b> evidence of specific competencies against defined requirements, not a hiring guarantee.</li>
            </ul>
          </div>
        </div>
      </Section>

      {isOwner && st.withdrawn.length > 0 && (
        <Section title="Withdrawn evidence (only you see this)" kicker="History is kept; it no longer supports any claim">
          <ul className="grid gap-1 text-sm">{st.withdrawn.map((w) => <li key={w.evidence_id}>{fmtDate(w.assessed_at)} · {w.label}: {w.status}. {w.reason}</li>)}</ul>
        </Section>
      )}

      <Section title="Artefacts" kicker="The work behind the levels">
        <div className="grid gap-4">
          {subs.slice(0, 8).map((s) => {
            const title = SQL_TASKS[s.task_id]?.title ?? (s.task_id === T3.id ? T3.title : s.task_id === A1.id ? A1.title : codeAssessments().find((v) => v.assessment_id === s.task_id)?.title ?? s.task_id);
            const g = s.grading as SqlGrading | WritingGrading | AuditGrading | CodeGrading;
            const viva = vivas.find((v) => v.submission_id === s.id && v.result) as { result: { total: number; max?: number; passed: boolean } } | undefined;
            return (
              <details key={s.id} className="rounded-[28px] bg-white px-6 py-4">
                <summary className="flex cursor-pointer flex-wrap items-center gap-3">
                  <span className="font-semibold">{title}</span>
                  <span className="text-sm text-ink-soft">{fmtDate(s.created_at)}</span>
                  {g.kind === "sql" && <Tag tone={g.passed === g.total ? "teal" : "orange"}>{g.passed}/{g.total} hidden tests</Tag>}
                  {g.kind === "writing" && g.status === "graded" && <><Tag tone="purple">{g.total}/{g.max} rubric</Tag><AiLabel /></>}
                  {g.kind === "audit" && <Tag tone={g.ai_verified ? "purple" : "stale"}>{g.defects.filter((d) => d.fixed).length}/3 defects fixed</Tag>}
                  {g.kind === "code" && <Tag tone={g.assessment.passed ? "teal" : "orange"}>{g.assessment.score}/100 · {g.assessment.cases.filter((c) => c.status === "pass").length}/{g.assessment.cases.length} hidden checks</Tag>}
                  {viva && <Tag tone={viva.result.passed ? "purple" : "stale"}>viva {viva.result.total}/{viva.result.max ?? 18}{viva.result.passed ? " (pending review)" : ""}</Tag>}
                </summary>
                <div className="mt-4 grid gap-3 text-sm">
                  {g.kind === "sql" && (
                    <>
                      {isOwner && <pre className="mono overflow-x-auto rounded-[18px] bg-peach p-4 text-xs">{s.answer}</pre>}
                      <ul className="grid gap-1">{g.tests.map((t) => <li key={t.id}>{t.status === "pass" ? "✓" : t.status === "skipped" ? "–" : "✗"} {t.title} <span className="text-ink-soft">({t.competencies.map((c) => COMPETENCY_LABELS[c] ?? c).join(", ") || "end-to-end"})</span></li>)}</ul>
                    </>
                  )}
                  {g.kind === "writing" && <>{isOwner && <p className="whitespace-pre-wrap rounded-[18px] bg-peach p-4">{s.answer}</p>}{g.criteria?.map((c) => <p key={c.id}>{c.label}: <b>{c.score ?? "–"}/2</b></p>)}</>}
                  {g.kind === "code" && (
                    <>
                      <p className="text-ink-soft">{g.assessment.assessment_id} v{g.assessment.version} · {g.assessment.suite_version} · executed by {g.assessment.executor}</p>
                      <ul className="grid gap-1">{g.assessment.cases.map((c) => <li key={c.id}>{c.status === "pass" ? "✓" : c.status === "skipped" ? "–" : "✗"} {c.title} <span className="text-ink-soft">({c.competencies.map((x) => COMPETENCY_LABELS[x] ?? x).join(", ") || c.category})</span></li>)}</ul>
                    </>
                  )}
                  {g.kind === "audit" && g.defects.map((d) => <p key={d.id}>{d.id} {d.title}: {d.fixed ? "fixed" : "not fixed"}, {d.found_unaided ? "found unaided" : d.found ? "found after hint" : "not found"}</p>)}
                </div>
              </details>
            );
          })}
          {!subs.length && <p className="text-ink-soft">No artefacts yet.</p>}
        </div>
      </Section>

      <Section title="Methodology" kicker="How to read this">
        <div className="grid grid-cols-1 gap-3 text-sm text-ink-soft md:grid-cols-2">
          <p><b className="text-ink">L1</b>: every hidden check for the competency passed in a foundation assessment. <b className="text-ink">L2</b>: the same on a representative, intermediate assessment with data the student never saw. <b className="text-ink">L3</b>: L2 plus a viva defending that work, accepted by a human reviewer. Each claim has an id that can be checked against the current evidence at <span className="mono">/api/passport/verify</span>.</p>
          <p>Grading, levels and readiness are decided by versioned rules over accepted evidence. AI-scored work (vivas, written notes) never counts until a person reviews it. Withdrawn evidence stops supporting a claim immediately. This is evidence of specific competencies against defined requirements, not a hiring guarantee or identity verification.</p>
        </div>
      </Section>
    </div>
  );
}
