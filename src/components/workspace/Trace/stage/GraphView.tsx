"use client";
/**
 * Graphs on the stage (Visualizer v2 §3.4): adjacency maps / lists (`graph[u] = [v, …]`, weighted pairs
 * `(v, w)`) and node objects with `neighbors`. A seeded force layout is computed once per graph and frozen
 * (grown graphs re-seed from the previous positions). Direction is shown when the adjacency is not
 * symmetric. Roles come from the live variables: visited nodes turn green, nodes waiting in the queue /
 * stack / heap are cyan with their order, distances are written under nodes, the current node is ringed
 * and the edge being explored (`u → v`) is highlighted.
 */
import { useMemo } from "react";
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useTrace } from "@/store/trace";
import { forceLayout, type Pt } from "@/lib/trace/layout";
import { graphRoles } from "@/lib/trace/roles";
import { formatValue } from "@/lib/trace/replay";
import { isRef, type HeapObj, type Value } from "@/lib/trace/types";
import { tween, useStage } from "@/components/workspace/Trace/stage/context";
import { Labels, fitLabel } from "@/components/workspace/Trace/stage/parts";

interface Model { keys: string[]; label: Map<string, string>; edges: { a: string; b: string; w?: string }[]; directed: boolean }

function keyOf(v: Value): string { return isRef(v) ? v.ref : JSON.stringify(v); }

/** Builds nodes / edges from an adjacency container or from node objects linked by `neighbors` / `children`. */
export function graphModel(id: string, heap: Record<string, HeapObj>): Model | null {
  const obj = heap[id];
  if (!obj) return null;
  const keys: string[] = [];
  const label = new Map<string, string>();
  const adj = new Map<string, { to: string; w?: string }[]>();
  const add = (k: string, l: string) => { if (!adj.has(k)) { adj.set(k, []); keys.push(k); label.set(k, l); } };
  const neighbour = (v: Value): { to: string; l: string; w?: string } => {
    if (isRef(v)) {
      const o = heap[v.ref];
      if (o && (o.t === "tuple" || o.t === "list") && o.items.length === 2 && !isRef(o.items[0])) return { to: JSON.stringify(o.items[0]), l: formatValue(o.items[0]), w: formatValue(o.items[1]) };
      if (o?.t === "node") { const val = o.fields.val ?? o.fields.value ?? o.fields.label; return { to: v.ref, l: val !== undefined && !isRef(val) ? formatValue(val) : v.ref } }
    }
    return { to: keyOf(v), l: formatValue(v) };
  };
  if (obj.t === "dict" || obj.t === "list") {
    const entries: [Value, Value][] = obj.t === "dict" ? obj.entries : obj.items.map((v, i) => [i, v]);
    for (const [k, v] of entries) {
      const kk = keyOf(k); add(kk, formatValue(k).replace(/^"|"$/g, ""));
      const list = isRef(v) ? heap[v.ref] : undefined;
      if (!list || (list.t !== "list" && list.t !== "set" && list.t !== "tuple")) continue;
      for (const it of list.items) { const nb = neighbour(it); add(nb.to, nb.l.replace(/^"|"$/g, "")); adj.get(kk)!.push({ to: nb.to, w: nb.w }); }
    }
  } else if (obj.t === "node") {
    const queue = [id];
    const seen = new Set<string>();
    while (queue.length && keys.length < 80) {
      const cur = queue.shift()!;
      if (seen.has(cur)) continue;
      seen.add(cur);
      const o = heap[cur];
      if (!o || o.t !== "node") continue;
      const val = o.fields.val ?? o.fields.value ?? o.fields.label;
      add(cur, val !== undefined && !isRef(val) ? formatValue(val) : cur);
      const nbRef = o.fields.neighbors ?? o.fields.children ?? o.fields.adj;
      const list = nbRef && isRef(nbRef) ? heap[nbRef.ref] : undefined;
      if (!list || (list.t !== "list" && list.t !== "set")) continue;
      for (const it of list.items) if (isRef(it) && heap[it.ref]?.t === "node") {
        const n = heap[it.ref] as Extract<HeapObj, { t: "node" }>;
        const nv = n.fields.val ?? n.fields.value ?? n.fields.label;
        add(it.ref, nv !== undefined && !isRef(nv) ? formatValue(nv) : it.ref);
        adj.get(cur)!.push({ to: it.ref });
        queue.push(it.ref);
      }
    }
  } else return null;
  const pairs = new Set<string>();
  for (const [a, list] of adj) for (const { to } of list) pairs.add(`${a}→${to}`);
  let directed = false;
  for (const p of pairs) { const [a, b] = p.split("→"); if (!pairs.has(`${b}→${a}`)) { directed = true; break; } }
  const edges: Model["edges"] = [];
  const seen = new Set<string>();
  for (const [a, list] of adj) for (const { to, w } of list) {
    const k = directed ? `${a}→${to}` : a < to ? `${a}|${to}` : `${to}|${a}`;
    if (seen.has(k)) continue;
    seen.add(k); edges.push({ a, b: to, w });
  }
  return { keys, label, edges, directed };
}

const layoutCache = new Map<string, { sig: string; pos: Map<string, Pt> }>();

