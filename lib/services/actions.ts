/**
 * Server-side flows. Route handlers call these; they write the append-only
 * evidence ledger only from engine outputs (never from client-sent scores).
 */
import "server-only";
import crypto from "node:crypto";
import { nodeRunner } from "@/lib/grader/runner-node";
import { gradeSqlTask, SqlGrading, visibleDataset } from "@/lib/grader/harness";
import { gradeAuditWitnesses } from "@/lib/grader/audit-witness";
import { rowsFromRubric, rowsFromSqlGrading, rowsFromViva, rowsFromVivaOutcome } from "@/lib/engine/evidence";
import { evaluateTurnV2, isV2, nextQuestionV2, vivaDone, vivaOutcome } from "@/lib/ai/viva/service";
import { capFor } from "@/lib/evidence/model";
import { schedule, replanReasons } from "@/lib/engine/roadmap";
import type { Repo } from "@/lib/db/repo";
import type { Profile, Submission, VivaSession, VivaTurn, RoadmapRow } from "@/lib/db/types";
import { SQL_TASKS, T2, T3, COMPETENCY_LABELS, SqlTask } from "@/lib/tasks/catalog";
import { t2VisibleOutput } from "./workspace";
import { AI_QUERY, auditVerified, DEFECTS, defectFound } from "@/lib/tasks/audit";
import { t3Facts } from "@/lib/tasks/t3-facts";
import { LlmUnavailable, FRIENDLY } from "@/lib/llm/client";
import { DomainError } from "@/lib/obs/log";
import { gradable } from "@/lib/assessment/private/quickkart";
import { judgeRubric, T3_CRITERIA, auditCriteria } from "@/lib/llm/prompts/rubric";
import { wordCount } from "@/lib/llm/guards";
import { phraseProject, phraseRoadmap, templatePhrase, PhraseItem } from "@/lib/llm/prompts/phrasing";
import { parseVivaQuestion, scoreVivaTurn, templateQuestion, VivaContext, vivaSchedule } from "@/lib/llm/prompts/viva";
import { ROLE_LABELS } from "@/lib/market/types";
import { latestSnapshot, taxonomy } from "./market";
import { userState } from "./state";
import type { Viewer } from "@/lib/db";

/** @deprecated use DomainError("forbidden", ...); kept so existing imports keep compiling. */
export class Forbidden extends DomainError { constructor(message: string) { super("forbidden", "forbidden", message); } }
export const assertWritable = (v: Viewer) => { if (v.readOnly || !v.userId) throw new Forbidden("This is a read-only demo account. Start your own session to submit work."); };

export const newSeed = () => crypto.randomInt(1, 2_000_000_000);

// ------------------------------------------------------------------ SQL

/**
 * OFFLINE ONLY (seed script, tests): grade with the legacy seed-derived hidden datasets and record
 * atomically. Student submissions go through lib/services/attempts.ts (server-issued attempts).
 */
export async function submitSql(repo: Repo, userId: string, task: SqlTask, sql: string, variantSeed: number, extra: { kind?: Submission["kind"]; meta?: Record<string, unknown> } = {}) {
  const grading = await gradeSqlTask(gradable(task.id), sql, variantSeed, nodeRunner);
  const kind = extra.kind ?? "sql";
  const evidence = grading.guard_error ? [] : rowsFromSqlGrading("", grading.competencies, grading.graded_at, kind === "project" ? "project" : "sql");
  const id = await repo.recordSubmission(userId, null, { user_id: userId, task_id: task.id, kind, variant_seed: variantSeed, answer: sql, grading, meta: extra.meta ?? {} }, evidence);
  return (await repo.getSubmission(id))!;
}

// ------------------------------------------------------------------ T3 writing

