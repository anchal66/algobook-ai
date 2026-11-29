/**
 * Visualizer v2 analysis pass (docs/modules/08-MODULE-VISUALIZER-V2.md §3.2). One sequential walk over a
 * delta trace that turns raw state changes into human operations ("events": swap, push, pointer moved,
 * link rewired, call, return, comparison…), builds the recursion call tree, the zoom-level stops, stable
 * linked-list slots and DP fill order. Pure and unit-tested; the UI runs it once per trace.
 *
 * Semantics: step `i` shows the state *before* its line runs, so the events of step `i` describe what the
 * line of step `i - 1` did (that is also where the tracers attach `reads` / `cmp`).
 */
import { apply, chapters } from "@/lib/trace/replay";
import { detectShape } from "@/lib/trace/shapes";
import { isRef, type HeapObj, type Step, type Trace, type TraceState, type Value } from "@/lib/trace/types";

export type Zoom = "line" | "change" | "iteration" | "call";

export type TraceEvent =
  | { k: "call"; frame: number; fn: string; args: Record<string, Value> }
  | { k: "return"; frame: number; fn: string; value: Value }
  | { k: "exception"; type: string; message: string }
  | { k: "assign"; frame: number; name: string; from?: Value; to: Value }
  | { k: "pointer"; frame: number; name: string; from: string | null; to: string | null; via?: string }
  | { k: "field"; id: string; field: string; from?: Value; to: Value }
  | { k: "set-item"; id: string; index: number; from?: Value; to: Value }
  | { k: "swap"; id: string; i: number; j: number; a: Value; b: Value }
  | { k: "push"; id: string; value: Value; at: "end" | "front" | number }
  | { k: "pop"; id: string; value: Value; at: "end" | "front" | number }
  | { k: "resize"; id: string; from: number; to: number }
  | { k: "dict-set"; id: string; key: Value; from?: Value; to: Value }
  | { k: "dict-del"; id: string; key: Value; value: Value }
  | { k: "set-add"; id: string; value: Value }
  | { k: "set-del"; id: string; value: Value }
  | { k: "new"; id: string; t: HeapObj["t"]; cls?: string }
  | { k: "compare"; l: Value; op: string; r: Value; res: boolean }
  | { k: "output"; text: string };

export interface CallNode {
  /** Frame id of the activation. */
  id: number;
  fn: string;
  /** Arguments at entry (`self` / `this` removed). */
  args: Record<string, Value>;
  parent: number | null;
  children: number[];
  /** 1 = the harness's call into the user's code. */
  depth: number;
  start: number;
  /** Step of the `return` (or the last step of the frame when it unwound by an exception); null while open at the end. */
  end: number | null;
  ret?: Value;
  /** `memo`: a repeated call (same primitive args) that returned without recursing; `base`: any other leaf. */
  kind: "normal" | "base" | "memo";
  /** `fn(args)` identity when every argument is primitive (used for "computed 3×" and memo detection). */
  key: string | null;
  /** How many earlier calls had the same key. */
  repeat: number;
  /** A repeat of a sub-problem that was already expanded into sub-calls (wasted work memoisation removes). */
  recomputed: boolean;
  /** First heap-node argument (tree / list node the call works on). */
  subject: string | null;
}

export interface Slot { row: number; col: number }

export interface Analysis {
  events: TraceEvent[][];
  calls: Map<number, CallNode>;
  /** Call ids in start order. */
  callOrder: number[];
  /** Some call has an ancestor with the same function name. */
  recursive: boolean;
  stops: Record<Exclude<Zoom, "line">, number[]>;
  /** `id:index` (lists) / `id:key` (dicts) → step of the first write. */
  firstWrite: Map<string, number>;
  /** Writes (set-item / dict-set) per container id over the whole trace. */
  writeCount: Map<string, number>;
  /** List ids that saw at least one swap (→ bars view is a good default). */
  swapped: Set<string>;
  /** Stable positions for linked-list nodes (creation-ordered, chain-aware). */
  slots: Map<string, Slot>;
}

export function valueKey(v: Value | undefined): string {
  return v === undefined ? "∅u" : JSON.stringify(v);
}

const SELF_NAMES = new Set(["self", "this"]);

