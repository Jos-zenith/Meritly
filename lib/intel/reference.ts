/**
 * Loads the committed reference data (ESCO, NCO 2015, O*NET) for the pipeline.
 * Missing reference data is not an error: matches are simply null.
 */
import fs from "node:fs";
import path from "node:path";
import type { EscoOccupation } from "@/lib/intel/providers/esco";
import type { NcoRecord } from "@/lib/intel/providers/nco";
import type { ReferenceIndex } from "@/lib/intel/pipeline/classify";
import { p, readJson } from "./store";

/**
 * Reference occupations per Meritly pathway, chosen from ESCO search results on 30 Nov 2026.
 * `relation` is a PROPOSAL (SKOS-style) until a person reviews it in data/competency/mappings.json.
 */
export const REFERENCE_OCCUPATIONS: { pathway: string; uri: string; relation: "close" | "broad" | "narrow" | "related"; reason: string }[] = [
  { pathway: "data_analyst", uri: "http://data.europa.eu/esco/occupation/d3edb8f8-3a06-47a0-8fb9-9b212c006aa2", relation: "close", reason: "ESCO 'data analyst'" },
  { pathway: "data_analyst", uri: "http://data.europa.eu/esco/occupation/fe0fa514-b48d-4a53-9757-a283c0baacf0", relation: "related", reason: "'ICT business analyst': business-facing analysis roles" },
  { pathway: "data_analyst", uri: "http://data.europa.eu/esco/occupation/ac8b3cd1-a127-4e6a-8208-5cfcf7111955", relation: "related", reason: "'statistician': statistics-heavy analyst roles" },
  { pathway: "ml_engineer", uri: "http://data.europa.eu/esco/occupation/35553663-deab-4d9a-bf22-15c1625d28e8", relation: "close", reason: "ESCO 'artificial intelligence engineer'" },
  { pathway: "ml_engineer", uri: "http://data.europa.eu/esco/occupation/258e46f9-0075-4a2e-adae-1ff0477e0f30", relation: "related", reason: "'data scientist': Indian 'Data Scientist' postings overlap the AI/ML pathway" },
  { pathway: "ml_engineer", uri: "http://data.europa.eu/esco/occupation/1c5a45b9-440e-4726-b565-16a952abd341", relation: "narrow", reason: "'computer vision engineer': a specialisation" },
  { pathway: "backend_dev", uri: "http://data.europa.eu/esco/occupation/f2b15a0e-e65a-438a-affb-29b9d50b77d1", relation: "broad", reason: "'software developer': broader than backend" },
  { pathway: "backend_dev", uri: "http://data.europa.eu/esco/occupation/a7c1d23d-aeca-4bee-9a08-5993ed98b135", relation: "related", reason: "'ICT system developer'" },
  { pathway: "backend_dev", uri: "http://data.europa.eu/esco/occupation/b11e1742-5e28-4270-b081-b0193d85ee7d", relation: "related", reason: "'database developer'" },
  { pathway: "frontend_fullstack", uri: "http://data.europa.eu/esco/occupation/c40a2919-48a9-40ea-b506-1f34f693496d", relation: "close", reason: "ESCO 'web developer'" },
  { pathway: "frontend_fullstack", uri: "http://data.europa.eu/esco/occupation/866c7813-2c03-47d7-9bdc-192cfbace57c", relation: "close", reason: "ESCO 'user interface developer'" },
];


export function latestEscoDir(): string | null {
  const dir = p("reference", "esco");
  if (!fs.existsSync(dir)) return null;
  const v = fs.readdirSync(dir).filter((d) => /^v\d/.test(d)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).pop();
  return v ? path.join(dir, v) : null;
}

export function loadEscoOccupations(): EscoOccupation[] {
  const d = latestEscoDir();
  return d ? readJson<{ occupations: EscoOccupation[] }>(path.join(d, "occupations.json"), { occupations: [] }).occupations : [];
}

export function loadNco(): NcoRecord[] {
  return readJson<{ records: NcoRecord[] }>(p("reference", "nco2015", "records.json"), { records: [] }).records;
}

export function loadReferenceIndex(): ReferenceIndex {
  return {
    esco: loadEscoOccupations().map((o) => ({ uri: o.uri, label: o.label, code: o.code, version: o.version, labels: [o.label, ...o.alt_labels] })),
    nco: loadNco().filter((r) => r.level === "occupation" && r.extraction.confidence !== "low").map((r) => ({ code: r.code, title: r.title })),
  };
}
