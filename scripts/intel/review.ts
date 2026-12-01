/**
 * Human review of generated proposals. Nothing becomes "accepted"/"human_verified" any other way.
 *
 *   pnpm intel:review list [--scheme esco_skill] [--subject sql]
 *   pnpm intel:review accept <mapping id> --reviewer "Name" [--relation close|narrow|broad|related|exact] [--note "..."]
 *   pnpm intel:review reject <mapping id> --reviewer "Name" [--note "..."]
 *   pnpm intel:review verify-nco <code> --reviewer "Name" [--note "checked against PDF p. N"]
 *
 * Only a person may pass --reviewer; "exact" can only be set here, never by the generator.
 */
import path from "node:path";
import { mappingId, review, type MappingFile, type Relation } from "@/lib/intel/competency/mappings";
import type { NcoRecord } from "@/lib/intel/providers/nco";
import { p, readJson, writeJson } from "@/lib/intel/store";

const FILE = path.join(process.cwd(), "data", "competency", "mappings.json");
const [cmd, id] = process.argv.slice(2);
const opt = (n: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : undefined; };
const today = new Date().toISOString().slice(0, 10);

if (cmd === "list") {
  const f = readJson<MappingFile>(FILE, { schema: "meritly.mappings/1", notes: "", mappings: [] });
  for (const m of f.mappings.filter((x) => (!opt("--scheme") || x.scheme === opt("--scheme")) && (!opt("--subject") || x.subject_id === opt("--subject"))))
    console.log(`${m.status.padEnd(8)} ${m.relation.padEnd(7)} ${m.confidence.toFixed(2)}  ${mappingId(m)}  "${m.target_label}"  (${m.evidence})`);
} else if (cmd === "accept" || cmd === "reject") {
  const reviewer = opt("--reviewer");
  if (!id || !reviewer) throw new Error("usage: accept|reject <mapping id> --reviewer \"Name\"");
  const f = readJson<MappingFile>(FILE, { schema: "meritly.mappings/1", notes: "", mappings: [] });
  writeJson(FILE, review(f, id, cmd === "accept" ? "accepted" : "rejected", reviewer, opt("--note") ?? null, today, opt("--relation") as Relation | undefined));
  console.log(`[review] ${id}: ${cmd}ed by ${reviewer}`);
} else if (cmd === "verify-nco") {
  const reviewer = opt("--reviewer");
  if (!id || !reviewer) throw new Error("usage: verify-nco <code> --reviewer \"Name\"");
  const file = p("reference", "nco2015", "records.json");
  const f = readJson<{ records: NcoRecord[] }>(file, { records: [] });
  const r = f.records.find((x) => x.code === id);
  if (!r) throw new Error(`no NCO record ${id}`);
  r.review = { status: "human_verified", by: reviewer, at: today, note: opt("--note") ?? `Checked against PDF page ${r.source.pdf_page}` };
  writeJson(file, f);
  console.log(`[review] NCO ${id} "${r.title}" verified by ${reviewer}`);
} else {
  console.log("commands: list | accept <id> | reject <id> | verify-nco <code>   (see header of scripts/intel/review.ts)");
}
