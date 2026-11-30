"use client";
/**
 * Typed client for the routes the app pages use (Module 05). Complements `src/lib/workspace/api.ts`
 * (workspace routes). Shapes mirror the route handlers as implemented — see the Module 05 status log.
 */
import { apiFetch, ApiError } from "@/lib/api-client";
import type { Difficulty, ItemStatus, Language, PracticeState, Serialized, User, WithId, Project, ProjectItem, Submission, Interview, RecommendationReason } from "@/types";
import type { MeResponse, ProblemListResponse, ProblemSummaryDTO, ProjectResponse, SubmissionListItem } from "@/lib/workspace/types";

export { ApiError };
export type { MeResponse, ProblemListResponse, ProblemSummaryDTO, ProjectResponse, SubmissionListItem };

// ── Me ──────────────────────────────────────────────────────────────────────
export const getMe = () => apiFetch<MeResponse>("/api/me");
export type MePatch = Partial<Pick<User, "displayName" | "bio" | "company" | "college" | "location" | "githubUrl" | "linkedinUrl" | "skills" | "experienceLevel" | "goalType">>;
export const patchMe = (body: MePatch & { publicProfile?: boolean }) => apiFetch<MeResponse>("/api/me", { method: "PATCH", body });
export const deleteMe = () => apiFetch<{ ok: true }>("/api/me", { method: "DELETE" });
export const checkUsername = (u: string) => apiFetch<{ username: string; available: boolean }>(`/api/users/username/check?u=${encodeURIComponent(u)}`);
export const setUsername = (username: string) => apiFetch<{ username: string; changesLeft: number }>("/api/me/username", { method: "POST", body: { username } });
export const patchNotifications = (notifications: { dailyReminder?: boolean; streakAlerts?: boolean }) =>
  apiFetch<{ settings: User["settings"] }>("/api/me/settings", { method: "PATCH", body: { notifications } });

// ── Projects ────────────────────────────────────────────────────────────────
export type ProjectDTO = Serialized<WithId<Project>>;
export type ProjectItemDTO = Serialized<WithId<ProjectItem>>;
export const listProjects = () => apiFetch<{ projects: ProjectDTO[] }>("/api/projects");
export interface CreateProjectBody {
  title: string; description?: string; purpose?: string; durationDays?: number; weeklyHours?: number;
  experienceLevel?: User["experienceLevel"]; goalType?: User["goalType"]; selectedTopics?: string[]; templateId?: string | null;
}
export const createProject = (body: CreateProjectBody) => apiFetch<{ project: ProjectDTO }>("/api/projects", { method: "POST", body });
export const getProject = (id: string) => apiFetch<ProjectResponse>(`/api/projects/${id}`);
export const deleteProject = (id: string) => apiFetch<{ ok: true }>(`/api/projects/${id}`, { method: "DELETE" });
export const patchProject = (id: string, body: { title?: string; description?: string; purpose?: string; selectedTopics?: string[]; durationDays?: number }) =>
  apiFetch<{ project: ProjectDTO }>(`/api/projects/${id}`, { method: "PATCH", body });

export interface ProjectInsights {
  totalRecommended: number; easyCount: number; mediumCount: number; hardCount: number; estimatedHoursPerWeek: number;
  keyTopics: string[]; milestones: { label: string; questionsTarget: number; description: string }[]; tip: string;
  weeklyPlan: { week: number; focus: string[]; target: number }[];
}
export const getInsights = (id: string, force = false) =>
  apiFetch<{ insights: ProjectInsights; cached: boolean; retryAfterSec?: number }>(`/api/projects/${id}/insights`, { method: "POST", body: { force } });