export interface WritingGrading {
  kind: "writing";
  status: "graded" | "ai_unavailable";
  unavailable_reason?: string;
  word_count: number;
  facts: ReturnType<typeof t3Facts>;
  criteria?: { id: string; label: string; competency: string; score: number | null; scores: [number | null, number | null]; evidence_quotes: string[]; rationale: string; quote_failed: boolean; deterministic_override?: string }[];
  total?: number;
  max?: number;
  confidence?: "medium" | "low";
  reasons?: string[];
  language_quality?: { score: number; note: string } | null;
  label: string;
  graded_at: string;
}

export async function submitT3(repo: Repo, userId: string, text: string, t2SubmissionId: string, sessionId: string) {
  const t2 = await repo.getSubmission(t2SubmissionId);
  if (!t2 || t2.user_id !== userId || t2.task_id !== T2.id) throw new Error("T3 needs one of your own T2 submissions.");
  const facts = t3Facts(visibleDataset(t2.variant_seed ?? 1));
  const wc = wordCount(text);
  const base = { kind: "writing" as const, word_count: wc, facts, label: "AI-assessed (uncalibrated beta)", graded_at: new Date().toISOString() };
  let grading: WritingGrading;
  try {
    const t2Out = await t2VisibleOutput(t2);
    const truth = `${facts.headline}\nDecomposition: ${facts.driver}\nPer-order component changes: items ${facts.components.items}, discount effect ${facts.components.discount}, refunds effect ${facts.components.refunds}.\nCategory net revenue Sep -> Oct: ${facts.by_category.map((c) => `${c.category} ${c.sep} -> ${c.oct}`).join("; ")}.\nStudent's own T2 output sample: ${JSON.stringify(t2Out ?? null)}\nWord count: ${wc} (limit ${T3.maxWords}).`;
    const r = await judgeRubric({ task: `Write <= ${T3.maxWords} words for QuickKart's ops head explaining the change. ${facts.headline}`, groundTruth: truth, studentText: text, criteria: T3_CRITERIA, sessionId, seed: t2.variant_seed ?? 1 });
    const criteria = r.criteria.map((c) => {
      const def = T3.criteria.find((x) => x.id === c.id)!;
      // Deterministic part of the "audience" criterion: over the word limit scores 0.
      if (c.id === "audience" && wc > T3.maxWords) return { ...c, label: def.label, competency: def.competency, score: 0, deterministic_override: `Over the ${T3.maxWords}-word limit (${wc} words): scored 0 by rule.` };
      return { ...c, label: def.label, competency: def.competency };
    });
    const total = criteria.reduce((s, c) => s + (c.score ?? 0), 0);
    grading = { ...base, status: "graded", criteria, total, max: r.max, confidence: r.confidence as "medium" | "low", reasons: r.reasons, language_quality: r.language_quality };
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    grading = { ...base, status: "ai_unavailable", unavailable_reason: e.message };
  }
  let evidence: ReturnType<typeof rowsFromRubric> = [];
  if (grading.status === "graded" && grading.criteria) {
    const per = new Map<string, { score: number; max: number }>();
    for (const c of grading.criteria) {
      const e = per.get(c.competency) ?? { score: 0, max: 0 };
      e.score += c.score ?? 0;
      e.max += 2;
      per.set(c.competency, e);
    }
    evidence = rowsFromRubric("", [...per].map(([competency, v]) => ({ competency, ...v })), grading.confidence === "low" ? "low" : "medium", grading.graded_at);
  }
  // Submission and evidence in one transaction.
  const id = await repo.recordSubmission(userId, null, { user_id: userId, task_id: T3.id, kind: "writing", variant_seed: t2.variant_seed, answer: text, grading, meta: { t2_submission: t2SubmissionId } }, evidence);
  return (await repo.getSubmission(id))!;
}

// ------------------------------------------------------------------ AI-output audit

export interface AuditGrading {
  kind: "audit";
  guard_error: string | null;
  defects: { id: string; title: string; fixed: boolean; found: boolean; found_unaided: boolean; hint_used: boolean; witness_seeds: { seed: number; pass: boolean }[]; explanation: string; explanation_score: number | null; explanation_quote_failed?: boolean }[];
  explanation_status: "graded" | "ai_unavailable" | "none";
  explanation_note: string | null;
  explanation_confidence: "medium" | "low" | null;
  ai_verified: boolean;
  rule: string;
  graded_at: string;
}

