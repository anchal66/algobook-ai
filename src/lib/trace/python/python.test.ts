/**
 * Runs the Python tracer under the host `python3` (the same source the worker ships to Pyodide).
 * Skipped when python3 is not installed.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { PYTHON_TRACER } from "@/lib/trace/python/tracer";
import { PYTHON_PRELUDE } from "@/lib/judge/assemble";
import { replay } from "@/lib/trace/replay";
import type { HeapObj, Trace } from "@/lib/trace/types";

const hasPython = spawnSync("python3", ["--version"]).status === 0;

const TWO_SUM_DRIVER = `
data = sys.stdin.read().split("\\n")
n = int(data[0])
nums = list(map(int, data[1].split())) if n else []
target = int(data[2])
res = Solution().twoSum(nums, target)
print("[" + ",".join(map(str, res)) + "]")
`;

function runPy(user: string, driver = TWO_SUM_DRIVER, stdin = "4\n2 7 11 15\n9\n", limits: Partial<{ maxSteps: number; maxHeap: number; wallMs: number }> = {}): Trace {
  const harness = `${PYTHON_TRACER}\nimport json as _j\n_args = _j.loads(sys.stdin.read())\nprint(run_trace(_args["prelude"], _args["user"], _args["driver"], _args["stdin"], _args["maxSteps"], _args["maxHeap"], _args["wallMs"]))`;
  const input = JSON.stringify({ prelude: PYTHON_PRELUDE, user, driver, stdin, maxSteps: limits.maxSteps ?? 3000, maxHeap: limits.maxHeap ?? 500, wallMs: limits.wallMs ?? 5000 });
  const r = spawnSync("python3", ["-c", harness], { input, encoding: "utf8", timeout: 20_000 });
  if (r.status !== 0) throw new Error(`python3 failed: ${r.stderr}`);
  return JSON.parse(r.stdout) as Trace;
}

describe.skipIf(!hasPython)("Python tracer", () => {
  it("traces Two Sum: entry, lines, locals, dict growth, output", () => {
    const user = `class Solution:
    def twoSum(self, nums: List[int], target: int) -> List[int]:
        seen = {}
        for i, x in enumerate(nums):
            need = target - x
            if need in seen:
                return [seen[need], i]
            seen[x] = i
        return []
`;
    const t = runPy(user);
    expect(t.exception).toBeNull();
    expect(t.truncated).toBe(false);
    expect(t.stdout).toBe("[0,1]\n");
    expect(t.entry?.fn).toBe("twoSum");
    expect(t.entry?.args.target).toBe(9);
    expect(t.steps[0].ev).toBe("call");
    expect(t.steps[1].line).toBe(3);
    const last = t.steps[t.steps.length - 1];
    expect(last.ev).toBe("return");
    const st = replay(t, t.steps.length - 1);
    const locals = st.locals[String(st.stack[0].id)];
    expect(locals.i).toBe(1);
    expect(locals.need).toBe(2);
    const seen = st.heap[(locals.seen as { ref: string }).ref] as Extract<HeapObj, { t: "dict" }>;
    expect(seen.entries).toEqual([[2, 0]]);
    expect(Object.keys(locals)).not.toContain("self");
  });

  it("follows recursion with a growing stack and return values", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        def fib(n):
            if n < 2:
                return n
            return fib(n - 1) + fib(n - 2)
        return [fib(4), 0]
`;
    const t = runPy(user);
    expect(t.stdout).toBe("[3,0]\n");
    const depth = Math.max(...t.steps.map((_, i) => replay(t, i).stack.length));
    expect(depth).toBe(5);
    expect(t.steps.filter((s) => s.ev === "return").map((s) => s.ret)).toContain(3);
  });

  it("describes ListNode instances as nodes and follows next pointers", () => {
    const driver = `
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next
head = ListNode(1, ListNode(2, ListNode(3)))
r = Solution().reverseList(head)
out = []
while r:
    out.append(r.val); r = r.next
print("[" + ",".join(map(str, out)) + "]")
`;
    const user = `class Solution:
    def reverseList(self, head):
        prev, curr = None, head
        while curr:
            nxt = curr.next
            curr.next = prev
            prev = curr
            curr = nxt
        return prev
`;
    const t = runPy(user, driver, "");
    expect(t.stdout).toBe("[3,2,1]\n");
    const end = replay(t, t.steps.length - 1);
    const prev = end.locals[String(end.stack[0].id)].prev as { ref: string };
    const node = end.heap[prev.ref] as Extract<HeapObj, { t: "node" }>;
    expect(node.cls).toBe("ListNode");
    expect(node.fields.val).toBe(3);
    const next = end.heap[(node.fields.next as { ref: string }).ref] as Extract<HeapObj, { t: "node" }>;
    expect(next.fields.val).toBe(2);
  });

  it("records exceptions with type and line", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        x = nums[10]
        return [x]
`;
    const t = runPy(user);
    expect(t.exception?.type).toBe("IndexError");
    const exc = t.steps.find((s) => s.ev === "exception");
    expect(exc?.line).toBe(3);
  });

  it("stops at the step cap even inside try/except", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        i = 0
        while True:
            try:
                i += 1
            except Exception:
                pass
        return [i]
`;
    const t = runPy(user, TWO_SUM_DRIVER, "4\n2 7 11 15\n9\n", { maxSteps: 120 });
    expect(t.truncated).toBe("steps");
    expect(t.steps.length).toBeLessThanOrEqual(120);
  });

  it("reports a syntax error in the user's code", () => {
    const t = runPy("class Solution:\n    def twoSum(self, nums, target)\n        return []\n");
    expect(t.exception?.type).toBe("SyntaxError");
    expect(t.steps.length).toBe(0);
  });

  it("keeps sets, tuples, deques and special floats", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        s = set(nums)
        t = (1, 2)
        d = deque([1, 2])
        inf = float("inf")
        big = 2 ** 70
        return [len(s), 0]
`;
    const t = runPy(user);
    expect(t.stdout).toBe("[4,0]\n");
    const end = replay(t, t.steps.length - 1);
    const l = end.locals[String(end.stack[0].id)];
    expect(end.heap[(l.s as { ref: string }).ref].t).toBe("set");
    expect(end.heap[(l.t as { ref: string }).ref].t).toBe("tuple");
    expect(end.heap[(l.d as { ref: string }).ref].t).toBe("list");
    expect(l.inf).toEqual({ sp: "inf" });
    expect(l.big).toEqual({ sp: "bigint", v: BigInt(2) ** BigInt(70) + "" });
  });

  // ── Visualizer v2: reads and comparisons ─────────────────────────────────
  it("records DP reads: dp[i] is written from dp[i-1] and dp[i-2]", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        n = 5
        dp = [0] * (n + 1)
        dp[0], dp[1] = 1, 1
        for i in range(2, n + 1):
            dp[i] = dp[i - 1] + dp[i - 2]
        return [dp[n], 0]
`;
    const t = runPy(user);
    expect(t.stdout).toBe("[8,0]\n");
    const dpRef = (() => { for (let i = t.steps.length - 1; i >= 0; i--) { const st = replay(t, i); const v = st.locals[String(st.stack[0]?.id)]?.dp; if (v && typeof v === "object" && "ref" in v) return v.ref; } return null; })();
    expect(dpRef).not.toBeNull();
    // the step after "dp[i] = dp[i-1] + dp[i-2]" for i = 4 reads indices 3 and 2
    const withReads = t.steps.filter((s) => s.reads?.some((r) => r.id === dpRef && r.k === 3) && s.reads?.some((r) => r.id === dpRef && r.k === 2));
    expect(withReads.length).toBeGreaterThan(0);
    // and range(2, n + 1) loop: no compare noise from untouched code, but the trace is still exact
    expect(t.exception).toBeNull();
  });

  it("records comparisons including membership tests", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        seen = {}
        for i, x in enumerate(nums):
            if target - x in seen:
                return [seen[target - x], i]
            seen[x] = i
        return []
`;
    const t = runPy(user);
    expect(t.stdout).toBe("[0,1]\n");
    const cmps = t.steps.flatMap((s) => s.cmp ?? []);
    expect(cmps.some((c) => c.op === "in" && c.l === 7 && c.res === false)).toBe(true);
    expect(cmps.some((c) => c.op === "in" && c.l === 2 && c.res === true)).toBe(true);
    const inCmp = cmps.find((c) => c.op === "in")!;
    expect(typeof inCmp.r === "object" && inCmp.r !== null && "ref" in inCmp.r).toBe(true);
  });

  it("records node field reads and keeps class bodies working (no name mangling)", () => {
    const driver = `
class ListNode:
    def __init__(self, val=0, next=None):
        self.val = val
        self.next = next
head = ListNode(1, ListNode(2))
print(Solution().count(head))
`;
    const user = `class Solution:
    def __init__(self):
        self.memo = {}
    def count(self, head):
        first = head
        n = 0
        while head is not None:
            n += 1
            self.memo[n] = head.val
            head = head.next
        return n + self.memo.get(1, 0)
`;
    const t = runPy(user, driver, "");
    expect(t.exception).toBeNull();
    expect(t.stdout).toBe("3\n");
    const reads = t.steps.flatMap((s) => s.reads ?? []);
    expect(reads.some((r) => r.k === "next")).toBe(true);
    expect(reads.some((r) => r.k === "val")).toBe(true);
    const cmps = t.steps.flatMap((s) => s.cmp ?? []);
    expect(cmps.some((c) => c.op === "is not" && c.r === null)).toBe(true);
  });

  it("tags deques and keeps 2-D / augmented assignment targets intact", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        q = deque([1])
        q.append(2)
        q.popleft()
        grid = [[0] * 3 for _ in range(2)]
        grid[1][2] = 5
        grid[1][2] += 1
        c = {}
        c["a"] = c.get("a", 0) + 1
        return [grid[1][2], c["a"]]
`;
    const t = runPy(user);
    expect(t.exception).toBeNull();
    expect(t.stdout).toBe("[6,1]\n");
    const end = replay(t, t.steps.length - 1);
    const l = end.locals[String(end.stack[0].id)];
    const q = end.heap[(l.q as { ref: string }).ref] as Extract<HeapObj, { t: "list" }>;
    expect(q.cls).toBe("deque");
    expect(q.items).toEqual([2]);
  });

  it("describes comparison operands in O(1) without user __repr__, and survives huge ints", () => {
    const user = `class Solution:
    def twoSum(self, nums, target):
        class Loud:
            def __repr__(self):
                raise RuntimeError("repr must not be called")
        big = [0] * 100000
        ok = Loud() is not None and big != [1]
        huge = 10 ** 5000
        return [1 if ok and huge > 0 else 0, 0]
`;
    const t = runPy(user);
    expect(t.exception).toBeNull();
    expect(t.stdout).toBe("[1,0]\n");
    const reprs = t.steps.flatMap((s) => s.cmp ?? []).flatMap((c) => [c.l, c.r]).filter((v): v is { sp: "repr"; v: string } => typeof v === "object" && v !== null && "sp" in v && v.sp === "repr").map((v) => v.v);
    expect(reprs.some((r) => r === "Loud object")).toBe(true);
    expect(reprs.some((r) => r === "list(len=1)")).toBe(true);
    const end = replay(t, t.steps.length - 1);
    const l = end.locals[String(end.stack[0].id)];
    expect(l.huge).toEqual({ sp: "bigint", v: expect.stringMatching(/^<\d+-bit integer>$/) });
  });
});

