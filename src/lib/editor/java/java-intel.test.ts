import { describe, expect, it } from "vitest";
import { javaCompletions, javaSignatureHelp, typeAt, elementName, nameSuggestions } from "./complete";
import { scanJava, visibleVars } from "./scope";
import { tokenize } from "./lexer";
import { parseType, typeToString } from "./types";
import { Inference } from "./infer";

/** `¦` marks the cursor. */
function at(code: string): { src: string; offset: number } {
  const offset = code.indexOf("¦");
  if (offset < 0) throw new Error("no cursor");
  return { src: code.slice(0, offset) + code.slice(offset + 1), offset };
}
const complete = (code: string) => { const { src, offset } = at(code); return javaCompletions(src, offset); };
const labels = (code: string) => complete(code).items.map((i) => i.label);
const item = (code: string, label: string) => complete(code).items.find((i) => i.label === label);
const typeBefore = (code: string) => { const { src, offset } = at(code); return typeAt(src, offset); };
const scopeTypes = (code: string) => {
  const { src, offset } = at(code);
  const m = scanJava(src);
  const inf = new Inference(m);
  return Object.fromEntries(visibleVars(m, offset).map((v) => [v.name, typeToString(inf.varType(v))]));
};

const TWO_SUM = `import java.util.*;

class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> seen = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int need = target - nums[i];
            ¦
        }
        return new int[0];
    }
}`;

describe("lexer", () => {
  it("keeps generic closers separate and skips comments/strings", () => {
    const toks = tokenize(`Map<String, List<Integer>> m; // x.y\n String s = "a.b"; /* c */ char c = '.';`).tokens.map((t) => t.text);
    expect(toks).toContain(">");
    expect(toks.filter((t) => t === ">")).toHaveLength(2);
    expect(toks).not.toContain("x");
    expect(toks).toContain('"a.b"');
  });
  it("reports an unterminated comment / string at the end", () => {
    expect(tokenize("int x; // hi").endContext).toBe("comment");
    expect(tokenize('String s = "abc').endContext).toBe("string");
    expect(tokenize("int x = 1;").endContext).toBe("code");
  });
});

describe("types", () => {
  it("parses generics, arrays, wildcards and varargs", () => {
    expect(typeToString(parseType("Map<String, List<Integer>>"))).toBe("Map<String, List<Integer>>");
    expect(typeToString(parseType("int[][]"))).toBe("int[][]");
    expect(typeToString(parseType("Comparator<? super T>"))).toBe("Comparator<T>");
    expect(parseType("T...").dims).toBe(1);
    expect(typeToString(parseType("java.util.Map.Entry<K, V>"))).toBe("Map.Entry<K, V>");
  });
});

