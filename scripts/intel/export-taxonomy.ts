/**
 *   pnpm intel:taxonomy   data/competency/model.json -> data/taxonomy/skills.json (generated)
 * The gap engine, roadmap and legacy extractor keep reading skills.json; this keeps one source of truth.
 */
import fs from "node:fs";
import path from "node:path";
import model from "@/data/competency/model.json";
import { parseModel, toLegacyTaxonomy } from "@/lib/intel/competency/model";

const out = path.join(process.cwd(), "data", "taxonomy", "skills.json");
const tax = toLegacyTaxonomy(parseModel(model));
fs.writeFileSync(out, JSON.stringify(tax, null, 1) + "\n");
console.log(`[taxonomy] ${tax.skills.length} skills from model ${tax.source_model} -> data/taxonomy/skills.json`);
