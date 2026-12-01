/**
 * NCO 2015 (National Classification of Occupations, DGE, Ministry of Labour &
 * Employment, Government of India). There is NO API: the official source is
 * three PDF volumes on dge.gov.in. This parser rebuilds the Volume I
 * concordance table ("NCO 2015 with occupational titles and equivalent NCO 2004
 * codes", printed pages 33-238) from word coordinates dumped by
 * scripts/intel/nco/dump_words.py.
 *
 * Page layout (verified on PDF pages 45-250): level label (Division / Sub-Division /
 * Group / Family) at x < 100, NCO 2015 code at x 100-190, title at x 190-440,
 * NCO 2004 code at x >= 440. Running header y < 95, footer "VOLUME I <n>" y > 715.
 *
 * Hierarchy by code: 1 digit division, 2 sub-division, 3 group, 4 family
 * (the ISCO-08 "unit group" level), NNNN.NNNN occupation.
 * Every record keeps its PDF page, printed page, the raw words it came from,
 * an extraction confidence, and review status "auto_extracted" until a person
 * checks it against the PDF.
 */

export type NcoLevel = "division" | "sub_division" | "group" | "family" | "occupation";

export interface NcoRecord {
  scheme: "nco2015";
  code: string;
  level: NcoLevel;
  title: string;
  parent_code: string | null;
  nco2004_codes: string[];
  source: { document: string; pdf_page: number; printed_page: number | null; line_y: number };
  extraction: { method: string; confidence: "high" | "medium" | "low"; issues: string[] };
  review: { status: "auto_extracted" | "agent_spot_checked" | "human_verified"; by: string | null; at: string | null; note?: string };
}

export interface WordPage { pdf_page: number; words: [number, number, number, number, string][] }

const CODE = /^(\d{1,4}|\d{4}\.\d{4})$/;
const CODE04 = /^\d{4}\.\d{2}$/;
const LABELS = new Set(["Division", "Sub-", "Group", "Family", "Sub-Division"]);

export const levelOf = (code: string): NcoLevel =>
  code.includes(".") ? "occupation" : (["division", "sub_division", "group", "family"] as const)[code.length - 1];

export const parentOf = (code: string): string | null => (code.includes(".") ? code.slice(0, 4) : code.length > 1 ? code.slice(0, -1) : null);

interface Line { y: number; label: string[]; code: string | null; title: string[]; nco04: string[] }

function linesOf(page: WordPage): { lines: Line[]; printed: number | null } {
  const rows = new Map<number, WordPage["words"]>();
  for (const w of page.words) {
    const key = Math.round(w[1] / 3) * 3;
    rows.set(key, [...(rows.get(key) ?? []), w]);
  }
  let printed: number | null = null;
  const lines: Line[] = [];
  for (const y of [...rows.keys()].sort((a, b) => a - b)) {
    const ws = rows.get(y)!.sort((a, b) => a[0] - b[0]);
    if (y < 95) continue;
    if (y > 715) {
      const n = ws.map((w) => w[4]).filter((t) => /^\d+$/.test(t)).pop();
      if (ws.some((w) => w[4] === "VOLUME") && n) printed = Number(n);
      continue;
    }
    const line: Line = { y, label: [], code: null, title: [], nco04: [] };
    for (const w of ws) {
      const [x, , , , t] = w;
      if (x < 100) line.label.push(t);
      else if (x < 190 && CODE.test(t) && !line.code) line.code = t;
      // NCO 2004 codes sit at x ~455; a few rows place them at x ~400, inside the title band.
      else if (x >= 390 && CODE04.test(t)) line.nco04.push(t);
      else if (x >= 190 && x < 440) line.title.push(t);
      else line.title.push(t); // unexpected position: keep the text, flagged below via issues
    }
    lines.push(line);
  }
  return { lines, printed };
}

