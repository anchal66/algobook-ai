/**
 * "What just happened" — deterministic, plain-language captions for a step, built from the analysis events
 * (Visualizer v2 §3.3). Free and exact: no AI involved. Also exports naming helpers used by the stage and
 * predict mode (access paths such as `dp[2]`, `root.left`, and short node labels such as `ListNode(3)`).
 */
import { formatValue } from "@/lib/trace/replay";
import { isRef, type HeapObj, type TraceLanguage, type TraceState, type Value } from "@/lib/trace/types";
import type { TraceEvent } from "@/lib/trace/analyze";

export type CaptionTone = "call" | "return" | "exception" | "yes" | "no" | "change" | "move" | "info";
export interface Caption { text: string; tone: CaptionTone }

/** Heap id → the shortest access path from a local variable (top frame first), e.g. `dp[2]`, `root.left`. */
export function accessNames(state: TraceState, maxDepth = 4, maxNames = 600): Map<string, string> {
  const names = new Map<string, string>();
  const queue: { id: string; name: string; depth: number }[] = [];
  const frames = [...state.stack].reverse();
  for (const f of frames) {
    for (const [name, v] of Object.entries(state.locals[String(f.id)] ?? {})) {
      if (name === "self" || name === "this") continue;
      if (isRef(v) && !names.has(v.ref) && state.heap[v.ref]) { names.set(v.ref, name); queue.push({ id: v.ref, name, depth: 0 }); }
    }
  }
  // self.x attributes come after plain locals
  for (const f of frames) {
    const self = state.locals[String(f.id)]?.self ?? state.locals[String(f.id)]?.this;
    if (self && isRef(self)) { const o = state.heap[self.ref]; if (o?.t === "node") for (const [k, v] of Object.entries(o.fields)) if (isRef(v) && !names.has(v.ref)) { names.set(v.ref, `self.${k}`); queue.push({ id: v.ref, name: `self.${k}`, depth: 1 }); } }
  }
  while (queue.length && names.size < maxNames) {
    const { id, name, depth } = queue.shift()!;
    if (depth >= maxDepth) continue;
    const o = state.heap[id];
    if (!o) continue;
    const visit = (v: Value, child: string) => { if (isRef(v) && !names.has(v.ref) && state.heap[v.ref]) { names.set(v.ref, child); queue.push({ id: v.ref, name: child, depth: depth + 1 }); } };
    switch (o.t) {
      case "list": case "tuple": o.items.forEach((v, i) => visit(v, `${name}[${i}]`)); break;
      case "dict": for (const [k, v] of o.entries) if (!isRef(k)) visit(v, `${name}[${formatValue(k)}]`); break;
      case "node": for (const [f, v] of Object.entries(o.fields)) visit(v, `${name}.${f}`); break;
      default: break;
    }
  }
  return names;
}

/** `ListNode(3)` / `TreeNode(5)` / class name. */
export function nodeLabel(id: string, heap: Record<string, HeapObj>): string {
  const o = heap[id];
  if (!o) return "a node";
  if (o.t !== "node") return o.t === "list" ? "a list" : o.t === "dict" ? "a map" : o.t;
  const v = o.fields.val ?? o.fields.value ?? o.fields.key ?? o.fields.data;
  return v === undefined || isRef(v) ? o.cls : `${o.cls}(${formatValue(v)})`;
}

/** Language-aware short value text (None/null, True/true). */
export function fmt(v: Value | undefined, state: TraceState, lang: TraceLanguage, names?: Map<string, string>): string {
  if (v === undefined) return "nothing";
  if (v === null) return lang === "python" ? "None" : "null";
  if (typeof v === "boolean") return lang === "python" ? (v ? "True" : "False") : String(v);
  if (isRef(v)) {
    const o = state.heap[v.ref];
    if (o?.t === "node") return nodeLabel(v.ref, state.heap);
    const n = names?.get(v.ref);
    if (n) return n;
    return formatValue(v, state.heap);
  }
  return formatValue(v, state.heap);
}

