/**
 * Compact room roster (`rooms/{id}/meta/roster`): one small doc holding what the polled routes need per member
 * (identity, state, ready, presence, score summary, per-problem status), so a poll costs O(1) reads instead of
 * reading every member doc (N members polling ⇒ O(N²) reads). Every member-doc write that changes one of these
 * fields also merges the same fields here in the same batch / transaction. Pure (no Firestore), unit-tested.
 */
import { z } from "zod";
import type { Room, RoomMember } from "@/lib/data/schema";
import type { RoomSettings } from "@/lib/rooms/settings";
import { rank, type MemberScore } from "@/lib/rooms/scoring";

/** Bump to force a lazy rebuild from the member docs (see `rooms.getRoster`). */
export const ROSTER_VERSION = 1;
/** Max roster entries (every member doc ever created, incl. pending / rejected). ~1.5 KB each at 10 problems ⇒ well under 1 MiB. */
export const ROSTER_CAP = 200;
/** A member counts as online when their last heartbeat is this recent. */
export const ONLINE_MS = 45_000;
/** Heartbeats refresh the roster's `lastSeenAt` at most this often per member (keeps the shared doc's write rate ≈ N / 40 s). */
export const PRESENCE_WRITE_MS = 40_000;

const ms = z.number().nullable().default(null);
export const RosterProblemSchema = z.object({
  status: z.enum(["todo", "attempting", "solved"]).default("todo"),
  points: z.number().default(0),
  attempts: z.number().int().default(0),
  acceptedAt: ms,
});
export const RosterEntrySchema = z.object({
  uid: z.string(),
  username: z.string().default(""),
  displayName: z.string().default(""),
  photoURL: z.string().default(""),
  role: z.enum(["host", "member"]).default("member"),
  state: z.enum(["pending", "accepted", "rejected", "kicked", "left"]).default("pending"),
  ready: z.boolean().default(false),
  joinedAt: z.number().default(0),
  lastSeenAt: ms,
  score: z.object({ final: z.number().default(0), solved: z.number().int().default(0), totalTimeSec: z.number().int().default(0), wrongSubmissions: z.number().int().default(0) }).default({ final: 0, solved: 0, totalTimeSec: 0, wrongSubmissions: 0 }),
  violations: z.object({ count: z.number().int().default(0), penaltyPct: z.number().default(0) }).default({ count: 0, penaltyPct: 0 }),
  perProblem: z.record(z.string(), RosterProblemSchema).default({}),
  rank: z.number().int().nullable().default(null),
  ratingDelta: z.number().nullable().default(null),
  leftEarly: z.boolean().default(false),
});
export type RosterProblem = z.infer<typeof RosterProblemSchema>;
export type RosterEntry = z.infer<typeof RosterEntrySchema>;
/** A partial entry to deep-merge into `members.{uid}` (Firestore `set(…, { merge: true })`). */
export type RosterPatch = Omit<Partial<RosterEntry>, "score" | "violations" | "perProblem"> & {
  score?: Partial<RosterEntry["score"]>; violations?: Partial<RosterEntry["violations"]>; perProblem?: Record<string, Partial<RosterProblem>>;
};

/** Full entry from a member doc (create / join / lazy rebuild). */
export function rosterEntry(m: RoomMember): RosterEntry {
  return {
    uid: m.uid, username: m.username, displayName: m.displayName, photoURL: m.photoURL, role: m.role, state: m.state, ready: m.ready,
    joinedAt: m.joinedAt.toMillis(), lastSeenAt: m.presence.lastSeenAt?.toMillis() ?? null,
    score: { final: m.score.final, solved: m.score.solved, totalTimeSec: m.score.totalTimeSec, wrongSubmissions: m.score.wrongSubmissions },
    violations: { count: m.violations.count, penaltyPct: m.violations.penaltyPct },
    perProblem: Object.fromEntries(Object.entries(m.perProblem).map(([pid, p]) => [pid, { status: p.status, points: p.points, attempts: p.attempts, acceptedAt: p.acceptedAt?.toMillis() ?? null }])),
    rank: m.rank, ratingDelta: m.ratingDelta, leftEarly: m.leftEarly,
  };
}

