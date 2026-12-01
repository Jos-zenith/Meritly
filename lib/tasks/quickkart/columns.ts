/**
 * Public, client-safe QuickKart contract: result columns and table types.
 * Contains no grading logic (the oracle and hidden tests are server-only).
 */
import type { Cell } from "@/lib/grader/types";

export type { Cell };
export interface Table { columns: string[]; rows: Cell[][] }

export const T1_COLUMNS = ["order_id", "customer_id", "status", "created_at", "missing_customer"];
export const T2_COLUMNS = ["category", "net_revenue"];
export const T2_STRETCH_COLUMNS = ["prev_month_net_revenue", "mom_change"];
