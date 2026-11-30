/**
 * Java visualizer, end to end on the host JDK 17 (skipped when none is installed): instrument → compile → run →
 * parse. Each program exercises constructs students actually write, so a change that breaks compilation of the
 * instrumented code (or the runtime) fails here rather than on the judge.
 */
import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { javaBin } from "@/lib/judge/local";
import { assembleJavaTrace, parseJavaTraceOutput, userCompileError } from "./assemble";
import { instrumentJava, JavaInstrumentError } from "./instrument";
import { replay } from "@/lib/trace/replay";
import type { Trace } from "@/lib/trace/types";

const HAS_JDK = (() => {
  const r = spawnSync(javaBin("javac"), ["-version"], { encoding: "utf8" });
  return r.status === 0 && /javac (1[7-9]|2\d)/.test(`${r.stdout}${r.stderr}`);
})();

function runJava(user: string, driver: string, stdin = ""): Promise<{ trace: Trace; source: string }> {
  return assembleJavaTrace(user, driver).then((prog) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abtrace-"));
    try {
      fs.writeFileSync(path.join(dir, "Main.java"), prog.source);
      const c = spawnSync(javaBin("javac"), ["-encoding", "UTF-8", "--release", "17", "-d", dir, path.join(dir, "Main.java")], { encoding: "utf8" });
      if (c.status !== 0) throw new Error(`compile failed: ${JSON.stringify(userCompileError(c.stderr, prog.userLines))}\n${c.stderr.slice(0, 3000)}`);
      const r = spawnSync(javaBin("java"), ["-Xss64m", "-cp", dir, "Main"], { input: stdin, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 20_000 });
      return { trace: parseJavaTraceOutput(r.stdout), source: prog.source };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

const ARRAY_DRIVER = `import java.io.*;
import java.util.*;
public class Main {
  public static void main(String[] args) throws IOException {
    BufferedReader br = new BufferedReader(new InputStreamReader(System.in));
    int n = Integer.parseInt(br.readLine().trim());
    StringTokenizer st = new StringTokenizer(br.readLine());
    int[] a = new int[n];
    for (int i = 0; i < n; i++) a[i] = Integer.parseInt(st.nextToken());
    int k = Integer.parseInt(br.readLine().trim());
    System.out.println(String.valueOf(new Solution().solve(a, k)));
  }
}`;

const LIST_DRIVER = `import java.util.*;
class ListNode { int val; ListNode next; ListNode(int val) { this.val = val; } }
public class Main {
  public static void main(String[] args) {
    ListNode head = null, tail = null;
    for (int v : new int[]{1, 2, 3}) { ListNode n = new ListNode(v); if (head == null) head = tail = n; else { tail.next = n; tail = n; } }
    ListNode r = new Solution().reverseList(head);
    StringBuilder sb = new StringBuilder("[");
    for (ListNode c = r; c != null; c = c.next) { if (sb.length() > 1) sb.append(','); sb.append(c.val); }
    System.out.println(sb.append(']'));
  }
}`;

const TREE_DRIVER = `class TreeNode { int val; TreeNode left, right; TreeNode(int val) { this.val = val; } }
public class Main {
  public static void main(String[] args) {
    TreeNode root = new TreeNode(3); root.left = new TreeNode(9); root.right = new TreeNode(20); root.right.left = new TreeNode(15);
    System.out.println(new Solution().maxDepth(root));
  }
}`;

describe.skipIf(!HAS_JDK)("Java visualizer (local JDK 17)", () => {
  it("arrays + HashMap + loop headers + return value + driver output", async () => {
    const { trace } = await runJava(`import java.util.*;

class Solution {
    public int solve(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            if (seen.containsKey(need)) return i;
            seen.put(nums[i], i);
        }
        return -1;
    }
}`, ARRAY_DRIVER, "4\n2 7 11 15\n9\n");
    expect(trace.lang).toBe("java");
    expect(trace.entry).toEqual({ fn: "solve", args: { nums: { ref: "@1" }, target: 9 } });
    expect(trace.stdout).toBe("1\n");
    expect(trace.exception).toBeNull();
    const last = trace.steps[trace.steps.length - 1];
    expect(last.ev).toBe("return");
    expect(last.ret).toBe(1);
    // the for header (line 6) is visited once per iteration
    expect(trace.steps.filter((s) => s.line === 6).length).toBeGreaterThanOrEqual(2);
    const final = replay(trace, trace.steps.length - 1);
    const seen = Object.values(final.heap).find((o) => o.t === "dict");
    expect(seen).toMatchObject({ t: "dict", entries: [[2, 0]] });
    // no duplicate step for the same-line `if (...) return`
    const lines = trace.steps.map((s) => `${s.ev}:${s.line}`);
    for (let i = 1; i < lines.length; i++) if (lines[i] === lines[i - 1]) expect(lines[i].startsWith("line:")).toBe(false);
  });

  it("recursion with a memo field: call stack, `this`, return values", async () => {
    const { trace } = await runJava(`class Solution {
    private final java.util.Map<Integer, Long> memo = new java.util.HashMap<>();
    public long solve(int[] a, int k) {
        return fib(k);
    }
    long fib(int n) {
        if (n < 2) return n;
        if (memo.containsKey(n)) return memo.get(n);
        long r = fib(n - 1) + fib(n - 2);
        memo.put(n, r);
        return r;
    }
}`, ARRAY_DRIVER, "1\n0\n6\n");
    expect(trace.stdout).toBe("8\n");
    const depth = Math.max(...trace.steps.filter((s) => s.stack).map((s) => s.stack!.length));
    expect(depth).toBeGreaterThanOrEqual(5);
    const call = trace.steps.find((s) => s.ev === "call" && s.stack?.at(-1)?.fn === "fib");
    expect(call?.params).toEqual(["this", "n"]);
    const final = replay(trace, trace.steps.length - 1);
    const self = Object.values(final.heap).find((o) => o.t === "node" && o.cls === "Solution");
    expect(self).toBeTruthy();
    expect(trace.steps.some((s) => s.ev === "return" && s.ret === 8)).toBe(true);
  });

  it("linked list reversal: ListNode objects and their next pointers", async () => {
    const { trace } = await runJava(`/**
 * Definition for singly-linked list.
 * public class ListNode { int val; ListNode next; }
 */
class Solution {
    public ListNode reverseList(ListNode head) {
        ListNode prev = null;
        ListNode cur = head;
        while (cur != null) {
            ListNode nxt = cur.next;
            cur.next = prev;
            prev = cur;
            cur = nxt;
        }
        return prev;
    }
}`, LIST_DRIVER);
    expect(trace.stdout).toBe("[3,2,1]\n");
    const nodes = Object.values(replay(trace, trace.steps.length - 1).heap).filter((o) => o.t === "node" && o.cls === "ListNode");
    expect(nodes).toHaveLength(3);
    expect(nodes[0]).toMatchObject({ fields: { val: expect.any(Number) } });
  });

  it("tree recursion with TreeNode", async () => {
    const { trace } = await runJava(`class Solution {
    public int maxDepth(TreeNode root) {
        if (root == null) return 0;
        int l = maxDepth(root.left), r = maxDepth(root.right);
        return 1 + Math.max(l, r);
    }
}`, TREE_DRIVER);
    expect(trace.stdout).toBe("3\n");
    expect(trace.steps.filter((s) => s.ev === "call").length).toBe(9);
  });

  it("collections: PriorityQueue (heap order), Deque, Stack, TreeMap, Set, 2D arrays, StringBuilder, lambdas", async () => {
    const { trace } = await runJava(`import java.util.*;
class Solution {
    public String solve(int[] nums, int k) {
        PriorityQueue<Integer> pq = new PriorityQueue<>((a, b) -> b - a);
        for (int x : nums) pq.offer(x);
        Deque<Integer> dq = new ArrayDeque<>();
        dq.offerLast(1); dq.offerFirst(0);
        Stack<Character> st = new Stack<>();
        st.push('a');
        TreeMap<String, Integer> tm = new TreeMap<>();
        tm.put("b", 2); tm.put("a", 1);
        Set<Integer> set = new HashSet<>(List.of(5));
        int[][] grid = new int[2][3];
        grid[1][2] = 7;
        Arrays.sort(nums);
        StringBuilder sb = new StringBuilder();
        for (char c : "hi".toCharArray()) sb.append((char) (c + 1));
        Comparator<int[]> byFirst = new Comparator<int[]>() {
            public int compare(int[] p, int[] q) { return p[0] - q[0]; }
        };
        long big = Long.MAX_VALUE;
        return sb.toString() + pq.peek() + byFirst.compare(new int[]{1}, new int[]{2}) + big;
    }
}`, ARRAY_DRIVER, "3\n3 1 2\n0\n");
    expect(trace.stdout).toBe(`ij3-1${"9223372036854775807"}\n`);
    const heap = replay(trace, trace.steps.length - 1).heap;
    const objs = Object.values(heap);
    expect(objs.find((o) => o.t === "list" && o.cls === "PriorityQueue")).toMatchObject({ items: [3, 1, 2] });
    expect(objs.find((o) => o.t === "list" && o.cls === "deque")).toMatchObject({ items: [0, 1] });
    expect(objs.find((o) => o.t === "list" && o.cls === "Stack")).toMatchObject({ items: ["a"] });
    expect(objs.find((o) => o.t === "dict" && o.n === 2)).toMatchObject({ entries: [["a", 1], ["b", 2]] });
    expect(objs.find((o) => o.t === "set")).toMatchObject({ items: [5] });
    expect(objs.find((o) => o.t === "other" && o.cls === "StringBuilder")).toMatchObject({ repr: "ij" });
    const locals = Object.values(replay(trace, trace.steps.length - 1).locals).at(-1)!;
    expect(locals.big).toEqual({ sp: "bigint", v: "9223372036854775807" });
  });

  it("control flow: switch, labels, do-while, try/catch, ternary, uninitialised locals, static helpers, constructors", async () => {
    const { trace } = await runJava(`class Pair {
    int a, b;
    Pair(int a) { this(a, 0); }
    Pair(int a, int b) { this.a = a; this.b = b; }
}
class Solution {
    static int twice(int x) { return x * 2; }
    public int solve(int[] nums, int k) {
        int total;
        total = 0;
        outer:
        for (int i = 0; i < nums.length; i++) {
            for (int j = 0; j < 3; j++) {
                if (j == 2) continue outer;
                if (nums[i] < 0) break outer;
            }
        }
        int t = 0;
        do t++; while (t < 3);
        switch (k) {
            case 1: int z = 5; total += z; break;
            default: total += twice(k);
        }
        try { int[] x = new int[1]; x[2] = 1; } catch (ArrayIndexOutOfBoundsException e) { total++; }
        Pair p = new Pair(4);
        return k > 0 ? total + p.a : -1;
    }
}`, ARRAY_DRIVER, "2\n1 2\n3\n");
    expect(trace.stdout).toBe(`${3 * 2 + 1 + 4}\n`);
    expect(trace.exception).toBeNull();
    expect(trace.steps.some((s) => s.ev === "call" && s.stack?.at(-1)?.fn === "Pair")).toBe(true);
  });

  it("an uncaught exception is recorded on the step that threw", async () => {
    const { trace } = await runJava(`class Solution {
    public int solve(int[] nums, int k) {
        int s = 0;
        for (int i = 0; i <= nums.length; i++) s += nums[i];
        return s;
    }
}`, ARRAY_DRIVER, "2\n1 2\n0\n");
    expect(trace.exception).toMatchObject({ type: "ArrayIndexOutOfBoundsException" });
    expect(trace.steps[trace.exception!.step].ev).toBe("exception");
    expect(trace.steps[trace.exception!.step].line).toBe(4);
  });

  it("an infinite loop stops at the step limit", async () => {
    const { trace } = await runJava(`class Solution {
    public int solve(int[] nums, int k) {
        int x = 0;
        while (true) { x++; }
    }
}`, ARRAY_DRIVER, "1\n1\n0\n");
    expect(trace.truncated).toBe("steps");
    expect(trace.steps.length).toBe(3000);
  });
});

describe("Java instrumentation (no JDK needed)", () => {
  it("keeps every line number and leaves lambdas alone", async () => {
    const src = `class Solution {\n  int f(java.util.List<Integer> xs) {\n    int s = 0;\n    xs.forEach(x -> { int y = x; });\n    return s;\n  }\n}`;
    const out = (await instrumentJava(src)).code;
    expect(out.split("\n")).toHaveLength(src.split("\n").length);
    expect(out).toContain("return AbTrace.ret(s);");
    expect(out.split("\n")[3]).toContain("xs.forEach(x -> { int y = x; });");
  });

  it("reports syntax errors with a line", async () => {
    await expect(instrumentJava("class Solution {\n  int f() {\n    return 1\n  }\n}")).rejects.toBeInstanceOf(JavaInstrumentError);
  });

  it("maps compiler errors back to the student's lines", () => {
    expect(userCompileError("Main.java:5: error: cannot find symbol\n  sym", 10)).toEqual({ line: 4, message: "Line 4: cannot find symbol" });
    expect(userCompileError("Main.java:400: error: something in the runtime", 10).line).toBeNull();
  });
});