function isNode(v: Value | undefined, heap: Record<string, HeapObj>): v is { ref: string } {
  return v !== undefined && isRef(v) && heap[v.ref]?.t === "node";
}

function diffSeq(id: string, a: Value[], b: Value[], an: number, bn: number, out: TraceEvent[]): void {
  const ka = a.map(valueKey), kb = b.map(valueKey);
  const visible = (n: number, items: Value[]) => n === items.length;
  if (an === bn) {
    const d: number[] = [];
    for (let i = 0; i < Math.min(ka.length, kb.length); i++) if (ka[i] !== kb[i]) d.push(i);
    if (d.length === 2 && ka[d[0]] === kb[d[1]] && ka[d[1]] === kb[d[0]]) out.push({ k: "swap", id, i: d[0], j: d[1], a: a[d[0]], b: a[d[1]] });
    else for (const i of d.slice(0, 8)) out.push({ k: "set-item", id, index: i, from: a[i], to: b[i] });
    return;
  }
  if (bn === an + 1) {
    if (visible(bn, b) && ka.every((k, i) => k === kb[i])) { out.push({ k: "push", id, value: b[b.length - 1], at: "end" }); return; }
    if (ka.length && ka.every((k, i) => k === kb[i + 1])) { out.push({ k: "push", id, value: b[0], at: "front" }); return; }
    let m = 0; while (m < ka.length && ka[m] === kb[m]) m++;
    if (m < kb.length && ka.slice(m).every((k, i) => k === kb[m + 1 + i])) { out.push({ k: "push", id, value: b[m], at: m }); return; }
  } else if (bn === an - 1) {
    if (visible(an, a) && kb.every((k, i) => k === ka[i])) { out.push({ k: "pop", id, value: a[a.length - 1], at: "end" }); return; }
    if (kb.every((k, i) => k === ka[i + 1])) { out.push({ k: "pop", id, value: a[0], at: "front" }); return; }
    let m = 0; while (m < kb.length && ka[m] === kb[m]) m++;
    if (m < ka.length && kb.slice(m).every((k, i) => k === ka[m + 1 + i])) { out.push({ k: "pop", id, value: a[m], at: m }); return; }
  }
  out.push({ k: "resize", id, from: an, to: bn });
}

function diffObject(id: string, prev: HeapObj | undefined, cur: HeapObj, out: TraceEvent[]): void {
  if (!prev || prev.t !== cur.t) {
    if (cur.t !== "func" && cur.t !== "other") out.push({ k: "new", id, t: cur.t, cls: cur.t === "node" ? cur.cls : cur.t === "list" ? cur.cls : undefined });
    return;
  }
  switch (cur.t) {
    case "list": case "tuple": {
      const p = prev as Extract<HeapObj, { t: "list" | "tuple" }>;
      diffSeq(id, p.items, cur.items, p.n, cur.n, out);
      break;
    }
    case "set": {
      const p = prev as Extract<HeapObj, { t: "set" }>;
      const pk = new Set(p.items.map(valueKey)), ck = new Set(cur.items.map(valueKey));
      for (const v of cur.items) if (!pk.has(valueKey(v))) out.push({ k: "set-add", id, value: v });
      for (const v of p.items) if (!ck.has(valueKey(v))) out.push({ k: "set-del", id, value: v });
      break;
    }
    case "dict": {
      const p = prev as Extract<HeapObj, { t: "dict" }>;
      const pm = new Map(p.entries.map(([k, v]) => [valueKey(k), { k, v }]));
      const cm = new Set(cur.entries.map(([k]) => valueKey(k)));
      for (const [k, v] of cur.entries) {
        const was = pm.get(valueKey(k));
        if (!was) out.push({ k: "dict-set", id, key: k, to: v });
        else if (valueKey(was.v) !== valueKey(v)) out.push({ k: "dict-set", id, key: k, from: was.v, to: v });
      }
      if (p.n <= p.entries.length) for (const [key, { k, v }] of pm) if (!cm.has(key)) out.push({ k: "dict-del", id, key: k, value: v });
      break;
    }
    case "node": {
      const p = prev as Extract<HeapObj, { t: "node" }>;
      for (const [f, v] of Object.entries(cur.fields)) if (valueKey(p.fields[f]) !== valueKey(v)) out.push({ k: "field", id, field: f, from: p.fields[f], to: v });
      break;
    }
    default: break;
  }
}

