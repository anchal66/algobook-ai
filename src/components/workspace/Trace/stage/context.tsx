"use client";
/**
 * Shared context of the visualizer stage (Visualizer v2 §3.4): the analysis, the current and previous
 * states, this step's events / reads / comparisons, naming helpers, and the motion settings — so every
 * view animates the same way (single steps tween, jumps redraw instantly, reduced motion never moves).
 */
import { createContext, useContext } from "react";
import type { Analysis, TraceEvent } from "@/lib/trace/analyze";
import { valueKey } from "@/lib/trace/analyze";
import type { Compare, Step, TraceLanguage, TraceState } from "@/lib/trace/types";

export interface StageCtx {
  analysis: Analysis;
  state: TraceState;
  prev: TraceState | null;
  step: Step;
  cursor: number;
  lang: TraceLanguage;
  code: string;
  paramTypes: Record<string, string>;
  /** Tween changes from `prev` to `state`. */
  animate: boolean;
  /** Seconds per tween. */
  duration: number;
  events: TraceEvent[];
  /** Heap id → keys (valueKey) read since the previous step. */
  reads: Map<string, Set<string>>;
  /** Comparisons whose right side is this heap id (membership checks). */
  checks: Map<string, Compare[]>;
  /** Variable labels per heap id. */
  labels: Record<string, { name: string; frameId: number }[]>;
  /** Access path per heap id (`dp[2]`, `root.left`). */
  names: Map<string, string>;
  /** `arr[i]` index variables found in the source, per container name. */
  idxVars: Record<string, Set<string>>;
}

export const StageContext = createContext<StageCtx | null>(null);

export function useStage(): StageCtx {
  const c = useContext(StageContext);
  if (!c) throw new Error("useStage outside StageContext");
  return c;
}

export const EASE = [0.22, 1, 0.36, 1] as const;

/** framer-motion transition for this step. */
export function tween(ctx: Pick<StageCtx, "animate" | "duration">, delay = 0) {
  return ctx.animate ? { duration: ctx.duration, ease: EASE, delay } : { duration: 0 };
}

export function readsFor(ctx: StageCtx, id: string): Set<string> {
  return ctx.reads.get(id) ?? EMPTY;
}
const EMPTY = new Set<string>();

export function eventsFor<K extends TraceEvent["k"]>(ctx: StageCtx, id: string, ...kinds: K[]): Extract<TraceEvent, { k: K }>[] {
  return ctx.events.filter((e): e is Extract<TraceEvent, { k: K }> => (kinds as string[]).includes(e.k) && "id" in e && e.id === id);
}

export { valueKey };