/** explanations are keyed by the LINE the student marked; the server maps marked lines to defects. */
export async function submitAudit(repo: Repo, userId: string, input: { sql: string; marks: number[]; explanations: Record<string, string>; hints_used: string[] }, sessionId: string) {
  const byDefect: Record<string, string> = {};
  for (const d of DEFECTS) {
    const lines = input.marks.filter((n) => defectFound(d, [n]));
    byDefect[d.id] = lines.map((n) => (input.explanations[String(n)] ?? "").trim()).filter(Boolean).join(" ").slice(0, 400);
  }
  const w = await gradeAuditWitnesses(input.sql, nodeRunner);
  const fixed: Record<string, boolean> = {}, unaided: Record<string, boolean> = {};
  for (const d of DEFECTS) {
    fixed[d.id] = !!w.witnesses.find((x) => x.defect === d.id)?.fixed;
    unaided[d.id] = defectFound(d, input.marks) && !input.hints_used.includes(d.id);
  }
  // LLM grades only whether each explanation states the correct consequence.
  const explained = DEFECTS.filter((d) => (byDefect[d.id] ?? "").trim().length > 5);
  let expScores: Record<string, number | null> = {};
  let expFailed: Record<string, boolean> = {};
  let status: AuditGrading["explanation_status"] = explained.length ? "graded" : "none";
  let note: string | null = null;
  let conf: AuditGrading["explanation_confidence"] = null;
  if (explained.length) {
    const text = explained.map((d) => `${d.id}: ${byDefect[d.id].trim()}`).join("\n");
    try {
      const r = await judgeRubric({ task: "Audit explanations: for each planted defect, does the student's one-line explanation state the correct consequence?", groundTruth: explained.map((d) => `${d.id} (${d.title}): ${d.consequence}`).join("\n"), studentText: text, criteria: auditCriteria(explained), sessionId, seed: input.marks.length + 3 });
      expScores = Object.fromEntries(r.criteria.map((c) => [c.id, c.score]));
      expFailed = Object.fromEntries(r.criteria.map((c) => [c.id, c.quote_failed]));
      conf = r.confidence as "medium" | "low";
      if (r.needs_review) note = `Needs human review: ${r.reasons.join(" ")}`;
    } catch (e) {
      if (!(e instanceof LlmUnavailable)) throw e;
      status = "ai_unavailable";
      note = e.message;
    }
  }
  const verified = auditVerified(fixed, unaided);
  const grading: AuditGrading = {
    kind: "audit",
    guard_error: w.guard_error,
    defects: DEFECTS.map((d) => ({
      id: d.id, title: d.title, fixed: fixed[d.id], found: defectFound(d, input.marks), found_unaided: unaided[d.id], hint_used: input.hints_used.includes(d.id),
      witness_seeds: w.witnesses.find((x) => x.defect === d.id)?.seeds ?? [], explanation: byDefect[d.id] ?? "", explanation_score: expScores[d.id] ?? null, explanation_quote_failed: expFailed[d.id],
    })),
    explanation_status: status,
    explanation_note: note,
    explanation_confidence: conf,
    ai_verified: verified,
    rule: "AI-verified requires all 3 defects fixed (witness datasets) and at least 2 found without a hint.",
    graded_at: new Date().toISOString(),
  };
  const evidence = verified ? [...new Set(DEFECTS.flatMap((d) => d.competencies))].map((competency) => ({
    competency, level: 0 as const, outcome: "verified" as const, ai_verified: true, source_submission: null, source_kind: "audit" as const,
    reason: `Audited an AI-written query: fixed ${DEFECTS.length}/3 defects (witness datasets), ${Object.values(unaided).filter(Boolean).length} found unaided`, confidence: "high" as const, assessed_at: grading.graded_at,
  })) : [];
  const id = await repo.recordSubmission(userId, null, { user_id: userId, task_id: "a1_revenue_audit", kind: "audit", variant_seed: null, answer: input.sql, grading, meta: { marks: input.marks, hints_used: input.hints_used } }, evidence);
  return (await repo.getSubmission(id))!;
}

