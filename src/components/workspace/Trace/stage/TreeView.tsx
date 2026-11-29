"use client";
/**
 * Trees on the stage (Visualizer v2 §3.4). Tidy layout; nodes glide when the shape changes (insertions,
 * rotations). Node colours come from the recursion: the node the current call works on, nodes whose calls
 * are still on the stack, and nodes whose calls already returned — with the returned value floating next to
 * the node ("→ 3"), so a DFS reads as "left gave 2, right gave 1, so this node returns 3". Edges the line
 * just followed (`node.left` read) glow blue; variables pointing at nodes are labelled underneath.
 */
import { useMemo } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { childrenOf, layoutTree } from "@/lib/trace/shapes";
import { isActiveAt, type CallNode } from "@/lib/trace/analyze";
import { isRef, type HeapObj } from "@/lib/trace/types";
import { eventsFor, readsFor, tween, useStage } from "@/components/workspace/Trace/stage/context";
import { cellText, fitLabel } from "@/components/workspace/Trace/stage/parts";

const R = 15;

export function TreeView({ root }: { root: string }) {
  const ctx = useStage();
  const heap = ctx.state.heap;
  const layout = useMemo(() => layoutTree(root, heap, { dx: 46, dy: 58 }), [root, heap]);
  const by = new Map(layout.nodes.map((n) => [n.id, n]));
  const bySubject = useMemo(() => {
    const m = new Map<string, CallNode[]>();
    for (const c of ctx.analysis.calls.values()) if (c.subject) (m.get(c.subject) ?? m.set(c.subject, []).get(c.subject)!).push(c);
    return m;
  }, [ctx.analysis]);
  const top = ctx.state.stack[ctx.state.stack.length - 1];
  const currentCall = top ? ctx.analysis.calls.get(top.id) : undefined;

  const stateOf = (id: string): { kind: "current" | "active" | "done" | "idle"; ret?: string; returning: boolean } => {
    const calls = bySubject.get(id) ?? [];
    if (currentCall?.subject === id) return { kind: "current", returning: isActiveAt(currentCall, ctx.cursor) === "returning", ret: isActiveAt(currentCall, ctx.cursor) === "returning" && currentCall.ret !== undefined ? cellText(currentCall.ret, heap, ctx.lang) : undefined };
    let done: CallNode | undefined;
    let active = false;
    for (const c of calls) {
      const s = isActiveAt(c, ctx.cursor);
      if (s === "active" || s === "returning") active = true;
      if (s === "done" && (!done || c.end! > done.end!)) done = c;
    }
    if (active) return { kind: "active", returning: false };
    if (done) return { kind: "done", returning: false, ret: done.ret !== undefined ? cellText(done.ret, heap, ctx.lang) : undefined };
    return { kind: "idle", returning: false };
  };

  const labelsAt = (id: string) => (ctx.labels[id] ?? []).map((l) => l.name).filter((n, i, a) => a.indexOf(n) === i);
  const changed = (id: string) => eventsFor(ctx, id, "field").length > 0;
  const width = Math.max(60, layout.width), height = layout.height + 22;

  return (
    <div className="rounded-[8px] border border-line bg-ws-bar p-2">
      <p className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-fg-3">
        <span>tree · {layout.nodes.length} {layout.nodes.length === 1 ? "node" : "nodes"}</span>
        {bySubject.size > 0 && <>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-brand-from" /> working on</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full border border-brand-from" /> waiting on the stack</span>
          <span className="flex items-center gap-1"><span className="size-2 rounded-full bg-accepted/70" /> returned</span>
        </>}
      </p>
      <div className="ws-scroll overflow-auto">
        <svg width={width} height={height} className="block overflow-visible" role="img" aria-label="Tree">
          {layout.nodes.map((n) => {
            const p = n.parent ? by.get(n.parent) : undefined;
            if (!p) return null;
            const parentObj = heap[p.id] as Extract<HeapObj, { t: "node" }>;
            const field = Object.entries(parentObj.fields).find(([, v]) => isRef(v) && v.ref === n.id)?.[0];
            const read = field ? readsFor(ctx, p.id).has(JSON.stringify(field)) : false;
            const onPath = stateOf(p.id).kind !== "idle" && stateOf(p.id).kind !== "done" && ["current", "active"].includes(stateOf(n.id).kind);
            return <motion.line key={`e${n.id}`} initial={false} animate={{ x1: p.x, y1: p.y, x2: n.x, y2: n.y }} transition={tween(ctx)} className={cn(read ? "stroke-info" : onPath ? "stroke-brand-from" : "stroke-line")} strokeWidth={read || onPath ? 2.2 : 1.5} />;
          })}
          {layout.nodes.map((n) => {
            const st = stateOf(n.id);
            const labels = labelsAt(n.id);
            const kids = childrenOf(n.id, heap);
            void kids;
            return (
              <motion.g key={n.id} initial={false} animate={{ x: n.x, y: n.y }} transition={tween(ctx)}>
                <circle r={R} className={cn("stroke-line", st.kind === "current" ? "fill-brand-from/35 stroke-brand-from" : st.kind === "done" ? "fill-accepted/15 stroke-accepted/70" : "fill-ws-panel", st.kind === "active" && "stroke-brand-from", labels.length && st.kind === "idle" && "stroke-brand-to", changed(n.id) && "trace-flash-svg")}
                  strokeWidth={st.kind === "current" ? 2.5 : st.kind === "active" || labels.length ? 2 : 1.5} strokeDasharray={st.kind === "active" ? "4 2" : undefined} />
                <title>{n.label}</title>
                <text textAnchor="middle" dominantBaseline="central" className={cn("fill-fg-1 font-mono", n.label.length > 3 ? "text-[9px]" : "text-[11px]")}>{fitLabel(n.label, 4)}</text>
                {st.ret !== undefined && (
                  <motion.text key={st.returning ? `r${ctx.cursor}` : "r"} x={R + 4} y={-R + 2} className={cn("font-mono text-[10px] font-semibold", st.returning ? "fill-accepted" : "fill-accepted/80")}
                    initial={st.returning && ctx.animate ? { opacity: 0, y: 0 } : false} animate={{ opacity: 1, y: -R + 2 }} transition={tween(ctx)}>→ {st.ret}</motion.text>
                )}
                {labels.length > 0 && <text y={R + 12} textAnchor="middle" className="fill-brand-to font-mono text-[10px] font-semibold">{labels.slice(0, 3).join(",")}</text>}
              </motion.g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