const ORDER: Record<TraceEvent["k"], number> = {
  call: 0, return: 0, exception: 0, compare: 1, swap: 2, push: 2, pop: 2, "set-item": 2, resize: 2, "dict-set": 2, "dict-del": 2,
  "set-add": 2, "set-del": 2, field: 3, pointer: 4, assign: 5, new: 6, output: 7,
};

function isListNode(obj: HeapObj | undefined, heap: Record<string, HeapObj>): boolean {
  return !!obj && obj.t === "node" && "next" in obj.fields && detectShape(obj, heap) === "list-node";
}

/** Assigns stable slots to linked-list nodes the first time they appear (see Analysis.slots). */
function slotNodes(state: TraceState, fresh: string[], slots: Map<string, Slot>, used: Set<string>, rowEnd: number[]): void {
  const heap = state.heap;
  const nextOf = (id: string): string | null => { const n = heap[id]; if (!n || n.t !== "node") return null; const v = n.fields.next; return v !== undefined && isRef(v) ? v.ref : null; };
  const place = (id: string, row: number, col: number) => {
    slots.set(id, { row, col }); used.add(`${row}:${col}`);
    rowEnd[row] = Math.max(rowEnd[row] ?? 0, col + 1);
  };
  const free = (row: number, col: number) => !used.has(`${row}:${col}`);
  let pending = fresh.filter((id) => !slots.has(id) && isListNode(heap[id], heap));
  let guard = 0;
  while (pending.length && guard++ < 8) {
    const before = pending.length;
    for (const id of pending) {
      // a slotted predecessor points at us → sit right after it
      let pred: string | null = null;
      for (const [sid] of slots) if (nextOf(sid) === id) { pred = sid; break; }
      if (pred) {
        const p = slots.get(pred)!;
        if (free(p.row, p.col + 1)) place(id, p.row, p.col + 1); else place(id, p.row, rowEnd[p.row] ?? p.col + 1);
        continue;
      }
      // we point at a slotted node → sit right before it (a new head or a dummy)
      const nx = nextOf(id);
      const q = nx ? slots.get(nx) : undefined;
      if (q) {
        if (free(q.row, q.col - 1)) place(id, q.row, q.col - 1);
        else { const row = rowEnd.length; place(id, row, 0); }
      }
    }
    pending = pending.filter((id) => !slots.has(id));
    if (pending.length === before) {
      // remaining nodes form new chains: start a row at every node nobody (unslotted) points to
      const pointed = new Set(pending.map(nextOf).filter((x): x is string => !!x));
      const heads = pending.filter((id) => !pointed.has(id));
      const starts = heads.length ? heads : [pending[0]];
      for (const h of starts) {
        if (slots.has(h)) continue;
        const row = rowEnd.length;
        let cur: string | null = h, col = 0, n = 0;
        while (cur && !slots.has(cur) && pending.includes(cur) && n++ < 400) { place(cur, row, col++); cur = nextOf(cur); }
      }
      pending = pending.filter((id) => !slots.has(id));
    }
  }
}

