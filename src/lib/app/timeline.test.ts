import { describe, expect, it } from "vitest";
import { projectTimeline, timelineLabels, yearsSpanned } from "./timeline";

// Local-time constructors so the tests hold in any timezone.
const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe("projectTimeline", () => {
  it("a new 30-day project is Day 1 of 30 with 30 days left", () => {
    const t = projectTimeline(new Date(at(2026, 11, 30, 10)), 30, at(2026, 11, 30, 10, 5));
    expect(t).toMatchObject({ day: 1, durationDays: 30, daysLeft: 30, ended: false, pct: 0 });
    expect(timelineLabels(t)).toEqual({ day: "Day 1 of 30", left: "30 days left" });
  });

  it("counts calendar days, not 24-hour periods", () => {
    // created at 23:50, viewed ten minutes later after midnight → Day 2
    expect(projectTimeline(new Date(at(2026, 11, 30, 23, 50)), 30, at(2026, 12, 1, 0, 0)).day).toBe(2);
    // created at 00:10, viewed at 23:59 the same day → still Day 1
    expect(projectTimeline(new Date(at(2026, 11, 30, 0, 10)), 30, at(2026, 11, 30, 23, 59)).day).toBe(1);
  });

  it("the last day says so, the day after has ended", () => {
    const last = projectTimeline(new Date(at(2026, 11, 1)), 10, at(2026, 11, 10));
    expect(last).toMatchObject({ day: 10, daysLeft: 1, ended: false });
    expect(timelineLabels(last).left).toBe("Last day");
    const after = projectTimeline(new Date(at(2026, 11, 1)), 10, at(2026, 11, 25));
    expect(after).toMatchObject({ day: 10, daysLeft: 0, ended: true, pct: 100 });
    expect(timelineLabels(after)).toEqual({ day: "10-day plan", left: "Ended" });
  });

  it("is robust to bad input", () => {
    expect(projectTimeline("not a date", 30, at(2026, 11, 30)).day).toBe(1);
    expect(projectTimeline(new Date(at(2026, 11, 30)), 0, at(2026, 11, 30)).durationDays).toBe(1);
    expect(projectTimeline(new Date(at(2026, 12, 5)), 30, at(2026, 11, 30)).day).toBe(1); // clock skew: never Day 0
  });
});

describe("yearsSpanned (activity across New Year)", () => {
  it("covers every calendar year since the project started", () => {
    expect(yearsSpanned(new Date(2026, 11, 20).toISOString(), new Date(2027, 0, 5))).toEqual([2026, 2027]);
    expect(yearsSpanned(new Date(2026, 5, 1).toISOString(), new Date(2026, 11, 1))).toEqual([2026]);
    expect(yearsSpanned("garbage", new Date(2026, 11, 1))).toEqual([2026]);
  });
});