export { AI_QUERY };

// ------------------------------------------------------------------ viva

export function vivaContext(sub: Submission): VivaContext {
  const task = SQL_TASKS[sub.task_id];
  const g = sub.grading as SqlGrading;
  return {
    submission: sub.answer,
    taskTitle: task?.title ?? sub.task_id,
    rules: task?.rules ?? [],
    tests: (g?.tests ?? []).filter((t) => t.status !== "skipped").map((t) => ({ title: t.title, status: t.status, hint: t.diagnosis_hint })),
  };
}

export async function startViva(repo: Repo, userId: string, submissionId: string): Promise<VivaSession> {
  const sub = await repo.getSubmission(submissionId);
  if (!sub || sub.user_id !== userId) throw new Error("Submission not found.");
  if (!SQL_TASKS[sub.task_id]) throw new Error("The viva defends graded SQL submissions.");
  const existing = (await repo.listVivas(userId)).find((v) => v.submission_id === submissionId && !v.result);
  if (existing) return existing;
  return repo.createViva({ user_id: userId, submission_id: submissionId, turns: [], result: null });
}

/** Append a verified question (LLM text if its quote is verbatim, else a grounded template). */
export async function recordQuestion(repo: Repo, viva: VivaSession, sub: Submission, rawLLM: string | null): Promise<VivaTurn> {
  const ctx = vivaContext(sub);
  const plan = vivaSchedule(ctx.tests.filter((t) => t.status === "fail").map((t) => t.title));
  const n = viva.turns.length + 1;
  const p = plan[n - 1];
  const parsed = rawLLM ? parseVivaQuestion(rawLLM, sub.answer) : null;
  const q = parsed ?? templateQuestion(ctx, p);
  const turn: VivaTurn = { n, perturbation: p, quote: q.quote, question: q.question, question_source: parsed ? "llm" : "template", answer: null, score: null };
  await repo.updateViva(viva.id, { turns: [...viva.turns, turn] });
  return turn;
}

/** viva@2: next adaptive question, or null when the viva is complete. Historical v1 vivas use recordQuestion. */
export async function nextVivaQuestion(repo: Repo, viva: VivaSession, sub: Submission, sessionId: string | null): Promise<VivaTurn | null> {
  const turn = await nextQuestionV2(sub, viva.turns, sessionId);
  if (!turn) return null;
  await repo.updateViva(viva.id, { turns: [...viva.turns, turn] });
  return turn;
}

