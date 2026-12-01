/**
 * QA perf breakdown (Persona 08, local only): separates the local file store's cost from the
 * evidence engine's own compute, which is what carries over to a Supabase deployment.
 * Usage: pnpm tsx --conditions=react-server scripts/qa/perf-breakdown.ts
 */
import fs from "node:fs";
import path from "node:path";
import { adminRepo } from "@/lib/db";
import { studentEvidence } from "@/lib/evidence/service";
import type { Repo } from "@/lib/db/repo";

const file = path.join(process.env.LOCAL_DB_DIR || path.join(process.cwd(), ".data"), "db.json");
const ms = (t0: bigint) => Number(process.hrtime.bigint() - t0) / 1e6;
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function main() {
  const bytes = fs.statSync(file).size;
  const parse: number[] = [];
  for (let i = 0; i < 10; i++) { const t0 = process.hrtime.bigint(); JSON.parse(fs.readFileSync(file, "utf8")); parse.push(ms(t0)); }
  console.log(`local store: ${(bytes / 1e6).toFixed(1)} MB; one full read+parse (every repo call does this): median ${med(parse).toFixed(1)} ms`);

  // count store reads during one studentEvidence call
  const repo = adminRepo();
  let reads = 0;
  const orig = fs.readFileSync;
  (fs as { readFileSync: typeof fs.readFileSync }).readFileSync = ((...a: Parameters<typeof fs.readFileSync>) => { if (String(a[0]).endsWith("db.json")) reads++; return orig(...a); }) as typeof fs.readFileSync;
  const profiles = (JSON.parse(orig(file, "utf8")).profiles as { id: string }[]).slice(0, 40);
  const withStore: number[] = [];
  for (const p of profiles) { const pr = await repo.getProfile(p.id); if (!pr) continue; const t0 = process.hrtime.bigint(); await studentEvidence(repo, pr, "data_analyst"); withStore.push(ms(t0)); }
  (fs as { readFileSync: typeof fs.readFileSync }).readFileSync = orig;
  console.log(`studentEvidence via local store: median ${med(withStore).toFixed(1)} ms, ${(reads / withStore.length).toFixed(1)} full-store reads per call`);

  // same computation on pre-loaded data: the engine's own cost
  const engine: number[] = [];
  for (const p of profiles) {
    const pr = await repo.getProfile(p.id); if (!pr) continue;
    const [ledger, events, subs] = await Promise.all([repo.listEvidence(pr.id), repo.listEvidenceEvents(pr.id), repo.listSubmissions(pr.id)]);
    const mem = { listEvidence: async () => ledger, listEvidenceEvents: async () => events, listSubmissions: async () => subs } as unknown as Repo;
    const t0 = process.hrtime.bigint(); await studentEvidence(mem, pr, "data_analyst"); engine.push(ms(t0));
  }
  console.log(`studentEvidence engine only (data in memory): median ${med(engine).toFixed(2)} ms, max ${Math.max(...engine).toFixed(2)} ms`);
}
main().catch((e) => { console.error(e); process.exit(1); });