describe("scope extraction", () => {
  it("sees parameters and locals declared above the cursor, not below", () => {
    const vars = scopeTypes(TWO_SUM);
    expect(vars).toMatchObject({ nums: "int[]", target: "int", seen: "Map<Integer, Integer>", i: "int", need: "int" });
  });

  it("does not leak locals out of their block or into other methods", () => {
    const vars = scopeTypes(`class Solution {
      int a(int[] xs) { for (int k = 0; k < 3; k++) { int inner = k; } int after = 1; ¦ }
      int b(String other) { int hidden = 2; return hidden; }
    }`);
    expect(vars.xs).toBe("int[]");
    expect(vars.after).toBe("int");
    expect(vars.k).toBeUndefined();
    expect(vars.inner).toBeUndefined();
    expect(vars.other).toBeUndefined();
    expect(vars.hidden).toBeUndefined();
  });

  it("handles enhanced for, multiple declarators, catch, lambda, var and pattern variables", () => {
    const vars = scopeTypes(`class Solution {
      void f(List<String> words, Map<String, List<Integer>> idx) {
        int lo = 0, hi = words.size() - 1;
        var copy = new ArrayList<String>(words);
        var first = words.get(0);
        for (String w : words) {
          for (var e : idx.entrySet()) {
            try { } catch (IllegalStateException ex) { }
            words.forEach(x -> { ¦ });
          }
        }
      }
    }`);
    expect(vars).toMatchObject({
      lo: "int", hi: "int", copy: "ArrayList<String>", first: "String", w: "String", e: "Map.Entry<String, List<Integer>>", x: "String",
    });
    expect(vars.ex).toBeUndefined(); // catch param is scoped to its block
  });

  it("infers lambda parameter types from Arrays.sort / PriorityQueue / computeIfAbsent", () => {
    expect(scopeTypes(`class Solution { int f(int[][] intervals) { Arrays.sort(intervals, (a, b) -> a¦[0] - b[0]); return 0; } }`))
      .toMatchObject({ a: "int[]", b: "int[]" });
    expect(scopeTypes(`class Solution { void f() { PriorityQueue<int[]> pq = new PriorityQueue<>((p, q) -> p¦[1] - q[1]); } }`))
      .toMatchObject({ p: "int[]", q: "int[]" });
    expect(scopeTypes(`class Solution { void f(Map<String, List<Integer>> g) { g.computeIfAbsent("a", key -> ¦new ArrayList<>()); } }`))
      .toMatchObject({ key: "String" });
    expect(scopeTypes(`class Solution { void f(List<Integer> list) { Collections.sort(list, (u, v) -> ¦v - u); } }`))
      .toMatchObject({ u: "Integer", v: "Integer" });
  });

  it("collects fields and methods of helper classes and the solution", () => {
    const m = scanJava(`class Solution {
      private int[] memo; static final int MOD = 1_000_000_007;
      class Pair { int a, b; Pair(int a, int b) { this.a = a; this.b = b; } }
      record Edge(int to, int w) {}
      private int dfs(TreeNode node, int depth) { return 0; }
    }`);
    const sol = m.classes.find((c) => c.name === "Solution")!;
    expect(sol.fields.map((f) => f.name)).toEqual(["memo", "MOD"]);
    expect(sol.methods.map((x) => x.name)).toEqual(["dfs"]);
    expect(m.classes.find((c) => c.name === "Pair")!.fields.map((f) => f.name)).toEqual(["a", "b"]);
    expect(m.classes.find((c) => c.name === "Edge")!.methods.map((x) => x.name)).toEqual(["to", "w"]);
  });

  it("survives half-typed code (unclosed braces, dangling expressions)", () => {
    const vars = scopeTypes(`class Solution {
      public ListNode reverseList(ListNode head) {
        ListNode prev = null, cur = head;
        while (cur != null) {
          ListNode next = cur.
          ¦`);
    expect(vars).toMatchObject({ head: "ListNode", prev: "ListNode", cur: "ListNode" });
  });
});

describe("receiver types", () => {
  it("resolves chains through generics, arrays and methods", () => {
    const pre = `class Solution { int f(int[] nums, String s, int[][] grid, Map<String, List<Integer>> g, TreeNode root, List<int[]> pairs) {`;
    expect(typeBefore(pre + " nums¦")).toBe("int[]");
    expect(typeBefore(pre + " grid[0]¦")).toBe("int[]");
    expect(typeBefore(pre + " s.charAt(0)¦")).toBe("char");
    expect(typeBefore(pre + " s.substring(1).toCharArray()¦")).toBe("char[]");
    expect(typeBefore(pre + " g.get(s)¦")).toBe("List<Integer>");
    expect(typeBefore(pre + " g.get(s).get(0)¦")).toBe("Integer");
    expect(typeBefore(pre + " g.entrySet().iterator().next()¦")).toBe("Map.Entry<String, List<Integer>>");
    expect(typeBefore(pre + " root.left.right¦")).toBe("TreeNode");
    expect(typeBefore(pre + " pairs.get(0)¦")).toBe("int[]");
    expect(typeBefore(pre + " new StringBuilder(s).reverse()¦")).toBe("StringBuilder");
    expect(typeBefore(pre + " Math¦")).toBe("class Math");
    expect(typeBefore(pre + " Math.max(1, 2)¦")).toBe("int");
    expect(typeBefore(pre + " Math.max(1L, 2L)¦")).toBe("long");
    expect(typeBefore(pre + " Arrays.asList(1, 2)¦")).toBe("List<Integer>");
    expect(typeBefore(pre + " Collections.max(pairs)¦")).toBe("int[]");
    expect(typeBefore(pre + " ((String) null)¦")).toBe("String");
    expect(typeBefore(pre + " this¦")).toBe("Solution");
  });

  it("resolves methods of the solution class and diamond targets", () => {
    expect(typeBefore(`class Solution { List<String> helper() { return null; } void f() { helper()¦ } }`)).toBe("List<String>");
    expect(typeBefore(`class Solution { void f() { Map<Character, Integer> m = new HashMap<>(); m.get('a')¦ } }`)).toBe("Integer");
    expect(typeBefore(`class Solution { void f() { Deque<TreeNode> st = new ArrayDeque<>(); st.peek()¦ } }`)).toBe("TreeNode");
  });

  it("honours a ListNode defined in the file", () => {
    expect(typeBefore(`class ListNode { int val; ListNode next; ListNode prev; }
      class Solution { void f(ListNode h) { h.prev¦ } }`)).toBe("ListNode");
  });
});