export async function answerViva(repo: Repo, userId: string, viva: VivaSession, answer: string, sessionId: string) {
  const sub = (await repo.getSubmission(viva.submission_id))!;
  if (viva.turns.length && isV2(viva.turns)) {
    const cur0 = viva.turns[viva.turns.length - 1];
    if (!cur0 || cur0.answer) throw new Error("No open question.");
    const cur = await evaluateTurnV2(sub, viva.turns, answer, sessionId);
    const turns = [...viva.turns.slice(0, -1), cur];
    if (!vivaDone(turns)) {
      await repo.updateViva(viva.id, { turns });
      return { turn: cur, result: null };
    }
    const outcome = vivaOutcome(turns);
    let rows: ReturnType<typeof rowsFromVivaOutcome> = [];
    if (!outcome.unavailable) {
      rows = rowsFromVivaOutcome(await repo.listEvidence(userId), sub.id, outcome, new Date().toISOString());
      outcome.granted = rows.map((r) => r.competency);
    }
    await repo.finishViva(userId, viva.id, turns, outcome, rows);
    return { turn: cur, result: outcome };
  }
  const turns = [...viva.turns];
  const cur = turns[turns.length - 1];
  if (!cur || cur.answer) throw new Error("No open question.");
  cur.answer = answer.slice(0, 2000);
  try {
    cur.score = await scoreVivaTurn({ ctx: vivaContext(sub), quote: cur.quote, question: cur.question, answer: cur.answer, sessionId });
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    cur.score = { unavailable: e.message };
  }
  let result: VivaSession["result"] = null;
  if (turns.length >= 3) {
    const scored = turns.map((t) => t.score as { total?: number; confidence?: string; unavailable?: string } | null);
    const unavailable = scored.some((s) => !s || s.unavailable);
    const total = scored.reduce((a, s) => a + (s?.total ?? 0), 0);
    const low = unavailable || scored.some((s) => s?.confidence === "low");
    const passed = !unavailable && total >= 12 && !low;
    result = { total, max: 18, passed, confidence: low ? "low" : "medium", needs_review: low, unavailable, label: "AI-assessed (uncalibrated beta)", rule: "Pass = total >= 12/18 with no low-confidence turn; gives L3 for competencies at L2 on this submission." };
    let rows: ReturnType<typeof rowsFromViva> = [];
    if (!unavailable) {
      const ledger = await repo.listEvidence(userId);
      rows = rowsFromViva(ledger, sub.id, total, low ? "low" : "medium", new Date().toISOString());
      (result as Record<string, unknown>).granted = rows.map((r) => r.competency);
    }
    // Result and L3 evidence in one transaction; a repeated call is a no-op.
    await repo.finishViva(userId, viva.id, turns, result, rows);
  } else {
    await repo.updateViva(viva.id, { turns });
  }
  return { turn: cur, result };
}

// ------------------------------------------------------------------ roadmap

export async function currentRoadmap(repo: Repo, profile: Profile, opts: { force?: boolean; sessionId?: string; persist: boolean }) {
  const st = await userState(repo, profile);
  const latest = await repo.latestRoadmap(profile.id);
  const sameRole = latest?.plan.role === st.role;
  const reasons = latest && sameRole ? replanReasons(latest.plan, st.nodes, st.states, COMPETENCY_LABELS) : [];
  const hoursChanged = latest && (latest.plan.hours_per_week !== profile.hours_per_week || latest.plan.target_weeks !== (profile.target_weeks ?? null));
  if (hoursChanged) reasons.push(`Your weekly hours or timeline changed (${profile.hours_per_week} h/week${profile.target_weeks ? `, ${profile.target_weeks} weeks` : ""}).`);
  if (latest && !sameRole) reasons.push(`Your target role changed to ${ROLE_LABELS[st.role]}.`);
  const needNew = !latest || opts.force || reasons.length > 0;
  if (!needNew || !opts.persist) return { row: latest, reasons: needNew ? reasons : [], state: st, stale: needNew && !opts.persist };

  const targets = new Map(st.readiness.requirements.map((r) => [r.requirement.competency, r.requirement.target_level as number]));
  const plan = schedule({ gaps: st.gaps, taxonomy, hoursPerWeek: profile.hours_per_week, targetWeeks: profile.target_weeks, canReach: (taskId, c) => capFor(taskId, c) >= (targets.get(c) ?? 2) });
  const snap = latestSnapshot(st.role);
  const observed = observedFailures(await repo.listEvidence(profile.id));
  const items: PhraseItem[] = [...plan.items, ...plan.later].map((i) => ({ id: i.id, kind: i.kind, title: i.title, focus: i.focus, evidence_rule: i.evidence_rule, deliverable: i.deliverable, facts: i.facts.map((f, k) => ({ ...f, observed: f.state === "weakness" ? observed.get(i.targets[k] ?? "") ?? null : null })) }));
  let phrasing: Record<string, { title: string; why: string; deliverable: string }>;
  let source: "llm" | "template" = "template";
  try {
    const r = await phraseRoadmap(items.slice(0, 24), { roleLabel: ROLE_LABELS[st.role], jdCount: snap?.jd_count ?? 0, hoursPerWeek: profile.hours_per_week }, opts.sessionId);
    phrasing = Object.fromEntries(r.data.items.map((i) => [i.id, { title: i.title, why: i.why, deliverable: i.deliverable }]));
    for (const it of items) phrasing[it.id] ??= templatePhrase(it, snap?.jd_count ?? 0);
    source = "llm";
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    phrasing = Object.fromEntries(items.map((it) => [it.id, templatePhrase(it, snap?.jd_count ?? 0)]));
  }
  const reason = !latest ? "First roadmap from your current evidence." : opts.force && !reasons.length ? "Regenerated on request." : reasons.join(" ");
  const row = await repo.insertRoadmap({ user_id: profile.id, generated_at: new Date().toISOString(), plan: { ...plan, role: st.role, phrasing, phrasing_source: source }, based_on_snapshot: snap?.id ?? null, reason });
  return { row, reasons, state: st, stale: false };
}

