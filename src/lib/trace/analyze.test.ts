import { describe, expect, it } from "vitest";
import { instrument } from "@/lib/trace/js/instrument";
import { runInstrumented } from "@/lib/trace/js/runtime";
import { replay } from "@/lib/trace/replay";
import { analyze, nextStop, isActiveAt, type TraceEvent } from "@/lib/trace/analyze";
import { captions, accessNames } from "@/lib/trace/captions";
import { parseCondition } from "@/lib/trace/condition";
import { questionFor } from "@/lib/trace/predict";
import { defaultListView, gridCursor, pointersInto, rangeFor } from "@/lib/trace/roles";
import { forceLayout, heapTreeLayout, tidyLayout, arrowPath } from "@/lib/trace/layout";
import type { HeapObj, Trace, TraceState } from "@/lib/trace/types";

const CALL_DRIVER = (call: string) => `const r = ${call};\nconsole.log(JSON.stringify(r));\n`;

function trace(user: string, driver: string, stdin = ""): Trace {
  return runInstrumented(instrument(user).code, driver, { stdin });
}

const LIST_DRIVER = `
class ListNode { constructor(val, next = null) { this.val = val; this.next = next; } }
const head = new ListNode(1, new ListNode(2, new ListNode(3)));
let r = reverseList(head);
const out = []; while (r) { out.push(r.val); r = r.next; }
console.log("[" + out.join(",") + "]");
`;
const REVERSE = `var reverseList = function(head) {
  let prev = null, curr = head;
  const first = head;
  while (curr !== null) {
    const nxt = curr.next;
    curr.next = prev;
    prev = curr;
    curr = nxt;
  }
  return prev;
};`;

function all(events: TraceEvent[][]): TraceEvent[] { return events.flat(); }

