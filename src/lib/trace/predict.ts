/**
 * Predict mode (Visualizer v2 §3.5): before revealing a step, ask the learner what the line is about to do.
 * Questions and answers come straight from the real trace (no AI): the return value of a call, where a
 * pointer moves, what a cell / key / variable becomes, whether a value is in a map or set.
 */
import { isRef, type TraceLanguage, type TraceState, type Value } from "@/lib/trace/types";
import type { Analysis, TraceEvent } from "@/lib/trace/analyze";
import { accessNames, fmt, nodeLabel } from "@/lib/trace/captions";
import { formatValue } from "@/lib/trace/replay";

export interface Question {
  /** Step whose state answers the question (the cursor moves there on reveal). */
  at: number;
  prompt: string;
  options: string[];
  answer: number;
  /** One line shown after answering. */
  reveal: string;
}

function shuffle<T>(arr: T[], seed: number): T[] {
  const a = [...arr];
  let s = seed * 2654435761 >>> 0;
  for (let i = a.length - 1; i > 0; i--) { s = (s * 1103515245 + 12345) >>> 0; const j = s % (i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

function numericDistractors(correct: number, pool: number[]): number[] {
  const set = new Set<number>([correct]);
  const out: number[] = [];
  const add = (x: number) => { if (Number.isFinite(x) && !set.has(x) && out.length < 3) { set.add(x); out.push(x); } };
  for (const x of pool) add(x);
  add(correct + 1); add(correct - 1); add(correct * 2); add(correct + 2); add(0);
  return out;
}

function topLocals(state: TraceState): Record<string, Value> {
  const top = state.stack[state.stack.length - 1];
  return top ? state.locals[String(top.id)] ?? {} : {};
}

function build(at: number, prompt: string, correct: string, others: string[], reveal: string): Question | null {
  const opts = [...new Set([correct, ...others])].slice(0, 4);
  if (opts.length < 2) return null;
  const shuffled = shuffle(opts, at + 1);
  return { at, prompt, options: shuffled, answer: shuffled.indexOf(correct), reveal };
}

function valueQuestion(at: number, prompt: string, to: Value, from: Value | undefined, prev: TraceState, next: TraceState, lang: TraceLanguage, extraPool: Value[]): Question | null {
  const f = (v: Value) => fmt(v, next, lang);
  if (typeof to === "number") {
    const pool: number[] = [];
    if (typeof from === "number") pool.push(from);
    for (const v of extraPool) if (typeof v === "number") pool.push(v);
    for (const v of Object.values(topLocals(prev))) if (typeof v === "number") pool.push(v);
    const ds = numericDistractors(to, pool);
    return build(at, prompt, f(to), ds.map((d) => f(d)), `It became ${f(to)}.`);
  }
  if (typeof to === "boolean") return build(at, prompt, f(to), [f(!to)], `It became ${f(to)}.`);
  if (typeof to === "string") {
    const pool = [from, ...extraPool, ...Object.values(topLocals(prev))].filter((v): v is string => typeof v === "string" && v !== to);
    return build(at, prompt, f(to), pool.slice(0, 3).map((v) => f(v)), `It became ${f(to)}.`);
  }
  return null;
}

/**
 * A question for revealing step `at` (state `next`) from step `at - 1` (state `prev`), or null. Prompts say
 * "this step" rather than naming a line: a step can include a loop header's update (`j++`) as well.
 */
export function questionFor(a: Analysis, at: number, _line: number, prev: TraceState, next: TraceState, lang: TraceLanguage, readValues: Value[] = []): Question | null {
  const events: TraceEvent[] = a.events[at] ?? [];
  if (!events.length) return null;
  const names = accessNames(next);
  const prevNames = accessNames(prev);

  // 1. a call returns a primitive
  const ret = events.find((e): e is Extract<TraceEvent, { k: "return" }> => e.k === "return");
  if (ret && (typeof ret.value === "number" || typeof ret.value === "boolean" || typeof ret.value === "string")) {
    const c = a.calls.get(ret.frame);
    const args = c ? Object.entries(c.args).map(([k, v]) => `${k}=${fmt(v, next, lang)}`).join(", ") : "";
    const childRets: Value[] = c ? c.children.map((id) => a.calls.get(id)?.ret).filter((v): v is Value => v !== undefined) : [];
    return valueQuestion(at, `What will ${ret.fn}(${args}) return?`, ret.value, undefined, prev, next, lang, childRets);
  }

  // 2. a pointer moves between nodes
  const ptr = events.find((e): e is Extract<TraceEvent, { k: "pointer" }> => e.k === "pointer");
  if (ptr) {
    const label = (id: string | null) => (id ? nodeLabel(id, next.heap) : lang === "python" ? "None" : "null");
    const correct = label(ptr.to);
    const others: string[] = [];
    if (ptr.from) {
      others.push(label(ptr.from));
      const o = prev.heap[ptr.from];
      if (o?.t === "node") for (const v of Object.values(o.fields)) if (v === null || isRef(v)) others.push(label(v === null ? null : v.ref));
    }
    others.push(label(null));
    const uniq = [...new Set(others.filter((x) => x !== correct))];
    // labels must tell the nodes apart
    const labels = [correct, ...uniq];
    if (new Set(labels).size !== labels.length) return null;
    return build(at, `After this step, where will ${ptr.name} point?`, correct, uniq, `${ptr.name} now points to ${correct}.`);
  }

  // 3. a list cell / map entry is written
  const write = events.find((e): e is Extract<TraceEvent, { k: "set-item" | "dict-set" }> => (e.k === "set-item" || e.k === "dict-set") && !isRef(e.to));
  if (write) {
    const cname = names.get(write.id) ?? prevNames.get(write.id) ?? "the list";
    const target = write.k === "set-item" ? `${cname}[${write.index}]` : `${cname}[${fmt(write.key, next, lang)}]`;
    return valueQuestion(at, `After this step, what will ${target} be?`, write.to, write.from, prev, next, lang, readValues);
  }

  // 4. what gets popped
  const pop = events.find((e): e is Extract<TraceEvent, { k: "pop" }> => e.k === "pop" && !isRef(e.value));
  if (pop) {
    const o = prev.heap[pop.id];
    const items = o && (o.t === "list" || o.t === "tuple") ? o.items.filter((v) => !isRef(v)).map((v) => fmt(v, prev, lang)) : [];
    const correct = fmt(pop.value, prev, lang);
    return build(at, `This step removes an item from ${prevNames.get(pop.id) ?? "the list"}. Which one?`, correct, items.filter((x) => x !== correct).slice(0, 3), `It removed ${correct}.`);
  }

  // 5. a primitive variable changes
  const asg = events.find((e): e is Extract<TraceEvent, { k: "assign" }> => e.k === "assign" && !isRef(e.to) && e.from !== undefined && e.to !== null);
  if (asg) return valueQuestion(at, `After this step, what will ${asg.name} be?`, asg.to, asg.from, prev, next, lang, readValues);

  // 6. membership checks
  const mem = events.find((e): e is Extract<TraceEvent, { k: "compare" }> => e.k === "compare" && (e.op === "in" || e.op === "not in") && isRef(e.r));
  if (mem) {
    const rName = isRef(mem.r) ? (prevNames.get(mem.r.ref) ?? "the collection") : formatValue(mem.r);
    const inside = mem.op === "in" ? mem.res : !mem.res;
    return build(at, `Next check: is ${fmt(mem.l, prev, lang)} in ${rName}?`, inside ? "Yes" : "No", [inside ? "No" : "Yes"], inside ? "Yes — it is there." : "No — it is not there yet.");
  }
  return null;
}