/**
 * Observed behaviour per competency for recommendation reasons: the latest FAILED evidence row's
 * deterministic reason (which hidden checks failed). Facts only; no AI involved.
 */
export function observedFailures(ledger: { competency: string; outcome: string; reason: string; assessed_at: string; source_kind: string }[]): Map<string, string> {
  const out = new Map<string, string>();
  const latest = [...ledger].sort((a, b) => b.assessed_at.localeCompare(a.assessed_at));
  for (const r of latest) {
    if (out.has(r.competency) || !["sql", "project", "code"].includes(r.source_kind)) continue;
    if (r.outcome === "passed") { out.set(r.competency, ""); continue; }
    const m = r.reason.match(/among:\s*(.+)$/);
    if (r.outcome === "failed" && m) out.set(r.competency, `failed the hidden check(s): ${m[1].replace(/_/g, " ").slice(0, 120)}`);
  }
  for (const [k, v] of out) if (!v) out.delete(k);
  return out;
}

export type { RoadmapRow };

// ------------------------------------------------------------------ generated project

export async function generateProject(repo: Repo, profile: Profile, sessionId: string) {
  const st = await userState(repo, profile, "data_analyst");
  const target = st.gaps.find((g) => g.node.assessable && g.node.band === "High" && g.severity > 0.3) ?? st.gaps.find((g) => g.node.assessable && g.severity > 0);
  const comp = target?.node.id ?? "sql.aggregation_grain";
  const task = Object.values(SQL_TASKS).find((t) => gradable(t.id).tests.some((x) => x.competencies.includes(comp))) ?? T2;
  const seed = newSeed();
  const ds = visibleDataset(seed);
  const summary = `${ds.orders.length} order rows, ${ds.order_items.length} items, ${ds.refunds.length} refunds across September-October 2026 (seed ${seed}).`;
  let brief: { title: string; scenario: string; brief: string; deliverable: string };
  let source: "llm" | "template" = "template";
  try {
    brief = (await phraseProject({ competencyLabel: COMPETENCY_LABELS[comp] ?? comp, taskTitle: task.title, rules: task.rules, datasetSummary: summary }, sessionId)).data;
    source = "llm";
  } catch (e) {
    if (!(e instanceof LlmUnavailable)) throw e;
    brief = {
      title: `${task.title}: fresh data, new store`,
      scenario: `QuickKart's newest dark store just sent a fresh extract (${summary}). The ops team wants the same numbers, but nobody has checked this data yet.`,
      brief: `Practise ${COMPETENCY_LABELS[comp] ?? comp}: this dataset is new, so hard-coded answers fail. Re-derive the logic and watch for the traps the hidden tests check.`,
      deliverable: `A query that passes ${task.title}'s hidden tests on this new dataset.`,
    };
  }
  return repo.insertSubmission({ user_id: profile.id, task_id: task.id, kind: "project", variant_seed: seed, answer: "", grading: null, meta: { project: true, competency: comp, brief, brief_source: source, status: "open" } });
}

export { FRIENDLY };
