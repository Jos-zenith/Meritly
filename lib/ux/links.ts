/** Where a roadmap item leads (shared by the roadmap page and the Home dashboard). */
import type { PlanItem } from "@/lib/engine/roadmap";

export const taskHref = (it: Pick<PlanItem, "library_id" | "task_id">): string | null =>
  it.library_id === "prep.viva" ? "/assess"
    : it.library_id === "prep.jd_match" ? "/market/data_analyst"
      : it.library_id === "prep.passport" ? "/profile"
        : it.task_id ? (it.task_id === "a1_revenue_audit" ? `/audit/${it.task_id}` : `/assess/${it.task_id}`) : null;
