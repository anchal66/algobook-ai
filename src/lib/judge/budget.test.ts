import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/firebase-admin", () => ({ adminDb: {} }));
import { admitBatch, budgetRemaining, USER_RESERVE } from "@/lib/judge/budget";

describe("judge budget maths", () => {
  it("admits users up to the cap and background work up to cap − reserve", () => {
    expect(admitBatch(44, 45, "user")).toBe("ok");
    expect(admitBatch(45, 45, "user")).toBe("busy");
    expect(admitBatch(45 - USER_RESERVE - 1, 45, "background")).toBe("ok");
    expect(admitBatch(45 - USER_RESERVE, 45, "background")).toBe("skip");
  });
  it("treats cap 0 as unlimited and never goes negative", () => {
    expect(admitBatch(10_000, 0, "background")).toBe("ok");
    expect(budgetRemaining(5, 0)).toEqual({ remaining: Infinity, backgroundRemaining: Infinity });
    expect(budgetRemaining(40, 45)).toEqual({ remaining: 5, backgroundRemaining: 0 });
    expect(budgetRemaining(0, 45)).toEqual({ remaining: 45, backgroundRemaining: 45 - USER_RESERVE });
  });
  it("a reserve larger than the cap blocks background work entirely", () => {
    expect(admitBatch(0, USER_RESERVE - 1, "background")).toBe("skip");
  });
});