// ── Problems ────────────────────────────────────────────────────────────────
export interface ExploreQuery {
  tags?: string; difficulty?: Difficulty | ""; q?: string; cursor?: string; limit?: number;
  company?: string; sort?: "number" | "acceptance" | "rating" | "newest"; order?: "asc" | "desc"; status?: "solved" | "attempting" | "todo" | "";
  minRating?: number; maxRating?: number;
}
export interface ExploreItem extends ProblemSummaryDTO { userStatus: ItemStatus | null }
export interface ExploreResponse { items: ExploreItem[]; nextCursor: string | null; total: number | null; topics: { tag: string; count: number }[] }
export const exploreProblems = (q: ExploreQuery = {}) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "" && v !== null) sp.set(k, String(v));
  const s = sp.toString();
  return apiFetch<ExploreResponse>(`/api/problems${s ? `?${s}` : ""}`);
};
export interface ContinueItem { id: string; slug: string; number: number | null; title: string; difficulty: Difficulty; tags: string[]; language: Language; at: string; projectId: string | null; solved: boolean; draftChars: number; href: string }
export const getContinue = () => apiFetch<{ item: ContinueItem | null }>("/api/me/continue");
export interface CatalogRow { id: string; slug: string; number: number | null; title: string; difficulty: Difficulty; tags: string[]; companies: string[]; acceptanceRate: number; attempts: number; rating: number; languages: Language[]; source: "generated" | "template" | "curated"; createdAt: string }
export const getCatalog = () => apiFetch<{ items: CatalogRow[]; total: number; cachedAt: string }>("/api/problems/catalog");
export const getProblemStatus = () => apiFetch<{ solved: string[]; attempting: string[] }>("/api/me/problem-status");
export interface RecommendedProblem { id: string; slug: string; title: string; difficulty: Difficulty; tags: string[]; rating: number; reason: RecommendationReason; projectId: string | null }
export const getRecommended = () => apiFetch<{ items: RecommendedProblem[]; practiceState: PracticeState }>("/api/problems/recommended");
export const randomProblem = (q: { difficulty?: string; tags?: string } = {}) => {
  const sp = new URLSearchParams({ random: "1" });
  for (const [k, v] of Object.entries(q)) if (v) sp.set(k, v);
  return apiFetch<{ item: ExploreItem | null }>(`/api/problems?${sp}`);
};

export type SubmissionDTO = Serialized<WithId<Submission>>;
export const listSubmissions = (q: { projectId?: string; problemId?: string; cursor?: string; limit?: number } = {}) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") sp.set(k, String(v));
  const s = sp.toString();
  return apiFetch<{ items: SubmissionListItem[]; nextCursor: string | null }>(`/api/submissions${s ? `?${s}` : ""}`);
};

// ── Practice intelligence (Module 04) ───────────────────────────────────────
export interface ActivityDay { date: string; submissions: number; accepted: number; timeSpentSec: number; runs: number; xpEarned: number; projectIds: string[]; dailySolved: boolean }
export interface ActivityResponse {
  year: number; heatmap: Record<string, number>; totalSubmissions: number; totalAccepted: number; activeDays: number;
  maxStreak: number; currentStreak: number; longestStreak: number; streakFreezes: number;
  streak: { active: boolean; atRisk: boolean; coveredByFreeze: boolean }; days: ActivityDay[];
}
export const getActivity = (year?: number, username?: string) => {
  const sp = new URLSearchParams();
  if (year) sp.set("year", String(year));
  if (username) sp.set("username", username);
  const s = sp.toString();
  return apiFetch<ActivityResponse>(`/api/activity${s ? `?${s}` : ""}`, { anonymous: !!username });
};

export interface DailyResponse {
  date: string;
  challenge: { id: string; date: string; problemId: string; title: string; slug: string; difficulty: Difficulty; tags: string[]; solvers: number } | null;
  solved: boolean; projectId: string | null; itemStatus?: ItemStatus; xpBonus: number; dailySolvedTotal: number;
  history?: { date: string; solved: boolean; title: string; slug: string; difficulty: Difficulty }[];
}
export const getDaily = (days?: number) => apiFetch<DailyResponse>(`/api/daily${days ? `?days=${days}` : ""}`);

