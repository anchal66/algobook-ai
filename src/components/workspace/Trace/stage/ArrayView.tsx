"use client";
/**
 * Lists, tuples and sets on the stage (Visualizer v2 §3.4): cells · bars · stack · queue · heap views.
 * Swaps slide, pushes pop in, pops fade out as ghosts, index pointers glide between cells, two-pointer
 * windows are shaded and binary-search ranges grey out the discarded half. Cells read by the line glow blue
 * and, when a cell is written from other cells (1-D DP), arcs show where the value came from.
 */
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useTrace } from "@/store/trace";
import { defaultListView, listViews, pointersInto, rangeFor, type ListView, type Pointer, type Range } from "@/lib/trace/roles";
import { heapTreeLayout } from "@/lib/trace/layout";
import type { HeapObj, Value } from "@/lib/trace/types";
import { eventsFor, readsFor, tween, useStage, valueKey, type StageCtx } from "@/components/workspace/Trace/stage/context";
import { ObjCard, cellText, fitLabel } from "@/components/workspace/Trace/stage/parts";

type ListObj = Extract<HeapObj, { t: "list" | "tuple" | "set" }>;

const PITCH = 40; // 36px cell + 4px gap
const VIEW_LABEL: Record<ListView, string> = { cells: "Cells", bars: "Bars", stack: "Stack", queue: "Queue", heap: "Heap" };

interface CellInfo {
  changed: Set<number>;
  read: Set<number>;
  /** index → where its value slid from (swap). */
  from: Map<number, number>;
  pushed: { index: number } | null;
  popped: { value: Value; at: "end" | "front" | number; prevN: number } | null;
  /** cells written this step that were computed from read cells (DP arcs) */
  arcs: [from: number, to: number][];
  dim: Set<number>;
}

function cellInfo(ctx: StageCtx, id: string, obj: ListObj): CellInfo {
  const sets = eventsFor(ctx, id, "set-item");
  const swaps = eventsFor(ctx, id, "swap");
  const pushes = eventsFor(ctx, id, "push");
  const pops = eventsFor(ctx, id, "pop");
  const changed = new Set(sets.map((e) => e.index));
  const read = new Set<number>();
  for (const k of readsFor(ctx, id)) { const n = JSON.parse(k); if (typeof n === "number") read.add(n < 0 ? obj.n + n : n); }
  const from = new Map<number, number>();
  for (const s of swaps) { from.set(s.i, s.j); from.set(s.j, s.i); changed.add(s.i); changed.add(s.j); }
  const push = pushes[0];
  const pushed = push ? { index: push.at === "end" ? obj.n - 1 : push.at === "front" ? 0 : push.at } : null;
  if (pushed) changed.add(pushed.index);
  const pop = pops[0];
  const prevObj = ctx.prev?.heap[id] as ListObj | undefined;
  const popped = pop ? { value: pop.value, at: pop.at, prevN: prevObj?.n ?? obj.n + 1 } : null;
  const arcs: [number, number][] = [];
  if (changed.size && read.size && !swaps.length) for (const r of read) if (!changed.has(r)) for (const w of changed) arcs.push([r, w]);
  const dim = new Set<number>();
  const writes = ctx.analysis.writeCount.get(id) ?? 0;
  if (obj.t === "list" && writes >= 3 && !ctx.analysis.swapped.has(id)) {
    for (let i = 0; i < obj.items.length; i++) { const w = ctx.analysis.firstWrite.get(`${id}:${i}`); if (w === undefined || w > ctx.cursor) dim.add(i); }
  }
  return { changed, read, from, pushed, popped, arcs: arcs.slice(0, 12), dim };
}

const cellBase = "flex h-8 w-9 items-center justify-center overflow-hidden rounded-[4px] border bg-ws-panel px-0.5 font-mono text-[12px] text-fg-1";

function cellClass(i: number, info: CellInfo, outside: boolean, pointed: boolean) {
  return cn(cellBase, "border-line",
    info.changed.has(i) && "trace-flash border-medium/80",
    info.read.has(i) && !info.changed.has(i) && "border-info/80 ring-1 ring-info/50",
    pointed && "ring-2 ring-brand-from/60",
    info.dim.has(i) && !info.changed.has(i) && "opacity-40",
    outside && "opacity-30");
}

