import { describe, expect, it } from "vitest";
import { checkTransaction, subscriptionWindow, TID_PATTERN } from "@/lib/payments";
import { getPlan } from "@/lib/plans";

const monthly = getPlan("pro-monthly");

describe("payment validation", () => {
  const plan = monthly!;
  const ok = { status: "PAID", userId: "u1", amount: plan.priceInPaise, currency: plan.currency, metadata: { planSlug: plan.slug }, serviceName: "algobook" };
  it("accepts a paid transaction that matches a plan exactly", () => {
    const r = checkTransaction(ok);
    expect(r.ok).toBe(true);
    if (r.ok) { expect(r.plan.slug).toBe(plan.slug); expect(r.uid).toBe("u1"); }
  });
  it("rejects unpaid, unknown plan, other service, wrong amount or currency, missing user", () => {
    expect(checkTransaction(undefined)).toEqual({ ok: false, reason: "not_paid" });
    expect(checkTransaction({ ...ok, status: "PENDING" })).toEqual({ ok: false, reason: "not_paid" });
    expect(checkTransaction({ ...ok, metadata: { planSlug: "free-lunch" } })).toEqual({ ok: false, reason: "invalid_plan" });
    expect(checkTransaction({ ...ok, serviceName: "other" })).toEqual({ ok: false, reason: "invalid_transaction" });
    expect(checkTransaction({ ...ok, amount: plan.priceInPaise - 1 })).toEqual({ ok: false, reason: "amount_mismatch" });
    expect(checkTransaction({ ...ok, amount: undefined })).toEqual({ ok: false, reason: "amount_mismatch" });
    expect(checkTransaction({ ...ok, currency: "USD" === plan.currency ? "EUR" : "USD" })).toEqual({ ok: false, reason: "amount_mismatch" });
    expect(checkTransaction({ ...ok, userId: "" })).toEqual({ ok: false, reason: "unknown_user" });
  });
  it("only accepts safe transaction ids (they become document ids)", () => {
    expect(TID_PATTERN.test("tx_ABC-123")).toBe(true);
    expect(TID_PATTERN.test("a/b/c/../d")).toBe(false);
    expect(TID_PATTERN.test("short")).toBe(false);
  });
});

describe("subscription window", () => {
  const now = new Date("2026-11-30T10:00:00Z");
  it("starts now when nothing is active", () => {
    const w = subscriptionWindow(now, null, 30);
    expect(w.start.toISOString()).toBe(now.toISOString());
    expect(w.end.toISOString()).toBe("2026-12-30T10:00:00.000Z");
  });
  it("an early renewal keeps the remaining days (starts at the current end)", () => {
    const currentEnd = new Date("2026-12-10T00:00:00Z");
    const w = subscriptionWindow(now, currentEnd, 30);
    expect(w.start.toISOString()).toBe(currentEnd.toISOString());
    expect(w.end.toISOString()).toBe("2027-01-09T00:00:00.000Z");
  });
  it("an expired subscription does not push the start into the past", () => {
    expect(subscriptionWindow(now, new Date("2026-11-01T00:00:00Z"), 1).start.toISOString()).toBe(now.toISOString());
  });
});
