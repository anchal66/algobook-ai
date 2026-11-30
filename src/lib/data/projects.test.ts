import { describe, expect, it } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { UserPurposeSchema, isReservedPurpose, paceFor, planInputsChanged } from "./projects";

describe("planInputsChanged (settings edits rebuild the AI plan)", () => {
  const project = { selectedTopics: ["array", "graph"], durationDays: 30 };
  it("topics or duration changes invalidate the plan", () => {
    expect(planInputsChanged(project, { selectedTopics: ["array"] })).toBe(true);
    expect(planInputsChanged(project, { durationDays: 10 })).toBe(true);
  });
  it("re-saving the same values (any topic order) or only renaming does not", () => {
    expect(planInputsChanged(project, { selectedTopics: ["graph", "array"], durationDays: 30 })).toBe(false);
    expect(planInputsChanged(project, {})).toBe(false);
  });
});

describe("paceFor", () => {
  const created = Timestamp.fromDate(new Date("2026-11-01T00:00:00Z"));
  it("expects items spread evenly over the duration", () => {
    const p = { durationDays: 30, createdAt: created, progress: { items: 30, solved: 10 } };
    expect(paceFor(p, new Date("2026-11-16T00:00:00Z"))).toEqual({ expectedSolved: 15, onTrack: false });
    expect(paceFor({ ...p, progress: { items: 30, solved: 14 } }, new Date("2026-11-16T00:00:00Z")).onTrack).toBe(true);
  });
});

describe("reserved purposes", () => {
  it("system markers are rejected, normal goals pass", () => {
    for (const p of ["daily", " Interview ", "system:rooms", "explore"]) expect(isReservedPurpose(p)).toBe(true);
    for (const p of ["Daily practice for Google", "interview at Meta", ""]) expect(isReservedPurpose(p)).toBe(false);
    expect(UserPurposeSchema.safeParse("interview").success).toBe(false);
    expect(UserPurposeSchema.safeParse("SDE-2 interview loop").success).toBe(true);
  });
});