describe("member completion", () => {
  it("arrays offer length and postfix loops using the real name", () => {
    const res = complete(`class Solution { int f(int[] nums) { nums.¦ } }`);
    expect(res.context).toBe("member");
    const ls = res.items.map((i) => i.label);
    expect(ls).toContain("length");
    expect(ls).not.toContain("size");
    const fori = res.items.find((i) => i.label === "fori")!;
    expect(fori.insertText).toContain("nums.length");
    expect(fori.removeFrom).toBeDefined();
    expect(res.items.find((i) => i.label === "for")!.insertText).toContain("for (int ${1:num} : nums)");
  });

  it("String, StringBuilder, collections and maps show their methods with signatures", () => {
    const pre = `class Solution { void f(String s, StringBuilder sb, List<Integer> list, Deque<int[]> dq, PriorityQueue<Integer> pq, TreeMap<Integer, String> tm, Set<String> set) {`;
    expect(labels(pre + " s.¦")).toEqual(expect.arrayContaining(["length", "charAt", "substring", "toCharArray", "split", "equals"]));
    expect(labels(pre + " sb.¦")).toEqual(expect.arrayContaining(["append", "reverse", "deleteCharAt", "setCharAt", "toString"]));
    expect(labels(pre + " list.¦")).toEqual(expect.arrayContaining(["add", "get", "size", "remove", "contains", "isEmpty", "subList"]));
    expect(labels(pre + " dq.¦")).toEqual(expect.arrayContaining(["push", "pop", "peek", "offerLast", "pollFirst", "isEmpty"]));
    expect(labels(pre + " pq.¦")).toEqual(expect.arrayContaining(["offer", "poll", "peek", "size"]));
    expect(labels(pre + " tm.¦")).toEqual(expect.arrayContaining(["floorKey", "ceilingKey", "firstKey", "get", "put"]));
    expect(labels(pre + " set.¦")).toEqual(expect.arrayContaining(["add", "contains", "remove"]));
    const get = item(pre + " list.¦", "get")!;
    expect(get.detail).toBe("(int index)");
    expect(get.description).toBe("Integer");
    expect(get.insertText).toBe("get($0)");
    expect(get.triggerParameterHints).toBe(true);
    expect(item(pre + " dq.¦", "peek")!.description).toBe("int[]");
  });

  it("nested generic element types: map.get(k). on Map<String, List<Integer>>", () => {
    const res = complete(`class Solution { void f(Map<String, List<Integer>> g, String k) { g.get(k).¦ } }`);
    const add = res.items.find((i) => i.label === "add" && i.detail === "(Integer e)");
    expect(add).toBeDefined();
  });

  it("ListNode / TreeNode fields", () => {
    expect(labels(`class Solution { ListNode f(ListNode head) { head.¦ } }`)).toEqual(expect.arrayContaining(["val", "next"]));
    expect(labels(`class Solution { int f(TreeNode root) { return root.left.¦ } }`)).toEqual(expect.arrayContaining(["val", "left", "right"]));
    expect(item(`class Solution { ListNode f(ListNode head) { head.¦ } }`, "next")!.description).toBe("ListNode");
  });

  it("statics on class names", () => {
    expect(labels(`class Solution { void f() { Math.¦ } }`)).toEqual(expect.arrayContaining(["max", "min", "abs", "pow", "sqrt"]));
    expect(labels(`class Solution { void f() { Integer.¦ } }`)).toEqual(expect.arrayContaining(["MAX_VALUE", "MIN_VALUE", "parseInt", "valueOf"]));
    expect(labels(`class Solution { void f() { Integer.¦ } }`)).not.toContain("intValue");
    expect(labels(`class Solution { void f() { Character.¦ } }`)).toEqual(expect.arrayContaining(["isDigit", "isLetterOrDigit", "toLowerCase"]));
    expect(labels(`class Solution { void f() { Arrays.¦ } }`)).toEqual(expect.arrayContaining(["sort", "fill", "asList", "toString", "copyOfRange"]));
    expect(labels(`class Solution { void f() { Collections.¦ } }`)).toEqual(expect.arrayContaining(["sort", "reverse", "max"]));
    expect(labels(`class Solution { void f() { Map.¦ } }`)).toContain("Entry");
    expect(labels(`class Solution { void f() { Long.¦ } }`)).toContain("MAX_VALUE");
  });

  it("map idioms reuse the receiver and the key variable in scope", () => {
    const code = `class Solution { void f(int[] nums) { Map<Integer, Integer> count = new HashMap<>(); for (int num : nums) { count.¦ } } }`;
    const put = complete(code).items.find((i) => i.label === "put" && i.kind === "snippet")!;
    expect(put.insertText).toBe("put(${1:num}, count.getOrDefault(${1:num}, 0) + 1);");
    expect(item(code, "getOrDefault")).toBeDefined();
    const g = complete(`class Solution { void f(Map<String, List<Integer>> graph, String u) { graph.¦ } }`).items.find((i) => i.label === "computeIfAbsent" && i.kind === "snippet")!;
    expect(g.insertText).toContain("new ArrayList<>()");
    expect(g.insertText).toContain("${1:u}");
  });

  it("queue postfix while uses poll (pop for stacks)", () => {
    const q = item(`class Solution { void f() { Queue<TreeNode> queue = new LinkedList<>(); queue.¦ } }`, "while")!;
    expect(q.insertText).toContain("TreeNode ${1:cur} = queue.poll();");
    const s = item(`class Solution { void f() { Deque<Integer> stack = new ArrayDeque<>(); stack.¦ } }`, "while")!;
    expect(s.insertText).toContain("stack.pop()");
  });

  it("user classes and this.", () => {
    const code = `class Solution {
      int[] memo; int n;
      class Pair { int a; String b; int sum() { return a; } }
      void f(Pair p) { p.¦ }
    }`;
    expect(labels(code)).toEqual(expect.arrayContaining(["a", "b", "sum"]));
    expect(labels(`class Solution { int[] memo; int dfs(int i) { return 0; } void f() { this.¦ } }`)).toEqual(expect.arrayContaining(["memo", "dfs"]));
  });

  it("returns nothing inside comments and strings, or after a number", () => {
    expect(complete(`class Solution { void f(int[] nums) { // nums.¦ } }`).items).toEqual([]);
    expect(complete(`class Solution { void f(int[] nums) { String s = "nums.¦"; } }`).items).toEqual([]);
    expect(complete(`class Solution { void f() { double d = 1.¦ } }`).items).toEqual([]);
  });
});

