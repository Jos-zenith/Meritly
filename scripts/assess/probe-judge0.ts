/**
 * Probe the configured Judge0 instance(s):  pnpm assess:probe
 * Checks version (>= 1.13.1) and that network is disabled, then sends ONLY trivial programs to
 * confirm verdict classification. Never sends assessment code, hidden inputs or expected outputs.
 */
import { Judge0Executor, judge0ConfigFromEnv } from "@/lib/assessment/executors/judge0";
import { runToCompletion, type ExecJob } from "@/lib/assessment/executors/types";

const cfg = judge0ConfigFromEnv();
const ex = new Judge0Executor(cfg);
if (!ex.configured) { console.error("JUDGE0_URL / JUDGE0_EXTRA_URL not set."); process.exit(1); }

const limits = { cpu_seconds: 2, wall_seconds: 5, memory_kb: 128000, output_kb: 64 };
const PROBES: [string, string, string][] = [
  ["hello", "print(input()[::-1])", "ok"],
  ["syntax", "def f(:\n  pass", "compile_error"],
  ["crash", "raise ValueError('x')", "runtime_error"],
  ["tle", "while True: pass", "time_limit"],
  ["network", "import socket\ntry:\n  socket.create_connection(('1.1.1.1', 80), timeout=3); print('NETWORK_OPEN')\nexcept Exception as e: print('NETWORK_BLOCKED')", "ok"],
  ["output_flood", "import sys\nwhile True: sys.stdout.write('x'*65536)", "output_limit"],
];

async function main() {
let bad = 0;
for (const which of ["ce", "extra_ce"] as const) {
  if (!cfg[which]) continue;
  const v = await ex.verifyInstance(which);
  console.log(`${which}: Judge0 ${v.version} ${v.ok ? "OK" : "PROBLEMS: " + v.problems.join("; ")}`);
  if (!v.ok) bad++;
  const jobs: ExecJob[] = PROBES.map(([id, source]) => ({ id, source, stdin: "olleh\n", language_id: which === "ce" ? 100 : 31, instance: which, limits }));
  const { done, pending } = await runToCompletion(ex, jobs, { deadlineMs: 60_000 });
  for (const [id, , want] of PROBES) {
    const r = done.find((d) => d.id === id);
    const okv = r?.verdict === want && (id !== "network" || r.stdout.includes("NETWORK_BLOCKED"));
    if (!okv) bad++;
    console.log(`  ${id.padEnd(13)} ${r ? r.verdict : "pending"}${id === "network" && r ? ` ${r.stdout.trim()}` : ""} ${okv ? "✓" : `✗ (expected ${want})`} ${r?.time_ms ?? ""}ms`);
  }
  if (pending.length) console.log(`  still pending: ${pending.map((p) => p.id).join(", ")}`);
}
process.exit(bad ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
