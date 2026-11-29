"use client";
/**
 * Recursion call tree (Visualizer v2 §3.4 / Module 07 V-10). Grows as calls happen: the current call is
 * solid, calls waiting on the stack are outlined, returned calls show their value, and when a call returns
 * a chip carries the value up to its parent. Memo hits are dashed amber, repeated sub-problems ("computed
 * 3×") are badged, base cases are tagged. Click a call to jump to it.
 */
import { useEffect, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import { GitBranch } from "lucide-react";
import { cn } from "@/lib/utils";
import { useTrace } from "@/store/trace";
import { isActiveAt, type CallNode } from "@/lib/trace/analyze";
import { tidyLayout } from "@/lib/trace/layout";
import { tween, useStage } from "@/components/workspace/Trace/stage/context";
import { cellText, fitLabel } from "@/components/workspace/Trace/stage/parts";

const DY = 62, BH = 34, CHAR_W = 6.4, MIN_W = 72, MAX_W = 200;

function argText(c: CallNode, heap: Parameters<typeof cellText>[1], lang: Parameters<typeof cellText>[2]): string {
  return Object.values(c.args).map((v) => cellText(v, heap, lang)).join(", ");
}

/** Box label (`fn(args)`), capped so one call cannot widen the whole tree; the full text is in the tooltip. */
function callLabel(c: CallNode, heap: Parameters<typeof cellText>[1], lang: Parameters<typeof cellText>[2]): string {
  return fitLabel(`${c.fn}(${argText(c, heap, lang)})`, 28);
}

function boxWidth(label: string, ret: string | null): number {
  const chars = Math.max(label.length, ret ? ret.length + 7 : 0);
  return Math.min(MAX_W, Math.max(MIN_W, Math.round(chars * CHAR_W + 18)));
}

export function CallTreeView() {
  const ctx = useStage();
  const setCursor = useTrace((s) => s.setCursor);
  const { analysis, cursor, state } = ctx;
  const visible = useMemo(() => analysis.callOrder.filter((id) => analysis.calls.get(id)!.start <= cursor), [analysis, cursor]);
  const visibleSet = useMemo(() => new Set(visible), [visible]);
  // uniform spacing from the widest visible box (tidy layout uses one column width)
  const DX = useMemo(() => {
    let w = MIN_W;
    for (const id of visible) { const c = analysis.calls.get(id)!; w = Math.max(w, boxWidth(callLabel(c, state.heap, ctx.lang), c.ret !== undefined ? fitLabel(cellText(c.ret, state.heap, ctx.lang), 18) : null)); }
    return w + 12;
  }, [visible, analysis, state.heap, ctx.lang]);
  const layout = useMemo(() => {
    const roots = visible.filter((id) => { const c = analysis.calls.get(id)!; return c.parent === null || !visibleSet.has(c.parent); }).map(String);
    return tidyLayout(roots, (id) => analysis.calls.get(Number(id))!.children.filter((c) => visibleSet.has(c)).map(String), { dx: DX, dy: DY, maxNodes: 300 });
  }, [analysis, visible, visibleSet, DX]);
  const by = useMemo(() => new Map(layout.nodes.map((n) => [Number(n.id), n])), [layout]);
  const top = state.stack[state.stack.length - 1];
  const currentId = top?.id ?? null;

  const stats = useMemo(() => {
    let depth = 0, repeats = 0;
    for (const id of visible) { const c = analysis.calls.get(id)!; depth = Math.max(depth, c.depth); if (c.recomputed) repeats++; }
    return { calls: visible.length, depth, repeats };
  }, [analysis, visible]);

  // keep the current call in view
  const wrap = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (currentId === null || !wrap.current) return;
    const n = by.get(currentId);
    if (!n) return;
    const el = wrap.current;
    const left = n.x - el.clientWidth / 2, topY = n.y - el.clientHeight / 2;
    el.scrollTo({ left: Math.max(0, left), top: Math.max(0, topY), behavior: ctx.animate ? "smooth" : "auto" });
  }, [currentId, by, ctx.animate]);

  if (!analysis.calls.size) return <p className="p-2 text-xs text-fg-3">No function calls yet.</p>;

  const returning = currentId !== null ? analysis.calls.get(currentId) : undefined;
  const travel = returning && isActiveAt(returning, cursor) === "returning" && returning.parent !== null && by.has(returning.parent) && by.has(returning.id) && returning.ret !== undefined ? returning : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-1 pb-1 text-[11px] text-fg-3">
        <span className="flex items-center gap-1.5 font-medium uppercase tracking-wide"><GitBranch className="size-3.5" /> Call tree</span>
        <span>{stats.calls} {stats.calls === 1 ? "call" : "calls"} · max depth {stats.depth}{stats.repeats ? ` · ${stats.repeats} computed again` : ""}</span>
        {layout.truncated && <span className="text-medium">showing the first 300 calls</span>}
      </p>
      <div ref={wrap} className="ws-scroll relative min-h-0 flex-1 overflow-auto rounded-[8px] border border-line bg-ws-bar">
        <svg width={Math.max(layout.width, 120)} height={layout.height + 20} className="block" role="img" aria-label="Recursion call tree">
          {layout.nodes.map((n) => {
            const c = analysis.calls.get(Number(n.id))!;
            const p = c.parent !== null ? by.get(c.parent) : undefined;
            if (!p) return null;
            const st = isActiveAt(c, cursor);
            return <motion.line key={`e${n.id}`} initial={false} animate={{ x1: p.x, y1: p.y + BH / 2, x2: n.x, y2: n.y - BH / 2 }} transition={tween(ctx)} className={st === "active" || st === "returning" ? "stroke-brand-from" : "stroke-line"} strokeWidth={st === "active" ? 2 : 1.4} />;
          })}
          {layout.nodes.map((n) => {
            const c = analysis.calls.get(Number(n.id))!;
            const st = isActiveAt(c, cursor);
            const isCur = c.id === currentId;
            const done = st === "done" || st === "returning";
            const fullRet = done && c.ret !== undefined ? cellText(c.ret, state.heap, ctx.lang) : null;
            const ret = fullRet !== null ? fitLabel(fullRet, 18) : null;
            const memo = done && c.kind === "memo";
            const label = callLabel(c, state.heap, ctx.lang);
            const BW = boxWidth(label, ret);
            return (
              <motion.g key={n.id} initial={ctx.animate && c.start === cursor ? { opacity: 0, scale: 0.6, x: n.x, y: n.y } : { x: n.x, y: n.y }} animate={{ opacity: 1, scale: 1, x: n.x, y: n.y }} transition={tween(ctx)}
                className="cursor-pointer" onClick={() => setCursor(c.start)} role="button" aria-label={`Jump to ${c.fn}(${argText(c, state.heap, ctx.lang)})`}>
                <title>{`${c.fn}(${Object.entries(c.args).map(([k, v]) => `${k}=${cellText(v, state.heap, ctx.lang)}`).join(", ")})${fullRet !== null ? ` → ${fullRet}` : ""}${c.recomputed ? ` · computed ${c.repeat + 1}×` : ""}`}</title>
                <rect x={-BW / 2} y={-BH / 2} width={BW} height={BH} rx={7}
                  className={cn(isCur ? "fill-brand-from/30 stroke-brand-from" : st === "active" ? "fill-ws-panel stroke-brand-from" : memo ? "fill-medium/10 stroke-medium" : done ? "fill-accepted/10 stroke-accepted/60" : "fill-ws-panel stroke-line")}
                  strokeWidth={isCur ? 2.5 : st === "active" ? 1.8 : 1.3} strokeDasharray={memo ? "4 3" : undefined} />
                <text y={ret !== null ? -5 : 0} textAnchor="middle" dominantBaseline="central" className="fill-fg-1 font-mono text-[10.5px]">{label}</text>
                {ret !== null && <text y={9} textAnchor="middle" dominantBaseline="central" className={cn("font-mono text-[10px] font-semibold", memo ? "fill-medium" : "fill-accepted")}>{memo ? "memo " : ""}→ {ret}</text>}
                {c.recomputed && <g transform={`translate(${BW / 2 - 4}, ${-BH / 2})`}><rect x={-14} y={-7} width={24} height={13} rx={6} className="fill-medium" /><text x={-2} textAnchor="middle" dominantBaseline="central" className="fill-ws-panel font-mono text-[9px] font-bold">×{c.repeat + 1}</text></g>}
                {done && c.kind === "base" && c.children.length === 0 && <text y={BH / 2 + 9} textAnchor="middle" className="fill-fg-3 text-[9px]">base case</text>}
              </motion.g>
            );
          })}
          {travel && ctx.animate && (() => {
            const from = by.get(travel.id)!, to = by.get(travel.parent!)!;
            return (
              <motion.g key={`t${cursor}`} initial={{ x: from.x, y: from.y - BH / 2, opacity: 1 }} animate={{ x: to.x, y: to.y + BH / 2, opacity: [1, 1, 0] }} transition={{ duration: ctx.duration * 1.8, ease: "easeInOut" }}>
                <rect x={-30} y={-9} width={60} height={18} rx={9} className="fill-accepted" />
                <text textAnchor="middle" dominantBaseline="central" className="fill-ws-panel font-mono text-[10px] font-bold">{fitLabel(cellText(travel.ret!, state.heap, ctx.lang), 8)}</text>
              </motion.g>
            );
          })()}
        </svg>
      </div>
    </div>
  );
}
