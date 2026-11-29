import type { EvidenceRow } from "@/lib/engine/types";
import type { Plan } from "@/lib/engine/roadmap";

export interface Profile {
  id: string;
  handle: string;
  display_name: string | null;
  education: string | null;
  year: number | null;
  interests: string[];
  claimed_skills: string[];
  hours_per_week: number;
  target_weeks: number | null;
  /** null = "Not sure" */
  target_role: string | null;
  passport_public: boolean;
  is_demo: boolean;
  created_at: string;
}

export interface Submission {
  id: string;
  user_id: string;
  task_id: string;
  kind: "sql" | "writing" | "audit" | "taste" | "project";
  variant_seed: number | null;
  answer: string;
  grading: unknown;
  meta: Record<string, unknown>;
  created_at: string;
}

export interface VivaTurn {
  n: number;
  perturbation: "change_constraint" | "predict_output" | "explain_failure";
  quote: string;
  question: string;
  question_source: "llm" | "template";
  answer: string | null;
  score: unknown | null;
}

export interface VivaSession {
  id: string;
  user_id: string;
  submission_id: string;
  turns: VivaTurn[];
  result: unknown | null;
  created_at: string;
}

export interface RoadmapRow {
  id: string;
  user_id: string;
  generated_at: string;
  plan: Plan & { phrasing?: Record<string, { title: string; why: string; deliverable: string }>; phrasing_source?: "llm" | "template"; role: string };
  based_on_snapshot: string | null;
  reason: string | null;
}

export type NewEvidence = Omit<EvidenceRow, "id" | "user_id">;