function containerName(id: string, names: Map<string, string>, state: TraceState): string {
  return names.get(id) ?? (state.heap[id]?.t === "dict" ? "the map" : state.heap[id]?.t === "set" ? "the set" : "the list");
}

const STACK_NAME = /(^|_)(stack|stk|st)$|Stack$/i;
const QUEUE_NAME = /queue|^q$|^dq$|deque|frontier|bfs/i;
const HEAP_NAME = /heap|^pq$|priority|^minh|^maxh/i;

function verbFor(id: string, names: Map<string, string>, state: TraceState): "stack" | "queue" | "heap" | "list" {
  const n = names.get(id) ?? "";
  const o = state.heap[id];
  if (STACK_NAME.test(n)) return "stack";
  if (HEAP_NAME.test(n)) return "heap";
  if (QUEUE_NAME.test(n) || (o?.t === "list" && o.cls === "deque")) return "queue";
  return "list";
}

export interface CaptionContext { state: TraceState; prev: TraceState | null; lang: TraceLanguage; line?: number }

/** Plain-language captions (most important first, at most `max`). */
export function captions(events: TraceEvent[], ctx: CaptionContext, max = 4): Caption[] {
  const { state, lang } = ctx;
  const prevState = ctx.prev ?? state;
  const names = accessNames(state);
  const prevNames = ctx.prev ? accessNames(ctx.prev) : names;
  const f = (v: Value | undefined) => fmt(v, state, lang, names);
  /** Value text without access names (call arguments / assignments: `nums=[2, 7]`, not `nums=nums`). */
  const fv = (v: Value | undefined) => fmt(v, state, lang);
  const fp = (v: Value | undefined) => fmt(v, prevState, lang, prevNames);
  const out: Caption[] = [];
  const assigns: string[] = [];
  for (const e of events) {
    switch (e.k) {
      case "call": {
        const args = Object.entries(e.args).map(([k, v]) => `${k}=${fv(v)}`).join(", ");
        out.push({ text: `Calling ${e.fn}(${args})${state.stack.length > 1 ? ` — depth ${state.stack.length}` : ""}`, tone: "call" });
        break;
      }
      case "return": out.push({ text: `${e.fn}() returns ${f(e.value)}`, tone: "return" }); break;
      case "exception": out.push({ text: `${e.type}: ${e.message}`, tone: "exception" }); break;
      case "compare": {
        const yes = e.res ? "yes" : "no";
        if (e.op === "in" || e.op === "not in") {
          const rName = isRef(e.r) ? containerName(e.r.ref, names, state) : f(e.r);
          const inside = e.op === "in" ? e.res : !e.res;
          out.push({ text: `Is ${f(e.l)} in ${rName}? ${inside ? "yes" : "no"}`, tone: inside ? "yes" : "no" });
        } else if (e.op === "is" || e.op === "is not") {
          out.push({ text: `Checked ${f(e.l)} ${e.op} ${f(e.r)} → ${yes}`, tone: e.res ? "yes" : "no" });
        } else {
          out.push({ text: `Checked ${f(e.l)} ${e.op} ${f(e.r)} → ${yes}`, tone: e.res ? "yes" : "no" });
        }
        break;
      }
      case "swap": {
        const n = containerName(e.id, names, state);
        out.push({ text: `Swapped ${n}[${e.i}] and ${n}[${e.j}] (${f(e.a)} ↔ ${f(e.b)})`, tone: "change" });
        break;
      }
      case "set-item": {
        const n = containerName(e.id, names, state);
        out.push({ text: `${n}[${e.index}] = ${f(e.to)}${e.from !== undefined ? ` (was ${fp(e.from)})` : ""}`, tone: "change" });
        break;
      }
      case "push": {
        const n = containerName(e.id, names, state);
        const kind = verbFor(e.id, names, state);
        const text = kind === "heap" ? `Pushed ${f(e.value)} into ${n}${e.at === "end" ? "" : ` — it moved up to index ${e.at === "front" ? 0 : e.at}`}` : kind === "stack" ? `Pushed ${f(e.value)} onto ${n}` : kind === "queue" && e.at === "end" ? `Added ${f(e.value)} to the back of ${n}` : e.at === "end" ? `Appended ${f(e.value)} to ${n}` : e.at === "front" ? `Put ${f(e.value)} at the front of ${n}` : `Inserted ${f(e.value)} into ${n} at index ${e.at}`;
        out.push({ text, tone: "change" });
        break;
      }
      case "pop": {
        const n = containerName(e.id, names, state);
        const kind = verbFor(e.id, names, state);
        const text = kind === "heap" ? `Popped ${fp(e.value)} from ${n}` : kind === "stack" && e.at === "end" ? `Popped ${fp(e.value)} off ${n}` : e.at === "front" ? `Took ${fp(e.value)} from the front of ${n}` : e.at === "end" ? `Removed the last item ${fp(e.value)} from ${n}` : `Removed ${fp(e.value)} from ${n} at index ${e.at}`;
        out.push({ text, tone: "change" });
        break;
      }
      case "resize": out.push({ text: `${containerName(e.id, names, state)} now has ${e.to} item${e.to === 1 ? "" : "s"} (was ${e.from})`, tone: "change" }); break;
      case "dict-set": {
        const n = containerName(e.id, names, state);
        out.push({ text: `${n}[${f(e.key)}] = ${f(e.to)}${e.from !== undefined ? ` (was ${fp(e.from)})` : " (new key)"}`, tone: "change" });
        break;
      }
      case "dict-del": out.push({ text: `Removed key ${fp(e.key)} from ${containerName(e.id, names, state)}`, tone: "change" }); break;
      case "set-add": out.push({ text: `Added ${f(e.value)} to ${containerName(e.id, names, state)}`, tone: "change" }); break;
      case "set-del": out.push({ text: `Removed ${fp(e.value)} from ${containerName(e.id, names, state)}`, tone: "change" }); break;
      case "field": {
        const owner = names.get(e.id) ?? nodeLabel(e.id, state.heap);
        const isLink = (e.to !== undefined && (e.to === null || isRef(e.to))) || (e.from !== undefined && (e.from === null || isRef(e.from)));
        if (isLink) out.push({ text: `${owner}.${e.field} now points to ${f(e.to)}${e.from !== undefined ? ` (was ${fp(e.from)})` : ""}`, tone: "move" });
        else out.push({ text: `${owner}.${e.field} = ${f(e.to)}${e.from !== undefined ? ` (was ${fp(e.from)})` : ""}`, tone: "change" });
        break;
      }
      case "pointer": {
        const to = e.to ? nodeLabel(e.to, state.heap) : lang === "python" ? "None" : "null";
        const via = e.via && e.from ? ` (followed .${e.via})` : "";
        out.push({ text: `${e.name} moves to ${to}${via}`, tone: "move" });
        break;
      }
      case "assign": {
        // defining a nested function / lambda is not data the learner tracks
        if (isRef(e.to) && state.heap[e.to.ref]?.t === "func") break;
        const prevPlain = (v: Value | undefined) => fmt(v, prevState, lang);
        if (e.from === undefined) assigns.push(`${e.name} = ${fv(e.to)}`);
        else assigns.push(`${e.name} = ${fv(e.to)} (was ${prevPlain(e.from)})`);
        break;
      }
      case "new": {
        if (e.t === "node") out.push({ text: `Created ${nodeLabel(e.id, state.heap)}`, tone: "info" });
        break;
      }
      case "output": out.push({ text: `Printed ${JSON.stringify(e.text.length > 40 ? e.text.slice(0, 40) + "…" : e.text)}`, tone: "info" }); break;
    }
  }
  if (assigns.length) out.push({ text: assigns.slice(0, 4).join(", ") + (assigns.length > 4 ? ` (+${assigns.length - 4} more)` : ""), tone: "change" });
  return out.slice(0, max);
}
