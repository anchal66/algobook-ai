/**
 * "Follow the learner's topics" (2026-11-30): whatever a project focuses on — one topic, a handful, every topic, or
 * nothing (AI-recommended) — every recommendation, warm-up, prerequisite redirect and reused pool problem stays inside
 * it, across practice states and many seeds.
 */
import { describe, expect, it } from "vitest";
import { recommendPure, type RecommendPureInput } from "./recommend";
import { CORE_TOPICS, fitsTopicScope, topicsInDescription } from "./topics";
import { TODAY, makeUser, practiced, skill, type UserOverrides } from "./_fixtures";

const SCOPES: Record<string, string[]> = {
  "one topic (array)": ["array"],
  "one advanced topic (graph)": ["graph"],
  "one deep topic (dynamic programming)": ["dynamic programming"],
  "three topics": ["string", "stack", "dynamic programming"],
  "four topics": ["tree", "bfs", "heap", "backtracking"],
  "every topic": [...CORE_TOPICS],
};

/** Learner situations that trigger every branch: brand new, beginner, weak topics, due reviews, interview prep, returning, mid-calibration. */
const LEARNERS: Record<string, UserOverrides> = {
  "brand new": {},
  "beginner": { experienceLevel: "beginner" },
  "weak spots": { stats: { totalSolved: 14, totalFailed: 9, lastActiveDate: TODAY }, topicSkills: { array: practiced(30), recursion: practiced(20), string: practiced(85) } },
  "reviews due": { stats: { totalSolved: 30, lastActiveDate: TODAY }, topicSkills: { array: practiced(70, { srs: { interval: 4, ease: 2.5, nextReview: "2026-09-01", reps: 2 } }), graph: practiced(60, { srs: { interval: 4, ease: 2.5, nextReview: "2026-09-02", reps: 2 } }), queue: practiced(65, { srs: { interval: 4, ease: 2.5, nextReview: "2026-09-03", reps: 2 } }) } },
  "interview prep": { goalType: "interview-prep", stats: { totalSolved: 40, lastActiveDate: TODAY }, topicSkills: { array: practiced(80), string: practiced(75) } },
  "returning after a break": { stats: { totalSolved: 20, lastActiveDate: "2026-08-01" }, topicSkills: { array: practiced(80), string: practiced(70), heap: practiced(30) } },
  "mid-calibration": { calibration: { complete: false, step: 1 }, stats: { totalSolved: 20, lastActiveDate: "2026-08-01" }, topicSkills: { string: practiced(80), "linked list": practiced(70) } },
  "no prerequisites yet": { stats: { totalSolved: 3, lastActiveDate: TODAY }, topicSkills: { matrix: skill({ attempts: 1 }) } },
};

const items = (tags: string[][]) => tags.map((t) => ({ tags: t, title: t.join(" "), difficulty: "Easy" as const, status: "solved" as const }));
const HISTORY = items([["array"], ["array", "hash map"], ["array"]]);

function run(scope: string[], user: UserOverrides, over: Partial<RecommendPureInput> = {}) {
  return recommendPure({
    user: makeUser(user), project: { experienceLevel: "intermediate", goalType: user.goalType ?? "daily-practice", selectedTopics: scope, templateId: null },
    existingItems: HISTORY, today: TODAY, ...over,
  });
}

