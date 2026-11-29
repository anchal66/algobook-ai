import "server-only";
/** No AI help inside a mock interview or a live contest room (Module 04 §3.12, Module 06 §3.5). */
import { ApiError } from "@/lib/api/errors";
import { adminDb } from "@/lib/firebase-admin";
import { activeInterview, assertNotInActiveInterview } from "@/lib/practice/interview";
import { assertNotInActiveRoom } from "@/lib/rooms/play";
import { getRoom } from "@/lib/data/rooms";

export async function assertNotInRestrictedSession(uid: string, problemId: string): Promise<void> {
  await assertNotInActiveInterview(uid, problemId);
  await assertNotInActiveRoom(uid, problemId);
}

/**
 * For AI help that may arrive without a problem id (inline completion): with an id, the per-problem check
 * above; without one, refuse while *any* mock interview or live contest of the caller is running — so
 * omitting the id cannot bypass the guard.
 */
export async function assertNoRestrictedSession(uid: string, problemId?: string | null): Promise<void> {
  if (problemId) return assertNotInRestrictedSession(uid, problemId);
  const it = await activeInterview(uid);
  if (it && it.endsAt.toMillis() > Date.now()) throw ApiError.forbidden("Not available during a mock interview — finish the session first.");
  const roomId = (await adminDb.collection("users").doc(uid).get()).data()?.activeRoomId as string | null | undefined;
  if (!roomId) return;
  const room = await getRoom(roomId);
  if (room && room.status === "running") throw ApiError.forbidden("Not available during a live contest.");
}

/**
 * Run / Submit on the normal endpoints are refused for a problem of the caller's live contest: the arena
 * routes enforce the room's run / submit caps and its hidden-verdict setting, and the normal routes would
 * bypass both. After the contest (or for non-members) the problem is an ordinary problem again.
 */
export async function assertNotLiveContestProblem(uid: string, problemId: string): Promise<void> {
  const roomId = (await adminDb.collection("users").doc(uid).get()).data()?.activeRoomId as string | null | undefined;
  if (!roomId) return;
  const room = await getRoom(roomId);
  if (room && (room.status === "running" || room.status === "finalising") && room.problemSet.some((p) => p.problemId === problemId)) {
    throw new ApiError(409, "USE_CONTEST_ARENA", "This problem is part of your live contest — run and submit it from the contest arena.");
  }
}

