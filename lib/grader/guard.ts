/**
 * Read-only guard: only a single SELECT / WITH statement is allowed.
 * Every run also uses a fresh in-memory database, so this is defence in depth.
 */

const FORBIDDEN = [
  "insert", "update", "delete", "drop", "create", "alter", "attach", "detach",
  "pragma", "replace", "vacuum", "reindex", "analyze", "begin", "commit", "rollback",
  "savepoint", "release", "recursive", "load_extension", "truncate", "grant",
];

/** Remove comments and string/identifier literals so keyword checks see only SQL structure. */
export function stripSql(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/"(?:[^"]|"")*"/g, '""')
    .replace(/`[^`]*`/g, "``")
    .replace(/\[[^\]]*\]/g, "[]");
}

export type GuardResult = { ok: true; sql: string } | { ok: false; error: string };

export function guardSql(raw: string): GuardResult {
  const sql = raw.trim().replace(/;\s*$/, "");
  if (!sql) return { ok: false, error: "Query is empty." };
  if (sql.length > 20_000) return { ok: false, error: "Query is longer than 20,000 characters." };
  const bare = stripSql(sql).trim();
  if (bare.includes(";")) return { ok: false, error: "Only one statement is allowed. Remove the extra ';' statements." };
  const first = bare.match(/^\(*\s*([a-z_]+)/i)?.[1]?.toLowerCase();
  if (first !== "select" && first !== "with") {
    return { ok: false, error: "Only SELECT or WITH queries are allowed (no DDL or DML)." };
  }
  const lower = bare.toLowerCase();
  for (const kw of FORBIDDEN) {
    if (new RegExp(`\\b${kw}\\b`).test(lower)) {
      return { ok: false, error: `The keyword "${kw.toUpperCase()}" is not allowed. Queries must be read-only and non-recursive.` };
    }
  }
  return { ok: true, sql };
}