describe("scope completion", () => {
  it("lists params and locals first with their types, before keywords and types", () => {
    const res = complete(TWO_SUM);
    expect(res.context).toBe("scope");
    const byLabel = Object.fromEntries(res.items.filter((i) => i.kind === "variable").map((i) => [i.label, i.description]));
    expect(byLabel).toMatchObject({ nums: "int[]", target: "int", seen: "Map<Integer, Integer>", i: "int", need: "int" });
    const sorted = [...res.items].sort((a, b) => (a.sortText < b.sortText ? -1 : 1));
    expect(sorted[0].kind).toBe("variable");
    const firstKeyword = sorted.findIndex((i) => i.kind === "keyword");
    const lastVar = sorted.map((i) => i.kind).lastIndexOf("variable");
    expect(lastVar).toBeLessThan(firstKeyword);
  });

  it("offers loop snippets over the real arrays / strings / lists", () => {
    const res = complete(`class Solution { int f(int[] nums, String s) { ¦ } }`);
    const foris = res.items.filter((i) => i.label === "fori").map((i) => i.insertText);
    expect(foris.some((x) => x.includes("nums.length"))).toBe(true);
    expect(foris.some((x) => x.includes("s.length()"))).toBe(true);
    const fe = res.items.filter((i) => i.label === "foreach").map((i) => i.insertText);
    expect(fe).toContain("for (int ${1:num} : nums) {\n\t$0\n}");
    expect(fe).toContain("for (char ${1:c} : s.toCharArray()) {\n\t$0\n}");
    expect(res.items.find((i) => i.label === "bsearch")!.insertText).toContain("nums[mid]");
    // the loop index avoids names already in scope
    const res2 = complete(`class Solution { int f(int[] nums) { for (int i = 0; i < 3; i++) { ¦ } } }`);
    expect(res2.items.find((i) => i.label === "fori")!.insertText).toContain("${1:j}");
  });

  it("includes methods of the class with their signatures", () => {
    const it2 = item(`class Solution { int f(TreeNode root) { ¦ } private int depth(TreeNode node, int d) { return 0; } }`, "depth")!;
    expect(it2.kind).toBe("method");
    expect(it2.detail).toBe("(TreeNode node, int d)");
    expect(it2.description).toBe("int");
  });

  it("does not offer instance members inside a static method", () => {
    const ls = labels(`class Solution { int x; void inst() {} static void s(int y) { ¦ } }`);
    expect(ls).toContain("y");
    expect(ls).not.toContain("x");
    expect(ls).not.toContain("inst");
  });
});

