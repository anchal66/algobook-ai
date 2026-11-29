"use client";
/**
 * Hash maps on the stage (Visualizer v2 §3.4): new keys slide in, changed values flip (old value struck
 * through), lookups glow blue, and membership checks show the answer on the row — a green tick when the
 * key is there, a red "not found" ghost row when it is not.
 */
import { motion } from "framer-motion";
import { cn } from "@/lib/utils";
import { useTrace } from "@/store/trace";
import { formatValue } from "@/lib/trace/replay";
import { isRef, type HeapObj } from "@/lib/trace/types";
import { eventsFor, readsFor, tween, useStage, valueKey } from "@/components/workspace/Trace/stage/context";
import { ObjCard, cellText } from "@/components/workspace/Trace/stage/parts";

export function DictView({ id, obj }: { id: string; obj: Extract<HeapObj, { t: "dict" }> }) {
  const ctx = useStage();
  const labels = ctx.labels[id] ?? [];
  const selected = useTrace((s) => s.selected) === id;
  const setSelected = useTrace((s) => s.setSelected);
  const sets = eventsFor(ctx, id, "dict-set");
  const dels = eventsFor(ctx, id, "dict-del");
  const added = new Set(sets.filter((e) => e.from === undefined).map((e) => valueKey(e.key)));
  const changed = new Map(sets.filter((e) => e.from !== undefined).map((e) => [valueKey(e.key), e.from]));
  const reads = readsFor(ctx, id);
  const checks = ctx.checks.get(id) ?? [];
  const hits = new Set(checks.filter((c) => (c.op === "in" ? c.res : !c.res)).map((c) => valueKey(c.l)));
  const misses = checks.filter((c) => (c.op === "in" ? !c.res : c.res)).map((c) => c.l);
  return (
    <ObjCard id={id} labels={labels} selected={selected} extra={<>{!labels.length && <span className="mr-1 font-mono text-fg-2">{ctx.names.get(id)}</span>}map · {obj.n} {obj.n === 1 ? "entry" : "entries"}</>}>
      {obj.n === 0 && !misses.length ? <p className="text-[11px] text-fg-3">empty</p> : (
        <div className="ws-scroll max-h-60 overflow-auto">
          <table className="w-full border-separate border-spacing-y-0.5">
            <tbody>
              {obj.entries.map(([k, v]) => {
                const kk = valueKey(k);
                const isNew = added.has(kk), was = changed.get(kk), isRead = reads.has(kk), hit = hits.has(kk);
                return (
                  <motion.tr key={kk} initial={ctx.animate && isNew ? { opacity: 0, x: -10 } : false} animate={{ opacity: 1, x: 0 }} transition={tween(ctx)}
                    className={cn((isNew || was !== undefined) && "trace-flash")}>
                    <td className={cn("w-[42%] max-w-0 break-all rounded-l-[4px] bg-ws-panel px-2 py-1 font-mono text-[12px] text-fg-2", (isRead || hit) && "text-info", hit && "shadow-[inset_3px_0_0_var(--color-accepted)]")}>
                      {cellText(k, ctx.state.heap, ctx.lang)}{hit && <span className="ml-1 text-accepted">✓ found</span>}
                    </td>
                    <td className={cn("break-all rounded-r-[4px] bg-ws-panel px-2 py-1 font-mono text-[12px] text-fg-1", isRead && "ring-1 ring-inset ring-info/60")}>
                      {isRef(v) ? <button type="button" onClick={() => setSelected(v.ref)} className="text-brand-to hover:underline">{formatValue(v, ctx.state.heap)}</button> : <motion.span key={valueKey(v)} initial={ctx.animate && was !== undefined ? { y: -6, opacity: 0 } : false} animate={{ y: 0, opacity: 1 }} transition={tween(ctx)} className="inline-block">{cellText(v, ctx.state.heap, ctx.lang)}</motion.span>}
                      {was !== undefined && <span className="ml-1.5 text-[11px] text-fg-3 line-through">{cellText(was, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</span>}
                    </td>
                  </motion.tr>
                );
              })}
              {misses.map((k, i) => (
                <motion.tr key={`miss${i}${ctx.cursor}`} initial={ctx.animate ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={tween(ctx)}>
                  <td colSpan={2} className="rounded-[4px] border border-dashed border-wrong/50 px-2 py-1 font-mono text-[12px] text-wrong">{cellText(k, ctx.state.heap, ctx.lang)} — not found</td>
                </motion.tr>
              ))}
              {dels.map((e, i) => (
                <tr key={`del${i}`}><td colSpan={2} className="px-2 py-0.5 font-mono text-[11px] text-fg-3 line-through">{cellText(e.key, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}: {cellText(e.value, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</td></tr>
              ))}
              {obj.n > obj.entries.length && <tr><td colSpan={2} className="px-2 text-[11px] text-fg-3">+{obj.n - obj.entries.length} more</td></tr>}
            </tbody>
          </table>
        </div>
      )}
    </ObjCard>
  );
}

/** Sets as chips: additions pop in, membership checks tick or show a "not found" chip. */
export function SetView({ id, obj }: { id: string; obj: Extract<HeapObj, { t: "set" }> }) {
  const ctx = useStage();
  const labels = ctx.labels[id] ?? [];
  const selected = useTrace((s) => s.selected) === id;
  const added = new Set(eventsFor(ctx, id, "set-add").map((e) => valueKey(e.value)));
  const removed = eventsFor(ctx, id, "set-del");
  const checks = ctx.checks.get(id) ?? [];
  const hits = new Set(checks.filter((c) => (c.op === "in" ? c.res : !c.res)).map((c) => valueKey(c.l)));
  const misses = checks.filter((c) => (c.op === "in" ? !c.res : c.res)).map((c) => c.l);
  return (
    <ObjCard id={id} labels={labels} selected={selected} extra={<>{!labels.length && <span className="mr-1 font-mono text-fg-2">{ctx.names.get(id)}</span>}set · {obj.n} {obj.n === 1 ? "item" : "items"}</>}>
      <div className="flex flex-wrap gap-1">
        {obj.n === 0 && !misses.length && <p className="text-[11px] text-fg-3">empty</p>}
        {obj.items.map((v) => {
          const k = valueKey(v);
          return (
            <motion.span key={k} initial={ctx.animate && added.has(k) ? { scale: 0.4, opacity: 0 } : false} animate={{ scale: 1, opacity: 1 }} transition={tween(ctx)}
              className={cn("max-w-full break-all rounded-full border border-line bg-ws-panel px-2 py-0.5 font-mono text-[12px] text-fg-1", added.has(k) && "border-medium/80 trace-flash", hits.has(k) && "border-accepted text-accepted")}>
              {cellText(v, ctx.state.heap, ctx.lang)}{hits.has(k) && " ✓"}
            </motion.span>
          );
        })}
        {misses.map((v, i) => <span key={`m${i}`} className="rounded-full border border-dashed border-wrong/60 px-2 py-0.5 font-mono text-[12px] text-wrong">{cellText(v, ctx.state.heap, ctx.lang)}?  not here</span>)}
        {removed.map((e, i) => <span key={`r${i}`} className="rounded-full px-2 py-0.5 font-mono text-[12px] text-fg-3 line-through">{cellText(e.value, ctx.prev?.heap ?? ctx.state.heap, ctx.lang)}</span>)}
        {obj.n > obj.items.length && <span className="px-1 text-[11px] text-fg-3">+{obj.n - obj.items.length}</span>}
      </div>
    </ObjCard>
  );
}
