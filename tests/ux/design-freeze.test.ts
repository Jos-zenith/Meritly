/**
 * Design freeze (Persona 07): fails if the protected palette, fonts or core component styles change.
 * The contract lives in docs/ux/DESIGN_SYSTEM.md. Changing anything here requires an explicit
 * product-owner decision, then updating this test and that document together.
 */
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const css = fs.readFileSync("app/globals.css", "utf8");
const layout = fs.readFileSync("app/layout.tsx", "utf8");
const kit = fs.readFileSync("components/ui/kit.tsx", "utf8");

describe("protected design system", () => {
  it("palette tokens are unchanged", () => {
    const tokens = Object.fromEntries([...css.matchAll(/--color-([a-z-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    expect(tokens).toEqual({
      peach: "#fdeee9", "peach-deep": "#f9ddd3", ink: "#141414", "ink-soft": "#4a3f3b", line: "#ebc9bd",
      orange: "#ec5323", "orange-ink": "#c63c10", amber: "#f4a41c", "amber-ink": "#9a5b00", teal: "#078f7c", "teal-ink": "#05705f",
      purple: "#8e2493", "purple-ink": "#7a1d7f", stale: "#9c8f8a",
    });
  });
  it("font families and weights are unchanged", () => {
    expect(css).toMatch(/--font-display: var\(--font-bricolage\)/);
    expect(css).toMatch(/--font-sans: var\(--font-plex\)/);
    expect(css).toMatch(/--font-mono: var\(--font-plex-mono\)/);
    for (const f of ["bricolage-grotesque-latin-800-normal", "ibm-plex-sans-latin-400-normal", "ibm-plex-mono-latin-400-normal"]) expect(layout).toContain(f);
    expect(css).toMatch(/\.display \{ font-family: var\(--font-display\); font-weight: 800; letter-spacing: -0\.025em; line-height: 0\.98; \}/);
  });
  it("card shape, offset shadow, tags, inputs and focus ring are unchanged", () => {
    expect(css).toMatch(/border-radius: 88px;\s*box-shadow: 11px 13px 0 0 var\(--c\);/);
    expect(css).toMatch(/\.pill-card\.sm \{ border-radius: 44px; box-shadow: 7px 9px 0 0 var\(--c\); \}/);
    expect(css).toMatch(/:focus-visible \{ outline: 3px solid var\(--color-orange\); outline-offset: 3px; border-radius: 12px; \}/);
    expect(css).toMatch(/border-radius: 999px; padding: 0\.12rem 0\.7rem; font-size: 0\.82rem;/);
    expect(css).toMatch(/\.soft-input \{\s*width: 100%; border: 1\.5px solid var\(--color-line\); border-radius: 22px;/);
  });
  it("button variants keep their colours and shape", () => {
    expect(kit).toContain(`variant === "primary" && "bg-orange text-white hover:bg-orange-ink"`);
    expect(kit).toContain(`variant === "outline" && "border-[1.5px] border-orange text-orange-ink hover:bg-white"`);
    expect(kit).toContain("rounded-full font-semibold uppercase tracking-[0.08em]");
  });
});