export interface SkillTopic {
  topic: string; name: string; icon: string; description: string; depth: number; prerequisites: string[];
  status: "locked" | "available" | "learning" | "weak" | "mastered"; gap: number; mastery: number;
  breakdown: { accuracy: number; firstTryRate: number; breadth: number; timeEfficiency: number; independence: number; volume: number; raw: number; confidence: number; mastery: number } | null;
  solved: number; attempts: number; easy: number; medium: number; hard: number;
  srs: { interval: number; ease: number; nextReview: string | null; reps: number } | null;
  due: { topic: string; urgency: number; overdueDays: number } | null; lastSeen: string | null; suggestedDifficulty: Difficulty;
}
export interface SkillsResponse {
  state: PracticeState; stateDescription: string; stateProgress: number; rating: number; band: Difficulty; level: number; xp: number; score: number;
  streak: { current: number; longest: number; freezes: number; active: boolean; atRisk: boolean; coveredByFreeze: boolean };
  thresholds: { weak: number; mastered: number }; counts: { mastered: number; weak: number; due: number }; topics: SkillTopic[];
}
export const getSkills = (username?: string) => apiFetch<SkillsResponse>(`/api/me/skills${username ? `?username=${encodeURIComponent(username)}` : ""}`, { anonymous: !!username });

export interface AchievementsResponse {
  unlocked: { id: string; at: string; name?: string; description?: string; icon?: string }[];
  catalog: { id: string; name: string; description: string; icon: string; unlocked: boolean; at?: string }[];
  counts: { unlocked: number; total: number };
}
export const getAchievements = (username?: string) => apiFetch<AchievementsResponse>(`/api/me/achievements${username ? `?username=${encodeURIComponent(username)}` : ""}`, { anonymous: !!username });

// ── Leaderboard ─────────────────────────────────────────────────────────────
export interface GlobalEntry { uid: string; username: string; displayName: string; photoURL: string; score: number; totalSolved: number; currentStreak: number; longestStreak: number; rating: number; level: number; rank: number }
export interface TemplateEntry { uid: string; username: string; displayName: string; photoURL: string; solved: number; items: number; progressPct: number; rank: number }
export interface WeekEntry { uid: string; username: string; displayName: string; photoURL: string; accepted: number; submissions: number; xpEarned: number; activeDays: number; rank: number }
export type LeaderboardResponse =
  | { scope: "global"; entries: GlobalEntry[]; nextCursor: string | null; me: { uid: string; score: number; rank: number | null; percentile: number | null; total: number }; reads: number }
  | { scope: "template"; company: string; label: string; updatedAt: string | null; entries: TemplateEntry[]; me: TemplateEntry | null }
  | { scope: "week"; week: string; range: { from: string; to: string }; updatedAt: string | null; entries: WeekEntry[]; me: WeekEntry | null };
export const getLeaderboard = (q: { scope?: "global" | "template" | "week"; company?: string; week?: string; cursor?: string; limit?: number } = {}) => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") sp.set(k, String(v));
  return apiFetch<LeaderboardResponse>(`/api/leaderboard?${sp}`);
};

// ── Interview ───────────────────────────────────────────────────────────────
export type InterviewDTO = Serialized<WithId<Interview>>;
export const startInterview = (body: { durationMin?: 30 | 45 | 60; difficulty?: "mixed" | "medium" | "hard" }) =>
  apiFetch<{ interview: InterviewDTO; projectId: string; mode: { hints: boolean; editorial: boolean; tutor: boolean; countdown: boolean } }>("/api/interview/start", { method: "POST", body });
export const getInterview = (id: string) => apiFetch<{ interview: InterviewDTO; remainingSec: number; expired: boolean }>(`/api/interview/${id}`);
export const listInterviews = () => apiFetch<{ interviews: InterviewDTO[] }>("/api/interview");
export const finishInterview = (id: string) => apiFetch<{ interview: InterviewDTO; cached: boolean }>(`/api/interview/${id}/finish`, { method: "POST", body: {} });

