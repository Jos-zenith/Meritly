import type { TableName } from "@/lib/tasks/quickkart/generate";

export type Cell = string | number | null;

export interface SqlJob {
  id: string;
  schema: [string, (readonly [string, string])[]][];
  tables: Partial<Record<TableName, Cell[][]>>;
  sql: string;
  maxRows: number;
}

export type SqlResult =
  | { id: string; ok: true; columns: string[]; rows: Cell[][]; truncated: boolean; ms: number }
  | { id: string; ok: false; error: string; ms: number; timedOut?: boolean };

/** Anything that can execute a batch of jobs (Node worker on the server, Web Worker in the browser). */
export interface SqlRunner {
  run(jobs: SqlJob[], timeoutMs?: number): Promise<SqlResult[]>;
}

export const QUERY_TIMEOUT_MS = 2000;
export const MAX_ROWS = 5000;
