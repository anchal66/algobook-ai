import { describe, expect, it } from "vitest";
import { alignInsightsWithProject } from "./insights-align";
import type { Insights } from "./schemas";

const plan = (over: Partial<Insights> = {}): Insights => ({
  totalRecommended: 30, easyCount: 18, mediumCount: 9, hardCount: 3, estimatedHoursPerWeek: 5,
  keyTopics: ["array", "two pointers", "sorting", "binary search", "matrix", "hash map"],
  milestones: [{ label: "Foundation", questionsTarget: 9, description: "" }, { label: "Intermediate", questionsTarget: 20, description: "" }, { label: "Advanced", questionsTarget: 30, description: "" }],
  tip: "",
  weeklyPlan: [{ week: 1, focus: ["array"], target: 7 }, { week: 2, focus: ["array", "sorting"], target: 7 }, { week: 3, focus: ["binary search", "matrix"], target: 8 }, { week: 4, focus: ["Two Pointers", "Hash Map"], target: 8 }],
  ...over,
});

describe("alignInsightsWithProject", () => {
  it("an arrays-only plan lists only arrays and its helper techniques", () => {
    const out = alignInsightsWithProject(plan(), { selectedTopics: ["array"], goalType: "daily-practice" });
    expect(out.keyTopics).toEqual(["array", "two pointers", "sorting", "hash map"]);
    expect(out.weeklyPlan.map((w) => w.focus)).toEqual([["array"], ["array", "sorting"], ["array"], ["array", "two pointers", "hash map"]]);
  });

  it("multi-topic focus: every week anchors on a chosen topic, rotating when the AI drifted", () => {
    const out = alignInsightsWithProject(plan({ weeklyPlan: [{ week: 1, focus: ["dynamic programming"], target: 5 }, { week: 2, focus: ["trie"], target: 5 }, { week: 3, focus: ["graph", "bfs"], target: 5 }] }), { selectedTopics: ["graph", "bfs", "dynamic programming"], goalType: "daily-practice" });
    expect(out.weeklyPlan.map((w) => w.focus)).toEqual([["dynamic programming"], ["bfs"], ["graph", "bfs"]]);
    expect(out.keyTopics.slice(0, 3)).toEqual(["graph", "bfs", "dynamic programming"]);
  });

  it("learn the basics plans no Hard problems; totals stay consistent", () => {
    const out = alignInsightsWithProject(plan(), { selectedTopics: [], goalType: "learn-basics" });
    expect(out.hardCount).toBe(0);
    expect(out.mediumCount).toBe(12);
    expect(out.totalRecommended).toBe(30);
    expect(out.keyTopics).toEqual(plan().keyTopics); // no focus: AI topics kept as-is
  });
});
