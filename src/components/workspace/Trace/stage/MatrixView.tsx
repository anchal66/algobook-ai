"use client";
/**
 * Grids and DP tables (Visualizer v2 §3.4): cells written by the line flash amber, cells it read glow blue,
 * and arrows run from every read cell to the written cell — "dp[3][4] came from dp[2][4] and dp[3][3]" —
 * with a formula ribbon underneath. Unfilled DP cells are dimmed so the fill order is visible; a `(r, c)`
 * pair of locals is drawn as a cursor; character grids (islands, mazes) are coloured by value.
 */
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useTrace } from "@/store/trace";
import { gridCursor } from "@/lib/trace/roles";
import { isRef, type HeapObj, type Value } from "@/lib/trace/types";
import { eventsFor, readsFor, tween, useStage, valueKey } from "@/components/workspace/Trace/stage/context";
import { ObjCard, cellText } from "@/components/workspace/Trace/stage/parts";

type ListObj = Extract<HeapObj, { t: "list" }>;

const P = 32; // 30px cell + 2px gap
const CHAR_TONES = ["bg-brand-from/30", "bg-brand-to/20", "bg-accepted/25", "bg-medium/25"];

function charTones(numeric: boolean, rows: (ListObj | undefined)[]): Map<string, string> | null {
  if (numeric) return null;
  const vals = new Set<string>();
  for (const r of rows) for (const v of r?.items ?? []) { if (typeof v !== "string" || v.length > 2) return null; vals.add(v); }
  if (vals.size < 2 || vals.size > 4) return null;
  return new Map([...vals].sort().map((v, i) => [v, CHAR_TONES[i]]));
}

function valueRange(rows: (ListObj | undefined)[]): { lo: number; hi: number } {
  let lo = Infinity, hi = -Infinity;
  for (const r of rows) for (const v of r?.items ?? []) if (typeof v === "number") { lo = Math.min(lo, v); hi = Math.max(hi, v); }
  return { lo, hi };
}

