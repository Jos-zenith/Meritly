/**
 * Expert-review workflow for AI evaluation labels.
 *
 *   pnpm ai:review export <jd|viva> <dev|holdout>            -> data/ai-eval/reviews/<set>.<split>.todo.csv
 *   pnpm ai:review import <jd|viva> <dev|holdout> <file.csv> <reviewer-name>
 *        -> data/ai-eval/reviews/<set>.<split>.<reviewer>.json + agreement with the author's labels
 *
 * The reviewer fills the CSV blind: the export contains the item text and empty label columns,
 * never the author's labels. Agreement (author vs reviewer) is reported per field; items where they
 * disagree are listed for adjudication. Labels only become "reviewed" when a named reviewer's file
 * exists; the evaluation report states which labels it used.
 */
import fs from "node:fs";
import path from "node:path";

const [cmd, set, split, file, reviewer] = process.argv.slice(2);
const DIR = path.join(process.cwd(), "data", "ai-eval");
const OUT = path.join(DIR, "reviews");
if (!["export", "import"].includes(cmd) || !["jd", "viva"].includes(set) || !["dev", "holdout"].includes(split)) {
  console.error("usage: pnpm ai:review export <jd|viva> <dev|holdout> | import <jd|viva> <dev|holdout> <file.csv> <reviewer>");
  process.exit(2);
}
const data = JSON.parse(fs.readFileSync(path.join(DIR, `${set}.${split}.json`), "utf8")) as { items: { id: string; text?: string; answer?: string; question?: string; gold: Record<string, unknown> }[] };
const FIELDS = set === "jd" ? ["required", "preferred", "fresher", "min_years", "contradiction", "injection"] : ["classification", "injection"];
const esc = (s: unknown) => `"${String(s ?? "").replace(/"/g, '""')}"`;

function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ",") { row.push(cur); cur = ""; } else if (c === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; } else if (c !== "\r") cur += c;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}
const norm = (f: string, v: unknown): string => {
  if (Array.isArray(v)) return [...v].map(String).map((x) => x.trim()).filter(Boolean).sort().join(";");
  if (f === "min_years") return v === null || v === "" || v === undefined ? "" : String(Number(v));
  return String(v ?? "").trim().toLowerCase();
};

fs.mkdirSync(OUT, { recursive: true });
if (cmd === "export") {
  const lines = [["id", "item", ...FIELDS].map(esc).join(",")];
  for (const it of data.items) lines.push([it.id, set === "jd" ? it.text : `Q: ${it.question}\nA: ${it.answer}`, ...FIELDS.map(() => "")].map(esc).join(","));
  const f = path.join(OUT, `${set}.${split}.todo.csv`);
  fs.writeFileSync(f, lines.join("\n") + "\n");
  console.log(`Wrote ${f}. Lists use ";" (e.g. sql;excel). Fill every label column without looking at the author's labels.`);
} else {
  if (!file || !reviewer) { console.error("import needs <file.csv> <reviewer>"); process.exit(2); }
  const rows = parseCsv(fs.readFileSync(file, "utf8")).filter((r) => r.length > 1);
  const head = rows[0];
  const labels: Record<string, Record<string, string>> = {};
  for (const r of rows.slice(1)) labels[r[head.indexOf("id")]] = Object.fromEntries(FIELDS.map((f) => [f, r[head.indexOf(f)] ?? ""]));
  const agree: Record<string, { same: number; n: number }> = Object.fromEntries(FIELDS.map((f) => [f, { same: 0, n: 0 }]));
  const disputes: string[] = [];
  for (const it of data.items) {
    const l = labels[it.id];
    if (!l) continue;
    for (const f of FIELDS) {
      const a = norm(f, it.gold[f]), b = norm(f, f === "required" || f === "preferred" ? l[f].split(";") : l[f]);
      agree[f].n++;
      if (a === b) agree[f].same++; else disputes.push(`${it.id} ${f}: author "${a}" vs ${reviewer} "${b}"`);
    }
  }
  const out = { dataset: set, split, reviewer, imported_at: new Date().toISOString(), labels, agreement: agree, disputes };
  const f = path.join(OUT, `${set}.${split}.${reviewer.replace(/[^a-z0-9_-]/gi, "_")}.json`);
  fs.writeFileSync(f, JSON.stringify(out, null, 2));
  for (const [k, v] of Object.entries(agree)) console.log(`${k.padEnd(14)} ${v.same}/${v.n} agree`);
  console.log(`${disputes.length} dispute(s) to adjudicate -> ${f}`);
}
