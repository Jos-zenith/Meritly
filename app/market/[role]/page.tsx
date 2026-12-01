import { notFound } from "next/navigation";
import { PageHeader, Section, Tag, Notice, DetLabel } from "@/components/ui/kit";
import { MarketExplorer } from "@/components/market-explorer";
import { PasteJD } from "@/components/paste-jd";
import { DemandTable, SegmentLinks } from "@/components/demand-table";
import { gapSegment, jdsFor, latestDiff, latestDiffV2, latestSnapshot, latestV2, pathwayReferences, snapshotsFor, sourceInfo } from "@/lib/services/market";
import { SourceLine } from "@/components/source-line";
import { sourceText } from "@/lib/source-text";
import { insights } from "@/lib/intel/market/insights";
import { SEGMENT_LABEL, THRESHOLDS, type Segment } from "@/lib/intel/market/demand";
import { ROLE_LABELS, ROLES, Role } from "@/lib/market/types";
import { fmtDate, ROLE_TONE } from "@/lib/ui";

export const dynamic = "force-dynamic";

const SEGMENTS: Segment[] = ["entry_plausible", "entry", "all"];
const SEG_SHORT: Record<Segment, string> = { entry_plausible: "Up to 2 years or unstated", entry: "Explicit entry level", all: "All levels" };

export default async function MarketPage({ params, searchParams }: { params: Promise<{ role: string }>; searchParams: Promise<{ segment?: string }> }) {
  const { role } = await params;
  const { segment: segParam } = await searchParams;
  if (!(ROLES as readonly string[]).includes(role)) notFound();
  const r = role as Role;
  const segment: Segment = SEGMENTS.includes(segParam as Segment) ? (segParam as Segment) : gapSegment(r);
  const v2 = latestV2(r, segment);
  const snap = latestSnapshot(r);
  const jds = jdsFor(r, segment);
  const src = sourceText(sourceInfo(r, segment));
  const gapSrc = sourceText(sourceInfo(r));
  const refs = pathwayReferences(r);

  if (!v2) return <LegacyMarket r={r} />;
  const diff = latestDiffV2(r, segment);
  const facts = insights(v2);
  const options = SEGMENTS.map((s) => { const x = latestV2(r, s); return { segment: s, label: SEG_SHORT[s], n: x?.n ?? 0, displayable: !!x?.displayable }; });
  const legacyShare = Object.keys(v2.inputs.licences).includes("unlicensed_scrape_legacy");

  return (
    <div>
      <PageHeader
        eyebrow="Market signal · competency demand"
        title={<>What {ROLE_LABELS[r]} jobs <span className={`text-${ROLE_TONE[r] === "ink" ? "ink" : ROLE_TONE[r] + "-ink"}`}>actually ask for</span></>}
        lead={<>Built from <b>{v2.n} unique {ROLE_LABELS[r]} postings</b> ({SEGMENT_LABEL[segment]}, India) posted {fmtDate(v2.window.from)} – {fmtDate(v2.window.to)}. Snapshot as of {fmtDate(v2.as_of)}. These are the postings Meritly collected, not the whole Indian job market.</>}
      >
        <div className="flex flex-wrap gap-2">
          <Tag tone="ink">Collected sample, not live</Tag>
          {legacyShare && <Tag tone="orange" title="LinkedIn's terms prohibit scraping. These postings are kept so existing numbers stay explainable and will be replaced by a licensed source.">Legacy scrape: licence not cleared</Tag>}
          <Tag tone="teal">Rule-extracted · {v2.versions.extractor}</Tag>
          <DetLabel />
        </div>
      </PageHeader>

      {r !== "data_analyst" && (
        <Notice tone="amber" title="Full assessment pathway coming" className="mb-12">
          Here&apos;s your market map and roadmap. Graded work samples exist today for Data Analyst only, so Meritly will not pretend to have assessed {ROLE_LABELS[r]} skills.
        </Notice>
      )}

      <Section kicker="Demand evidence" title="How often each competency appears">
        <div className="mb-6 grid gap-4">
          <SegmentLinks role={r} current={segment} options={options} />
          <SourceLine text={src} />
        </div>
        <ul className="mb-8 grid gap-2">
          {facts.map((f, i) => <li key={i} className={f.kind === "insufficient" ? "font-medium text-orange-ink" : ""}>{f.text}</li>)}
        </ul>
        <DemandTable snap={v2} />
        <p className="mt-3 text-xs text-ink-soft">
          A posting counts once per competency. Shares need n ≥ {THRESHOLDS.MIN_N}; the interval is a 95% Wilson interval. &quot;vs other roles&quot; = share here ÷ share in the other {v2.competencies[0]?.lift?.rest_n ?? "collected"} postings. Confidence combines sample size, number of supporting postings, match type and text completeness (hover for reasons).
          {v2.excluded.duplicate ? ` ${v2.excluded.duplicate} duplicate postings were excluded.` : ""}
        </p>
        {v2.cities.length > 0 && (
          <p className="mt-4 text-sm text-ink-soft">
            By city: {v2.cities.map((c) => `${c.city} ${c.n}${c.displayable ? "" : ""}`).join(" · ")}. City-level shares are shown only from {THRESHOLDS.MIN_N_CITY} postings{v2.cities.some((c) => c.displayable) ? "" : ": no city reaches that yet"}.
          </p>
        )}
      </Section>

      {snap && (
        <Section kicker="Gap engine input" title="Priority weights">
          <p className="mb-6 max-w-3xl text-sm text-ink-soft">The gap map orders your gaps with a priority weight computed on the {SEG_SHORT[gapSegment(r)].toLowerCase()} postings: required 1.0, preferred 0.5, mentioned 0.3, decayed by posting age (90 days). It orders gaps; it is not a demand score.</p>
          <MarketExplorer source={gapSrc} role={r} weights={snap.weights} jds={jds.map((j) => ({ id: j.id, title: j.title, company: j.company, location: j.location, posted_at: j.posted_at, retrieved_at: j.retrieved_at, url: j.url, excerpt: j.excerpt, method: j.extraction_method, required: j.mapped.required, preferred: j.mapped.preferred, salary: j.extraction.salary_text, responsibilities: (j.extraction.responsibilities ?? []).slice(0, 3) }))} jdCount={snap.jd_count} />
        </Section>
      )}

      <Section kicker="Reference taxonomies" title="How this pathway maps to official classifications">
        <p className="mb-4 max-w-3xl text-sm text-ink-soft">Reference classifications describe occupations; they are not evidence of what Indian employers ask for. These links are <b>proposed and not yet reviewed</b>.</p>
        <ul className="grid gap-1 text-sm">
          {refs.map((m) => <li key={m.id}><Tag tone="stale">{m.scheme.replace("_", " ")}</Tag> <span className="ml-1">{m.target_label}</span> <span className="text-ink-soft">· {m.relation} · {m.status} · {m.evidence}</span></li>)}
          {!refs.length && <li className="text-ink-soft">No mappings yet.</li>}
        </ul>
        <SourceLine className="mt-3" text="ESCO v1.2.1 © European Union, CC BY 4.0 (ec.europa.eu/esco). NCO 2015: Directorate General of Employment, Ministry of Labour & Employment, Government of India." />
      </Section>

      <Section kicker="The live AI moment" title="Paste a job description" className="mt-20">
        <PasteJD role={r} source={gapSrc} />
      </Section>

      <Section kicker="Snapshot history" title="What changed between collection batches">
        {diff ? (
          <div className="grid gap-3">
            <SourceLine text={`Compares snapshot ${diff.prev.id} (n = ${diff.prev.n}, batches ${diff.prev.inputs.batches.join(", ")}) with ${diff.next.id} (n = ${diff.next.n}). Both rounds were retrieved on 29 Nov 2026, about 30 minutes apart.`} />
            {!diff.comparable && <p className="text-orange-ink">{diff.reason}</p>}
            <p className="text-ink-soft">+{diff.new_postings} postings ({diff.prev.n} → {diff.next.n}).</p>
            <div className="flex flex-wrap gap-2">
              {diff.changes.slice(0, 10).map((c) => <Tag key={c.id} tone={c.delta_pp > 0 ? "teal" : "orange"} title={c.significant ? "intervals do not overlap" : "within sampling noise"}>{c.label} {Math.round(c.before * 100)}% → {Math.round(c.after * 100)}% ({c.delta_pp > 0 ? "+" : ""}{c.delta_pp} pp{c.significant ? "" : ", noise"})</Tag>)}
              {!diff.changes.length && <span className="text-ink-soft">No share moved by 5 percentage points or more.</span>}
            </div>
          </div>
        ) : <p className="text-ink-soft">One snapshot for this segment so far. A new collection batch produces a diff here.</p>}
      </Section>
    </div>
  );
}