// ── Templates / subscription ────────────────────────────────────────────────
export interface TemplateDTO { id: string; company: string; title: string; description: string; purpose: string; count: number; difficulties: { easy: number; medium: number; hard: number }; updatedAt: string | null }
export const listTemplates = () => apiFetch<{ templates: TemplateDTO[] }>("/api/templates");
export const getSubscriptionStatus = () => apiFetch<{ active: boolean; tier: "free" | "pro"; status: string; plan: { name: string; slug: string } | null; endDate: string | null }>("/api/subscription/status");
export const startCheckout = (planSlug: "pro-monthly" | "pro-yearly") => apiFetch<{ checkoutUrl: string }>("/api/subscription/checkout", { method: "POST", body: { planSlug } });
export const listInvoices = () => apiFetch<{ invoices: { id: string; planSlug: string; planName: string; amountInPaise: number; currency: string; status: string; createdAt: string; startDate: string; endDate: string; gatewayTransactionId: string }[] }>("/api/subscription/invoices");

// ── Admin ───────────────────────────────────────────────────────────────────
export interface UsageBucket { calls: number; failed: number; costUsd: number; inputTokens: number; cachedTokens: number; outputTokens: number; reasoningTokens: number; latencyMs: number; avgLatencyMs: number }
export interface AiUsageResponse { from: string; to: string; truncated: boolean; total: UsageBucket; byPurpose: Record<string, UsageBucket>; byModel: Record<string, UsageBucket>; byDay: Record<string, UsageBucket> }
export const getAiUsage = (from?: string, to?: string) => {
  const sp = new URLSearchParams(); if (from) sp.set("from", from); if (to) sp.set("to", to);
  const s = sp.toString();
  return apiFetch<AiUsageResponse>(`/api/admin/ai-usage${s ? `?${s}` : ""}`);
};
export interface PregenJob { id: string; status: string; batchId?: string | null; requested?: number; processed?: number; createdAt?: string; updatedAt?: string; [k: string]: unknown }
export interface JudgeBudget { date: string; used: number; cap: number; reserve: number; remaining: number | null; backgroundRemaining: number | null; selfHosted: boolean; backend: string; host: string }
export const getJudgeBudget = () => apiFetch<JudgeBudget>("/api/admin/judge");
export const getFlagged = () => apiFetch<{ items: FlaggedProblem[] }>("/api/admin/problems/flagged");
export const pregen = (body: { action: "status" | "deficits" | "submit" | "collect"; jobId?: string; maxRequests?: number; poolMin?: number; companies?: string[] }) =>
  apiFetch<{ jobs?: PregenJob[]; poolMin?: number; cells?: { topic: string; difficulty: Difficulty; have: number; need: number }[]; totalNeed?: number; job?: PregenJob | null; message?: string; collected?: { id: string; status: string; processed: number; batchStatus: string }[] }>("/api/admin/pregen", { method: "POST", body });
export const leaderboardSnapshot = (action: "snapshot" | "daily" = "snapshot") =>
  apiFetch<{ global?: { total: number }; week?: { week: string }; ms?: number; created?: boolean; challenge?: unknown }>("/api/admin/leaderboard-snapshot", { method: "POST", body: { action } });
export interface FlaggedProblem { id: string; slug: string; title: string; difficulty: Difficulty; status: "draft" | "verified" | "retired"; tags: string[]; flagCount: number; flagReasons: string[]; reports: { id: string; uid: string; reason: string; details: string; createdAt: string | null }[] }
export interface ReverifyResult { id: string; title: string; results: { language: Language; verdict: string; passed: number; total: number; ok: boolean }[]; action: "kept" | "languages_disabled" | "retired"; disabled: Language[] }
export const reverifyProblem = (id: string) => apiFetch<ReverifyResult>(`/api/admin/problems/${id}/reverify`, { method: "POST", body: {} });
export const setProblemStatus = (id: string, status: "verified" | "retired") => apiFetch<{ ok: true; status: string }>(`/api/admin/problems/${id}`, { method: "PATCH", body: { status } });

// ── Contact ─────────────────────────────────────────────────────────────────
export const sendContact = (body: { name: string; email: string; subject: string; message: string }) =>
  apiFetch<{ ok: true }>("/api/contact", { method: "POST", body, anonymous: true });

export type { Difficulty, Language, ItemStatus, PracticeState };

