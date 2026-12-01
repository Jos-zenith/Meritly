import { cn } from "@/lib/ui";

/** Provenance line shown beside every market statistic. */
export function SourceLine({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn("flex items-start gap-2 text-xs text-ink-soft", className)}>
      <span aria-hidden className="mt-[3px] inline-block h-2 w-2 shrink-0 rounded-full bg-teal" />
      <span>{text}</span>
    </p>
  );
}
