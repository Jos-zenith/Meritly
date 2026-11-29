/**
 * "Not sure" discovery: three ~4-minute taste tasks, all deterministic.
 * Data = a tiny real SQL question (graded by the same sql.js harness),
 * Backend = read a JSON API response, ML = spot the misleading metric.
 * Ranking = 0.6 x performance + 0.4 x interest match (deterministic).
 */
import type { Role } from "@/lib/market/types";

export interface ChoiceQ { id: string; prompt: string; options: string[]; answer: number; why: string }

export interface TasteTask {
  id: string;
  role: Role;
  title: string;
  minutes: number;
  intro: string;
  artefact?: { kind: "json" | "matrix" | "sql"; content: string };
  questions: ChoiceQ[];
}

export const TASTE_SQL = {
  id: "taste_data",
  role: "data_analyst" as Role,
  title: "Count orders by status",
  minutes: 4,
  intro: "QuickKart's ops lead asks: how many orders are in each status? Write one SQL query against the orders table that returns status and the number of DISTINCT orders (some rows were ingested twice).",
  starter: "SELECT status, COUNT(*) AS orders\nFROM orders\nGROUP BY status;",
  columns: ["status", "orders"],
};

export const TASTE_BACKEND: TasteTask = {
  id: "taste_backend",
  role: "backend_dev",
  title: "Read an API response",
  minutes: 4,
  intro: "A mobile app calls POST /v1/orders and gets this response back.",
  artefact: {
    kind: "json",
    content: `HTTP/1.1 409 Conflict
Content-Type: application/json
Retry-After: 2

{
  "error": {
    "code": "IDEMPOTENCY_KEY_REUSED",
    "message": "A different request body was already sent with this Idempotency-Key.",
    "original_order_id": "ord_8F2K1",
    "request_id": "req_71c9"
  }
}`,
  },
  questions: [
    { id: "b1", prompt: "What does status 409 tell the client?", options: ["The server crashed", "The request conflicts with the current state of a resource", "The client is not logged in", "The order was created successfully"], answer: 1, why: "409 Conflict: the request clashes with existing state (here, a reused idempotency key)." },
    { id: "b2", prompt: "The user tapped 'Place order' twice. What should the app do with original_order_id?", options: ["Create a second order", "Show the order that already exists", "Retry forever", "Delete the original order"], answer: 1, why: "Idempotency keys exist so a retry returns the original result instead of creating a duplicate." },
    { id: "b3", prompt: "Which field should the app include when reporting this bug to the backend team?", options: ["Retry-After", "request_id", "Content-Type", "message"], answer: 1, why: "request_id lets the backend find this exact request in its logs." },
  ],
};

export const TASTE_ML: TasteTask = {
  id: "taste_ml",
  role: "ml_engineer",
  title: "Spot the misleading metric",
  minutes: 4,
  intro: "A fraud model was tested on 1,000 transactions (10 are fraud). Its confusion matrix:",
  artefact: {
    kind: "matrix",
    content: JSON.stringify({ labels: ["Predicted: not fraud", "Predicted: fraud"], rows: [["Actual: not fraud", 988, 2], ["Actual: fraud", 9, 1]] }),
  },
  questions: [
    { id: "m1", prompt: "The team reports '98.9% accuracy'. Why is that misleading?", options: ["Accuracy is always misleading", "Almost all transactions are not fraud, so predicting 'not fraud' scores high anyway", "The matrix has a typo", "Accuracy should be above 99.5%"], answer: 1, why: "With 99% negatives, a model that never flags fraud gets 99% accuracy." },
    { id: "m2", prompt: "What is the recall on fraud (fraud caught / all fraud)?", options: ["1 / 10 = 10%", "1 / 3 = 33%", "988 / 990", "98.9%"], answer: 0, why: "Recall = TP / (TP + FN) = 1 / (1 + 9) = 10%." },
    { id: "m3", prompt: "Which metric would you put in the headline instead?", options: ["Accuracy", "Recall (and precision) on the fraud class", "Number of rows", "Training time"], answer: 1, why: "For rare-event detection, per-class recall and precision show what the model actually catches." },
  ],
};

export const TASTE_CHOICE_TASKS = [TASTE_BACKEND, TASTE_ML];

export function scoreChoices(task: TasteTask, answers: Record<string, number>): { score: number; correct: number; total: number; feedback: { id: string; correct: boolean; why: string }[] } {
  const feedback = task.questions.map((q) => ({ id: q.id, correct: answers[q.id] === q.answer, why: q.why }));
  const correct = feedback.filter((f) => f.correct).length;
  return { score: Math.round((correct / task.questions.length) * 100), correct, total: task.questions.length, feedback };
}

export const INTEREST_OPTIONS = ["AI", "Problem solving", "Data & numbers", "Business", "Maths", "Building apps", "Systems & APIs", "Design & UI"] as const;

export const ROLE_INTERESTS: Record<Role, string[]> = {
  data_analyst: ["Data & numbers", "Business", "Problem solving", "Maths"],
  ml_engineer: ["AI", "Maths", "Data & numbers", "Problem solving"],
  backend_dev: ["Systems & APIs", "Building apps", "Problem solving"],
  frontend_fullstack: ["Design & UI", "Building apps"],
};

export function interestMatch(role: Role, interests: string[]): number {
  if (!interests.length) return 0;
  const hits = interests.filter((i) => ROLE_INTERESTS[role].includes(i)).length;
  return Math.round((hits / interests.length) * 100);
}

export interface RankedRole { role: Role; label: string; performance: number | null; interest: number; score: number; detail: string }

/** Deterministic ranking: 0.6 x performance + 0.4 x interest. Roles without a taste task rank on interest only (x0.4). */
export function rankRoles(perf: Partial<Record<Role, number>>, interests: string[], labels: Record<Role, string>): RankedRole[] {
  return (Object.keys(ROLE_INTERESTS) as Role[])
    .map((role) => {
      const p = perf[role] ?? null;
      const i = interestMatch(role, interests);
      const score = Math.round(0.6 * (p ?? 0) + 0.4 * i);
      const detail = `${p === null ? "no taste task result" : `taste task ${p}/100`}; interest match ${i}%`;
      return { role, label: labels[role], performance: p, interest: i, score, detail };
    })
    .sort((a, b) => b.score - a.score || a.role.localeCompare(b.role));
}
