import "server-only";
import { Timestamp } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebase-admin";
import { SubscriptionSchema, type Subscription, type WithId } from "@/lib/data/schema";
import { subscriptionWindow } from "@/lib/payments";

const COL = "subscriptions";

function parse(snap: FirebaseFirestore.DocumentSnapshot): WithId<Subscription> | null {
  if (!snap.exists) return null;
  return { id: snap.id, ...SubscriptionSchema.parse(snap.data()) };
}

/** Single-field query + in-memory filter: a user has a handful of subscriptions, and this needs no composite index. */
export async function getActiveSubscription(uid: string): Promise<WithId<Subscription> | null> {
  const snap = await adminDb.collection(COL).where("uid", "==", uid).limit(50).get();
  const now = Date.now();
  let best: WithId<Subscription> | null = null;
  for (const d of snap.docs) {
    const sub = parse(d);
    if (!sub || sub.status !== "active" || sub.endDate.toMillis() <= now) continue;
    if (!best || sub.endDate.toMillis() > best.endDate.toMillis()) best = sub;
  }
  return best;
}

export async function findByGatewayTransaction(gatewayTransactionId: string): Promise<WithId<Subscription> | null> {
  const snap = await adminDb.collection(COL).where("gatewayTransactionId", "==", gatewayTransactionId).limit(1).get();
  return snap.empty ? null : parse(snap.docs[0]);
}

export function subscriptionRef(gatewayTransactionId: string) {
  return adminDb.collection(COL).doc(`tx_${gatewayTransactionId}`);
}

/**
 * Idempotent activation: the gateway transaction id is the document id and the existence check + write happen
 * in one transaction, so two concurrent success redirects create one subscription. A renewal before expiry
 * starts where the current subscription ends (`subscriptionWindow`). Returns `created: false` when the
 * transaction was already activated.
 */
export async function createSubscription(data: {
  uid: string; planSlug: string; planName: string; durationDays: number;
  gatewayTransactionId: string; amountPaid: number; currency: string;
}): Promise<{ sub: WithId<Subscription>; created: boolean }> {
  const ref = subscriptionRef(data.gatewayTransactionId);
  return adminDb.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) return { sub: parse(existing)!, created: false };
    const mine = await tx.get(adminDb.collection(COL).where("uid", "==", data.uid).limit(50));
    const now = new Date();
    let currentEnd: Date | null = null;
    for (const d of mine.docs) {
      const s = parse(d);
      if (s && s.status === "active" && s.endDate.toMillis() > now.getTime() && (!currentEnd || s.endDate.toMillis() > currentEnd.getTime())) currentEnd = s.endDate.toDate();
    }
    const { start, end } = subscriptionWindow(now, currentEnd, data.durationDays);
    const doc = SubscriptionSchema.parse({
      uid: data.uid,
      planSlug: data.planSlug,
      planName: data.planName,
      status: "active",
      startDate: Timestamp.fromDate(start),
      endDate: Timestamp.fromDate(end),
      gatewayTransactionId: data.gatewayTransactionId,
      amountPaid: data.amountPaid,
      currency: data.currency,
      createdAt: Timestamp.fromDate(now),
    });
    tx.create(ref, doc);
    return { sub: { id: ref.id, ...doc }, created: true };
  });
}
