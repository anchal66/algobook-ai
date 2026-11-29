"use client";
/**
 * Linked lists on the stage (Visualizer v2 §3.4). Nodes keep a fixed slot (creation order, chain-aware —
 * `analysis.slots`) so pointer changes are visible as arrows *swinging* to a new target instead of nodes
 * jumping around. Variables (`prev`, `curr`, `slow`, `fast`…) are flags that glide between nodes; a
 * variable that holds None/null sits on a ground marker at the end. Rewired links flash amber, links the
 * line just followed glow blue, `prev` links are dashed and any other node reference is dotted.
 */
import { motion, AnimatePresence } from "framer-motion";
import { cn } from "@/lib/utils";
import { arrowPath } from "@/lib/trace/layout";
import { isRef, type HeapObj, type Value } from "@/lib/trace/types";
import { eventsFor, readsFor, tween, useStage } from "@/components/workspace/Trace/stage/context";
import { cellText, fitLabel } from "@/components/workspace/Trace/stage/parts";

const NW = 58, NH = 30, COLW = 96, ROWH = 84, TOP = 34, LEFT = 14;
const NULL_NAME = /^(prev|curr|cur|node|head|tail|nxt|next|slow|fast|p|q|temp|tmp|dummy|l1|l2|list1|list2|first|second|ptr|runner|res|ans|newhead|new_head|odd|even|before|after|left|right)$/i;

type NodeObj = Extract<HeapObj, { t: "node" }>;

