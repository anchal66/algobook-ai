/**
 * Variable roles for the visualizer stage (Visualizer v2 §3.4): which view a list gets by default
 * (cells / bars / stack / queue / heap), which integer locals are pointers into an array, two-pointer
 * windows and binary-search ranges, grid cursors, and graph roles (visited, frontier, distances, current).
 * Pure heuristics over names + shapes; the user can always override the view per object.
 */
import { isRef, type HeapObj, type TraceState, type Value } from "@/lib/trace/types";

export type ListView = "cells" | "bars" | "stack" | "queue" | "heap";

export const STACK_NAME = /(^|_)(stack|stk|st)$|stack$/i;
export const QUEUE_NAME = /queue|^q$|^dq$|deque|frontier/i;
export const HEAP_NAME = /heap|^pq$|priority|^minh|^maxh/i;
const INDEX_NAME = /^(i|j|k|l|r|lo|hi|low|high|left|right|mid|m|start|end|s|e|p|q|p1|p2|slow|fast|idx|index|ptr|begin|cur|pos|top|tail|head|w|write|read)$/i;

type ListObj = Extract<HeapObj, { t: "list" | "tuple" | "set" }>;

function isNumber(v: Value): v is number { return typeof v === "number"; }

export function listViews(obj: ListObj): ListView[] {
  if (obj.t !== "list") return ["cells"];
  const views: ListView[] = ["cells"];
  if (obj.n >= 2 && obj.items.every(isNumber)) views.push("bars");
  views.push("stack", "queue", "heap");
  return views;
}

export function defaultListView(obj: ListObj, names: string[], swapped: boolean): ListView {
  if (obj.t !== "list") return "cells";
  if (obj.cls === "deque") return "queue";
  // Java collections carry their class: a PriorityQueue's items are already in binary-heap order
  if (obj.cls === "PriorityQueue") return "heap";
  if (obj.cls === "Stack") return "stack";
  if (names.some((n) => STACK_NAME.test(n))) return "stack";
  if (names.some((n) => HEAP_NAME.test(n))) return "heap";
  if (names.some((n) => QUEUE_NAME.test(n))) return "queue";
  if (swapped && obj.n >= 3 && obj.items.every(isNumber)) return "bars";
  return "cells";
}

export interface Pointer { name: string; index: number }

/**
 * Integer locals that point into an array of length `n`: names used as `arr[name]` in the source (idxVars)
 * plus conventional index names (`lo`, `hi`, `mid`, `left`, `right`…) whose value is in range [-1, n].
 */
export function pointersInto(state: TraceState, n: number, idxVars: Set<string>): Pointer[] {
  const out: Pointer[] = [];
  const seen = new Set<string>();
  // top frame first: its pointers win, deeper frames only add names not seen yet
  for (let k = state.stack.length - 1; k >= 0; k--) {
    const f = state.stack[k];
    for (const [name, v] of Object.entries(state.locals[String(f.id)] ?? {})) {
      if (seen.has(name) || typeof v !== "number" || !Number.isInteger(v)) continue;
      if (idxVars.has(name) || (INDEX_NAME.test(name) && v >= -1 && v <= n)) { out.push({ name, index: v }); seen.add(name); }
    }
  }
  return out;
}

const PAIRS: [string, string][] = [["l", "r"], ["left", "right"], ["lo", "hi"], ["low", "high"], ["start", "end"], ["begin", "end"], ["i", "j"], ["slow", "fast"], ["s", "e"], ["p1", "p2"]];
const SEARCH_PAIRS = new Set(["lo|hi", "low|high", "left|right", "l|r"]);

export interface Range { from: number; to: number; kind: "window" | "search"; names: [string, string] }

/** A two-pointer window (shaded) or a binary-search range (outside greyed) from the array's pointers. */
export function rangeFor(pointers: Pointer[], n: number): Range | null {
  const by = new Map(pointers.map((p) => [p.name, p.index]));
  for (const [a, b] of PAIRS) {
    if (!by.has(a) || !by.has(b)) continue;
    const x = by.get(a)!, y = by.get(b)!;
    // lo/hi and low/high always mean a search range; left/right and l/r only while a `mid` is live
    const search = a === "lo" || a === "low" || (SEARCH_PAIRS.has(`${a}|${b}`) && (by.has("mid") || by.has("m")));
    const from = Math.max(0, Math.min(x, y)), to = Math.min(n - 1, Math.max(x, y));
    if (search) return { from: Math.max(0, x), to: Math.min(n - 1, y), kind: "search", names: [a, b] };
    if (to >= from) return { from, to, kind: "window", names: [a, b] };
  }
  return null;
}

const GRID_PAIRS: [string, string][] = [["r", "c"], ["row", "col"], ["i", "j"], ["nr", "nc"], ["x", "y"], ["y", "x"], ["row", "column"]];

/** Cell a pair of locals points at in a `rows × cols` grid (top frame first). */
export function gridCursor(state: TraceState, rows: number, cols: number): { r: number; c: number; names: [string, string] } | null {
  for (let k = state.stack.length - 1; k >= 0; k--) {
    const l = state.locals[String(state.stack[k].id)] ?? {};
    for (const [a, b] of GRID_PAIRS) {
      const r = l[a], c = l[b];
      if (typeof r === "number" && typeof c === "number" && Number.isInteger(r) && Number.isInteger(c) && r >= 0 && r < rows && c >= 0 && c < cols) return { r, c, names: [a, b] };
    }
  }
  return null;
}

