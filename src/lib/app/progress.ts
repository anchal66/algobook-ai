/**
 * A project's progress, computed where it is shown (header, cards, projects list) — 2026-11-30.
 *
 * Problems are added to a project one at a time ("next problem"), so `progress.items` is "problems added so far", not a
 * goal: measuring against it made every project 100 % / "Completed" after each accepted solve and kept it "On track"
 * forever. The goal is the AI plan's `totalRecommended` (per difficulty `easy/medium/hardCount`); pace is measured
 * against that goal over the project's calendar days, at read time, so idle days count too.
 */
import { projectTimeline, type ProjectTimeline } from "@/lib/app/timeline";

type Diff = "Easy" | "Medium" | "Hard";
export interface ProgressInput {
  createdAt: string | number | Date;
  durationDays: number;
  progress: { items: number; solved: number; easy: number; medium: number; hard: number };
  insights?: unknown;
}
export interface ProjectProgress {
  timeline: ProjectTimeline;
  solved: number;
  /** Plan goal (problems); null until the AI plan exists. */
  target: number | null;
  /** Percent of the goal; null without a plan. */
  pct: number | null;
  /** Plan finished or calendar over. */
  done: boolean;
  /** Pace against the goal; null without a plan (nothing to compare with). */
  onTrack: boolean | null;
  expectedSolved: number | null;
  /** Per-difficulty goal for rings (never below what is already solved). */
  totals: Record<Diff, number> | null;
}

function planTotals(insights: unknown): { total: number; byDiff: Record<Diff, number> } | null {
  if (!insights || typeof insights !== "object") return null;
  const i = insights as Record<string, unknown>;
  const n = (k: string) => (typeof i[k] === "number" && Number.isFinite(i[k]) ? Math.max(0, Math.round(i[k] as number)) : 0);
  const byDiff = { Easy: n("easyCount"), Medium: n("mediumCount"), Hard: n("hardCount") };
  const total = n("totalRecommended") || byDiff.Easy + byDiff.Medium + byDiff.Hard;
  return total > 0 ? { total, byDiff } : null;
}

export function projectProgress(p: ProgressInput, now: number): ProjectProgress {
  const timeline = projectTimeline(p.createdAt, p.durationDays, now);
  const solved = Math.max(0, p.progress.solved ?? 0);
  const plan = planTotals(p.insights);
  if (!plan) return { timeline, solved, target: null, pct: null, done: timeline.ended, onTrack: null, expectedSolved: null, totals: null };
  const pct = Math.min(100, Math.round((solved / plan.total) * 100));
  // expected by the end of yesterday: Day 1 expects nothing, the last day expects all but today's share
  const expectedSolved = timeline.ended ? plan.total : Math.floor((plan.total * (timeline.day - 1)) / timeline.durationDays);
  const totals = {
    Easy: Math.max(plan.byDiff.Easy, p.progress.easy ?? 0),
    Medium: Math.max(plan.byDiff.Medium, p.progress.medium ?? 0),
    Hard: Math.max(plan.byDiff.Hard, p.progress.hard ?? 0),
  };
  return { timeline, solved, target: plan.total, pct, done: timeline.ended || solved >= plan.total, onTrack: solved >= expectedSolved - 1, expectedSolved, totals };
}