// ── Competition rooms (Module 06) ───────────────────────────────────────────
import type { RoomSettings } from "@/lib/rooms/settings";
import type { PenaltyRule } from "@/lib/rooms/integrity";
export interface RoomCard {
  id: string; name: string; description: string; avatar: { icon: string; hue: number }; status: "lobby" | "running" | "finalising" | "finished" | "cancelled"; visibility: "public" | "private";
  host: { username: string; displayName: string; photoURL: string }; hostUid: string; memberCount: number; acceptedCount: number; maxMembers: number; count: number; durationMin: number;
  difficultyMode: string; fixedDifficulty: Difficulty; topicMode: string; topicPool: string[]; languages: Language[]; rated: boolean; joinApproval: "manual" | "auto";
  scheduledAt: string | null; startedAt: string | null; endsAt: string | null; finishedAt: string | null; createdAt: string; estimate: { need: number; likely: number };
  mine: { state: string; role: string; rank: number | null; final: number; solved: number; ratingDelta: number | null } | null;
}
export interface RoomMemberDTO { uid: string; username: string; displayName: string; photoURL: string; role: "host" | "member"; state: string; ready: boolean; online: boolean; joinedAt: string }
export interface RoomSlotDTO { index: number; difficulty: Difficulty | null; topics: string[]; status: "filled" | "missing" | "generating" | "failed" | "dropped"; error: string | null; problemId: string | null }
export interface RoomProblemDTO { index: number; problemId: string; slug: string; title: string; difficulty: Difficulty; tags: string[]; points: number }
export interface LeaderboardRowDTO {
  uid: string; username: string; displayName: string; photoURL: string; state: string; rank: number | null; final: number; solved: number; totalTimeSec: number; violations: number; penaltyPct: number;
  perProblem: Record<string, { status: string; points: number; attempts: number; acceptedAt: string | null }>; online: boolean; ratingDelta: number | null; leftEarly: boolean;
}
export interface LeaderboardDTO { rows: LeaderboardRowDTO[]; frozen: boolean; hidden: boolean; frozenAt: string | null }
export interface RoomDetail {
  room: RoomCard & { code: string | null; settings: RoomSettings; summary: string[]; slots: RoomSlotDTO[]; problemSet: RoomProblemDTO[]; capacityHit: boolean; finalised: { similarityChecked: boolean; ratingsApplied: boolean; rankedCount: number }; rematchOf: string | null; rules: PenaltyRule[]; consentVersion: string };
  members: RoomMemberDTO[];
  me: { uid: string; state: string; role: string; ready: boolean; consented: boolean; unlockedIndex: number; score: { raw: number; final: number; solved: number; penaltyPct: number }; violations: { count: number; byType: Record<string, number>; penaltyPct: number }; perProblem: Record<string, { status: string; points: number; attempts: number; runs: number }>; rank: number | null; ratingDelta: number | null } | null;
  leaderboard: LeaderboardDTO | null;
  budget: { date: string; used: number; cap: number; remaining: number; backgroundRemaining: number; reserve: number; estimate: { need: number; likely: number }; level: "ok" | "tight" | "over" | "unlimited" } | null;
  now: string;
}
export const rooms = {
  list: (scope: "public" | "mine" | "history") => apiFetch<{ rooms: RoomCard[] }>(`/api/rooms?scope=${scope}`),
  create: (settings: Partial<RoomSettings> & { name: string }) => apiFetch<{ room: RoomCard; code: string; missing: number }>("/api/rooms", { method: "POST", body: settings }),
  joinByCode: (code: string) => apiFetch<{ roomId: string; state: string }>("/api/rooms/join", { method: "POST", body: { code } }),
  join: (id: string) => apiFetch<{ roomId: string; state: string }>(`/api/rooms/${id}/join`, { method: "POST" }),
  get: (id: string) => apiFetch<RoomDetail>(`/api/rooms/${id}`),
  patch: (id: string, patch: Partial<RoomSettings>) => apiFetch<{ room: RoomCard }>(`/api/rooms/${id}`, { method: "PATCH", body: patch }),
  member: (id: string, uid: string, action: "accept" | "reject" | "kick") => apiFetch<{ ok: true }>(`/api/rooms/${id}/members/${uid}`, { method: "POST", body: { action } }),
  leave: (id: string) => apiFetch<{ ok: true }>(`/api/rooms/${id}/leave`, { method: "POST" }),
  cancel: (id: string) => apiFetch<{ ok: true }>(`/api/rooms/${id}/cancel`, { method: "POST" }),
  ready: (id: string, ready: boolean) => apiFetch<{ ok: true }>(`/api/rooms/${id}/ready`, { method: "POST", body: { ready } }),
  start: (id: string, force = false) => apiFetch<{ status: string; startedAt: string | null; endsAt: string | null }>(`/api/rooms/${id}/start`, { method: "POST", body: { force } }),
  consent: (id: string) => apiFetch<{ consentVersion: string }>(`/api/rooms/${id}/consent`, { method: "POST" }),
  end: (id: string) => apiFetch<{ status: string }>(`/api/rooms/${id}/end`, { method: "POST" }),
  rematch: (id: string) => apiFetch<{ roomId: string; code: string }>(`/api/rooms/${id}/rematch`, { method: "POST" }),
  leaderboard: (id: string) => apiFetch<LeaderboardDTO & { status: string; endsAt: string | null; now: string }>(`/api/rooms/${id}/leaderboard`),
  results: (id: string) => apiFetch<RoomResults>(`/api/rooms/${id}/results`),
  events: (id: string, uid?: string) => apiFetch<{ events: RoomEventDTO[] }>(`/api/rooms/${id}/events${uid ? `?uid=${uid}` : ""}`),
  postEvents: (id: string, events: { type: string; at: number; meta?: Record<string, unknown>; clientSeq: number; sessionId?: string }[]) =>
    apiFetch<{ violations: { count: number; byType: Record<string, number>; penaltyPct: number }; score: { raw: number; final: number; solved: number; penaltyPct: number }; spam: boolean }>(`/api/rooms/${id}/events`, { method: "POST", body: { events } }),
  waive: (id: string, uid: string, problemId: string) => apiFetch<{ ok: true }>(`/api/rooms/${id}/waive`, { method: "POST", body: { uid, problemId } }),
  /** `after` = the last `seq` read; the reply's `cursor` is where the next poll resumes. */
  chat: (id: string, after = 0) => apiFetch<{ messages: RoomChatDTO[]; cursor?: number }>(`/api/rooms/${id}/chat?after=${after}`),
  postChat: (id: string, text: string) => apiFetch<{ message: RoomChatDTO }>(`/api/rooms/${id}/chat`, { method: "POST", body: { text } }),
  skip: (id: string, index: number) => apiFetch<{ unlockedIndex: number }>(`/api/rooms/${id}/problems/${index}`, { method: "POST" }),
  budget: () => apiFetch<{ remaining: number | null; cap: number; reserve: number; date: string }>("/api/judge/budget"),
};
export interface RoomEventDTO { id?: string; uid?: string; type: string; at: string; penaltyPct: number; meta: Record<string, unknown> }
/** `seq`: monotonic per-room sequence (allocated with the write), used for gap-free polling. */
export interface RoomChatDTO { id: string; uid: string; username: string; displayName: string; text: string; at: string; seq?: number }
export interface RoomResults {
  room: { id: string; name: string; description: string; avatar: { icon: string; hue: number }; status: string; hostUid: string; host: { username: string; displayName: string; photoURL: string }; startedAt: string | null; endsAt: string | null; finishedAt: string | null; settings: RoomSettings; problemSet: RoomProblemDTO[]; finalised: { similarityChecked: boolean; ratingsApplied: boolean; rankedCount: number }; rematchOf: string | null; capacityHit: boolean };
  standings: LeaderboardRowDTO[];
  perProblem: (RoomProblemDTO & { solved: number; attempted: number; firstSolver: { uid: string; username: string; at: string } | null })[];
  timeline: { uid: string; problemId: string; at: string; pointsAfter: number }[];
  similarity: { uid: string; username: string; problemId: string; with: string; score: number; level: "flag" | "strong"; waived: boolean }[];
  me: { uid: string; rank: number | null; score: { raw: number; final: number; solved: number; penaltyPct: number }; ratingBefore: number | null; ratingDelta: number | null; events: RoomEventDTO[] } | null;
  isHost: boolean;
}
