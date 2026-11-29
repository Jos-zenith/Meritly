import { notFound } from "next/navigation";
import { PageHeader, Section, Tag, Notice, DetLabel } from "@/components/ui/kit";
import { MarketExplorer } from "@/components/market-explorer";
import { PasteJD } from "@/components/paste-jd";
import { jdsFor, latestDiff, latestSnapshot, snapshotsFor } from "@/lib/services/market";
import { ROLE_LABELS, ROLES, Role } from "@/lib/market/types";
import { fmtDate, ROLE_TONE } from "@/lib/ui";

export function generateStaticParams() {
  return ROLES.map((role) => ({ role }));
}

export default async function MarketPage({ params }: { params: Promise<{ role: string }> }) {
  const { role } = await params;
  if (!(ROLES as readonly string[]).includes(role)) notFound();
  const r = role as Role;
  const snap = latestSnapshot(r);
  const jds = jdsFor(r);
  const diff = latestDiff(r);
  const history = snapshotsFor(r);
  const methods = snap ? Object.entries(snap.methods).map(([m, n]) => `${n} ${m === "llm" ? "LLM-extracted" : "rule-extracted"}`).join(", ") : "";
  const retrieved = jds.map((j) => j.retrieved_at.slice(0, 10)).sort();

  return (
    <div>
      <PageHeader
        eyebrow="Market signal · competency graph"
        title={<>What {ROLE_LABELS[r]} jobs <span className={`text-${ROLE_TONE[r] === "ink" ? "ink" : ROLE_TONE[r] + "-ink"}`}>actually ask for</span></>}
        lead={snap ? <>Built from <b>{snap.jd_count} fresher-level JDs</b> posted {fmtDate(snap.date_range?.from)} – {fmtDate(snap.date_range?.to)}, scraped from LinkedIn (retrieved {fmtDate(retrieved[0])}{retrieved.at(-1) !== retrieved[0] ? ` – ${fmtDate(retrieved.at(-1))}` : ""}). Snapshot built {fmtDate(snap.built_at)}.</> : "No snapshot yet: run pnpm market."}
      >
        {snap && (
          <div className="flex flex-wrap gap-2">
            <Tag tone="ink">Scraped snapshot, not live</Tag>
            <Tag tone="teal">{methods}</Tag>
            <DetLabel />
            <Tag tone="amber" title="weight = sum(r x a x decay) / sum(decay), r: required 1.0 / preferred 0.5 / mentioned 0.3, a: 1.5 if an assessment is disclosed, decay = exp(-age/90 days)">How weights are computed</Tag>
          </div>
        )}
      </PageHeader>

      {r !== "data_analyst" && (
        <Notice tone="amber" title="Full assessment pathway coming" className="mb-12">
          Here&apos;s your market map and roadmap. Graded work samples exist today for Data Analyst only, so Meritly will not pretend to have assessed {ROLE_LABELS[r]} skills.
        </Notice>
      )}

      {snap && <MarketExplorer role={r} weights={snap.weights} jds={jds.map((j) => ({ id: j.id, title: j.title, company: j.company, location: j.location, posted_at: j.posted_at, retrieved_at: j.retrieved_at, url: j.url, excerpt: j.excerpt, method: j.extraction_method, required: j.mapped.required, preferred: j.mapped.preferred, salary: j.extraction.salary_text, responsibilities: j.extraction.responsibilities.slice(0, 3) }))} jdCount={snap.jd_count} />}

      <Section kicker="The live AI moment" title="Paste a job description" className="mt-20">
        <PasteJD role={r} />
      </Section>

      <Section kicker="Snapshot history" title="What changed since the last build">
        {diff ? (
          <div className="grid gap-3">
            <p className="text-ink-soft">+{diff.new_jds} JDs since {fmtDate(diff.from.built_at)} ({diff.from.jd_count} → {diff.to.jd_count} JDs).</p>
            <div className="flex flex-wrap gap-2">
              {diff.changes.slice(0, 10).map((c) => <Tag key={c.skill} tone={c.delta > 0 ? "teal" : "orange"}>{c.label} {c.before} → {c.after} ({c.delta > 0 ? "+" : ""}{c.delta})</Tag>)}
              {!diff.changes.length && <span className="text-ink-soft">No skill weight moved by 3 or more points.</span>}
            </div>
          </div>
        ) : (
          <p className="text-ink-soft">{history.length} snapshot so far. Re-running <code className="mono">pnpm market</code> on newly scraped JDs produces a real diff here.</p>
        )}
      </Section>
    </div>
  );
}
