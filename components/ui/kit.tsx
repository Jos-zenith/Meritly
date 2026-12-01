/**
 * Meritly UI kit, derived from the reference pattern: stadium cards with a
 * solid offset shadow, outlined pill tags, outlined pill selects, solid pill CTA.
 */
import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/ui";

export type Tone = "ink" | "amber" | "teal" | "orange" | "purple" | "stale";

export function PillCard({ tone = "ink", size = "lg", href, className, children, ...rest }: { tone?: Tone; size?: "lg" | "md" | "sm"; href?: string; className?: string; children: ReactNode } & Omit<ComponentProps<"div">, "children">) {
  const cls = cn("pill-card", `tone-${tone}`, size !== "lg" && size, className);
  if (href) return <Link href={href} className={cn(cls, "block")}>{children}</Link>;
  return <div className={cls} {...rest}>{children}</div>;
}

/** Card heading. `as` sets the heading level for document structure; the styling is identical. */
export function CardTitle({ children, className, as: Tag = "h3" }: { children: ReactNode; className?: string; as?: "h2" | "h3" }) {
  return <Tag className={cn("card-title display text-[clamp(1.6rem,2.6vw,2.35rem)] text-center", className)}>{children}</Tag>;
}

export function Tag({ tone = "ink", solid, children, className, title }: { tone?: Tone; solid?: boolean; children: ReactNode; className?: string; title?: string }) {
  return <span title={title} className={cn("tag", `tone-${tone}`, solid && "solid", className)}>{children}</span>;
}

export function TagRow({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex flex-wrap justify-center gap-1", className)}>{children}</div>;
}

type BtnProps = { variant?: "primary" | "outline" | "ghost" | "ink"; size?: "md" | "lg" | "sm"; count?: number | string; className?: string; children: ReactNode };
const btnCls = ({ variant = "primary", size = "md", className }: Omit<BtnProps, "children" | "count">) =>
  cn(
    "inline-flex items-center justify-center gap-3 rounded-full font-semibold uppercase tracking-[0.08em] transition-[transform,background] active:translate-y-px disabled:opacity-50 disabled:pointer-events-none",
    size === "lg" && "px-9 py-4 text-base",
    size === "md" && "px-7 py-3 text-sm",
    size === "sm" && "px-4 py-1.5 text-xs",
    variant === "primary" && "bg-orange text-white hover:bg-orange-ink",
    variant === "ink" && "bg-ink text-white hover:bg-black",
    variant === "outline" && "border-[1.5px] border-orange text-orange-ink hover:bg-white",
    variant === "ghost" && "text-ink-soft hover:text-ink normal-case tracking-normal font-medium",
    className,
  );

const Count = ({ count }: { count?: number | string }) =>
  count === undefined ? null : <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold tracking-normal text-orange-ink">{count}</span>;

export function Button({ variant, size, count, className, children, ...rest }: BtnProps & Omit<ComponentProps<"button">, "children">) {
  return <button className={btnCls({ variant, size, className })} {...rest}>{children}<Count count={count} /></button>;
}

export function ButtonLink({ variant, size, count, className, children, href, ...rest }: BtnProps & { href: string } & Omit<ComponentProps<typeof Link>, "children" | "href">) {
  return <Link href={href} className={btnCls({ variant, size, className })} {...rest}>{children}<Count count={count} /></Link>;
}

export function PageHeader({ eyebrow, title, lead, children }: { eyebrow?: string; title: ReactNode; lead?: ReactNode; children?: ReactNode }) {
  return (
    <header className="mb-10 flex flex-col gap-4 md:mb-14">
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h1 className="display max-w-4xl text-[clamp(2.4rem,6vw,4.6rem)]">{title}</h1>
      {lead && <div className="max-w-2xl text-lg text-ink-soft">{lead}</div>}
      {children}
    </header>
  );
}

export function FilterBar({ children }: { children: ReactNode }) {
  return (
    <div className="mb-12 flex flex-col gap-3 md:flex-row md:items-center md:gap-6">
      <span className="eyebrow shrink-0 text-ink">Filter by</span>
      <div className="grid grid-cols-1 flex-1 gap-3 md:grid-cols-2">{children}</div>
    </div>
  );
}

/** Staggered overlapping columns, as in the reference layout. */
export function StaggerGrid({ children, cols = 3 }: { children: ReactNode[]; cols?: 2 | 3 }) {
  const columns: ReactNode[][] = Array.from({ length: cols }, () => []);
  children.forEach((c, i) => columns[i % cols].push(c));
  return (
    <>
      <div className={cn("hidden gap-x-3 md:grid", cols === 3 ? "md:grid-cols-3" : "md:grid-cols-2")}>
        {columns.map((col, ci) => (
          <div key={ci} className="flex flex-col" style={{ paddingTop: ci * 84 }}>
            {col.map((c, i) => (
              <div key={i} className={i ? "-mt-2" : ""} style={{ zIndex: i + 1, position: "relative" }}>{c}</div>
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-6 md:hidden">{children}</div>
    </>
  );
}

export function Notice({ tone = "ink", title, children, className }: { tone?: Tone; title?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <div className={cn("pill-card sm px-7 py-5", `tone-${tone}`, className)}>
      {title && <p className="card-title mb-1 font-semibold">{title}</p>}
      <div className="text-sm text-ink-soft">{children}</div>
    </div>
  );
}

export function AiLabel({ className }: { className?: string }) {
  return <Tag tone="purple" className={className} title="Scored by an LLM judge with verbatim-quote and double-judge guards. Not calibrated against human graders yet.">AI-assessed (uncalibrated beta)</Tag>;
}

export function DetLabel({ className }: { className?: string }) {
  return <Tag tone="teal" className={className} title="Computed by deterministic code: hidden tests, oracle, rules. No LLM involved.">Deterministic</Tag>;
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("skeleton h-4", className)} />;
}

export function Section({ title, kicker, children, className, action }: { title: ReactNode; kicker?: ReactNode; children: ReactNode; className?: string; action?: ReactNode }) {
  return (
    <section className={cn("mb-16", className)}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          {kicker && <p className="eyebrow mb-2">{kicker}</p>}
          <h2 className="display text-[clamp(1.7rem,3.2vw,2.5rem)]">{title}</h2>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}