describe("recommendations stay inside the project's focus topics", () => {
  for (const [scopeName, scope] of Object.entries(SCOPES)) {
    for (const [learnerName, learner] of Object.entries(LEARNERS)) {
      it(`${scopeName} · ${learnerName}`, () => {
        for (let seed = 0; seed < 40; seed++) {
          const r = run(scope, learner, { seed });
          for (const t of r.topics) expect(scope, `seed ${seed}: ${r.strategy} picked "${t}"`).toContain(t);
          for (const t of r.promptTopicsForPool) expect(scope).toContain(t);
          expect(r.scopeTopics).toEqual(scope);
        }
      });
    }
  }

  it("a single-topic project never switches topic for variety", () => {
    const r = run(["array"], LEARNERS["weak spots"], { existingItems: items([["array"], ["array"], ["array"], ["array"]]) });
    expect(r.topics).toEqual(["array"]);
  });

  it("does not redirect to a prerequisite the learner did not choose", () => {
    // DP's prerequisites (recursion, array) are unpractised: a one-off "practise DP" request (no project focus) starts with them…
    const free = run([], { stats: { totalSolved: 5, lastActiveDate: TODAY }, topicSkills: {} }, { topicFilter: ["dynamic programming"], seed: 1 });
    expect(["recursion", "array"]).toContain(free.topics[0]);
    expect(free.reason.short).toMatch(/^Prerequisite:/);
    // …but a DP-only project keeps DP (the redirect would leave their chosen topics).
    const dpOnly = run(["dynamic programming"], { stats: { totalSolved: 5, lastActiveDate: TODAY } }, { seed: 1 });
    expect(dpOnly.topics).toEqual(["dynamic programming"]);
    // a prerequisite inside the focus is still used
    const withRecursion = run(["dynamic programming", "recursion"], { stats: { totalSolved: 5, lastActiveDate: TODAY } }, { seed: 3 });
    for (const t of withRecursion.topics) expect(["dynamic programming", "recursion"]).toContain(t);
  });

  it("a returning learner's warm-up uses their focus topics", () => {
    for (let step = 0; step < 3; step++) {
      const r = run(["graph", "heap"], { calibration: { complete: false, step }, stats: { totalSolved: 20, lastActiveDate: "2026-08-01" }, topicSkills: { array: practiced(90), string: practiced(85), heap: practiced(30) } });
      expect(r.isCalibration).toBe(true);
      expect(["graph", "heap"]).toContain(r.topics[0]);
    }
  });

  it("an explicit request wins and becomes the scope; AI-recommended projects have no scope", () => {
    const r = run(["array"], {}, { userPrompt: "give me a medium graph problem" });
    expect(r.topics).toEqual(["graph"]);
    expect(r.difficulty).toBe("Medium");
    expect(r.scopeTopics).toEqual(["graph"]);
    expect(run([], {}).scopeTopics).toBeNull();
  });
});

describe("fitsTopicScope (reused pool problems)", () => {
  it("keeps array problems for an array learner, with helper techniques", () => {
    expect(fitsTopicScope(["array"], ["array"])).toBe(true);
    expect(fitsTopicScope(["array", "hash map"], ["array"])).toBe(true);
    expect(fitsTopicScope(["two pointers", "array", "sorting"], ["array"])).toBe(true);
  });
  it("rejects problems that are really about another topic", () => {
    expect(fitsTopicScope(["dynamic programming", "array"], ["array"])).toBe(false);
    expect(fitsTopicScope(["graph", "heap", "array"], ["array"])).toBe(false);
    expect(fitsTopicScope(["bst", "tree", "binary tree", "array"], ["array"])).toBe(false);
    expect(fitsTopicScope(["hash map", "sorting"], ["array"])).toBe(false); // must touch a chosen topic
  });
  it("multi-topic scopes accept any mix of the chosen topics", () => {
    expect(fitsTopicScope(["graph", "heap", "array"], ["graph", "heap"])).toBe(true);
    expect(fitsTopicScope(["bfs", "graph"], ["tree", "bfs", "heap", "backtracking"])).toBe(true); // graph is part of every BFS problem
    expect(fitsTopicScope(["dfs", "graph", "stack"], ["tree", "bfs", "heap", "backtracking"])).toBe(false); // DFS was not chosen
    expect(fitsTopicScope(["dynamic programming", "matrix"], ["tree", "bfs", "heap", "backtracking"])).toBe(false);
    expect(fitsTopicScope(["dynamic programming", "string"], ["string", "stack", "dynamic programming"])).toBe(true);
  });
  it("sub-topics and direct prerequisites count as the same area", () => {
    expect(fitsTopicScope(["graph", "bfs"], ["graph"])).toBe(true);
    expect(fitsTopicScope(["dfs", "graph", "recursion"], ["graph"])).toBe(true); // recursion is a prerequisite of dfs, dfs is under graph
    expect(fitsTopicScope(["binary tree", "tree"], ["tree"])).toBe(true);
    expect(fitsTopicScope(["dynamic programming", "recursion"], ["dynamic programming"])).toBe(true);
    expect(fitsTopicScope(["graph", "heap"], ["graph"])).toBe(false); // Dijkstra needs heaps: not plain graph practice
    // array is a foundation: building on it is not array practice
    expect(fitsTopicScope(["heap", "array"], ["array"])).toBe(false);
    expect(fitsTopicScope(["stack", "array"], ["array"])).toBe(false);
  });

  it("an empty scope accepts anything; unknown tags are ignored", () => {
    expect(fitsTopicScope(["dynamic programming"], [])).toBe(true);
    expect(fitsTopicScope(["array", "prefix-sum", "made-up"], ["array"])).toBe(true);
  });
});