const VISITED_NAME = /visit|seen|^vis$|done|explored|closed|used/i;
const DIST_NAME = /^(dist|dists|distance|distances|d|cost|costs|level|levels|depth|time|times|indeg|indegree|color|colors)$/i;
const CURRENT_NAME = /^(node|u|v|cur|curr|current|vertex|nei|neighbor|neighbour|nbr|nxt|next|w|src|dst|start|end|target|city|course)$/i;

export interface GraphRoles {
  visited: Set<string>;
  /** key → position in the queue / stack / heap (0 = next out for queues and heaps, last pushed for stacks). */
  frontier: Map<string, number>;
  frontierKind: "queue" | "stack" | "heap" | null;
  labels: Map<string, string>;
  labelName: string | null;
  current: Map<string, string[]>;
}

function primKey(v: Value, heap: Record<string, HeapObj>): string | null {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (isRef(v)) {
    const o = heap[v.ref];
    // (dist, node) tuples from heapq / queues of pairs: the node is the last primitive item
    if (o && (o.t === "tuple" || o.t === "list") && o.items.length >= 1) {
      for (let i = o.items.length - 1; i >= 0; i--) { const it = o.items[i]; if (it === null || typeof it !== "object") return JSON.stringify(it); }
    }
    return v.ref;
  }
  return null;
}

/** Graph roles from the live variables; keys are JSON of primitive node keys (or heap ids for node objects). */
export function graphRoles(state: TraceState, labels: Record<string, { name: string; frameId: number }[]>, nodeKeys: Set<string>, idxVarsForGraph: Set<string>): GraphRoles {
  const roles: GraphRoles = { visited: new Set(), frontier: new Map(), frontierKind: null, labels: new Map(), labelName: null, current: new Map() };
  for (const [id, ls] of Object.entries(labels)) {
    const o = state.heap[id];
    if (!o) continue;
    const names = ls.map((l) => l.name);
    if (names.some((n) => VISITED_NAME.test(n))) {
      if (o.t === "set" || (o.t === "list" && o.items.every((x) => typeof x !== "boolean"))) for (const it of o.items) { const k = primKey(it, state.heap); if (k) roles.visited.add(k); }
      if (o.t === "list" && o.items.some((x) => typeof x === "boolean")) o.items.forEach((x, i) => { if (x === true) roles.visited.add(JSON.stringify(i)); });
      if (o.t === "dict") for (const [k, v] of o.entries) if (v !== false && v !== null && v !== 0) { const kk = primKey(k, state.heap); if (kk) roles.visited.add(kk); }
    }
    if (o.t === "list" && !roles.frontierKind) {
      const kind = o.cls === "deque" || names.some((n) => QUEUE_NAME.test(n)) ? "queue" : names.some((n) => HEAP_NAME.test(n)) ? "heap" : names.some((n) => STACK_NAME.test(n)) ? "stack" : null;
      if (kind) {
        roles.frontierKind = kind;
        o.items.forEach((it, i) => { const k = primKey(it, state.heap); if (k && nodeKeys.has(k)) roles.frontier.set(k, kind === "stack" ? o.items.length - 1 - i : i); });
      }
    }
    if (!roles.labelName && names.some((n) => DIST_NAME.test(n))) {
      if (o.t === "dict") for (const [k, v] of o.entries) { const kk = primKey(k, state.heap); if (kk && nodeKeys.has(kk) && !isRef(v)) roles.labels.set(kk, fmtShort(v)); }
      if (o.t === "list") o.items.forEach((v, i) => { const kk = JSON.stringify(i); if (nodeKeys.has(kk) && !isRef(v)) roles.labels.set(kk, fmtShort(v)); });
      if (roles.labels.size) roles.labelName = names.find((n) => DIST_NAME.test(n)) ?? null;
    }
  }
  // BFS often records "seen" in its distance map instead of a separate visited set
  if (!roles.visited.size && roles.labels.size) for (const k of roles.labels.keys()) roles.visited.add(k);
  for (let k = state.stack.length - 1; k >= 0; k--) {
    for (const [name, v] of Object.entries(state.locals[String(state.stack[k].id)] ?? {})) {
      if (!(CURRENT_NAME.test(name) || idxVarsForGraph.has(name))) continue;
      const key = v !== null && typeof v === "object" && isRef(v) ? v.ref : JSON.stringify(v);
      if (!nodeKeys.has(key)) continue;
      const list = roles.current.get(key) ?? [];
      if (!list.includes(name)) list.push(name);
      roles.current.set(key, list);
    }
  }
  return roles;
}

function fmtShort(v: Value): string {
  if (v === null) return "∅";
  if (typeof v === "number") return Number.isInteger(v) ? String(v) : v.toFixed(2);
  if (typeof v === "boolean") return v ? "T" : "F";
  if (typeof v === "string") return v.length > 6 ? v.slice(0, 6) + "…" : v;
  if ("sp" in v) return v.sp === "inf" ? "∞" : v.sp === "-inf" ? "-∞" : v.sp;
  return "…";
}