function PointerRow({ pointers, n }: { pointers: Pointer[]; n: number }) {
  const ctx = useStage();
  if (!pointers.length) return null;
  const order = new Map<number, number>();
  const rows = pointers.map((p) => { const x = Math.max(-1, Math.min(n, p.index)); const r = order.get(x) ?? 0; order.set(x, r + 1); return { ...p, x, r }; });
  const height = 14 + 12 * Math.max(...rows.map((p) => p.r));
  return (
    <div className="relative mt-0.5" style={{ height, width: (n + 1) * PITCH }} aria-label="Index pointers">
      {rows.map((p) => (
        <motion.div key={p.name} className="absolute top-0 flex w-9 justify-center whitespace-nowrap font-mono text-[10px] font-semibold leading-3 text-brand-to"
          initial={false} animate={{ x: Math.max(0, p.x) * PITCH, y: p.r * 12 }} transition={tween(ctx)}>
          ▲ {p.name}{p.x < 0 ? " (-1)" : p.x >= n ? " (end)" : ""}
        </motion.div>
      ))}
    </div>
  );
}

function RangeShade({ range }: { range: Range }) {
  const ctx = useStage();
  return (
    <motion.div aria-hidden className={cn("pointer-events-none absolute rounded-[6px] border", range.kind === "window" ? "border-dashed border-brand-to/50 bg-brand-to/10" : "border-brand-from/40 bg-brand-from/[0.06]")}
      style={{ top: 10, height: 38 }} initial={false}
      animate={{ x: range.from * PITCH - 2, width: Math.max(0, range.to - range.from + 1) * PITCH }} transition={tween(ctx)} />
  );
}

function Arcs({ arcs, height = 22 }: { arcs: [number, number][]; height?: number }) {
  if (!arcs.length) return null;
  const cx = (i: number) => i * PITCH + 18;
  return (
    <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={height} aria-hidden>
      <defs><marker id="arc-head" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0 L6,3 L0,6 z" className="fill-info" /></marker></defs>
      {arcs.map(([a, b], k) => {
        const x1 = cx(a), x2 = cx(b), h = Math.min(height - 2, 6 + Math.abs(x2 - x1) / 6);
        return <path key={k} d={`M ${x1} ${height} C ${x1} ${height - h * 1.6}, ${x2} ${height - h * 1.6}, ${x2} ${height}`} className="fill-none stroke-info" strokeWidth={1.5} markerEnd="url(#arc-head)" />;
      })}
    </svg>
  );
}

