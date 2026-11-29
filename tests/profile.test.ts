import { describe, expect, it } from "vitest";
import { parseProfileText } from "@/lib/engine/profile-parse";
import { rankRoles, scoreChoices, TASTE_ML } from "@/lib/tasks/taste";
import type { Taxonomy } from "@/lib/engine/graph";
import taxonomyJson from "@/data/taxonomy/skills.json";
import { ROLE_LABELS } from "@/lib/market/types";

const tax = taxonomyJson as Taxonomy;

describe("the brief's three sample inputs", () => {
  it("B.Tech CS 2nd year, interests AI and problem solving, skills Python and basic maths, goal Not sure", () => {
    const p = parseProfileText("B.Tech CS 2nd year, interests AI and problem solving, skills Python and basic maths, goal \"Not sure\"", tax);
    expect(p.year).toBe(2);
    expect(p.education).toMatch(/B\.Tech CS/i);
    expect(p.interests).toEqual(["AI", "Problem solving"]);
    expect(p.claimed_skills.sort()).toEqual(["math", "python"]);
    expect(p.target_role).toBe("not_sure");
  });
  it("Full Stack Developer with HTML, CSS and JS", () => {
    const p = parseProfileText("Full Stack Developer with HTML, CSS and JS", tax);
    expect(p.target_role).toBe("frontend_fullstack");
    expect(p.claimed_skills.sort()).toEqual(["html_css", "javascript"]);
  });
  it("AI/ML Engineer with Python and maths, 10 hours a week, 12 weeks", () => {
    const p = parseProfileText("AI/ML Engineer with Python and maths, 10 hours a week, 12 weeks", tax);
    expect(p.target_role).toBe("ml_engineer");
    expect(p.claimed_skills.sort()).toEqual(["math", "python"]);
    expect(p.hours_per_week).toBe(10);
    expect(p.target_weeks).toBe(12);
  });
});

describe("taste ranking", () => {
  it("0.6 x performance + 0.4 x interest, deterministic", () => {
    const r = rankRoles({ ml_engineer: 100, data_analyst: 67, backend_dev: 33 }, ["AI", "Problem solving"], ROLE_LABELS as never);
    expect(r[0].role).toBe("ml_engineer");
    expect(r[0].score).toBe(Math.round(0.6 * 100 + 0.4 * 100));
    expect(r.find((x) => x.role === "frontend_fullstack")!.performance).toBeNull();
  });
  it("scores choice questions deterministically", () => {
    expect(scoreChoices(TASTE_ML, { m1: 1, m2: 0, m3: 0 }).score).toBe(67);
  });
});
