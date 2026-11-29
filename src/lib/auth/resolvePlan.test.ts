/** `resolvePlan` (5-minute plan cache) and the revocation rule — both on the hot path of every request. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";

const getActiveSubscription = vi.fn();
const setPlanCache = vi.fn(async () => undefined);
vi.mock("@/lib/firebase-admin", () => ({ adminApp: {}, adminDb: {}, getAdminAuth: () => ({}) }));
vi.mock("@/lib/data/subscriptions", () => ({ getActiveSubscription: (...a: unknown[]) => getActiveSubscription(...a) }));
vi.mock("@/lib/data/users", () => ({ ensureUser: vi.fn(), setPlanCache: (...a: unknown[]) => setPlanCache(...(a as [])) }));
vi.mock("@/lib/auth/revocation", () => ({ assertNotRevoked: vi.fn() }));

import { resolvePlan } from "@/lib/auth/requireUser";
import { isRevokedAt } from "@/lib/auth/revocation-rules";
import type { User } from "@/lib/data/schema";

const ts = (ms: number) => Timestamp.fromMillis(ms);
const userWith = (plan: unknown) => ({ plan } as unknown as User);

describe("resolvePlan", () => {
  beforeEach(() => { getActiveSubscription.mockReset(); setPlanCache.mockClear(); });

  it("uses a fresh cached active plan without touching subscriptions", async () => {
    const p = await resolvePlan("u", userWith({ slug: "pro", planSlug: "pro-monthly", status: "active", endDate: ts(Date.now() + 86_400_000), checkedAt: ts(Date.now() - 1000) }));
    expect(p).toMatchObject({ tier: "pro", status: "active", planSlug: "pro-monthly" });
    expect(getActiveSubscription).not.toHaveBeenCalled();
  });

  it("a fresh cache whose end date passed reads the subscriptions again", async () => {
    getActiveSubscription.mockResolvedValue(null);
    const p = await resolvePlan("u", userWith({ slug: "pro", planSlug: "pro-monthly", status: "active", endDate: ts(Date.now() - 1000), checkedAt: ts(Date.now() - 1000) }));
    expect(getActiveSubscription).toHaveBeenCalledOnce();
    expect(p).toMatchObject({ tier: "free", status: "expired", planSlug: "pro-monthly" });
  });

  it("a stale cache refreshes from subscriptions and writes the cache back", async () => {
    const end = ts(Date.now() + 10 * 86_400_000);
    getActiveSubscription.mockResolvedValue({ planSlug: "pro-yearly", endDate: end });
    const p = await resolvePlan("u", userWith({ slug: "free", planSlug: null, status: "none", endDate: null, checkedAt: ts(Date.now() - 10 * 60_000) }));
    expect(p).toMatchObject({ tier: "pro", status: "active", planSlug: "pro-yearly" });
    expect(setPlanCache).toHaveBeenCalledOnce();
  });

  it("no cache and no subscription → free / none", async () => {
    getActiveSubscription.mockResolvedValue(null);
    expect(await resolvePlan("u", userWith(undefined))).toMatchObject({ tier: "free", status: "none", planSlug: null, endDate: null });
  });
});

describe("token revocation rule", () => {
  it("revokes tokens issued before tokensValidAfterTime (second precision)", () => {
    const validAfter = Date.parse("2026-11-30T10:00:00.400Z");
    expect(isRevokedAt(Date.parse("2026-11-30T09:59:59Z") / 1000, validAfter)).toBe(true);
    expect(isRevokedAt(Date.parse("2026-11-30T10:00:00Z") / 1000, validAfter)).toBe(false);
    expect(isRevokedAt(123, 0)).toBe(false);
  });
});