describe("topicsInDescription (wizard focus chips)", () => {
  it("finds topics a learner names", () => {
    expect(topicsInDescription("I just want to practise arrays").sort()).toEqual(["array"]);
    expect(topicsInDescription("Graphs & DP bootcamp: BFS, dynamic programming, heaps").sort()).toEqual(["bfs", "dynamic programming", "graph", "heap"]);
    expect(topicsInDescription("Binary search trees and linked lists").sort()).toEqual(["bst", "linked list"]);
    expect(topicsInDescription("Strings, stacks and queues for my exam").sort()).toEqual(["queue", "stack", "string"]);
  });
  it("ignores everyday words", () => {
    expect(topicsInDescription("I'm a full stack developer preparing for Google, set a daily goal, system design later")).toEqual([]);
    expect(topicsInDescription("Get better at coding interviews")).toEqual([]);
  });
});

describe("the project's goal and level drive difficulty", () => {
  const proj = (over: Partial<RecommendPureInput["project"]> = {}) => ({ experienceLevel: "beginner" as const, goalType: "daily-practice" as const, selectedTopics: ["array"], templateId: null, ...over });
  const pick = (user: UserOverrides, project: RecommendPureInput["project"], over: Partial<RecommendPureInput> = {}) =>
    recommendPure({ user: makeUser(user), project, existingItems: [], today: TODAY, seed: 5, ...over });
  const afterOneEasy = { stats: { totalSolved: 1, rating: 1216, lastActiveDate: TODAY }, topicSkills: { array: practiced(52, { solved: 1, attempts: 1 }) } };

  it("a new beginner stays on Easy after their first solve (was: Medium)", () => {
    expect(pick({}, proj()).difficulty).toBe("Easy");
    expect(pick(afterOneEasy, proj()).difficulty).toBe("Easy");
  });

  it("levels give a head start: intermediate reaches Medium sooner, advanced starts at Medium", () => {
    expect(pick({ stats: { totalSolved: 4, rating: 1260, lastActiveDate: TODAY } }, proj({ experienceLevel: "intermediate" })).difficulty).toBe("Medium");
    expect(pick({ stats: { totalSolved: 4, rating: 1260, lastActiveDate: TODAY } }, proj({ experienceLevel: "beginner" })).difficulty).toBe("Easy");
    expect(pick({ stats: { totalSolved: 1, rating: 1200, lastActiveDate: TODAY } }, proj({ experienceLevel: "advanced" })).difficulty).toBe("Medium");
  });

  it("learn the basics: Easy until the topic is solid, then never Hard", () => {
    const strongRating = { stats: { totalSolved: 6, rating: 1500, lastActiveDate: TODAY } };
    expect(pick({ ...strongRating, topicSkills: { array: practiced(55, { solved: 2, attempts: 2 }) } }, proj({ goalType: "learn-basics", experienceLevel: "advanced" })).difficulty).toBe("Easy");
    const solid = { stats: { totalSolved: 30, rating: 1800, lastActiveDate: TODAY }, topicSkills: { array: practiced(85, { solved: 8, attempts: 8 }) } };
    expect(pick(solid, proj({ goalType: "learn-basics", experienceLevel: "advanced" })).difficulty).toBe("Medium");
    expect(pick(solid, proj({ goalType: "daily-practice", experienceLevel: "advanced" })).difficulty).toBe("Hard");
    // a strong session never lifts a basics learner off Easy early
    expect(pick(afterOneEasy, proj({ goalType: "learn-basics" }), { sessionHealthScore: 100 }).difficulty).toBe("Easy");
  });

  it("returning after a break: the project's first three problems are warm-ups inside the focus", () => {
    const history = { stats: { totalSolved: 25, lastActiveDate: TODAY }, topicSkills: { array: practiced(80), string: practiced(75), heap: practiced(30) } };
    const project = proj({ goalType: "returning-after-break", selectedTopics: ["array", "heap"] });
    const seen: string[] = [];
    for (let n = 0; n < 3; n++) {
      const r = pick(history, project, { existingItems: items(Array.from({ length: n }, () => ["array"])) });
      expect(r.reason.short).toBe(`Warm-up ${n + 1}/3`);
      expect(["array", "heap"]).toContain(r.topics[0]);
      seen.push(`${r.difficulty}:${r.topics[0]}`);
    }
    expect(seen).toEqual(["Easy:array", "Medium:heap", "Easy:heap"]);
    expect(pick(history, project, { existingItems: items([["array"], ["heap"], ["heap"]]) }).reason.short).not.toMatch(/^Warm-up/);
  });

  it("an already-started focus topic is not called 'new'", () => {
    const r = pick(afterOneEasy, proj({ experienceLevel: "intermediate" }));
    expect(r.reason.short).toBe("Your focus: array");
  });
});