/** Pre-intelligence-engine view, used only when no v2 snapshot exists. */
function LegacyMarket({ r }: { r: Role }) {
  const snap = latestSnapshot(r);
  const diff = latestDiff(r);
  const jds = jdsFor(r);
  const src = sourceText(sourceInfo(r));
  return (
    <div>
      <PageHeader eyebrow="Market signal · competency graph" title={`What ${ROLE_LABELS[r]} jobs actually ask for`} lead={snap ? `Built from ${snap.jd_count} JDs. Snapshot built ${fmtDate(snap.built_at)}.` : "No snapshot yet: run pnpm intel:refresh."} />
      {snap && <MarketExplorer source={src} role={r} weights={snap.weights} jds={jds.map((j) => ({ id: j.id, title: j.title, company: j.company, location: j.location, posted_at: j.posted_at, retrieved_at: j.retrieved_at, url: j.url, excerpt: j.excerpt, method: j.extraction_method, required: j.mapped.required, preferred: j.mapped.preferred, salary: j.extraction.salary_text, responsibilities: j.extraction.responsibilities.slice(0, 3) }))} jdCount={snap.jd_count} />}
      <Section kicker="Snapshot history" title="What changed since the last build">
        <p className="text-ink-soft">{diff ? `+${diff.new_jds} JDs since ${fmtDate(diff.from.built_at)}.` : `${snapshotsFor(r).length} snapshot so far.`}</p>
      </Section>
    </div>
  );
}