describe("analyze — events", () => {
  it("detects swaps in a sort and marks the list as swapped", () => {
    const user = `var sort = function(a) {
  for (let i = 0; i < a.length; i++)
    for (let j = 0; j + 1 < a.length - i; j++)
      if (a[j] > a[j + 1]) { const t = a[j]; a[j] = a[j + 1]; a[j + 1] = t; }
  return a;
};
var sort2 = function(a) { for (let i = 0; i + 1 < a.length; i++) if (a[i] > a[i + 1]) [a[i], a[i + 1]] = [a[i + 1], a[i]]; return a; };`;
    const t = trace(user, CALL_DRIVER("sort2([3, 1, 2])"));
    expect(t.stdout).toBe("[1,2,3]\n");
    const a = analyze(t);
    const swaps = all(a.events).filter((e) => e.k === "swap");
    expect(swaps.length).toBe(2);
    expect(a.swapped.size).toBe(1);
    // the three-line swap in `sort` is two set-items, never a false "swap"
    const t2 = trace(user, CALL_DRIVER("sort([2, 1])"));
    const a2 = analyze(t2);
    expect(all(a2.events).filter((e) => e.k === "set-item").length).toBe(2);
  });

  it("detects push / pop at both ends", () => {
    const user = `var f = function() {
  const stack = [];
  stack.push(1); stack.push(2);
  const top = stack.pop();
  const q = [1, 2, 3];
  const front = q.shift();
  q.unshift(9);
  return [top, front, stack.length, q.length];
};`;
    const t = trace(user, CALL_DRIVER("f()"));
    const ev = all(analyze(t).events);
    expect(ev.filter((e) => e.k === "push" && e.at === "end").map((e) => (e as { value: unknown }).value)).toEqual([1, 2]);
    expect(ev.some((e) => e.k === "pop" && e.at === "end" && e.value === 2)).toBe(true);
    expect(ev.some((e) => e.k === "pop" && e.at === "front" && e.value === 1)).toBe(true);
    expect(ev.some((e) => e.k === "push" && e.at === "front" && e.value === 9)).toBe(true);
  });

  it("turns list reversal into pointer moves and rewired links with stable slots", () => {
    const t = trace(REVERSE, LIST_DRIVER);
    expect(t.stdout).toBe("[3,2,1]\n");
    const a = analyze(t);
    const ev = all(a.events);
    const moves = ev.filter((e): e is Extract<TraceEvent, { k: "pointer" }> => e.k === "pointer");
    expect(moves.some((m) => m.name === "curr" && m.to !== null)).toBe(true);
    expect(moves.some((m) => m.name === "nxt")).toBe(true);
    // in a reversal `curr = nxt` is not "following .next" (curr.next was already rewired)
    expect(moves.some((m) => m.name === "curr" && m.via === "next")).toBe(false);
    const rewires = ev.filter((e) => e.k === "field" && e.field === "next");
    expect(rewires.length).toBe(3);
    // three nodes, one row, consecutive columns in the original order
    expect(a.slots.size).toBe(3);
    const slots = [...a.slots.values()];
    expect(new Set(slots.map((s) => s.row)).size).toBe(1);
    expect(slots.map((s) => s.col).sort()).toEqual([0, 1, 2]);
  });

  it("marks a plain traversal move as following .next", () => {
    const user = `var walk = function(head) { let curr = head, n = 0; while (curr !== null) { n++; curr = curr.next; } return n; };`;
    const driver = LIST_DRIVER.replace("let r = reverseList(head);", "console.log(walk(head)); let r = null;");
    const t = trace(user, driver);
    expect(t.stdout.startsWith("3\n")).toBe(true);
    const moves = all(analyze(t).events).filter((e): e is Extract<TraceEvent, { k: "pointer" }> => e.k === "pointer");
    expect(moves.filter((m) => m.name === "curr" && m.via === "next").length).toBe(3);
  });

  it("builds a recursion call tree with returns, repeats and memo hits", () => {
    const user = `var fib = function(n, memo = {}) {
  if (n in memo) return memo[n];
  if (n < 2) return n;
  memo[n] = fib(n - 1, memo) + fib(n - 2, memo);
  return memo[n];
};
var plain = function(n) { if (n < 2) return n; return plain(n - 1) + plain(n - 2); };`;
    const t = trace(user, CALL_DRIVER("plain(4)"));
    expect(t.stdout).toBe("3\n");
    const a = analyze(t);
    expect(a.recursive).toBe(true);
    expect(a.calls.size).toBe(9);
    const root = a.calls.get(a.callOrder[0])!;
    expect(root.fn).toBe("plain");
    expect(root.ret).toBe(3);
    expect(root.children.length).toBe(2);
    const fib2 = [...a.calls.values()].filter((c) => c.key === "plain(2)");
    expect(fib2.length).toBe(2);
    expect(fib2[1].repeat).toBe(1);
    expect(fib2[1].recomputed).toBe(true);
    // repeated base cases are not "recomputed" work
    expect([...a.calls.values()].filter((c) => c.key === "plain(1)").every((c) => !c.recomputed)).toBe(true);
    // memo version: repeated calls return without recursing → memo hits (args include a ref → no key)
    const t2 = trace(user, CALL_DRIVER("fib(5)"));
    expect(t2.stdout).toBe("5\n");
    const a2 = analyze(t2);
    expect(a2.calls.size).toBeLessThan(15);
    expect([...a2.calls.values()].every((c) => c.end !== null)).toBe(true);
    // call states over time
    expect(isActiveAt(root, root.start)).toBe("active");
    expect(isActiveAt(root, root.end!)).toBe("returning");
    expect(isActiveAt(root, -1)).toBe("future");
  });

  it("classifies a repeated keyed leaf that had children before as a memo hit", () => {
    const user = `const memo = new Map();
var climb = function(n) {
  if (memo.has(n)) return memo.get(n);
  if (n <= 2) return n;
  const r = climb(n - 1) + climb(n - 2);
  memo.set(n, r);
  return r;
};`;
    const t = trace(user, CALL_DRIVER("climb(5)"));
    expect(t.stdout).toBe("8\n");
    const a = analyze(t);
    expect([...a.calls.values()].some((c) => c.kind === "memo" && c.key === "climb(3)")).toBe(true);
    expect([...a.calls.values()].some((c) => c.kind === "base")).toBe(true);
  });

  it("records DP fill order and zoom stops", () => {
    const user = `var f = function(n) {
  const dp = new Array(n + 1).fill(0);
  dp[0] = 1; dp[1] = 1;
  for (let i = 2; i <= n; i++) dp[i] = dp[i - 1] + dp[i - 2];
  return dp[n];
};`;
    const t = trace(user, CALL_DRIVER("f(5)"));
    const a = analyze(t);
    const dpWrites = [...a.firstWrite.keys()];
    expect(dpWrites.length).toBe(6);
    const order = [...a.firstWrite.entries()].sort((x, y) => x[1] - y[1]).map(([k]) => Number(k.split(":")[1]));
    expect(order).toEqual([0, 1, 2, 3, 4, 5]);
    expect(a.stops.call[0]).toBe(0);
    expect(a.stops.call.length).toBeLessThan(t.steps.length);
    expect(a.stops.change.length).toBeLessThanOrEqual(t.steps.length);
    expect(nextStop(a, "call", t.steps.length, 0, 1)).toBe(a.stops.call[1]);
    expect(nextStop(a, "line", t.steps.length, 0, 1)).toBe(1);
    expect(nextStop(a, "line", t.steps.length, 0, -1)).toBeNull();
  });
});

