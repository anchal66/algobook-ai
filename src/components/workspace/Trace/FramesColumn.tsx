"use client";
/**
 * "Where we are": the call stack as plates (Module 07 V-10, Visualizer v2): a call slides a plate in on
 * top, a return slides it out; each plate shows the call with its arguments, its locals with change
 * flashes (old value struck through) and the recursion depth.
 */
import { useMemo } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CornerDownRight, Layers } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatValue } from "@/lib/trace/replay";
import { isRef, type Step, type Trace, type TraceState, type Value } from "@/lib/trace/types";
import { useTrace } from "@/store/trace";
import { tween, useStage } from "@/components/workspace/Trace/stage/context";
import { cellText } from "@/components/workspace/Trace/stage/parts";

export interface FramesColumnProps { trace: Trace; state: TraceState; step: Step; prev: TraceState | null }

function ValueChip({ v, heap, changed, onSelect, selected }: { v: Value; heap: TraceState["heap"]; changed: boolean; onSelect?: (id: string) => void; selected?: boolean }) {
  const text = formatValue(v, heap);
  if (isRef(v)) {
    return (
      <button type="button" onClick={() => onSelect?.(v.ref)} title={`${text} — show in memory`} className={cn("line-clamp-3 max-w-full whitespace-normal break-all rounded-[4px] px-1.5 py-0.5 text-left font-mono text-[12px] transition-colors", selected ? "bg-brand-from/25 text-fg-1" : "bg-brand-from/10 text-brand-to hover:bg-brand-from/20", changed && "trace-flash")}>
        {text}
      </button>
    );
  }
  return <span title={text.length > 40 ? text : undefined} className={cn("line-clamp-3 whitespace-normal break-all rounded-[4px] px-1 font-mono text-[12px] text-fg-1", changed && "trace-flash bg-medium/20")}>{text}</span>;
}

export function FramesColumn({ trace, state, step, prev }: FramesColumnProps) {
  const selected = useTrace((s) => s.selected);
  const setSelected = useTrace((s) => s.setSelected);
  const changed = useMemo(() => new Set(step.changed), [step]);
  const frames = [...state.stack].reverse();
  const ctx = useStage();

  return (
    <div className="ws-scroll flex h-full flex-col gap-2 overflow-y-auto p-2">
      <p className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wide text-fg-3"><Layers className="size-3.5" /> Where we are · {state.stack.length} {state.stack.length === 1 ? "frame" : "frames"}</p>
      {frames.length === 0 && <p className="px-1 text-xs text-fg-3">The harness is calling your function…</p>}
      <AnimatePresence initial={false}>
      {frames.map((f, idx) => {
        const locals = state.locals[String(f.id)] ?? {};
        const prevLocals = prev?.locals[String(f.id)];
        const isTop = idx === 0;
        const call = ctx.analysis.calls.get(f.id);
        const args = call ? Object.values(call.args).map((v) => cellText(v, state.heap, ctx.lang)).join(", ") : "";
        return (
          <motion.div key={f.id} layout={ctx.animate ? "position" : false} initial={ctx.animate ? { opacity: 0, y: -14 } : false} animate={{ opacity: 1, y: 0 }} exit={ctx.animate ? { opacity: 0, x: 24, transition: { duration: ctx.duration } } : { opacity: 0, transition: { duration: 0 } }} transition={tween(ctx)}
            className={cn("rounded-[8px] border p-2 transition-colors", isTop ? "border-brand-from/50 bg-brand-from/[0.06]" : "border-line bg-ws-bar")}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
              <span className="min-w-0 break-all font-mono text-[12px] font-semibold text-fg-1" title={`${f.fn}(${args})`}>{f.fn}({args.length > 48 ? args.slice(0, 47) + "…" : args})</span>
              <span className="text-[11px] text-fg-3">{isTop ? `line ${step.line}` : `waiting at line ${f.line}`}{state.stack.length - idx > 1 ? ` · depth ${state.stack.length - idx}` : ""}</span>
            </div>
            {isTop && step.ev === "return" && step.ret !== undefined && (
              <p className="mb-1 flex items-center gap-1 text-[12px] text-accepted"><CornerDownRight className="size-3.5" /> returns <span className="font-mono">{formatValue(step.ret, state.heap)}</span></p>
            )}
            {isTop && step.ev === "exception" && step.exc && (
              <p className="mb-1 text-[12px] text-wrong">raises <span className="font-mono">{step.exc.type}</span>: {step.exc.message}</p>
            )}
            {Object.keys(locals).length === 0 ? <p className="text-[11px] text-fg-3">no variables yet</p> : (
              <table className="w-full border-separate border-spacing-y-0.5">
                <tbody>
                  {Object.entries(locals).map(([name, v]) => {
                    const key = `${f.id}:${name}`;
                    const was = prevLocals?.[name];
                    const isChanged = changed.has(key) && prev !== null && JSON.stringify(was) !== JSON.stringify(v);
                    return (
                      <tr key={name}>
                        <td className="w-[38%] max-w-0 break-all pr-2 align-top font-mono text-[12px] text-fg-2" title={name}>{name}</td>
                        <td className="align-top">
                          <div className="flex flex-wrap items-center gap-1">
                            <ValueChip v={v} heap={state.heap} changed={isChanged} onSelect={setSelected} selected={isRef(v) && selected === v.ref} />
                            {isChanged && was !== undefined && !isRef(v) && <span className="break-all font-mono text-[11px] text-fg-3 line-through">{formatValue(was, prev?.heap)}</span>}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </motion.div>
        );
      })}
      </AnimatePresence>
      {trace.entry && (
        <div className="mt-auto break-all rounded-[8px] border border-dashed border-line p-2 text-[11px] text-fg-3">
          Test harness → <span className="font-mono text-fg-2">{trace.entry.fn}({Object.entries(trace.entry.args).map(([k, v]) => `${k}=${formatValue(v, trace.steps[0]?.heap ? Object.fromEntries(Object.entries(trace.steps[0].heap).filter(([, o]) => o) as [string, NonNullable<Step["heap"]>[string]][]) as TraceState["heap"] : undefined)}`).join(", ")})</span>
        </div>
      )}
    </div>
  );
}