describe("new and declaration contexts", () => {
  it("after `new` the declared type and its implementations come first", () => {
    const res = complete(`class Solution { void f() { Map<String, Integer> m = new ¦ } }`);
    expect(res.context).toBe("new");
    const sorted = [...res.items].sort((a, b) => (a.sortText < b.sortText ? -1 : 1)).map((i) => i.label);
    expect(sorted.slice(0, 3)).toEqual(["HashMap", "TreeMap", "LinkedHashMap"]);
    expect(res.items.find((i) => i.label === "HashMap")!.insertText).toBe("HashMap<>()");
    const arr = complete(`class Solution { void f(int n) { int[][] dp = new ¦ } }`);
    expect(arr.items[0].insertText).toBe("int[${1:n}][]");
  });

  it("suggests variable names after a type", () => {
    const res = complete(`class Solution { void f() { StringBuilder ¦ } }`);
    expect(res.context).toBe("declName");
    expect(res.items[0].label).toBe("sb");
    expect(labels(`class Solution { void f() { Map<Integer, Integer> ¦ } }`)[0]).toBe("map");
    expect(labels(`class Solution { void f() { int[] dp = null; int[] ¦ } }`)).not.toContain("dp");
    // not after `return x` or an assignment
    expect(complete(`class Solution { int f(int x) { return x ¦ } }`).context).toBe("scope");
  });
});

describe("signature help", () => {
  const sig = (code: string) => { const { src, offset } = at(code); return javaSignatureHelp(src, offset); };
  it("shows parameters of JDK methods with the active argument", () => {
    const h = sig(`class Solution { void f(Map<String, Integer> m, String k) { m.getOrDefault(k, ¦ } }`)!;
    expect(h.signatures[h.activeSignature].label).toBe("Integer getOrDefault(Object key, Integer defaultValue)");
    expect(h.activeParameter).toBe(1);
  });
  it("lists overloads and picks by argument count", () => {
    const h = sig(`class Solution { void f(String s) { s.substring(1, ¦) } }`)!;
    expect(h.signatures.length).toBe(2);
    expect(h.signatures[h.activeSignature].parameters.map((p) => p.name)).toEqual(["beginIndex", "endIndex"]);
  });
  it("works for statics, constructors and the solution's own methods", () => {
    expect(sig(`class Solution { void f() { Math.max(¦ } }`)!.signatures.length).toBe(3);
    expect(sig(`class Solution { void f() { new PriorityQueue<Integer>(¦ } }`)!.signatures.some((s) => s.label.includes("Comparator<Integer> comparator"))).toBe(true);
    const own = sig(`class Solution { int dfs(int[][] g, int r, int c) { return 0; } void f() { dfs(null, 1, ¦ } }`)!;
    expect(own.signatures[0].label).toBe("int dfs(int[][] g, int r, int c)");
    expect(own.activeParameter).toBe(2);
  });
  it("ignores nested completed calls and stops at statement boundaries", () => {
    const h = sig(`class Solution { void f(List<Integer> l) { l.add(Math.max(1, 2), ¦ } }`)!;
    expect(h.signatures[h.activeSignature].label).toContain("add(int index, Integer element)");
    expect(sig(`class Solution { void f() { foo(); ¦ } }`)).toBeNull();
  });
});

describe("naming helpers", () => {
  it("singularises collection names", () => {
    const int = parseType("int");
    expect(elementName("nums", int)).toBe("num");
    expect(elementName("intervals", parseType("int[]"))).toBe("interval");
    expect(elementName("grid", parseType("int[]"))).toBe("row");
    expect(elementName("cities", parseType("String"))).toBe("city");
    expect(elementName("arr", int)).toBe("num");
    expect(elementName("s", parseType("char"))).toBe("c");
  });
  it("names by type", () => {
    expect(nameSuggestions(parseType("PriorityQueue<Integer>"))[0]).toBe("pq");
    expect(nameSuggestions(parseType("List<List<Integer>>"))[0]).toBe("res");
    expect(nameSuggestions(parseType("Pair"))[0]).toBe("pair");
  });
});
