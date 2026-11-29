import "server-only";
/**
 * Token revocation without a Firebase Auth round-trip on every request. `verifyIdToken(token, true)` fetches
 * the user record each time (the room polls alone do that every 3–5 s per member); instead the record's
 * `tokensValidAfterTime` / `disabled` are cached per uid for a few minutes. Admin requests always check fresh.
 * Trade-off (documented): a revoked or disabled session can keep working for at most `REVOCATION_CACHE_MS`.
 */
import { getAuth } from "firebase-admin/auth";
import { adminApp } from "@/lib/firebase-admin";
import { isRevokedAt } from "@/lib/auth/revocation-rules";

export const REVOCATION_CACHE_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 5000;
const cache = new Map<string, { validAfterMs: number; disabled: boolean; at: number }>();

export async function assertNotRevoked(uid: string, authTimeSec: number, opts: { fresh?: boolean } = {}): Promise<"ok" | "revoked" | "disabled"> {
  const now = Date.now();
  let entry = cache.get(uid);
  if (!entry || opts.fresh || now - entry.at > REVOCATION_CACHE_MS) {
    const rec = await getAuth(adminApp).getUser(uid);
    entry = { validAfterMs: rec.tokensValidAfterTime ? Date.parse(rec.tokensValidAfterTime) : 0, disabled: !!rec.disabled, at: now };
    if (cache.size >= MAX_ENTRIES) cache.delete(cache.keys().next().value as string);
    cache.set(uid, entry);
  }
  if (entry.disabled) return "disabled";
  return isRevokedAt(authTimeSec, entry.validAfterMs) ? "revoked" : "ok";
}
