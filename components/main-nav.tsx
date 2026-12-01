"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/ui";

const NAV = [
  ["Home", "/dashboard", ["/dashboard", "/journey"]],
  ["Discover", "/discover", ["/discover"]],
  ["Market", "/market/data_analyst", ["/market"]],
  ["Assess", "/assess", ["/assess", "/results", "/audit", "/viva"]],
  ["Gaps", "/gaps", ["/gaps"]],
  ["Roadmap", "/roadmap", ["/roadmap"]],
  ["Passport", "/passport/me", ["/passport", "/p/"]],
] as const;

/**
 * Main navigation. Same visual language as before (rounded pills, ink-soft text, white hover);
 * the current section uses the existing hover style and aria-current. Wraps instead of scrolling
 * on narrow screens so no destination is hidden off-screen.
 */
export function MainNav() {
  const path = usePathname() ?? "/";
  const active = (prefixes: readonly string[]) => prefixes.some((p) => path === p || path.startsWith(p.endsWith("/") ? p : `${p}/`) || path === p);
  return (
    <nav aria-label="Main" className="-mx-1 flex max-w-full flex-wrap gap-1 text-sm font-medium">
      {NAV.map(([label, href, prefixes]) => {
        const on = active(prefixes);
        return (
          <Link key={href} href={href} aria-current={on ? "page" : undefined}
            className={cn("inline-flex min-h-8 items-center rounded-full px-3 py-1.5 hover:bg-white hover:text-ink", on ? "bg-white text-ink" : "text-ink-soft")}>{label}</Link>
        );
      })}
      <Link href="/profile" aria-current={path.startsWith("/profile") ? "page" : undefined}
        className={cn("inline-flex min-h-8 items-center rounded-full border-[1.5px] border-ink px-3 py-1 text-ink hover:bg-white", path.startsWith("/profile") && "bg-white")}>Profile</Link>
    </nav>
  );
}
