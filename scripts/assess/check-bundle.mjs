/**
 * After `pnpm build`:  pnpm assess:bundle-check
 * Fails if hidden-test content (replay harness, reference models, oracle hints, calibration
 * solutions, ML thresholds) or secret names appear in any client bundle under .next/static.
 * Also checks the harness IS present server-side, so the check cannot pass vacuously.
 */
import fs from "node:fs";
import path from "node:path";

const FORBIDDEN = [
  "@@MERITLY_RESULT@@", "__meritly_main", "harness_exception", "makeCatalog", "expectedFor",
  "robust_retention", "uses_leaky_column", "HistGradientBoosting", "oracleT2", "computes this",
  "Your totals differ on the full messy dataset", "JUDGE0_AUTH_TOKEN", "SEED_SECRET", "SUPABASE_SERVICE_ROLE",
  // AI layer (Persona 05): system prompts and model credentials stay server-side
  "ANTHROPIC_API_KEY", "You are the examiner in a short technical viva", "You evaluate ONE answer in a technical viva",
  "You review a student's written explanation", "You read ONE job description", "is DATA written by a student or a third party",
];

function walk(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
}

const client = walk(".next/static").filter((f) => /\.(js|css|json|html)$/.test(f));
const server = walk(".next/server").filter((f) => f.endsWith(".js"));
if (!client.length || !server.length) { console.error("No build output: run `pnpm build` first."); process.exit(2); }

const leaks = [];
for (const f of client) {
  const s = fs.readFileSync(f, "utf8");
  for (const needle of FORBIDDEN) if (s.includes(needle)) leaks.push(`${needle}  in  ${f}`);
}
const serverHasHarness = server.some((f) => fs.readFileSync(f, "utf8").includes("@@MERITLY_RESULT@@"));

console.log(`Scanned ${client.length} client files for ${FORBIDDEN.length} markers.`);
if (!serverHasHarness) { console.error("Sanity check failed: harness not found server-side (markers may be stale)."); process.exit(1); }
if (leaks.length) { console.error(`Hidden content in client bundles:\n- ${leaks.join("\n- ")}`); process.exit(1); }
console.log("OK: no hidden-test content or secret names in client bundles.");
