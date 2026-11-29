import { describe, expect, it } from "vitest";
import type { RoomMember } from "@/lib/data/schema";
import { defaultSettings } from "@/lib/rooms/settings";
import { ONLINE_MS, PRESENCE_WRITE_MS, ROSTER_CAP, ROSTER_VERSION, isOnline, leaderboardFrom, parseRoster, rosterEntry, rosterMerge, scorePatch, type RosterEntry } from "@/lib/rooms/roster";

const ts = (ms: number) => ({ toMillis: () => ms, toDate: () => new Date(ms) });

function member(uid: string, over: Record<string, unknown> = {}): RoomMember {
  return {
    uid, username: uid, displayName: uid.toUpperCase(), photoURL: "", role: "member", state: "accepted", joinedAt: ts(1000), acceptedAt: null, ready: false,
    presence: { lastSeenAt: null, tab: "visible", sessionId: null }, consentedAt: null, consentVersion: null,
    score: { raw: 0, penaltyPct: 0, final: 0, solved: 0, totalTimeSec: 0, wrongSubmissions: 0, lastAcceptedAt: null },
    perProblem: {}, violations: { count: 0, byType: {}, penaltyPct: 0 }, similarity: [], rank: null, ratingBefore: null, ratingDelta: null, unlockedIndex: 0, leftEarly: false,
    ...over,
  } as unknown as RoomMember;
}

const problemSet = [{ index: 0, problemId: "p1", slug: "a", title: "A", difficulty: "Easy" as const, tags: [], points: 100 }, { index: 1, problemId: "p2", slug: "b", title: "B", difficulty: "Medium" as const, tags: [], points: 200 }];
const NOW = 10_000_000;

function entries(): RosterEntry[] {
  return [
    rosterEntry(member("host", { role: "host", joinedAt: ts(500) })),
    rosterEntry(member("u1", { score: { raw: 100, penaltyPct: 0, final: 100, solved: 1, totalTimeSec: 60, wrongSubmissions: 0, lastAcceptedAt: ts(5000) }, perProblem: { p1: { status: "solved", points: 100, attempts: 1, runs: 2, wrong: 0, acceptedAt: ts(5000), bestPassed: 5, total: 5 } }, presence: { lastSeenAt: ts(NOW - 10_000), tab: "visible", sessionId: "s" } })),
    rosterEntry(member("u2", { violations: { count: 2, byType: { paste: 2 }, penaltyPct: 10 }, joinedAt: ts(2000) })),
    rosterEntry(member("u3", { state: "rejected", joinedAt: ts(3000) })),
  ];
}

describe("room roster", () => {
  it("projects a member doc onto a compact entry (timestamps → ms, runs / code / consent dropped)", () => {
    const e = entries()[1];
    expect(e).toMatchObject({ uid: "u1", state: "accepted", joinedAt: 1000, lastSeenAt: NOW - 10_000, score: { final: 100, solved: 1, totalTimeSec: 60 }, perProblem: { p1: { status: "solved", points: 100, attempts: 1, acceptedAt: 5000 } } });
    expect(e.perProblem.p1).not.toHaveProperty("runs");
  });
  it("parses stored docs, sorts by join time and rejects missing / old versions", () => {
    const stored = { v: ROSTER_VERSION, members: Object.fromEntries(entries().reverse().map((e) => [e.uid, e])) };
    expect(parseRoster(stored)!.map((e) => e.uid)).toEqual(["host", "u1", "u2", "u3"]);
    expect(parseRoster(undefined)).toBeNull();
    expect(parseRoster({ members: stored.members })).toBeNull(); // partial doc created by a merge before the first build
    // a partially merged entry still parses with defaults
    expect(parseRoster({ v: ROSTER_VERSION, members: { x: { state: "accepted" } } })![0]).toMatchObject({ uid: "x", score: { final: 0 }, perProblem: {} });
  });
  it("builds merge patches from a score recompute", () => {
    const patch = scorePatch({ raw: 200, penaltyPct: 0, final: 180, solved: 1, totalTimeSec: 90, wrongSubmissions: 1, lastAcceptedAt: 7000, perProblem: { p2: { status: "solved", points: 180, attempts: 2, wrong: 1, acceptedAt: 7000, bestPassed: 4, total: 4 } } });
    expect(rosterMerge({ u2: patch })).toEqual({ members: { u2: { score: { final: 180, solved: 1, totalTimeSec: 90, wrongSubmissions: 1 }, perProblem: { p2: { status: "solved", points: 180, attempts: 2, acceptedAt: 7000 } } } } });
  });
  it("online tolerates the throttled lastSeenAt", () => {
    expect(isOnline({ lastSeenAt: null }, NOW)).toBe(false);
    expect(isOnline({ lastSeenAt: NOW - ONLINE_MS - PRESENCE_WRITE_MS + 1 }, NOW)).toBe(true);
    expect(isOnline({ lastSeenAt: NOW - ONLINE_MS - PRESENCE_WRITE_MS }, NOW)).toBe(false);
  });
  it("stays well under the 1 MiB document limit at the cap", () => {
    const pp = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`problem${i}xxxxxxxxxxxxxx`, { status: "solved", points: 1000, attempts: 10, acceptedAt: NOW }]));
    const big = Object.fromEntries(Array.from({ length: ROSTER_CAP }, (_, i) => [`uid${i}xxxxxxxxxxxxxxxxxxxxxxx`, { ...entries()[1], uid: `uid${i}`, username: "u".repeat(30), displayName: "d".repeat(60), photoURL: "https://lh3.googleusercontent.com/" + "x".repeat(120), perProblem: pp }]));
    expect(JSON.stringify({ v: ROSTER_VERSION, members: big }).length).toBeLessThan(512 * 1024);
  });
});