/** Runs the analysis pass over a whole trace. */
export function analyze(trace: Trace): Analysis {
  const state: TraceState = { stack: [], locals: {}, heap: {}, stdout: "" };
  const events: TraceEvent[][] = [];
  const calls = new Map<number, CallNode>();
  const callOrder: number[] = [];
  const keyCount = new Map<string, number>();
  const keyHadChildren = new Map<string, boolean>();
  const firstWrite = new Map<string, number>();
  const writeCount = new Map<string, number>();
  const swapped = new Set<string>();
  const slots = new Map<string, Slot>();
  const usedSlots = new Set<string>();
  const rowEnd: number[] = [];
  let recursive = false;

  for (const step of trace.steps) {
    const ev: TraceEvent[] = [];
    const prevHeap = state.heap;
    const prevLocals = state.locals;
    const prevStack = state.stack;
    const prevHeapCopy: Record<string, HeapObj> = {};
    if (step.heap) for (const id of Object.keys(step.heap)) if (prevHeap[id]) prevHeapCopy[id] = prevHeap[id];
    const prevLocalsCopy: Record<string, Record<string, Value>> = {};
    if (step.locals) for (const fid of Object.keys(step.locals)) if (prevLocals[fid]) prevLocalsCopy[fid] = prevLocals[fid];
    const prevFrameIds = new Set(prevStack.map((f) => f.id));
    const prevStackIds = prevStack.map((f) => f.id);

    apply(state, step);
    const heap = state.heap;
    const top = state.stack[state.stack.length - 1];

    // frames that disappeared without a return step (exception unwinding)
    if (step.stack) {
      const live = new Set(state.stack.map((f) => f.id));
      for (const fid of prevStackIds) if (!live.has(fid)) { const c = calls.get(fid); if (c && c.end === null) c.end = Math.max(c.start, step.i - 1); }
    }

    // control flow
    if (step.ev === "call" && top && !prevFrameIds.has(top.id)) {
      const raw = step.locals?.[String(top.id)] ?? state.locals[String(top.id)] ?? {};
      // real parameters only (v2 tracers say which); older traces: drop self/this and function values (closures)
      const params = step.params ? new Set(step.params) : null;
      const args = Object.fromEntries(Object.entries(raw).filter(([k, v]) => !SELF_NAMES.has(k) && (params ? params.has(k) : !(isRef(v) && heap[v.ref]?.t === "func"))));
      const parentFrame = state.stack.length > 1 ? state.stack[state.stack.length - 2] : null;
      const parent = parentFrame && calls.has(parentFrame.id) ? parentFrame.id : null;
      const prim = Object.values(args).every((v) => !isRef(v));
      const key = prim ? `${top.fn}(${Object.values(args).map(valueKey).join(",")})` : null;
      const repeat = key ? (keyCount.get(key) ?? 0) : 0;
      if (key) keyCount.set(key, repeat + 1);
      let subject: string | null = null;
      for (const v of Object.values(args)) if (isNode(v, heap)) { subject = v.ref; break; }
      const node: CallNode = { id: top.id, fn: top.fn, args, parent, children: [], depth: state.stack.length, start: step.i, end: null, kind: "normal", key, repeat, recomputed: false, subject };
      calls.set(top.id, node);
      callOrder.push(top.id);
      if (parent !== null) {
        calls.get(parent)!.children.push(top.id);
        let a: number | null = parent;
        while (a !== null && !recursive) { const an: CallNode = calls.get(a)!; if (an.fn === top.fn) recursive = true; a = an.parent; }
      }
      ev.push({ k: "call", frame: top.id, fn: top.fn, args });
    } else if (step.ev === "return" && top) {
      const c = calls.get(top.id);
      if (c) { c.end = step.i; c.ret = step.ret; }
      ev.push({ k: "return", frame: top.id, fn: top.fn, value: step.ret ?? null });
    } else if (step.ev === "exception" && step.exc) {
      ev.push({ k: "exception", type: step.exc.type, message: step.exc.message });
    }

    // comparisons the previous line evaluated
    for (const c of step.cmp ?? []) ev.push({ k: "compare", l: c.l, op: c.op, r: c.r, res: c.res });

    // heap changes
    if (step.heap) {
      for (const [id, obj] of Object.entries(step.heap)) {
        if (!obj) continue;
        const before = ev.length;
        // objects that only become visible when a call starts (built by the harness / caller) are not "created"
        if (!prevHeapCopy[id] && (step.ev === "call" || step.i === 0)) continue;
        diffObject(id, prevHeapCopy[id], obj, ev);
        for (let x = before; x < ev.length; x++) {
          const e = ev[x];
          if (e.k === "swap") swapped.add(e.id);
          if (e.k === "set-item" || e.k === "dict-set") {
            writeCount.set(e.id, (writeCount.get(e.id) ?? 0) + 1);
            const key = e.k === "set-item" ? `${e.id}:${e.index}` : `${e.id}:${valueKey(e.key)}`;
            if (!firstWrite.has(key)) firstWrite.set(key, step.i);
          }
          if (e.k === "push" && typeof e.at !== "string") writeCount.set(e.id, (writeCount.get(e.id) ?? 0) + 1);
        }
      }
      slotNodes(state, Object.keys(step.heap).filter((id) => step.heap![id]), slots, usedSlots, rowEnd);
    }

    // local variable changes (frames that already existed)
    if (step.locals) {
      for (const [fid, cur] of Object.entries(step.locals)) {
        if (!prevFrameIds.has(Number(fid))) continue;
        const prev = prevLocalsCopy[fid] ?? {};
        for (const [name, to] of Object.entries(cur)) {
          const from = prev[name];
          if (valueKey(from) === valueKey(to)) continue;
          if (SELF_NAMES.has(name)) continue;
          const fromNode = from !== undefined && isNode(from, { ...prevHeap, ...heap });
          const toNode = isNode(to, heap);
          if ((fromNode || from === null || from === undefined) && (toNode || to === null) && (fromNode || toNode)) {
            const fromId = fromNode ? (from as { ref: string }).ref : null;
            const toId = toNode ? to.ref : null;
            let via: string | undefined;
            const pn = fromId ? (prevHeapCopy[fromId] ?? prevHeap[fromId] ?? heap[fromId]) : undefined;
            if (pn && pn.t === "node") {
              const cands = Object.entries(pn.fields).filter(([, v]) => valueKey(v) === valueKey(to)).map(([f]) => f);
              via = cands.length === 1 ? cands[0] : cands.includes("next") ? "next" : undefined;
            }
            ev.push({ k: "pointer", frame: Number(fid), name, from: fromId, to: toId, via });
          } else {
            ev.push({ k: "assign", frame: Number(fid), name, from, to });
          }
        }
      }
    }

    if (step.out) ev.push({ k: "output", text: step.out });
    ev.sort((a, b) => ORDER[a.k] - ORDER[b.k]);
    events.push(ev);
  }

  // leaf classification
  for (const id of callOrder) {
    const c = calls.get(id)!;
    if (c.key && c.children.length) keyHadChildren.set(c.key, true);
  }
  for (const id of callOrder) {
    const c = calls.get(id)!;
    const seenExpanded = !!c.key && c.repeat > 0 && !!keyHadChildren.get(c.key);
    if (!c.children.length) c.kind = seenExpanded ? "memo" : "base";
    else c.recomputed = seenExpanded;
  }

  // zoom stops
  const n = trace.steps.length;
  const last = n - 1;
  const change: number[] = [], call: number[] = [], iter = new Set<number>();
  for (const s of trace.steps) {
    const boundary = s.i === 0 || s.i === last || s.ev !== "line";
    if (boundary || s.heap || s.out || (s.locals && events[s.i].some((e) => e.k !== "output"))) change.push(s.i);
    if (boundary) call.push(s.i);
    if (boundary) iter.add(s.i);
  }
  for (const ch of chapters(trace)) iter.add(ch.from);
  const iteration = [...iter].filter((i) => i >= 0 && i < n).sort((a, b) => a - b);

  return { events, calls, callOrder, recursive, stops: { change, iteration, call }, firstWrite, writeCount, swapped, slots };
}

