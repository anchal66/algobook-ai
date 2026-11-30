import { describe, expect, it } from "vitest";
import { projectProgress } from "./progress";

const day = (n: number) => new Date(2026, 10, n, 12).getTime(); // local noon, Nov n
const plan = { totalRecommended: 30, easyCount: 18, mediumCount: 9, hardCount: 3 };
const base = (over: Partial<{ solved: number; items: number; easy: number; medium: number; hard: number }> = {}, insights: unknown = plan) => ({
  createdAt: new Date(day(1)), durationDays: 30, insights,
  progress: { items: 1, solved: 0, easy: 0, medium: 0, hard: 0, ...over },
});

describe("projectProgress", () => {
  it("one solved problem is not 'Completed' (items grow one at a time)", () => {
    const p = projectProgress(base({ items: 1, solved: 1, easy: 1 }), day(1));
    expect(p).toMatchObject({ solved: 1, target: 30, pct: 3, done: false, onTrack: true });
  });

  it("pace is measured against the plan over calendar days, idle days included", () => {
    expect(projectProgress(base({ items: 3, solved: 3 }), day(16)).onTrack).toBe(false); // day 16: 15 expected
    expect(projectProgress(base({ items: 14, solved: 14 }), day(16)).onTrack).toBe(true); // within one of 15
    expect(projectProgress(base({ items: 3, solved: 3 }), day(16)).expectedSolved).toBe(15);
  });

  it("done when the plan is finished or the calendar is over", () => {
    expect(projectProgress(base({ items: 30, solved: 30 }), day(10)).done).toBe(true);
    expect(projectProgress(base({ items: 5, solved: 5 }), new Date(2026, 11, 20).getTime()).done).toBe(true);
  });

  it("without a plan there is no fake percent or pace", () => {
    const p = projectProgress(base({ items: 2, solved: 2 }, null), day(3));
    expect(p).toMatchObject({ target: null, pct: null, onTrack: null, done: false });
  });

  it("ring totals never fall below what is solved", () => {
    const p = projectProgress(base({ items: 6, solved: 6, hard: 5, easy: 1 }), day(5));
    expect(p.totals).toEqual({ Easy: 18, Medium: 9, Hard: 5 });
  });
});