function Cells({ id, obj, pointers, range }: { id: string; obj: ListObj; pointers: Pointer[]; range: Range | null }) {
  const ctx = useStage();
  const info = cellInfo(ctx, id, obj);
  const pointed = new Set(pointers.map((p) => p.index));
  const items = obj.items;
  const arcsH = info.arcs.length ? 22 : 0;
  return (
    <div className="ws-scroll overflow-x-auto pb-1">
      <div className="relative" style={{ width: Math.max(1, items.length + (obj.n > items.length ? 1 : 0) + 1) * PITCH, paddingTop: arcsH }}>
        <Arcs arcs={info.arcs} />
        <div className="relative">
          {range && <RangeShade range={range} />}
          <div className="relative flex gap-1">
            {items.map((v, i) => {
              const src = info.from.get(i);
              const slide = ctx.animate && src !== undefined;
              const isNew = ctx.animate && info.pushed?.index === i;
              const outside = range?.kind === "search" && (i < range.from || i > range.to);
              return (
                <div key={i} className="flex w-9 flex-col items-center">
                  <span className="h-3 text-[10px] leading-3 text-fg-3">{obj.t === "set" ? "" : i}</span>
                  <motion.div key={slide ? `s${ctx.cursor}` : isNew ? `n${ctx.cursor}` : "c"} title={cellText(v, ctx.state.heap, ctx.lang)}
                    initial={slide ? { x: (src! - i) * PITCH } : isNew ? { scale: 0.4, opacity: 0 } : false}
                    animate={{ x: 0, scale: 1, opacity: 1 }} transition={tween(ctx)}
                    className={cellClass(i, info, !!outside, pointed.has(i))}>
                    <motion.span key={valueKey(v)} className="truncate" initial={ctx.animate && info.changed.has(i) && !slide ? { y: -8, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }} transition={tween(ctx)}>
                      {cellText(v, ctx.state.heap, ctx.lang)}
                    </motion.span>
                  </motion.div>
                </div>
              );
            })}
            {obj.n > items.length && <div className="flex w-9 flex-col items-center"><span className="h-3" /><div className={cn(cellBase, "border-line text-fg-3")}>+{obj.n - items.length}</div></div>}
            {ctx.animate && info.popped && (
              <motion.div key={`g${ctx.cursor}`} aria-hidden className="pointer-events-none absolute flex w-9 flex-col items-center"
                style={{ left: (info.popped.at === "end" ? info.popped.prevN - 1 : info.popped.at === "front" ? 0 : info.popped.at) * PITCH }}
                initial={{ opacity: 1, y: 0, x: 0 }} animate={{ opacity: 0, y: -14, x: info.popped.at === "front" ? -PITCH / 2 : 0 }} transition={{ duration: ctx.duration * 1.4 }}>
                <span className="h-3" />
                <div className={cn(cellBase, "border-dashed border-wrong/60 text-fg-2")}>{cellText(info.popped.value, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</div>
              </motion.div>
            )}
          </div>
        </div>
        <PointerRow pointers={pointers} n={obj.n} />
      </div>
    </div>
  );
}

function Bars({ id, obj, pointers }: { id: string; obj: ListObj; pointers: Pointer[] }) {
  const ctx = useStage();
  const info = cellInfo(ctx, id, obj);
  const nums = obj.items.map((v) => (typeof v === "number" ? v : 0));
  const min = Math.min(0, ...nums), max = Math.max(1, ...nums);
  const H = 88;
  return (
    <div className="ws-scroll overflow-x-auto pb-1">
      <div style={{ width: (obj.items.length + 1) * PITCH }}>
        <div className="flex items-end gap-1" style={{ height: H + 4 }}>
          {obj.items.map((v, i) => {
            const src = info.from.get(i);
            const slide = ctx.animate && src !== undefined;
            const h = 6 + ((nums[i] - min) / Math.max(1, max - min)) * (H - 6);
            return (
              <motion.div key={slide ? `s${i}${ctx.cursor}` : `b${i}`} className="flex w-9 flex-col items-center justify-end" style={{ height: H }}
                initial={slide ? { x: (src! - i) * PITCH } : false} animate={{ x: 0 }} transition={tween(ctx)}>
                <motion.div initial={false} animate={{ height: h }} transition={tween(ctx)}
                  className={cn("w-7 rounded-t-[4px] bg-brand-from/45", info.changed.has(i) && "bg-medium/80", info.read.has(i) && !info.changed.has(i) && "bg-info/70", pointers.some((p) => p.index === i) && "ring-2 ring-brand-from/60")} />
              </motion.div>
            );
          })}
        </div>
        <div className="flex gap-1">{obj.items.map((v, i) => <span key={i} className="w-9 truncate text-center font-mono text-[11px] text-fg-1">{cellText(v, ctx.state.heap, ctx.lang)}</span>)}</div>
        <PointerRow pointers={pointers} n={obj.n} />
      </div>
    </div>
  );
}

function StackTower({ id, obj }: { id: string; obj: ListObj }) {
  const ctx = useStage();
  const info = cellInfo(ctx, id, obj);
  const show = 14;
  const start = Math.max(0, obj.items.length - show);
  const visible = obj.items.slice(start).map((v, k) => ({ v, i: start + k })).reverse();
  return (
    <div className="flex items-end gap-3">
      <div className="relative flex w-32 flex-col gap-1">
        {ctx.animate && info.popped && info.popped.at === "end" && (
          <motion.div key={`g${ctx.cursor}`} aria-hidden className="pointer-events-none absolute -top-8 left-0 right-0" initial={{ opacity: 1, y: 24 }} animate={{ opacity: 0, y: -4 }} transition={{ duration: ctx.duration * 1.4 }}>
            <div className="flex h-7 items-center justify-center rounded-[4px] border border-dashed border-wrong/60 font-mono text-[12px] text-fg-2">{cellText(info.popped.value, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</div>
          </motion.div>
        )}
        {obj.n === 0 && <div className="flex h-7 items-center justify-center rounded-[4px] border border-dashed border-line text-[11px] text-fg-3">empty</div>}
        {visible.map(({ v, i }, k) => (
          <motion.div key={ctx.animate && info.pushed?.index === i ? `n${ctx.cursor}` : `s${i}`}
            initial={ctx.animate && info.pushed?.index === i ? { y: -18, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }} transition={tween(ctx)}
            className={cn("relative flex h-7 items-center justify-center rounded-[4px] border bg-ws-panel font-mono text-[12px] text-fg-1", k === 0 ? "border-brand-from/60" : "border-line", info.changed.has(i) && "trace-flash border-medium/80", info.read.has(i) && "ring-1 ring-info/60")}>
            {cellText(v, ctx.state.heap, ctx.lang)}
            {k === 0 && <span className="absolute -right-11 text-[10px] font-semibold text-brand-to">← top</span>}
          </motion.div>
        ))}
        {start > 0 && <p className="text-center text-[10px] text-fg-3">+{start} below</p>}
        <div className="h-1 rounded-full bg-line" aria-hidden />
      </div>
    </div>
  );
}

function QueueLine({ id, obj }: { id: string; obj: ListObj }) {
  const ctx = useStage();
  const info = cellInfo(ctx, id, obj);
  return (
    <div className="ws-scroll overflow-x-auto pb-1">
      <div className="flex items-center gap-2">
        <span className="shrink-0 text-[10px] font-semibold uppercase text-brand-to">front</span>
        <div className="relative flex gap-1">
          {ctx.animate && info.popped && info.popped.at === "front" && (
            <motion.div key={`g${ctx.cursor}`} aria-hidden className="pointer-events-none absolute left-0" initial={{ opacity: 1, x: 0 }} animate={{ opacity: 0, x: -PITCH }} transition={{ duration: ctx.duration * 1.4 }}>
              <div className={cn(cellBase, "border-dashed border-wrong/60 text-fg-2")}>{cellText(info.popped.value, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</div>
            </motion.div>
          )}
          {obj.n === 0 && <div className={cn(cellBase, "w-16 border-dashed border-line text-[11px] text-fg-3")}>empty</div>}
          {obj.items.map((v, i) => {
            const isNew = ctx.animate && info.pushed?.index === i;
            const shift = ctx.animate && info.popped?.at === "front";
            return (
              <motion.div key={isNew ? `n${ctx.cursor}` : shift ? `f${i}${ctx.cursor}` : `q${i}`}
                initial={isNew ? { x: 24, opacity: 0 } : shift ? { x: PITCH } : false} animate={{ x: 0, opacity: 1 }} transition={tween(ctx)}
                className={cn(cellBase, "border-line", i === 0 && "border-brand-to/60", info.changed.has(i) && "trace-flash border-medium/80", info.read.has(i) && "ring-1 ring-info/60")}>
                <span className="truncate">{cellText(v, ctx.state.heap, ctx.lang)}</span>
              </motion.div>
            );
          })}
          {obj.n > obj.items.length && <div className={cn(cellBase, "border-line text-fg-3")}>+{obj.n - obj.items.length}</div>}
        </div>
        <span className="shrink-0 text-[10px] font-semibold uppercase text-fg-3">back</span>
      </div>
    </div>
  );
}

function HeapTree({ id, obj }: { id: string; obj: ListObj }) {
  const ctx = useStage();
  const info = cellInfo(ctx, id, obj);
  const n = Math.min(obj.items.length, 63);
  const layout = heapTreeLayout(n);
  const by = new Map(layout.nodes.map((p) => [p.index, p]));
  const swaps = eventsFor(ctx, id, "swap");
  return (
    <div className="flex flex-col gap-2">
      <div className="ws-scroll overflow-x-auto">
        <svg width={Math.max(60, layout.width)} height={layout.height + 6} className="block" role="img" aria-label="Heap drawn as a tree">
          {layout.nodes.map((p) => (p.parent !== null && by.get(p.parent) ? <line key={`e${p.index}`} x1={by.get(p.parent)!.x} y1={by.get(p.parent)!.y} x2={p.x} y2={p.y} className="stroke-line" strokeWidth={1.5} /> : null))}
          {swaps.map((s, k) => { const a = by.get(s.i), b = by.get(s.j); return a && b ? <line key={`s${k}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="stroke-medium" strokeWidth={3} strokeDasharray="4 3" /> : null; })}
          {layout.nodes.map((p) => {
            const v = obj.items[p.index];
            return (
              <g key={p.index} transform={`translate(${p.x}, ${p.y})`}>
                <circle r={14} className={cn("fill-ws-panel stroke-line", p.index === 0 && "stroke-brand-from", info.changed.has(p.index) && "trace-flash-svg stroke-medium", info.read.has(p.index) && "stroke-info")} strokeWidth={p.index === 0 || info.changed.has(p.index) ? 2.5 : 1.5} />
                <motion.text key={valueKey(v)} textAnchor="middle" dominantBaseline="central" className="fill-fg-1 font-mono text-[11px]" initial={ctx.animate && info.changed.has(p.index) ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={tween(ctx)}><title>{cellText(v, ctx.state.heap, ctx.lang)}</title>{fitLabel(cellText(v, ctx.state.heap, ctx.lang), 4)}</motion.text>
              </g>
            );
          })}
        </svg>
      </div>
      <Cells id={id} obj={obj} pointers={[]} range={null} />
    </div>
  );
}

export function ArrayView({ id, obj }: { id: string; obj: ListObj }) {
  const ctx = useStage();
  const labels = ctx.labels[id] ?? [];
  const names = labels.map((l) => l.name);
  const override = useTrace((s) => s.views[id]);
  const setView = useTrace((s) => s.setView);
  const selected = useTrace((s) => s.selected) === id;
  const views = listViews(obj);
  const view: ListView = override && views.includes(override as ListView) ? (override as ListView) : defaultListView(obj, names, ctx.analysis.swapped.has(id));
  const idx = new Set(names.flatMap((n) => [...(ctx.idxVars[n] ?? [])]));
  const pointers = obj.t === "set" ? [] : pointersInto(ctx.state, obj.n, idx).filter((p) => idx.has(p.name) || idx.size > 0);
  const range = view === "cells" ? rangeFor(pointers, obj.n) : null;
  const kind = obj.t === "set" ? "set" : obj.t === "tuple" ? "tuple" : obj.cls === "deque" ? "deque" : view === "stack" ? "stack" : view === "queue" ? "queue" : view === "heap" ? "heap" : "array";
  const fallbackName = labels.length ? undefined : ctx.names.get(id);
  return (
    <ObjCard id={id} labels={labels} selected={selected}
      extra={<>{fallbackName && <span className="mr-1 font-mono text-fg-2">{fallbackName}</span>}{kind} · {obj.n} {obj.n === 1 ? "item" : "items"}{range ? ` · ${range.kind === "search" ? `searching ${range.names[0]}..${range.names[1]}` : `window ${range.names[0]}..${range.names[1]}`}` : ""}</>}
      views={views.map((v) => ({ value: v, label: VIEW_LABEL[v] }))} view={view} onView={(v) => setView(id, v)}>
      {obj.n === 0 && view === "cells" ? <p className="text-[11px] text-fg-3">empty</p>
        : view === "bars" ? <Bars id={id} obj={obj} pointers={pointers} />
        : view === "stack" ? <StackTower id={id} obj={obj} />
        : view === "queue" ? <QueueLine id={id} obj={obj} />
        : view === "heap" ? <HeapTree id={id} obj={obj} />
        : <Cells id={id} obj={obj} pointers={pointers} range={range} />}
    </ObjCard>
  );
}