/** Next (dir = 1) / previous (dir = -1) stop for a zoom level, or null at the end. */
export function nextStop(a: Analysis, zoom: Zoom, total: number, cursor: number, dir: 1 | -1): number | null {
  if (zoom === "line") { const i = cursor + dir; return i >= 0 && i < total ? i : null; }
  const list = a.stops[zoom];
  if (dir === 1) { for (const i of list) if (i > cursor) return i; return null; }
  for (let k = list.length - 1; k >= 0; k--) if (list[k] < cursor) return list[k];
  return null;
}

/** The call node whose frame is on top at a step (from the replayed stack). */
export function callAt(a: Analysis, state: TraceState): CallNode | null {
  const top = state.stack[state.stack.length - 1];
  return top ? a.calls.get(top.id) ?? null : null;
}

/** Steps of the whole trace whose top-frame call is `id`'s subtree (used by the call tree to jump). */
export function isActiveAt(c: CallNode, cursor: number): "future" | "active" | "returning" | "done" {
  if (c.start > cursor) return "future";
  if (c.end === null || c.end > cursor) return "active";
  if (c.end === cursor) return "returning";
  return "done";
}

/** Events of a step, typed helper for the UI. */
export function eventsAt(a: Analysis, i: number): TraceEvent[] { return a.events[i] ?? []; }

export type { Step };
