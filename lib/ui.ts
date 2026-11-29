import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { RoleOrOther } from "@/lib/market/types";
import type { GapState } from "@/lib/engine/types";

export const cn = (...xs: ClassValue[]) => twMerge(clsx(xs));

export type ToneName = "ink" | "amber" | "teal" | "orange" | "purple" | "stale";

export const ROLE_TONE: Record<RoleOrOther, ToneName> = {
  data_analyst: "teal",
  backend_dev: "ink",
  ml_engineer: "purple",
  frontend_fullstack: "amber",
  other: "stale",
};

/** Evidence-state colours used consistently across gaps, passport, roadmap. */
export const STATE_TONE: Record<GapState | "defended", ToneName> = {
  strength: "teal",
  defended: "purple",
  weakness: "orange",
  unassessed: "amber",
  recalled: "amber",
  stale: "stale",
};

export const STATE_LABEL: Record<GapState, string> = {
  strength: "Applied",
  weakness: "Demonstrated weakness",
  unassessed: "Unassessed",
  recalled: "Recalled",
  stale: "Stale (> 60 days)",
};

export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "—";
