/**
 * Persona 08 AI reliability: failure modes not covered by tests/ai (Persona 05). A hanging
 * provider is bounded by the router's own deadline (QA-006), and a provider outage in the middle
 * of a viva leaves the submission, evidence and earlier turns exactly as they were.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod/v4";
import { setProviderForTests, type ModelProvider } from "@/lib/ai/provider";
import { CALL_DEADLINE_MS, callStructured, LlmUnavailable } from "@/lib/llm/client";
import { setLlmStore } from "@/lib/llm/store";
import { LocalRepo } from "@/lib/db/local";
import { ownerScoped } from "@/lib/db/scoped";
import type { Profile } from "@/lib/db/types";
import { answerViva, nextVivaQuestion, startViva } from "@/lib/services/actions";
import { REF_T1 } from "@/lib/tasks/quickkart/reference";
import { FakeProvider, fenced, MemStore, unnumber } from "../ai/fake-provider";

const hanging: ModelProvider = {
  name: "hanging",
  configured: () => true,
  structured: () => new Promise(() => undefined),
  async *streamText() { await new Promise(() => undefined); return { usage: { input_tokens: 0, output_tokens: 0 }, model: "x", stopReason: null }; },
} as unknown as ModelProvider;

afterEach(() => { setProviderForTests(null); vi.useRealTimers(); });

describe("router deadline", () => {
  it("a provider that never answers is cut off at the deadline as provider_error, logged as a timeout, without trying past it", async () => {
    vi.useFakeTimers();
    const store = new MemStore();
    setLlmStore(store);
    setProviderForTests(hanging);
    const call = callStructured({ callType: "jd_interpretation", promptVersion: "qa@1", system: "s", user: "u", schema: z.object({ a: z.string() }), cache: false });
    const settled = call.then(() => "resolved", (e) => e);
    await vi.advanceTimersByTimeAsync(CALL_DEADLINE_MS + 1000);
    const err = await settled;
    expect(err).toBeInstanceOf(LlmUnavailable);
    expect((err as LlmUnavailable).reason).toBe("provider_error");
    expect(store.log.some((e) => e.error_class === "timeout")).toBe(true);
    expect(CALL_DEADLINE_MS).toBeLessThan(60_000); // inside every AI route's maxDuration
  });
});

describe("provider outage in the middle of a viva", () => {
  const A = "aaaaaaaa-0000-4000-8000-00000000000a";
  const profile = { id: A, handle: "qa-outage", display_name: null, education: "BCA", year: 3, interests: [], claimed_skills: [], hours_per_week: 8, target_weeks: 12, target_role: "data_analyst", passport_public: false, created_at: "2026-11-30T00:00:00Z" } as unknown as Profile;

  it("answers after the outage fail cleanly; grading, evidence and earlier turns are unchanged", async () => {
    process.env.LOCAL_DB_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "meritly-qa-ai-"));
    setLlmStore(new MemStore());
    const local = new LocalRepo();
    await local.upsertProfile(profile);
    const grading = { kind: "sql", task_id: "t1_clean", passed: 5, total: 5, tests: [{ id: "t0", title: "No duplicate orders", checks: "", competencies: ["data_cleaning.dedup"], status: "pass", seeds: [], expected_sample: null, got_sample: null, diagnosis_hint: null, hint_source: null }] };
    const subId = await local.recordSubmission(A, null, { user_id: A, task_id: "t1_clean", kind: "sql", variant_seed: 1, answer: REF_T1.trim(), grading, meta: {} }, [
      { competency: "data_cleaning.dedup", level: 1, outcome: "passed", ai_verified: false, source_submission: null, source_kind: "sql", reason: "Passed", confidence: "high", assessed_at: "2026-11-30T00:00:00Z" },
    ]);
    const repo = ownerScoped(local, A, false);
    let down = false;
    setProviderForTests(new FakeProvider((r) => {
      if (down) return new Error("503 overloaded");
      if (/You are the examiner/.test(r.system)) {
        const line = unnumber(fenced(r.user, "submission")).split("\n").map((l) => l.trim()).filter((l) => l.length > 5)[1];
        return { parsed: { quote: line, question: `What does \`${line}\` do and why does the task need it?`, probes: "understanding" } };
      }
      const dims = [...r.user.matchAll(/- id: (\w+) \(/g)].map((m) => m[1]);
      const answer = fenced(r.user, "answer");
      return { parsed: { dimensions: dims.map((id) => ({ id, score: 2, evidence_quotes: [answer.split(" ").slice(0, 4).join(" ")], rationale: "r" })), clarity: 1, label: "strong", misconception: null } };
    }));
    const sub = (await local.getSubmission(subId))!;
    const v = await startViva(repo, A, subId);
    await nextVivaQuestion(repo, (await local.getViva(v.id))!, sub, A);
    await answerViva(repo, A, (await local.getViva(v.id))!, "My WHERE clause removes cancelled orders before DISTINCT runs.", A);
    const before = { sub: JSON.stringify(await local.getSubmission(subId)), evidence: JSON.stringify(await local.listEvidence(A)), turns: JSON.stringify((await local.getViva(v.id))!.turns) };

    down = true;
    let failure: unknown = null;
    try {
      await nextVivaQuestion(repo, (await local.getViva(v.id))!, sub, A);
      await answerViva(repo, A, (await local.getViva(v.id))!, "DISTINCT removes the duplicate order rows.", A);
    } catch (e) { failure = e; }

    // either a clean unavailable state or a grounded template fallback; never a fabricated score
    const after = (await local.getViva(v.id))!;
    expect(JSON.stringify(await local.getSubmission(subId))).toBe(before.sub);
    expect(JSON.stringify(await local.listEvidence(A))).toBe(before.evidence);
    expect(JSON.stringify(after.turns.slice(0, 1))).toBe(JSON.stringify(JSON.parse(before.turns).slice(0, 1)));
    for (const t of after.turns.slice(1) as unknown as { outcome: string; evaluation: unknown; question_source: string }[]) {
      expect(t.outcome).toBe("unavailable");
      expect(t.evaluation).toBeNull();
      expect(t.question_source).toBe("template");
    }
    expect((after.result as { passed?: boolean } | null)?.passed ?? false).toBe(false);
    if (failure) expect(failure).toBeInstanceOf(Error);
  });
});
