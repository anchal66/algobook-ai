"use client";
/**
 * "What's in memory" (Module 07 V-11…V-13, rebuilt for Visualizer v2): every reachable object drawn by its
 * shape — linked lists, trees, graphs, grids / DP tables, maps, sets, and lists as cells, bars, a stack,
 * a queue or a heap — on one animated stage. Views live in `./stage/*` and read the shared StageContext.
 */
import { useMemo } from "react";
import { Boxes } from "lucide-react";
import { formatValue } from "@/lib/trace/replay";
import { childrenOf, detectShape, reachable, treeRoots, type Shape } from "@/lib/trace/shapes";
import { isRef, type HeapObj } from "@/lib/trace/types";
import { useTrace } from "@/store/trace";
import { useStage } from "@/components/workspace/Trace/stage/context";
import { ObjCard } from "@/components/workspace/Trace/stage/parts";
import { ArrayView } from "@/components/workspace/Trace/stage/ArrayView";
import { MatrixView } from "@/components/workspace/Trace/stage/MatrixView";
import { DictView, SetView } from "@/components/workspace/Trace/stage/DictView";
import { LinkedListView } from "@/components/workspace/Trace/stage/LinkedListView";
import { TreeView } from "@/components/workspace/Trace/stage/TreeView";
import { GraphView, graphModel } from "@/components/workspace/Trace/stage/GraphView";

function NodeCard({ id, obj }: { id: string; obj: Extract<HeapObj, { t: "node" }> }) {
  const ctx = useStage();
  const setSelected = useTrace((s) => s.setSelected);
  const selected = useTrace((s) => s.selected) === id;
  const changedFields = new Set(ctx.events.filter((e) => e.k === "field" && e.id === id).map((e) => (e as { field: string }).field));
  return (
    <ObjCard id={id} labels={ctx.labels[id] ?? []} selected={selected} extra={<>{!(ctx.labels[id]?.length) && <span className="mr-1 font-mono text-fg-2">{ctx.names.get(id)}</span>}{obj.cls}</>}>
      <table className="border-separate border-spacing-y-0.5"><tbody>
        {Object.entries(obj.fields).map(([k, v]) => (
          <tr key={k} className={changedFields.has(k) ? "trace-flash" : undefined}>
            <td className="pr-2 font-mono text-[12px] text-fg-2">{k}</td>
            <td className="font-mono text-[12px] text-fg-1">{isRef(v) ? <button type="button" onClick={() => setSelected(v.ref)} className="text-brand-to hover:underline">{formatValue(v, ctx.state.heap)}</button> : formatValue(v, ctx.state.heap)}</td>
          </tr>
        ))}
      </tbody></table>
    </ObjCard>
  );
}

export function MemoryCanvas() {
  const ctx = useStage();
  const { state, paramTypes, labels } = ctx;
  const model = useMemo(() => {
    const ids = reachable(state);
    const shapes = new Map<string, Shape>();
    for (const id of ids) shapes.set(id, detectShape(state.heap[id], state.heap, { names: (labels[id] ?? []).map((l) => l.name), paramTypes }));
    const listNodes = [...ids].filter((id) => shapes.get(id) === "list-node").sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const treeIds = [...ids].filter((id) => shapes.get(id) === "tree-node");
    const roots = treeRoots(treeIds, state.heap);
    const inTree = new Set<string>();
    for (const r of roots) { const q = [r]; while (q.length) { const n = q.pop()!; if (inTree.has(n)) continue; inTree.add(n); for (const c of childrenOf(n, state.heap)) if (c) q.push(c); } }
    const nested = new Set<string>();
    const graphs: string[] = [];
    for (const id of ids) {
      const sh = shapes.get(id);
      const o = state.heap[id];
      if ((sh === "matrix" || sh === "graph") && o.t === "list") for (const v of o.items) if (isRef(v) && !(labels[v.ref]?.length)) nested.add(v.ref);
      if (sh === "graph" && o.t === "dict") for (const [, v] of o.entries) if (isRef(v) && !(labels[v.ref]?.length)) nested.add(v.ref);
      if (sh === "tree-node" && o.t === "node" && isRef(o.fields.children ?? null)) nested.add((o.fields.children as { ref: string }).ref);
    }
    // graphs of node objects (`neighbors`): one picture per connected group, members are not drawn again
    for (const id of ids) {
      if (shapes.get(id) !== "graph" || state.heap[id].t !== "node" || nested.has(id)) continue;
      const m = graphModel(id, state.heap);
      if (!m) continue;
      graphs.push(id);
      for (const k of m.keys) if (k !== id) nested.add(k);
      for (const k of m.keys) { const n = state.heap[k]; if (n?.t === "node") for (const f of ["neighbors", "children", "adj"]) { const r = n.fields[f]; if (r && isRef(r)) nested.add(r.ref); } }
    }
    const inChain = new Set(listNodes);
    const order = [...ids]
      .filter((id) => !inChain.has(id) && !inTree.has(id) && !nested.has(id) && !(state.heap[id].t === "node" && shapes.get(id) === "graph" && !graphs.includes(id)))
      .sort((a, b) => (labels[b]?.length ? 1 : 0) - (labels[a]?.length ? 1 : 0) || a.localeCompare(b, undefined, { numeric: true }));
    return { shapes, listNodes, roots, order };
  }, [state, paramTypes, labels]);

  const empty = model.order.length === 0 && model.listNodes.length === 0 && model.roots.length === 0;
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-1.5 px-1 text-[11px] font-medium uppercase tracking-wide text-fg-3"><Boxes className="size-3.5" /> What&apos;s in memory</p>
      {empty && <p className="px-1 text-xs text-fg-3">Only simple values so far — arrays, maps, nodes and trees appear here as soon as your code creates them.</p>}
      {model.listNodes.length > 0 && <LinkedListView ids={model.listNodes} />}
      {model.roots.map((r) => <TreeView key={r} root={r} />)}
      {model.order.map((id) => {
        const o = state.heap[id];
        switch (model.shapes.get(id)) {
          case "array": case "tuple": return <ArrayView key={id} id={id} obj={o as Extract<HeapObj, { t: "list" | "tuple" }>} />;
          case "set": return <SetView key={id} id={id} obj={o as Extract<HeapObj, { t: "set" }>} />;
          case "matrix": return <MatrixView key={id} id={id} obj={o as Extract<HeapObj, { t: "list" }>} />;
          case "dict": return <DictView key={id} id={id} obj={o as Extract<HeapObj, { t: "dict" }>} />;
          case "graph": return <GraphView key={id} id={id} />;
          case "node": case "list-node": case "tree-node": return <NodeCard key={id} id={id} obj={o as Extract<HeapObj, { t: "node" }>} />;
          case "func": return null;
          case "other": return labels[id]?.length ? <ObjCard key={id} id={id} labels={labels[id]} extra={(o as Extract<HeapObj, { t: "other" }>).cls}><p className="font-mono text-[12px] text-fg-2">{(o as Extract<HeapObj, { t: "other" }>).repr}</p></ObjCard> : null;
          default: return null;
        }
      })}
    </div>
  );
}
