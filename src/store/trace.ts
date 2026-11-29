"use client";
/**
 * Visualizer state (Module 07 §3.4, Visualizer v2 §3.6): the current trace, playback cursor, UI selection,
 * and the v2 learning controls (step-by level, predict mode, stop-when condition, per-object views).
 */
import { create } from "zustand";
import type { TraceProgress } from "@/lib/trace/run";
import type { Trace } from "@/lib/trace/types";
import type { Zoom } from "@/lib/trace/analyze";
import type { Question } from "@/lib/trace/predict";

export type TraceStatus = "idle" | "preparing" | "loading" | "running" | "done" | "error";
export type PlaybackSpeed = 0.25 | 0.5 | 1 | 2 | 4;
/** Right column: the memory stage, the recursion call tree, or both stacked. */
export type TracePanel = "memory" | "calls" | "split";
/** What the trace shows: the learner's own code or an AlgoBook reference solution. */
export type TraceSource = { kind: "mine" } | { kind: "reference"; title: string };

export interface TraceState {
  status: TraceStatus;
  progress: TraceProgress | null;
  error: { message: string; line: number | null } | null;
  trace: Trace | null;
  /** Which workspace case the trace was made from. */
  caseIndex: number;
  /** Hash of code + case used for the trace (stale detection). */
  sourceKey: string | null;
  /** The code that was traced (shown in the read-only code column). */
  code: string;
  source: TraceSource;
  cursor: number;
  /** How the cursor last moved: a single step (animate the change) or a jump (redraw instantly). */
  moveKind: "step" | "jump";
  playing: boolean;
  speed: PlaybackSpeed;
  breakpoints: number[];
  /** Selected heap object or `frameId:name`. */
  selected: string | null;
  showHarness: boolean;
  explain: { open: boolean; text: string; streaming: boolean; error: string | null; forStep: number | null; question: "step" | "chapter" | "failure" | null };
  // ── v2 ──
  zoom: Zoom;
  panel: TracePanel | null;
  predict: boolean;
  question: Question | null;
  /** Index the learner picked for the open question (null while unanswered). */
  answered: number | null;
  score: { right: number; total: number };
  /** Steps already asked about (never ask twice). */
  asked: number[];
  condition: string;
  /** Per-object view override (lists: cells/bars/stack/queue/heap, grids: cells/heat). */
  views: Record<string, string>;
  setStatus: (s: Partial<Pick<TraceState, "status" | "progress" | "error">>) => void;
  setTrace: (t: Trace | null, caseIndex: number, sourceKey: string | null, code?: string, source?: TraceSource) => void;
  setCursor: (i: number) => void;
  /** Move by one stop (animated). */
  stepTo: (i: number) => void;
  step: (dir: 1 | -1) => void;
  setPlaying: (p: boolean) => void;
  setSpeed: (s: PlaybackSpeed) => void;
  toggleBreakpoint: (line: number) => void;
  setSelected: (s: string | null) => void;
  setShowHarness: (v: boolean) => void;
  setExplain: (p: Partial<TraceState["explain"]>) => void;
  setZoom: (z: Zoom) => void;
  setPanel: (p: TracePanel) => void;
  setPredict: (on: boolean) => void;
  ask: (q: Question) => void;
  answer: (i: number) => void;
  /** Close the open question and reveal its step. */
  reveal: () => void;
  setCondition: (c: string) => void;
  setView: (id: string, v: string) => void;
  reset: () => void;
}

const initialExplain: TraceState["explain"] = { open: false, text: "", streaming: false, error: null, forStep: null, question: null };
const clean = { question: null, answered: null, asked: [] as number[], score: { right: 0, total: 0 }, views: {} };

export const useTrace = create<TraceState>()((set, get) => ({
  status: "idle", progress: null, error: null, trace: null, caseIndex: 0, sourceKey: null, code: "", source: { kind: "mine" },
  cursor: 0, moveKind: "jump", playing: false, speed: 1, breakpoints: [], selected: null, showHarness: false, explain: initialExplain,
  zoom: "line", panel: null, predict: false, condition: "", ...clean,
  setStatus: (p) => set(p),
  setTrace: (trace, caseIndex, sourceKey, code = "", source = { kind: "mine" }) => set({ trace, caseIndex, sourceKey, code, source, cursor: 0, moveKind: "jump", playing: false, selected: null, explain: initialExplain, status: trace ? "done" : "idle", error: null, progress: null, panel: null, ...clean }),
  setCursor: (i) => {
    const n = get().trace?.steps.length ?? 0;
    set({ cursor: Math.max(0, Math.min(Math.max(0, n - 1), i)), moveKind: "jump", question: null, answered: null });
  },
  stepTo: (i) => {
    const n = get().trace?.steps.length ?? 0;
    set({ cursor: Math.max(0, Math.min(Math.max(0, n - 1), i)), moveKind: "step" });
  },
  step: (dir) => { const s = get(); s.stepTo(s.cursor + dir); },
  setPlaying: (playing) => set({ playing }),
  setSpeed: (speed) => set({ speed }),
  toggleBreakpoint: (line) => set((s) => ({ breakpoints: s.breakpoints.includes(line) ? s.breakpoints.filter((l) => l !== line) : [...s.breakpoints, line].sort((a, b) => a - b) })),
  setSelected: (selected) => set({ selected }),
  setShowHarness: (showHarness) => set({ showHarness }),
  setExplain: (p) => set((s) => ({ explain: { ...s.explain, ...p } })),
  setZoom: (zoom) => set({ zoom }),
  setPanel: (panel) => set({ panel }),
  setPredict: (predict) => set({ predict, question: null, answered: null }),
  ask: (q) => set((s) => ({ question: q, answered: null, playing: false, asked: s.asked.includes(q.at) ? s.asked : [...s.asked, q.at] })),
  answer: (i) => set((s) => {
    if (!s.question || s.answered !== null) return {};
    const right = i === s.question.answer;
    return { answered: i, score: { right: s.score.right + (right ? 1 : 0), total: s.score.total + 1 } };
  }),
  reveal: () => {
    const q = get().question;
    if (!q) return;
    set({ question: null, answered: null });
    get().stepTo(q.at);
  },
  setCondition: (condition) => set({ condition }),
  setView: (id, v) => set((s) => ({ views: { ...s.views, [id]: v } })),
  reset: () => set({ status: "idle", progress: null, error: null, trace: null, cursor: 0, playing: false, selected: null, breakpoints: [], explain: initialExplain, sourceKey: null, source: { kind: "mine" }, panel: null, ...clean }),
}));
