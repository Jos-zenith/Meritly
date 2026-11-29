import type { Metadata } from "next";
import Link from "next/link";
import localFont from "next/font/local";
import "./globals.css";
import { getViewer } from "@/lib/db";
import { ExitDemo } from "@/components/session-buttons";

// Self-hosted (SIL OFL fonts from @fontsource) so builds never depend on a network font fetch.
const display = localFont({ src: [{ path: "./fonts/bricolage-grotesque-latin-700-normal.woff2", weight: "700" }, { path: "./fonts/bricolage-grotesque-latin-800-normal.woff2", weight: "800" }], variable: "--font-bricolage", display: "swap" });
const sans = localFont({ src: [{ path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400" }, { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500" }, { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600" }], variable: "--font-plex", display: "swap" });
const mono = localFont({ src: [{ path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400" }, { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500" }], variable: "--font-plex-mono", display: "swap" });

export const metadata: Metadata = {
  title: "Meritly · Aptitude meets applicability",
  description: "Real job descriptions become graded work samples. See where you stand, what to do next, and what you have proved.",
};

const NAV = [
  ["Discover", "/discover"],
  ["Market", "/market/data_analyst"],
  ["Assess", "/assess"],
  ["Gaps", "/gaps"],
  ["Roadmap", "/roadmap"],
  ["Passport", "/passport/me"],
] as const;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const viewer = await getViewer();
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body className="min-h-screen">
        {viewer.demo && (
          <div className="bg-ink px-4 py-2 text-center text-sm text-white">
            You are viewing <b>Priya&apos;s</b> account (read-only demo, produced by the real grading engine). <ExitDemo />
          </div>
        )}
        <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 pt-6 md:px-8">
          <Link href="/" className="flex items-center gap-2" aria-label="Meritly: Aptitude meets applicability">
            <span className="inline-block h-3.5 w-3.5 rounded-full bg-orange" aria-hidden />
            <span className="display text-2xl">Meritly</span>
            <span className="hidden border-l-[1.5px] border-line pl-3 text-xs font-medium tracking-wide text-ink-soft sm:inline">Aptitude meets applicability</span>
          </Link>
          <nav aria-label="Main" className="-mx-1 flex max-w-full gap-1 overflow-x-auto text-sm font-medium">
            {NAV.map(([label, href]) => (
              <Link key={href} href={href} className="rounded-full px-3 py-1.5 text-ink-soft hover:bg-white hover:text-ink">{label}</Link>
            ))}
            <Link href="/profile" className="rounded-full border-[1.5px] border-ink px-3 py-1 text-ink hover:bg-white">Profile</Link>
          </nav>
        </header>
        <main className="mx-auto max-w-6xl px-5 pb-24 pt-12 md:px-8 md:pt-16">{children}</main>
        <footer className="mx-auto max-w-6xl px-5 pb-10 text-sm text-ink-soft md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3 border-t-[1.5px] border-line pt-6">
            <span><b className="text-ink">Meritly</b> · Aptitude meets applicability. Evidence, not claims: grading is deterministic, and AI is labelled wherever it is used.</span>
            <Link href="/how-it-works" className="underline underline-offset-4">How scoring works</Link>
          </div>
        </footer>
      </body>
    </html>
  );
}