export function LinkedListView({ ids }: { ids: string[] }) {
  const ctx = useStage();
  const heap = ctx.state.heap;
  const slots = ctx.analysis.slots;
  // positions: compress used rows, shift columns to start at 0
  let fallbackCol = 0;
  const placed = ids.map((id) => ({ id, s: slots.get(id) ?? { row: 0, col: 1000 + fallbackCol++ } }));
  const rows = [...new Set(placed.map((p) => p.s.row))].sort((a, b) => a - b);
  const rowIdx = new Map(rows.map((r, i) => [r, i]));
  const minCol = Math.min(...placed.map((p) => p.s.col));
  const pos = new Map(placed.map((p) => [p.id, { x: LEFT + (p.s.col - minCol) * COLW, y: TOP + rowIdx.get(p.s.row)! * ROWH }]));
  const maxX = Math.max(...[...pos.values()].map((p) => p.x)) + NW;
  const nullX = maxX + 92; // centre of the standalone None marker (clear of the last node's ∅ stub)

  // variables: top frame first, one flag per name
  const flags: { key: string; name: string; target: string | null }[] = [];
  const seenNames = new Set<string>();
  for (let k = ctx.state.stack.length - 1; k >= 0; k--) {
    const f = ctx.state.stack[k];
    for (const [name, v] of Object.entries(ctx.state.locals[String(f.id)] ?? {})) {
      if (seenNames.has(name) || name === "self" || name === "this") continue;
      if (isRef(v) && pos.has(v.ref)) { flags.push({ key: `${name}`, name, target: v.ref }); seenNames.add(name); }
      else if (v === null && k === ctx.state.stack.length - 1 && NULL_NAME.test(name)) { flags.push({ key: `${name}`, name, target: null }); seenNames.add(name); }
    }
  }
  const stackAt = new Map<string, number>();
  const flagPos = flags.map((fl) => {
    const anchor = fl.target ?? "__null";
    const k = stackAt.get(anchor) ?? 0; stackAt.set(anchor, k + 1);
    const p = fl.target ? pos.get(fl.target)! : { x: nullX - NW / 2, y: TOP };
    return { ...fl, x: p.x + NW / 2, y: p.y - 8 - k * 12 };
  });
  const hasNull = flags.some((f) => f.target === null);
  const width = hasNull ? nullX + 30 : maxX + 40;
  const height = TOP + rows.length * ROWH - 22;

  const rewired = new Set<string>();
  for (const id of ids) for (const e of eventsFor(ctx, id, "field")) rewired.add(`${id}:${e.field}`);
  const created = new Set(ctx.events.filter((e) => e.k === "new").map((e) => (e as { id: string }).id));

  const arrows: { key: string; d: string; kind: "next" | "prev" | "other"; hot: boolean; read: boolean }[] = [];
  const nulls: { key: string; x: number; y: number }[] = [];
  for (const id of ids) {
    const o = heap[id] as NodeObj;
    const p = pos.get(id)!;
    for (const [field, v] of Object.entries(o.fields) as [string, Value][]) {
      if (field === "val" || field === "value") continue;
      const hot = rewired.has(`${id}:${field}`);
      const read = readsFor(ctx, id).has(JSON.stringify(field));
      if (field === "next" && v === null) { nulls.push({ key: id, x: p.x + NW + 8, y: p.y + NH / 2 }); continue; }
      if (field === "prev" && v === null) continue;
      if (!isRef(v) || !pos.has(v.ref)) continue;
      const q = pos.get(v.ref)!;
      if (field === "next") {
        const forward = q.y === p.y && q.x > p.x;
        const a = forward ? { x: p.x + NW, y: p.y + NH / 2 } : { x: p.x + NW / 2, y: p.y + NH };
        const b = forward ? { x: q.x - 2, y: q.y + NH / 2 } : { x: q.x + NW / 2, y: q.y + NH + 2 };
        const bend = forward ? 0 : (q.x === p.x && q.y === p.y ? 40 : 24 + Math.min(40, Math.abs(q.x - p.x) / 6));
        arrows.push({ key: `${id}:${field}`, d: arrowPath(a, b, q.x < p.x ? -bend : bend), kind: "next", hot, read });
      } else if (field === "prev") {
        arrows.push({ key: `${id}:${field}`, d: arrowPath({ x: p.x, y: p.y + NH / 2 + 6 }, { x: q.x + NW, y: q.y + NH / 2 + 6 }, -14), kind: "prev", hot, read });
      } else {
        arrows.push({ key: `${id}:${field}`, d: arrowPath({ x: p.x + NW / 2, y: p.y }, { x: q.x + NW / 2, y: q.y - 2 }, -30), kind: "other", hot, read });
      }
    }
  }

  const chainCount = rows.length;
  return (
    <div className="rounded-[8px] border border-line bg-ws-bar p-2">
      <p className="mb-1 text-[11px] text-fg-3">linked list · {ids.length} {ids.length === 1 ? "node" : "nodes"}{chainCount > 1 ? ` · ${chainCount} chains` : ""}</p>
      <div className="ws-scroll overflow-auto pb-1">
        <svg width={width} height={height} className="block overflow-visible" role="img" aria-label="Linked list nodes and pointers">
          <defs>
            {(["next", "hot", "read", "prev"] as const).map((k) => (
              <marker key={k} id={`ll-${k}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                <path d="M0,0 L8,4 L0,8 z" className={k === "hot" ? "fill-medium" : k === "read" ? "fill-info" : "fill-fg-3"} />
              </marker>
            ))}
          </defs>
          {arrows.map((a) => (
            <motion.path key={a.key} initial={false} animate={{ d: a.d }} transition={tween(ctx)}
              className={cn("fill-none", a.hot ? "stroke-medium" : a.read ? "stroke-info" : "stroke-fg-3")}
              strokeWidth={a.hot ? 2.5 : 1.6} strokeDasharray={a.kind === "prev" ? "5 3" : a.kind === "other" ? "2 3" : undefined}
              markerEnd={`url(#ll-${a.hot ? "hot" : a.read ? "read" : a.kind === "prev" ? "prev" : "next"})`} />
          ))}
          {nulls.map((n) => (
            <motion.g key={`null-${n.key}`} initial={false} animate={{ x: n.x, y: n.y }} transition={tween(ctx)} aria-hidden>
              <title>{ctx.lang === "python" ? "next is None" : "next is null"}</title>
              <line x1={-6} y1={0} x2={6} y2={0} className="stroke-fg-3" strokeWidth={1.4} />
              <text x={9} y={0} dominantBaseline="central" className="fill-fg-3 font-mono text-[12px]">∅</text>
            </motion.g>
          ))}
          <AnimatePresence initial={false}>
            {ids.map((id) => {
              const o = heap[id] as NodeObj;
              const p = pos.get(id)!;
              const pointed = flags.some((f) => f.target === id);
              const isNew = created.has(id) && ctx.animate;
              const valChanged = eventsFor(ctx, id, "field").some((e) => e.field === "val" || e.field === "value");
              const extra = Object.entries(o.fields).filter(([k, v]) => k !== "next" && k !== "prev" && k !== "val" && k !== "value" && !isRef(v));
              return (
                <motion.g key={id} initial={isNew ? { opacity: 0, scale: 0.6, x: p.x, y: p.y } : { x: p.x, y: p.y }} animate={{ opacity: 1, scale: 1, x: p.x, y: p.y }} exit={{ opacity: 0 }} transition={tween(ctx)}>
                  <rect width={NW} height={NH} rx={6} className={cn("fill-ws-panel stroke-line", pointed && "stroke-brand-from", valChanged && "trace-flash-svg stroke-medium")} strokeWidth={pointed ? 2 : 1.4} />
                  <line x1={NW - 16} y1={0} x2={NW - 16} y2={NH} className="stroke-line" />
                  <text x={(NW - 16) / 2} y={NH / 2} textAnchor="middle" dominantBaseline="central" className="fill-fg-1 font-mono text-[12px]"><title>{cellText(o.fields.val ?? o.fields.value ?? null, heap, ctx.lang)}</title>{fitLabel(cellText(o.fields.val ?? o.fields.value ?? null, heap, ctx.lang), 5)}</text>
                  <circle cx={NW - 8} cy={NH / 2} r={2.5} className={o.fields.next && isRef(o.fields.next) ? "fill-fg-2" : "fill-none stroke-fg-3"} />
                  {extra.length > 0 && <text x={NW / 2} y={NH + 12} textAnchor="middle" className="fill-fg-3 font-mono text-[9px]">{extra.slice(0, 2).map(([k, v]) => `${k}=${cellText(v, heap, ctx.lang)}`).join(" ")}</text>}
                </motion.g>
              );
            })}
          </AnimatePresence>
          {hasNull && (
            <g aria-hidden>
              <rect x={nullX - 22} y={TOP + 4} width={44} height={22} rx={5} className="fill-none stroke-fg-3" strokeDasharray="3 3" />
              <text x={nullX} y={TOP + 15} textAnchor="middle" dominantBaseline="central" className="fill-fg-3 font-mono text-[10px]">{ctx.lang === "python" ? "None" : "null"}</text>
            </g>
          )}
          {flagPos.map((f) => (
            <motion.g key={f.key} initial={false} animate={{ x: f.x, y: f.y }} transition={tween(ctx)}>
              <text textAnchor="middle" className={cn("font-mono text-[11px] font-semibold", f.target ? "fill-brand-to" : "fill-fg-3")}>{f.name} ▾</text>
            </motion.g>
          ))}
        </svg>
      </div>
    </div>
  );
}