export function GraphView({ id }: { id: string }) {
  const ctx = useStage();
  const heap = ctx.state.heap;
  const selected = useTrace((s) => s.selected) === id;
  const model = useMemo(() => graphModel(id, heap), [id, heap]);
  const sig = model ? `${model.keys.join(",")}#${model.edges.map((e) => `${e.a}-${e.b}`).join(",")}` : "";
  const pos = useMemo(() => {
    if (!model) return new Map<string, Pt>();
    const cached = layoutCache.get(id);
    if (cached && cached.sig === sig) return cached.pos;
    const p = forceLayout(model.keys, model.edges.map((e) => [e.a, e.b] as [string, string]), { seed: cached?.pos });
    layoutCache.set(id, { sig, pos: p });
    return p;
  }, [id, model, sig]);
  if (!model || !model.keys.length) return null;
  const labels = ctx.labels[id] ?? [];
  const nameOfGraph = labels[0]?.name ?? ctx.names.get(id) ?? "";
  const roles = graphRoles(ctx.state, ctx.labels, new Set(model.keys), ctx.idxVars[nameOfGraph] ?? new Set());
  let cur: string | null = null, nxt: string | null = null;
  for (const [k, ns] of roles.current) {
    if (ns.some((n) => /^(node|u|cur|curr|current|src|city|course|vertex)$/i.test(n))) cur = k;
    if (ns.some((n) => /^(nei|neighbor|neighbour|nbr|v|w|nxt|next|dst|child)$/i.test(n))) nxt = k;
  }
  let W = 0, H = 0;
  for (const p of pos.values()) { W = Math.max(W, p.x); H = Math.max(H, p.y); }
  W += 30; H += 46; // room for distance + variable labels under the lowest node
  const R = 15;
  return (
    <div data-heap-id={id} className={cn("rounded-[8px] border border-line bg-ws-bar p-2", selected && "ring-2 ring-brand-from/60")}>
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
        <Labels labels={labels} extra={`graph · ${model.keys.length} nodes · ${model.edges.length} edges${model.directed ? " · directed" : ""}`} />
        <span className="flex items-center gap-1 text-[10px] text-fg-3"><span className="size-2 rounded-full bg-accepted/70" />visited</span>
        {roles.frontierKind && <span className="flex items-center gap-1 text-[10px] text-fg-3"><span className="size-2 rounded-full bg-brand-to/70" />in {roles.frontierKind}</span>}
        {roles.labelName && <span className="text-[10px] text-fg-3">numbers under nodes = {roles.labelName}</span>}
      </div>
      <div className="ws-scroll overflow-auto">
        <svg width={W} height={H} className="block" role="img" aria-label="Graph">
          <defs>
            <marker id={`g-head-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="fill-fg-3" /></marker>
            <marker id={`g-hot-${id}`} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="fill-medium" /></marker>
          </defs>
          {model.edges.map((e, i) => {
            const a = pos.get(e.a), b = pos.get(e.b);
            if (!a || !b) return null;
            const len = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
            const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
            const x1 = a.x + ux * R, y1 = a.y + uy * R, x2 = b.x - ux * (R + 3), y2 = b.y - uy * (R + 3);
            const hot = cur !== null && nxt !== null && ((e.a === cur && e.b === nxt) || (!model.directed && e.a === nxt && e.b === cur));
            return (
              <g key={i}>
                <line x1={x1} y1={y1} x2={x2} y2={y2} className={hot ? "stroke-medium" : "stroke-line"} strokeWidth={hot ? 2.6 : 1.5} markerEnd={model.directed ? `url(#g-${hot ? "hot" : "head"}-${id})` : undefined} />
                {e.w && <text x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 4} textAnchor="middle" className="fill-fg-3 font-mono text-[9px]">{e.w}</text>}
              </g>
            );
          })}
          {model.keys.map((k) => {
            const p = pos.get(k);
            if (!p) return null;
            const visited = roles.visited.has(k);
            const order = roles.frontier.get(k);
            const names = roles.current.get(k);
            const isCur = k === cur;
            return (
              <motion.g key={k} initial={false} animate={{ x: p.x, y: p.y }} transition={tween(ctx)}>
                <circle r={R} className={cn("stroke-line", visited ? "fill-accepted/25 stroke-accepted/80" : "fill-ws-panel", order !== undefined && "fill-brand-to/25 stroke-brand-to", isCur && "stroke-brand-from")} strokeWidth={isCur ? 3 : order !== undefined || visited ? 2 : 1.5} />
                <title>{model.label.get(k) ?? k}</title>
                <text textAnchor="middle" dominantBaseline="central" className={cn("fill-fg-1 font-mono", (model.label.get(k) ?? k).length > 3 ? "text-[9px]" : "text-[11px]")}>{fitLabel(model.label.get(k) ?? k, 4)}</text>
                {order !== undefined && <g transform={`translate(${R - 2}, ${-R + 2})`}><circle r={7} className="fill-brand-to" /><text textAnchor="middle" dominantBaseline="central" className="fill-ws-panel font-mono text-[9px] font-bold">{order + 1}</text></g>}
                {roles.labels.has(k) && <text y={R + 11} textAnchor="middle" className="fill-fg-2 font-mono text-[10px]">{roles.labels.get(k)}</text>}
                {names && <text y={roles.labels.has(k) ? R + 22 : R + 11} textAnchor="middle" className="fill-brand-to font-mono text-[10px] font-semibold">{names.slice(0, 2).join(",")}</text>}
              </motion.g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