describe("captions", () => {
  it("narrates Two Sum in plain language", () => {
    const user = `var twoSum = function(nums, target) {
  const seen = new Map();
  for (let i = 0; i < nums.length; i++) {
    if (seen.has(target - nums[i])) return [seen.get(target - nums[i]), i];
    seen.set(nums[i], i);
  }
  return [];
};`;
    const t = trace(user, CALL_DRIVER("twoSum([2, 7, 11, 15], 9)"));
    const a = analyze(t);
    const texts: string[] = [];
    for (let i = 0; i < t.steps.length; i++) {
      const st = replay(t, i);
      const s: TraceState = { stack: st.stack.map((f) => ({ ...f })), locals: { ...st.locals }, heap: { ...st.heap }, stdout: st.stdout };
      for (const c of captions(a.events[i], { state: s, prev: null, lang: "javascript" })) texts.push(c.text);
    }
    expect(texts.some((x) => x.startsWith("Calling twoSum("))).toBe(true);
    expect(texts).toContain("Is 7 in seen? no");
    expect(texts).toContain("Is 2 in seen? yes");
    expect(texts.some((x) => x === "seen[2] = 0 (new key)")).toBe(true);
    expect(texts.some((x) => /^i = 1 \(was 0\)/.test(x))).toBe(true);
    expect(texts.some((x) => x.startsWith("twoSum() returns [0, 1]"))).toBe(true);
  });

  it("names nested containers by access path", () => {
    const user = `var f = function() { const grid = [[1, 2], [3, 4]]; grid[1][0] = 9; return grid[1][0]; };`;
    const t = trace(user, CALL_DRIVER("f()"));
    const a = analyze(t);
    const i = a.events.findIndex((ev) => ev.some((e) => e.k === "set-item"));
    const st = replay(t, i);
    const s: TraceState = { stack: [...st.stack], locals: { ...st.locals }, heap: { ...st.heap }, stdout: st.stdout };
    const names = accessNames(s);
    expect([...names.values()]).toContain("grid[1]");
    expect(captions(a.events[i], { state: s, prev: null, lang: "javascript" }).map((c) => c.text)).toContain("grid[1][0] = 9 (was 3)");
  });

  it("describes pointer moves and link rewiring", () => {
    const t = trace(REVERSE, LIST_DRIVER);
    const a = analyze(t);
    const texts: string[] = [];
    for (let i = 0; i < t.steps.length; i++) {
      const st = replay(t, i);
      const s: TraceState = { stack: [...st.stack], locals: { ...st.locals }, heap: { ...st.heap }, stdout: st.stdout };
      texts.push(...captions(a.events[i], { state: s, prev: null, lang: "javascript" }).map((c) => c.text));
    }
    expect(texts.some((x) => /^curr moves to ListNode\(2\)$/.test(x))).toBe(true);
    expect(texts.some((x) => /\.next now points to null/.test(x))).toBe(true);
  });
});

