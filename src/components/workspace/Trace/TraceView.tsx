"use client";
/**
 * The visualizer layout (Module 07 §3.5, Visualizer v2 §3.6): code | where we are (stack plates) | stage
 * (memory and / or the recursion call tree), with "what just happened" captions, the output strip, the
 * timeline and the AI narration below. Owns playback: stepping follows the chosen "step by" level,
 * predict mode can pause before a step to ask a question, and breakpoints / exceptions / "stop when"
 * conditions halt playback.
 */
import { useCallback, useEffect, useMemo, useRef } from "react";
import { AlertTriangle, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { Replayer } from "@/lib/trace/replay";
import { findStep } from "@/lib/trace/replay";
import { analyze, nextStop, valueKey } from "@/lib/trace/analyze";
import { accessNames } from "@/lib/trace/captions";
import { parseCondition } from "@/lib/trace/condition";
import { questionFor } from "@/lib/trace/predict";
import { indexVariables, pointerLabels, reachable } from "@/lib/trace/shapes";
import { isRef, type Compare, type Trace, type TraceState } from "@/lib/trace/types";
import { useTrace, type TracePanel } from "@/store/trace";
import { useWorkspace } from "@/store/workspace";
import { usePrefersReducedMotion } from "@/components/design/motion";
import { TraceCode } from "@/components/workspace/Trace/TraceCode";
import { FramesColumn } from "@/components/workspace/Trace/FramesColumn";
import { MemoryCanvas } from "@/components/workspace/Trace/MemoryCanvas";
import { Timeline } from "@/components/workspace/Trace/Timeline";
import { ExplainPanel } from "@/components/workspace/Trace/ExplainPanel";
import { CaptionBar } from "@/components/workspace/Trace/CaptionBar";
import { CallTreeView } from "@/components/workspace/Trace/stage/CallTreeView";
import { StageContext, type StageCtx } from "@/components/workspace/Trace/stage/context";
import { traceSourceKey } from "@/components/workspace/hooks/useVisualize";

const BASE_MS = 700;

function snapshot(s: TraceState): TraceState {
  // the replayer mutates in place: copy so React sees a new object and later steps cannot change this one
  return { stack: s.stack.map((f) => ({ ...f })), locals: { ...s.locals }, heap: { ...s.heap }, stdout: s.stdout };
}

const PANELS: { value: TracePanel; label: string }[] = [{ value: "memory", label: "Memory" }, { value: "calls", label: "Call tree" }, { value: "split", label: "Both" }];

export function TraceView({ trace, onRerun }: { trace: Trace; onRerun: () => void }) {
  const cursor = useTrace((s) => s.cursor);
  const moveKind = useTrace((s) => s.moveKind);
  const playing = useTrace((s) => s.playing);
  const setPlaying = useTrace((s) => s.setPlaying);
  const speed = useTrace((s) => s.speed);
  const breakpoints = useTrace((s) => s.breakpoints);
  const code = useTrace((s) => s.code);
  const caseIndex = useTrace((s) => s.caseIndex);
  const sourceKey = useTrace((s) => s.sourceKey);
  const source = useTrace((s) => s.source);
  const panelPref = useTrace((s) => s.panel);
  const setPanel = useTrace((s) => s.setPanel);
  const condition = useTrace((s) => s.condition);
  const problem = useWorkspace((s) => s.problem);
  const liveCode = useWorkspace((s) => s.code[s.language] ?? "");
  const language = useWorkspace((s) => s.language);
  const cases = useWorkspace((s) => s.cases);
  const reduced = usePrefersReducedMotion();
  const stale = source.kind === "mine" && sourceKey !== null && sourceKey !== traceSourceKey(language, liveCode, caseIndex, cases[caseIndex]?.values ?? []);

  const analysis = useMemo(() => analyze(trace), [trace]);
  const replayer = useMemo(() => new Replayer(trace), [trace]);
  const prevReplayer = useMemo(() => new Replayer(trace), [trace]);
  const peek = useMemo(() => new Replayer(trace), [trace]);
  const state = useMemo(() => snapshot(replayer.at(cursor)), [replayer, cursor]);
  const prev = useMemo(() => (cursor > 0 ? snapshot(prevReplayer.at(cursor - 1)) : null), [prevReplayer, cursor]);
  const step = trace.steps[cursor];
  const paramTypes = useMemo(() => Object.fromEntries((problem?.params ?? []).map((p) => [p.name, p.type])), [problem]);
  const idxVars = useMemo(() => indexVariables(code), [code]);
  const cond = useMemo(() => (condition ? parseCondition(condition) : null), [condition]);

  const ctx: StageCtx | null = useMemo(() => {
    if (!step) return null;
    const reads = new Map<string, Set<string>>();
    for (const r of step.reads ?? []) (reads.get(r.id) ?? reads.set(r.id, new Set()).get(r.id)!).add(valueKey(r.k));
    const checks = new Map<string, Compare[]>();
    for (const c of step.cmp ?? []) if (isRef(c.r)) (checks.get(c.r.ref) ?? checks.set(c.r.ref, []).get(c.r.ref)!).push(c);
    return {
      analysis, state, prev, step, cursor, lang: trace.lang, code, paramTypes,
      animate: moveKind === "step" && !reduced,
      duration: Math.min(0.5, Math.max(0.12, (BASE_MS / speed) * 0.6 / 1000)),
      events: analysis.events[cursor] ?? [], reads, checks,
      labels: pointerLabels(state), names: accessNames(state), idxVars,
    };
  }, [analysis, state, prev, step, cursor, trace.lang, code, paramTypes, moveKind, reduced, speed, idxVars]);

  // ── navigation ────────────────────────────────────────────────────────────
  /** Asks a predict question before revealing `target`; returns true when the step is held back. */
  const maybeAsk = useCallback((target: number): boolean => {
    const s = useTrace.getState();
    if (!s.predict || target <= 0 || s.asked.includes(target)) return false;
    const lastAsked = s.asked.length ? Math.max(...s.asked) : -Infinity;
    if (target - lastAsked < 3) return false;
    const before = snapshot(peek.at(target - 1));
    const after = snapshot(peek.at(target));
    const reads = (trace.steps[target].reads ?? []).map((r) => {
      const o = before.heap[r.id];
      if (o && (o.t === "list" || o.t === "tuple") && typeof r.k === "number") return o.items[r.k];
      if (o && o.t === "dict") return o.entries.find(([k]) => valueKey(k) === valueKey(r.k))?.[1];
      return undefined;
    }).filter((v) => v !== undefined);
    const q = questionFor(analysis, target, trace.steps[target - 1].line, before, after, trace.lang, reads as never[]);
    if (!q) return false;
    s.ask(q);
    return true;
  }, [analysis, peek, trace]);

  const next = useCallback(() => {
    const s = useTrace.getState();
    if (s.question) { s.reveal(); return; }
    const target = nextStop(analysis, s.zoom, trace.steps.length, s.cursor, 1);
    if (target === null) return;
    s.setPlaying(false);
    if (maybeAsk(target)) return;
    s.stepTo(target);
  }, [analysis, trace.steps.length, maybeAsk]);

  const back = useCallback(() => {
    const s = useTrace.getState();
    const target = nextStop(analysis, s.zoom, trace.steps.length, s.cursor, -1);
    s.setPlaying(false);
    if (target !== null) s.setCursor(target);
  }, [analysis, trace.steps.length]);

  const play = useCallback(() => {
    const s = useTrace.getState();
    if (s.question) s.reveal();
    s.setPlaying(true);
  }, []);

  // ── playback ──────────────────────────────────────────────────────────────
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!playing) return;
    const tick = () => {
      const s = useTrace.getState();
      if (!s.trace || !s.playing) return;
      const target = nextStop(analysis, s.zoom, s.trace.steps.length, s.cursor, 1);
      if (target === null) { s.setPlaying(false); return; }
      if (maybeAsk(target)) return; // ask() pauses playback
      s.stepTo(target);
      const st = s.trace.steps[target];
      if (st.ev === "line" && s.breakpoints.includes(st.line)) { s.setPlaying(false); return; }
      if (st.ev === "exception") { s.setPlaying(false); return; }
      if (cond?.ok) {
        const was = cond.test(snapshot(peek.at(Math.max(0, target - 1))));
        if (!was && cond.test(snapshot(peek.at(target)))) { s.setPlaying(false); return; }
      }
      timer.current = setTimeout(tick, BASE_MS / s.speed);
    };
    timer.current = setTimeout(tick, BASE_MS / speed);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [playing, speed, breakpoints, analysis, maybeAsk, cond, peek]);

  const onKey = useCallback((e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (t.tagName === "INPUT" || t.tagName === "SELECT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
    const s = useTrace.getState();
    if (e.key === "ArrowRight") { e.preventDefault(); next(); }
    else if (e.key === "ArrowLeft") { e.preventDefault(); back(); }
    else if (e.key === " ") { e.preventDefault(); if (s.question) return; if (s.playing) setPlaying(false); else play(); }
    else if (e.key === "Home") { e.preventDefault(); s.setCursor(0); }
    else if (e.key === "End") { e.preventDefault(); s.setCursor(trace.steps.length - 1); }
  }, [next, back, play, setPlaying, trace.steps.length]);

  const jumpToLine = useCallback((line: number) => {
    const s = useTrace.getState();
    const i = findStep(trace, s.cursor, 1, (st) => st.line === line) ?? findStep(trace, -1, 1, (st) => st.line === line);
    if (i !== null) { s.setPlaying(false); s.setCursor(i); }
  }, [trace]);

  if (!step || !ctx) return null;
  const expected = trace.expected;
  const out = state.stdout;
  const diverged = trace.divergeAt !== undefined && cursor >= trace.divergeAt;
  const hasCalls = analysis.calls.size >= 2;
  const panel: TracePanel = hasCalls ? (panelPref ?? (analysis.recursive ? "split" : "memory")) : "memory";
  // pure recursion on numbers has nothing in memory: let the call tree take the column
  const memEmpty = [...reachable(state)].every((id) => state.heap[id]?.t === "func");

  return (
    <StageContext.Provider value={ctx}>
      <div className="flex h-full min-h-0 flex-col outline-none" tabIndex={0} onKeyDown={onKey} aria-label="Visualizer">
        {source.kind === "reference" && (
          <div className="flex items-center gap-2 border-b border-line bg-brand-from/[0.07] px-3 py-1 text-[12px] text-fg-1">
            <Sparkles className="size-3.5 text-brand-to" /> Watching the AlgoBook reference solution — <span className="font-medium">{source.title}</span>
            <button type="button" onClick={onRerun} className="ml-1 font-medium text-brand-to hover:underline">Visualize my code instead</button>
          </div>
        )}
        {(stale || trace.truncated) && (
          <div className={cn("flex items-center gap-2 border-b border-line px-3 py-1 text-[12px]", stale ? "bg-medium/10 text-fg-1" : "bg-ws-bar text-fg-2")}>
            {stale ? <><RefreshCw className="size-3.5 text-medium" /> The code or the test case changed since this run.<button type="button" onClick={onRerun} className="ml-1 font-medium text-brand-to hover:underline">Visualize again</button></>
              : <><AlertTriangle className="size-3.5 text-medium" /> {trace.truncated === "steps" ? "Stopped after 3,000 steps — the picture below covers the beginning. Try a smaller custom test case to see everything." : trace.truncated === "time" ? "Stopped after 5 seconds. Try a smaller custom test case." : "Too many objects to draw — some are omitted."}</>}
          </div>
        )}
        <div className="grid min-h-0 flex-1 grid-cols-[minmax(240px,4fr)_minmax(200px,3fr)_minmax(300px,6fr)] divide-x divide-line">
          <div className="min-h-0 min-w-0"><TraceCode trace={trace} code={code} cursor={cursor} onJumpToLine={jumpToLine} /></div>
          <div className="min-h-0 min-w-0"><FramesColumn trace={trace} state={state} step={step} prev={prev} /></div>
          <div className="flex min-h-0 min-w-0 flex-col">
            {hasCalls && (
              <div className="flex items-center justify-end gap-1 border-b border-line px-2 py-1">
                <div role="radiogroup" aria-label="Right panel" className="flex overflow-hidden rounded-[5px] border border-line">
                  {PANELS.map((p) => (
                    <button key={p.value} type="button" role="radio" aria-checked={panel === p.value} onClick={() => setPanel(p.value)}
                      className={cn("px-2 py-0.5 text-[11px] font-medium transition-colors", panel === p.value ? "bg-brand-from/20 text-fg-1" : "text-fg-3 hover:bg-ws-hover hover:text-fg-1")}>{p.label}</button>
                  ))}
                </div>
              </div>
            )}
            {panel !== "memory" && <div className={cn("min-h-0 p-2", panel === "split" && !memEmpty ? "h-[46%] shrink-0 border-b border-line" : "flex-1")}><CallTreeView /></div>}
            {panel !== "calls" && <div className={cn("ws-scroll min-h-0 overflow-y-auto p-2", panel === "split" && memEmpty ? "shrink-0 border-t border-line" : "flex-1")}><MemoryCanvas /></div>}
          </div>
        </div>
        <CaptionBar trace={trace} />
        <div className="flex items-stretch gap-2 border-t border-line bg-ws-bar px-2 py-1.5 text-[12px]">
          <div className="min-w-0 flex-1">
            <p className="text-[10px] uppercase tracking-wide text-fg-3">Output so far</p>
            <pre className={cn("ws-scroll max-h-12 overflow-auto whitespace-pre-wrap font-mono text-[12px] text-fg-1", diverged && "text-wrong")}>{out || " "}</pre>
          </div>
          {expected !== undefined && (
            <div className="min-w-0 flex-1 border-l border-line pl-2">
              <p className="text-[10px] uppercase tracking-wide text-fg-3">Expected</p>
              <pre className="ws-scroll max-h-12 overflow-auto whitespace-pre-wrap font-mono text-[12px] text-fg-2">{expected}</pre>
            </div>
          )}
          {trace.exception && (
            <div className="min-w-0 flex-1 border-l border-line pl-2">
              <p className="text-[10px] uppercase tracking-wide text-wrong">Exception</p>
              <pre className="ws-scroll max-h-12 overflow-auto whitespace-pre-wrap font-mono text-[12px] text-wrong">{trace.exception.type}: {trace.exception.message}</pre>
            </div>
          )}
        </div>
        <Timeline trace={trace} onNext={next} onPrev={back} onPlay={play} />
        <ExplainPanel trace={trace} />
      </div>
    </StageContext.Provider>
  );
}