describe("leaderboard from the roster", () => {
  const room = (status: "running" | "finished", endsAt: number | null = NOW + 60 * 60_000) => ({ hostUid: "host", status, problemSet, endsAt: endsAt === null ? null : ts(endsAt) });
  it("ranks live standings with per-problem cells and presence", () => {
    const b = leaderboardFrom(room("running"), defaultSettings(), entries(), "u2", NOW);
    expect(b).toMatchObject({ frozen: false, hidden: false, frozenAt: null });
    expect(b.rows.map((r) => [r.uid, r.rank])).toEqual([["u1", 1], ["host", 2], ["u2", 3], ["u3", null]]);
    expect(b.rows[0]).toMatchObject({ online: true, perProblem: { p1: { status: "solved", acceptedAt: new Date(5000).toISOString() }, p2: { status: "todo", points: 0 } } });
    expect(b.rows[2]).toMatchObject({ violations: 2, penaltyPct: 10, online: false });
  });
  it("hidden: members see only themselves, unranked; the host sees everyone", () => {
    const s = defaultSettings({ scoring: { showLeaderboard: "hidden" } as never });
    const mine = leaderboardFrom(room("running"), s, entries(), "u2", NOW);
    expect(mine.hidden).toBe(true);
    expect(mine.rows.map((r) => [r.uid, r.rank])).toEqual([["u2", null]]);
    expect(leaderboardFrom(room("running"), s, entries(), "host", NOW).rows).toHaveLength(4);
    expect(leaderboardFrom(room("finished"), s, entries(), "u2", NOW).hidden).toBe(false);
  });
  it("frozen: flagged for members in the last minutes, never for the host", () => {
    const s = defaultSettings({ scoring: { showLeaderboard: "frozen", freezeLastMin: 15 } as never });
    const endsAt = NOW + 10 * 60_000;
    const b = leaderboardFrom(room("running", endsAt), s, entries(), "u1", NOW);
    expect(b.frozen).toBe(true);
    expect(b.frozenAt).toBe(new Date(endsAt - 15 * 60_000).toISOString());
    expect(leaderboardFrom(room("running", endsAt), s, entries(), "host", NOW).frozen).toBe(false);
    expect(leaderboardFrom(room("running", NOW + 60 * 60_000), s, entries(), "u1", NOW).frozen).toBe(false);
  });
  it("uses the stored final rank once finished", () => {
    const list = entries().map((e) => (e.uid === "u2" ? { ...e, rank: 1 } : e));
    expect(leaderboardFrom(room("finished"), defaultSettings(), list, "u1", NOW).rows.find((r) => r.uid === "u2")!.rank).toBe(1);
  });
});