describe("condition", () => {
  const state: TraceState = {
    stack: [{ id: 1, fn: "f", line: 3 }],
    locals: { "1": { i: 3, j: 0, name: "ab", nums: { ref: "@1" }, node: { ref: "@2" }, empty: null, d: { ref: "@3" } } },
    heap: {
      "@1": { t: "list", items: [5, 6, 7, 8], n: 4 },
      "@2": { t: "node", cls: "ListNode", fields: { val: 5, next: null } },
      "@3": { t: "dict", entries: [["a", 2], [3, 9]], n: 2 },
    },
    stdout: "",
  };
  const ok = (src: string) => { const c = parseCondition(src); if (!c.ok) throw new Error(c.error); return c.test(state); };
  it("evaluates comparisons, logic, paths, len and null checks", () => {
    expect(ok("i == 3")).toBe(true);
    expect(ok("i === 3 && j < 1")).toBe(true);
    expect(ok("i > 3 or j == 0")).toBe(true);
    expect(ok("not i == 3")).toBe(false);
    expect(ok("len(nums) >= 4")).toBe(true);
    expect(ok("nums.length == 4")).toBe(true);
    expect(ok("nums[i] == 8")).toBe(true);
    expect(ok("nums[-1] == 8")).toBe(true);
    expect(ok("node.val == 5 and node.next is None")).toBe(true);
    expect(ok("empty is None")).toBe(true);
    expect(ok("empty === null")).toBe(true);
    expect(ok("d['a'] == 2")).toBe(true);
    expect(ok("d[i] == 9")).toBe(true);
    expect(ok("name == \"ab\"")).toBe(true);
    expect(ok("missing == 1")).toBe(false);
    expect(ok("i == -3")).toBe(false);
  });
  it("reports syntax errors instead of throwing", () => {
    expect(parseCondition("i ==").ok).toBe(false);
    expect(parseCondition("").ok).toBe(false);
    expect(parseCondition("i = = 3").ok).toBe(false);
    expect(parseCondition("x in s").ok).toBe(false);
  });
});

describe("predict", () => {
  it("asks for return values with the right answer among the options", () => {
    const user = `var plain = function(n) { if (n < 2) return n; return plain(n - 1) + plain(n - 2); };`;
    const t = trace(user, CALL_DRIVER("plain(4)"));
    const a = analyze(t);
    const rootRet = t.steps.length - 1;
    const prev = replay(t, rootRet - 1); const p: TraceState = { stack: [...prev.stack], locals: { ...prev.locals }, heap: { ...prev.heap }, stdout: prev.stdout };
    const next = replay(t, rootRet); const n: TraceState = { stack: [...next.stack], locals: { ...next.locals }, heap: { ...next.heap }, stdout: next.stdout };
    const q = questionFor(a, rootRet, t.steps[rootRet - 1].line, p, n, "javascript");
    expect(q).not.toBeNull();
    expect(q!.prompt).toBe("What will plain(n=4) return?");
    expect(q!.options[q!.answer]).toBe("3");
    expect(new Set(q!.options).size).toBe(q!.options.length);
    expect(q!.options.length).toBeGreaterThanOrEqual(2);
  });

  it("asks where a pointer moves", () => {
    const t = trace(REVERSE, LIST_DRIVER);
    const a = analyze(t);
    const at = a.events.findIndex((ev, i) => i > 0 && ev.some((e) => e.k === "pointer" && e.name === "curr" && e.to !== null) && !ev.some((e) => e.k === "return" || e.k === "set-item" || e.k === "dict-set"));
    expect(at).toBeGreaterThan(0);
    const prev = replay(t, at - 1); const p: TraceState = { stack: [...prev.stack], locals: { ...prev.locals }, heap: { ...prev.heap }, stdout: prev.stdout };
    const next = replay(t, at); const n: TraceState = { stack: [...next.stack], locals: { ...next.locals }, heap: { ...next.heap }, stdout: next.stdout };
    const q = questionFor(a, at, t.steps[at - 1].line, p, n, "javascript");
    expect(q?.prompt).toMatch(/^After this step, where will (curr|prev|nxt) point\?$/);
  });
});