/** The roster fields a score recompute changes. */
export function scorePatch(score: MemberScore): RosterPatch {
  return {
    score: { final: score.final, solved: score.solved, totalTimeSec: score.totalTimeSec, wrongSubmissions: score.wrongSubmissions },
    perProblem: Object.fromEntries(Object.entries(score.perProblem).map(([pid, p]) => [pid, { status: p.status, points: p.points, attempts: p.attempts, acceptedAt: p.acceptedAt }])),
  };
}

/** The payload for `rosterRef.set(…, { merge: true })`. */
export function rosterMerge(patches: Record<string, RosterPatch>): { members: Record<string, RosterPatch> } {
  return { members: patches };
}

/** Parses a stored roster doc; `null` when it is missing or from an older version (caller rebuilds). */
export function parseRoster(data: unknown): RosterEntry[] | null {
  const d = data as { v?: number; members?: Record<string, unknown> } | undefined;
  if (!d || d.v !== ROSTER_VERSION || !d.members) return null;
  return Object.entries(d.members).map(([uid, e]) => RosterEntrySchema.parse({ uid, ...(e as object) })).sort((a, b) => a.joinedAt - b.joinedAt || a.uid.localeCompare(b.uid));
}

/** Online from the roster: the stored `lastSeenAt` may lag the latest heartbeat by up to `PRESENCE_WRITE_MS`. */
export function isOnline(e: Pick<RosterEntry, "lastSeenAt">, now = Date.now()): boolean {
  return e.lastSeenAt !== null && now - e.lastSeenAt < ONLINE_MS + PRESENCE_WRITE_MS;
}

// ── Leaderboard ─────────────────────────────────────────────────────────────

export interface LeaderboardRow {
  uid: string; username: string; displayName: string; photoURL: string; state: string; rank: number | null;
  final: number; solved: number; totalTimeSec: number; violations: number; penaltyPct: number;
  perProblem: Record<string, { status: string; points: number; attempts: number; acceptedAt: string | null }>;
  online: boolean; ratingDelta: number | null; leftEarly: boolean;
}
export interface Leaderboard { rows: LeaderboardRow[]; frozen: boolean; hidden: boolean; frozenAt: string | null }

type BoardRoom = Pick<Room, "hostUid" | "status" | "problemSet"> & { endsAt: { toMillis(): number } | null };

/** Standings from roster entries, honouring hidden / frozen boards for members (the host always sees live). */
export function leaderboardFrom(room: BoardRoom, settings: RoomSettings, entries: RosterEntry[], viewerUid: string | null, now = Date.now()): Leaderboard {
  const isHost = viewerUid === room.hostUid;
  const finished = room.status === "finished" || room.status === "finalising";
  const freezeAt = room.endsAt ? room.endsAt.toMillis() - settings.scoring.freezeLastMin * 60_000 : Infinity;
  const frozen = !isHost && !finished && settings.scoring.showLeaderboard === "frozen" && now >= freezeAt;
  const hidden = !isHost && !finished && settings.scoring.showLeaderboard === "hidden";
  const ranked = rank(entries.map((e) => ({ uid: e.uid, state: e.state, score: e.score, violations: e.violations.count, joinedAt: e.joinedAt, e })));
  const rows: LeaderboardRow[] = ranked.map(({ member: r, rank: rk }) => {
    const m = r.e;
    return {
      uid: m.uid, username: m.username, displayName: m.displayName, photoURL: m.photoURL, state: m.state, rank: finished && m.rank !== null ? m.rank : rk,
      final: m.score.final, solved: m.score.solved, totalTimeSec: m.score.totalTimeSec, violations: m.violations.count, penaltyPct: m.violations.penaltyPct,
      perProblem: Object.fromEntries(room.problemSet.map((p) => { const ps = m.perProblem[p.problemId]; return [p.problemId, { status: ps?.status ?? "todo", points: ps?.points ?? 0, attempts: ps?.attempts ?? 0, acceptedAt: ps?.acceptedAt != null ? new Date(ps.acceptedAt).toISOString() : null }]; })),
      online: isOnline(m, now),
      ratingDelta: m.ratingDelta, leftEarly: m.leftEarly,
    };
  });
  if (hidden) {
    // members see only themselves
    return { rows: rows.filter((r) => r.uid === viewerUid).map((r) => ({ ...r, rank: null })), frozen: false, hidden: true, frozenAt: null };
  }
  return { rows, frozen, hidden: false, frozenAt: frozen ? new Date(freezeAt).toISOString() : null };
}
