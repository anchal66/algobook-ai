/**
 * Pure payment rules (no Firestore, unit-tested): validating a gateway transaction against our plans, and the
 * subscription window when a learner pays — a renewal before expiry extends the current end date instead of
 * throwing the remaining days away.
 */
import { getPlan, type Plan } from "@/lib/plans";

export interface GatewayTransaction {
  status?: string;
  userId?: string;
  amount?: number;
  currency?: string;
  metadata?: { planSlug?: string };
  serviceName?: string;
}

export type TransactionCheck =
  | { ok: true; plan: Plan; uid: string; amount: number; currency: string }
  | { ok: false; reason: "not_paid" | "invalid_plan" | "invalid_transaction" | "amount_mismatch" | "unknown_user" };

/** Gateway transaction ids we accept (also used as the subscription document id). */
export const TID_PATTERN = /^[\w-]{6,128}$/;

export function checkTransaction(t: GatewayTransaction | undefined | null): TransactionCheck {
  if (!t || t.status !== "PAID") return { ok: false, reason: "not_paid" };
  const plan = getPlan(t.metadata?.planSlug ?? "");
  if (!plan) return { ok: false, reason: "invalid_plan" };
  if (t.serviceName && t.serviceName !== "algobook") return { ok: false, reason: "invalid_transaction" };
  if (typeof t.amount !== "number" || t.amount !== plan.priceInPaise) return { ok: false, reason: "amount_mismatch" };
  if (t.currency && t.currency !== plan.currency) return { ok: false, reason: "amount_mismatch" };
  if (!t.userId) return { ok: false, reason: "unknown_user" };
  return { ok: true, plan, uid: t.userId, amount: t.amount, currency: t.currency ?? plan.currency };
}

/**
 * New subscription window. When the learner still has an active subscription ending after `now`, the new
 * period starts where the current one ends (early renewal keeps the remaining days).
 */
export function subscriptionWindow(now: Date, currentEnd: Date | null, durationDays: number): { start: Date; end: Date } {
  const start = currentEnd && currentEnd.getTime() > now.getTime() ? new Date(currentEnd) : new Date(now);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + durationDays);
  return { start, end };
}