describe("roles", () => {
  const list = (items: number[], cls?: string): Extract<HeapObj, { t: "list" }> => ({ t: "list", items, n: items.length, ...(cls ? { cls } : {}) });
  it("picks list views from names, deques and swaps", () => {
    expect(defaultListView(list([1, 2]), ["stack"], false)).toBe("stack");
    expect(defaultListView(list([1, 2]), ["q"], false)).toBe("queue");
    expect(defaultListView(list([1, 2], "deque"), ["frontier2"], false)).toBe("queue");
    expect(defaultListView(list([1, 2]), ["heap"], false)).toBe("heap");
    // Java collections: the runtime sends their class
    expect(defaultListView(list([5, 1, 3], "PriorityQueue"), ["best"], false)).toBe("heap");
    expect(defaultListView(list([1, 2], "Stack"), ["seen"], false)).toBe("stack");
    expect(defaultListView(list([3, 1, 2]), ["nums"], true)).toBe("bars");
    expect(defaultListView(list([3, 1, 2]), ["nums"], false)).toBe("cells");
  });
  it("finds windows, binary-search ranges and grid cursors", () => {
    const st = (locals: Record<string, number>): TraceState => ({ stack: [{ id: 1, fn: "f", line: 1 }], locals: { "1": locals }, heap: {}, stdout: "" });
    const p1 = pointersInto(st({ lo: 0, hi: 6, mid: 3 }), 7, new Set(["mid"]));
    expect(rangeFor(p1, 7)).toEqual({ from: 0, to: 6, kind: "search", names: ["lo", "hi"] });
    const p2 = pointersInto(st({ left: 1, right: 3 }), 6, new Set());
    expect(rangeFor(p2, 6)?.kind).toBe("window");
    expect(pointersInto(st({ total: 3 }), 6, new Set()).length).toBe(0);
    expect(gridCursor(st({ r: 1, c: 2 }), 3, 3)).toEqual({ r: 1, c: 2, names: ["r", "c"] });
    expect(gridCursor(st({ r: 5, c: 2 }), 3, 3)).toBeNull();
  });
});

describe("layout", () => {
  it("lays out a binary tree with distinct left/right slots", () => {
    const kids: Record<string, (string | null)[]> = { a: ["b", "c"], b: [null, "d"], c: [], d: [] };
    const l = tidyLayout(["a"], (id) => kids[id] ?? []);
    const by = new Map(l.nodes.map((n) => [n.id, n]));
    expect(by.get("b")!.x).toBeLessThan(by.get("a")!.x);
    expect(by.get("c")!.x).toBeGreaterThan(by.get("a")!.x);
    expect(by.get("d")!.x).toBeGreaterThan(by.get("b")!.x);
    expect(by.get("d")!.depth).toBe(2);
  });
  it("force layout is deterministic and keeps nodes apart", () => {
    const ids = ["0", "1", "2", "3", "4"];
    const edges: [string, string][] = [["0", "1"], ["1", "2"], ["2", "3"], ["3", "4"], ["4", "0"]];
    const a = forceLayout(ids, edges), b = forceLayout(ids, edges);
    expect([...a.values()]).toEqual([...b.values()]);
    const pts = [...a.values()];
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) expect(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y)).toBeGreaterThan(20);
  });
  it("places a heap array as a tree and builds tweenable arrows", () => {
    const h = heapTreeLayout(6);
    expect(h.nodes.find((n) => n.index === 5)!.parent).toBe(2);
    expect(arrowPath({ x: 0, y: 0 }, { x: 10, y: 0 })).toMatch(/^M 0\.0 0\.0 C .+, .+, 10\.0 0\.0$/);
  });
});