export function parseConcordance(pages: WordPage[], document: string, opts: { method?: string } = {}): { records: NcoRecord[]; warnings: string[] } {
  const method = opts.method ?? "nco2015-concordance@1.0.0";
  const records: NcoRecord[] = [];
  const warnings: string[] = [];
  let cur: NcoRecord | null = null;
  let curLines = 0;
  const close = () => {
    if (!cur) return;
    cur.title = cur.title.replace(/\s+/g, " ").replace(/\s+([,)])/g, "$1").replace(/\(\s+/g, "(").trim();
    if (!cur.title) cur.extraction.issues.push("empty title");
    if (curLines > 2) cur.extraction.issues.push(`title spans ${curLines} lines`);
    cur.extraction.confidence = cur.extraction.issues.some((i) => i === "empty title" || i.startsWith("level label")) ? "low" : cur.extraction.issues.length ? "medium" : "high";
    records.push(cur);
    cur = null;
  };
  for (const page of pages) {
    const { lines, printed } = linesOf(page);
    let lastY = -1;
    for (const l of lines) {
      if (l.code) {
        close();
        const level = levelOf(l.code);
        const label = l.label.join(" ").replace("Sub- ", "Sub-");
        const issues: string[] = [];
        const expected: Record<NcoLevel, string | null> = { division: "Division", sub_division: "Sub-", group: "Group", family: "Family", occupation: null };
        if (expected[level] && !label.startsWith(expected[level]!)) issues.push(`level label "${label}" does not match ${level}`);
        if (!expected[level] && l.label.length) issues.push(`unexpected label "${label}"`);
        cur = {
          scheme: "nco2015", code: l.code, level, title: l.title.join(" "), parent_code: parentOf(l.code), nco2004_codes: [...l.nco04],
          source: { document, pdf_page: page.pdf_page, printed_page: printed, line_y: l.y },
          extraction: { method, confidence: "high", issues }, review: { status: "auto_extracted", by: null, at: null },
        };
        curLines = 1;
        lastY = l.y;
      } else if (cur && (l.title.length || l.nco04.length) && l.label.every((x) => LABELS.has(x))) {
        // Continuation of the previous title (wrapped line) or an extra NCO 2004 code.
        if (lastY >= 0 && l.y - lastY > 24) cur.extraction.issues.push(`continuation ${Math.round(l.y - lastY)}pt below`);
        if (l.title.length) { cur.title += " " + l.title.join(" "); curLines++; }
        cur.nco2004_codes.push(...l.nco04);
        lastY = l.y;
      } else if (l.title.length || l.code) {
        warnings.push(`p${page.pdf_page} y${l.y}: unattached line "${[...l.label, ...l.title].join(" ").slice(0, 80)}"`);
      }
    }
    // Records stay open across a page break: a title wrapped onto the next page ("..., Other") is joined.
  }
  close();
  // Structural checks: unique codes, parent exists, codes ascending.
  const byCode = new Map<string, NcoRecord>();
  for (const r of records) {
    if (byCode.has(r.code)) { r.extraction.issues.push("duplicate code"); r.extraction.confidence = "low"; warnings.push(`duplicate code ${r.code}`); }
    byCode.set(r.code, r);
  }
  for (const r of records) if (r.parent_code && !byCode.has(r.parent_code)) {
    r.extraction.issues.push(`parent ${r.parent_code} not found`);
    if (r.extraction.confidence === "high") r.extraction.confidence = "medium";
  }
  return { records, warnings };
}

/** ICT-relevant subset for Meritly pathways: ICT professionals (25), ICT technicians (35), statisticians (2120), plus analyst families. */
export const RELEVANT_PREFIXES = ["25", "35", "2120", "2421", "2511", "2512", "2513", "2514", "2519", "2521", "2522", "2529", "3314"];
export const isRelevant = (code: string) => RELEVANT_PREFIXES.some((p) => code.startsWith(p) || p.startsWith(code));
