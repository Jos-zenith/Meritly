import { PROFICIENCY } from "@/lib/evidence/model";

/**
 * Plain-language explanation of L0–L3, read from the proficiency model (Persona 06) so the words
 * students see always match the rules that decide levels.
 */
export function LevelLegend({ className, compact = false }: { className?: string; compact?: boolean }) {
  const extra: Record<string, string> = {
    "0": "Nothing has been shown yet. This is not a sign that you can't do it.",
    "1": "You've shown it on a foundation task, or on a task that covers only part of the skill.",
    "2": "You solved a realistic task on data you had never seen, with every check for the skill passing.",
    "3": "L2, plus you explained and defended the same work in a viva that a reviewer accepted.",
  };
  return (
    <details className={className} open={!compact}>
      <summary className="cursor-pointer py-1 text-sm font-semibold underline underline-offset-4">What the levels mean</summary>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        {Object.entries(PROFICIENCY.levels).map(([n, l]) => (
          <div key={n} className="rounded-[18px] bg-white px-4 py-3">
            <dt className="font-semibold">L{n} · {l.name}</dt>
            <dd className="text-ink-soft">{extra[n]}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-ink-soft">Claimed or studied skills never count: only work Meritly has assessed does. Confidence (high / medium / low) is separate from the level: two independent passes raise it, a later failure lowers it.</p>
    </details>
  );
}
