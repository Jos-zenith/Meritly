/**
 * pnpm ux:compare [before=baseline] [after=after] — compares the measured facts of two UX captures
 * (docs/ux/<label>/facts.json): pages with horizontal overflow, unnamed controls, heading skips,
 * small touch targets, console errors, multiple/zero h1. Prints a table and exits 1 if "after" is
 * worse than "before" on any measure.
 */
import fs from "node:fs";
import path from "node:path";

const [before = "baseline", after = "after"] = process.argv.slice(2);
const load = (l) => JSON.parse(fs.readFileSync(path.join("docs", "ux", l, "facts.json"), "utf8"));
const A = load(before), B = load(after);
const key = (f) => `${f.state}/${f.page}/${f.viewport}`;
const measures = {
  "horizontal overflow": (f) => (f.overflow_x ? 1 : 0),
  "unnamed controls": (f) => f.unnamed.filter((u) => !u.includes("ime-text-area")).length,
  "heading level skips": (f) => f.heading_skips.length,
  "targets < 24 px (mobile)": (f) => f.small_targets.length,
  "console errors (excl. expected 404)": (f) => f.console_errors.filter((e) => !(f.status === 404 && /404/.test(e))).length,
  "pages without exactly one h1": (f) => (f.h1 === 1 ? 0 : 1),
};
let worse = false;
console.log(`measure                               ${before.padStart(9)} ${after.padStart(9)}   (captures: ${A.length} → ${B.length})`);
for (const [name, fn] of Object.entries(measures)) {
  const common = A.filter((a) => B.some((b) => key(b) === key(a)));
  const a = common.reduce((s, f) => s + fn(f), 0);
  const b = B.filter((x) => common.some((c) => key(c) === key(x))).reduce((s, f) => s + fn(f), 0);
  const allB = B.reduce((s, f) => s + fn(f), 0);
  if (b > a) worse = true;
  console.log(`${name.padEnd(37)} ${String(a).padStart(9)} ${String(b).padStart(9)}   (all ${after} captures incl. new pages: ${allB})`);
}
const left = B.filter((f) => f.overflow_x || f.heading_skips.length || f.unnamed.some((u) => !u.includes("ime-text-area")));
if (left.length) { console.log("\nremaining:"); for (const f of left) console.log(`  ${key(f)}: ${[f.overflow_x && "overflow", ...f.heading_skips, ...f.unnamed].filter(Boolean).join(", ")}`); }
process.exit(worse ? 1 : 0);