export function MatrixView({ id, obj }: { id: string; obj: ListObj }) {
  const ctx = useStage();
  const labels = ctx.labels[id] ?? [];
  const selected = useTrace((s) => s.selected) === id;
  const viewOverride = useTrace((s) => s.views[id]);
  const setView = useTrace((s) => s.setView);
  const rowIds = obj.items.map((v) => (isRef(v) ? v.ref : null));
  const rows = rowIds.map((r) => (r ? (ctx.state.heap[r] as ListObj | undefined) : undefined));
  const cols = Math.max(0, ...rows.map((r) => r?.items.length ?? 0));
  const numeric = rows.every((r) => !r || r.items.every((v) => typeof v === "number"));
  const heat = viewOverride === "heat" && numeric;

  // writes / reads per cell this step
  const written = new Set<string>();
  const read = new Set<string>();
  const writeFrom = new Map<string, Value | undefined>();
  rowIds.forEach((rid, r) => {
    if (!rid) return;
    for (const e of eventsFor(ctx, rid, "set-item")) { written.add(`${r}:${e.index}`); writeFrom.set(`${r}:${e.index}`, e.from); }
    for (const k of readsFor(ctx, rid)) { const c = JSON.parse(k); if (typeof c === "number") read.add(`${r}:${c}`); }
  });
  const readOnly = [...read].filter((k) => !written.has(k));

  // fill order (DP): dim cells never written yet when the table is being filled
  const totalWrites = rowIds.reduce((acc, rid) => acc + (rid ? ctx.analysis.writeCount.get(rid) ?? 0 : 0), 0);
  const filling = totalWrites >= 3;
  const cursor = gridCursor(ctx.state, rows.length, cols);

  // character grids: colour by value when there are only a few distinct short values
  const tone = charTones(numeric, rows);
  const range = heat ? valueRange(rows) : null;

  const name = labels[0]?.name ?? ctx.names.get(id) ?? "grid";
  const center = (k: string) => { const [r, c] = k.split(":").map(Number); return { x: 18 + c * P + 15, y: 14 + r * P + 15 }; };
  const arrows = written.size && readOnly.length ? readOnly.flatMap((a) => [...written].map((b) => [a, b] as const)).slice(0, 16) : [];
  const w = 18 + cols * P, h = 14 + rows.length * P;

  return (
    <ObjCard id={id} labels={labels} selected={selected}
      extra={<>{!labels.length && <span className="mr-1 font-mono text-fg-2">{ctx.names.get(id)}</span>}grid · {obj.n} × {cols}{filling ? " · filling" : ""}{cursor ? ` · at (${cursor.names[0]}, ${cursor.names[1]}) = (${cursor.r}, ${cursor.c})` : ""}</>}
      views={numeric ? [{ value: "cells", label: "Grid" }, { value: "heat", label: "Heat" }] : undefined}
      view={heat ? "heat" : "cells"} onView={(v) => setView(id, v)}>
      <div className="ws-scroll overflow-auto pb-1">
        <div className="relative" style={{ width: w, height: h }}>
          {/* column / row indices */}
          {Array.from({ length: cols }, (_, c) => <span key={`c${c}`} className="absolute top-0 w-[30px] text-center font-mono text-[10px] leading-3 text-fg-3" style={{ left: 18 + c * P }}>{c}</span>)}
          {rows.map((_, r) => <span key={`r${r}`} className="absolute left-0 w-4 text-right font-mono text-[10px] text-fg-3" style={{ top: 14 + r * P + 9 }}>{r}</span>)}
          {rows.map((row, r) => row?.items.map((v, c) => {
            const k = `${r}:${c}`;
            const wr = written.has(k), rd = read.has(k) && !wr;
            const firstWrite = rowIds[r] ? ctx.analysis.firstWrite.get(`${rowIds[r]}:${c}`) : undefined;
            const dim = filling && !wr && (firstWrite === undefined || firstWrite > ctx.cursor);
            const at = cursor && cursor.r === r && cursor.c === c;
            const heatBg = heat && range && typeof v === "number" ? { backgroundColor: `color-mix(in srgb, #6366f1 ${Math.round(10 + 70 * ((v - range.lo) / Math.max(1e-9, range.hi - range.lo)))}%, transparent)` } : undefined;
            return (
              <div key={k} title={`${name}[${r}][${c}] = ${cellText(v, ctx.state.heap, ctx.lang)}`}
                className={cn("absolute flex h-[30px] w-[30px] items-center justify-center overflow-hidden rounded-[4px] border border-line bg-ws-panel font-mono text-[11px] text-fg-1",
                  tone && typeof v === "string" && tone.get(v), wr && "trace-flash border-medium/80", rd && "border-info/80 ring-1 ring-info/60", dim && "opacity-35", at && "ring-2 ring-brand-from")}
                style={{ left: 18 + c * P, top: 14 + r * P, ...heatBg }}>
                <motion.span key={valueKey(v)} initial={ctx.animate && wr ? { scale: 0.5, opacity: 0 } : false} animate={{ scale: 1, opacity: 1 }} transition={tween(ctx)}>{cellText(v, ctx.state.heap, ctx.lang)}</motion.span>
              </div>
            );
          }))}
          {arrows.length > 0 && (
            <svg className="pointer-events-none absolute left-0 top-0" width={w} height={h} aria-hidden>
              <defs><marker id={`dp-head-${id}`} viewBox="0 0 6 6" refX="5" refY="3" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L6,3 L0,6 z" className="fill-info" /></marker></defs>
              {arrows.map(([a, b], i) => {
                const p = center(a), q = center(b);
                const len = Math.max(1, Math.hypot(q.x - p.x, q.y - p.y));
                const ex = q.x - ((q.x - p.x) / len) * 12, ey = q.y - ((q.y - p.y) / len) * 12;
                return <motion.line key={i} x1={p.x} y1={p.y} x2={ex} y2={ey} className="stroke-info" strokeWidth={1.75} markerEnd={`url(#dp-head-${id})`} initial={ctx.animate ? { pathLength: 0, opacity: 0 } : false} animate={{ pathLength: 1, opacity: 1 }} transition={tween(ctx)} />;
              })}
            </svg>
          )}
        </div>
      </div>
      {written.size > 0 && (
        <div className="mt-1 break-words rounded-[6px] bg-ws-panel px-2 py-1 font-mono text-[11px] text-fg-2">
          {[...written].slice(0, 2).map((k) => {
            const [r, c] = k.split(":").map(Number);
            const now = rows[r]?.items[c];
            const was = writeFrom.get(k);
            return (
              <p key={k}>
                <span className="text-medium">{name}[{r}][{c}] = {cellText(now, ctx.state.heap, ctx.lang)}</span>
                {readOnly.length > 0 && <> ← {readOnly.slice(0, 4).map((x) => { const [rr, cc] = x.split(":").map(Number); return `${name}[${rr}][${cc}] (${cellText(rows[rr]?.items[cc], ctx.state.heap, ctx.lang)})`; }).join(", ")}</>}
                {was !== undefined && <span className="text-fg-3"> · was {cellText(was, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</span>}
              </p>
            );
          })}
        </div>
      )}
    </ObjCard>
  );
}
