/**
 * Visualizer v2 integration: every `/dev/visualizer` fixture runs through the real tracers (Python via the
 * host python3, JavaScript via the instrumenter), produces the expected output, and the whole v2 pipeline —
 * analysis, captions, predict questions, conditions — runs over every step without throwing.
 */
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { FIXTURES, type LabFixture } from "@/app/dev/visualizer/fixtures";
import { PYTHON_TRACER } from "@/lib/trace/python/tracer";
import { PYTHON_PRELUDE } from "@/lib/judge/assemble";
import { instrument } from "@/lib/trace/js/instrument";
import { runInstrumented } from "@/lib/trace/js/runtime";
import { Replayer } from "@/lib/trace/replay";
import { analyze } from "@/lib/trace/analyze";
import { captions } from "@/lib/trace/captions";
import { questionFor } from "@/lib/trace/predict";
import { parseCondition } from "@/lib/trace/condition";
import { detectShape, reachable, pointerLabels } from "@/lib/trace/shapes";
import { graphRoles } from "@/lib/trace/roles";
import type { Trace, TraceState } from "@/lib/trace/types";

const hasPython = spawnSync("python3", ["--version"]).status === 0;

function runFixture(f: LabFixture): Trace {
  if (f.lang === "javascript") return runInstrumented(instrument(f.code).code, f.driver, { stdin: "" });
  const harness = `${PYTHON_TRACER}\nimport json as _j\n_a = _j.loads(sys.stdin.read())\nprint(run_trace(_a["prelude"], _a["user"], _a["driver"], "", 3000, 500, 8000))`;
  const r = spawnSync("python3", ["-c", harness], { input: JSON.stringify({ prelude: PYTHON_PRELUDE, user: f.code, driver: f.driver }), encoding: "utf8", timeout: 30_000 });
  if (r.status !== 0) throw new Error(r.stderr);
  return JSON.parse(r.stdout) as Trace;
}

const snap = (s: TraceState): TraceState => ({ stack: s.stack.map((x) => ({ ...x })), locals: { ...s.locals }, heap: { ...s.heap }, stdout: s.stdout });

describe("visualizer lab fixtures", () => {
  for (const f of FIXTURES) {
    it.skipIf(f.lang === "python" && !hasPython)(`${f.id}: traces, matches the expected output and analyses cleanly`, () => {
      const t = runFixture(f);
      expect(t.exception).toBeNull();
      expect(t.truncated).toBe(false);
      if (f.id === "js-two-sum-bug") expect(t.stdout.trim()).not.toBe(f.expected);
      else expect(t.stdout.trim()).toBe(f.expected);
      const a = analyze(t);
      expect(a.events.length).toBe(t.steps.length);
      const rp = new Replayer(t);
      const cond = parseCondition("i == 2 or len(stack) > 1 or node is None");
      expect(cond.ok).toBe(true);
      let prev: TraceState | null = null;
      let questions = 0;
      for (let i = 0; i < t.steps.length; i++) {
        const s = snap(rp.at(i));
        captions(a.events[i], { state: s, prev, lang: t.lang });
        if (prev && questionFor(a, i, t.steps[i - 1].line, prev, s, t.lang)) questions++;
        if (cond.ok) cond.test(s);
        const labels = pointerLabels(s);
        for (const id of reachable(s)) {
          const sh = detectShape(s.heap[id], s.heap, { names: (labels[id] ?? []).map((l) => l.name) });
          if (sh === "graph") graphRoles(s, labels, new Set(), new Set());
        }
        prev = s;
      }
      expect(questions).toBeGreaterThan(0);
    });
  }

  it.skipIf(!hasPython)("recursion fixtures build call trees with the right shape", () => {
    const fib = analyze(runFixture(FIXTURES.find((f) => f.id === "py-fib")!));
    expect(fib.recursive).toBe(true);
    expect(fib.calls.size).toBe(15);
    const memo = analyze(runFixture(FIXTURES.find((f) => f.id === "py-fib-memo")!));
    expect([...memo.calls.values()].some((c) => c.kind === "memo")).toBe(true);
    expect(memo.calls.size).toBeLessThan(fib.calls.size + 5);
    const subsets = analyze(runFixture(FIXTURES.find((f) => f.id === "py-subsets")!));
    expect([...subsets.calls.values()].filter((c) => c.fn === "dfs").length).toBe(15);
    const islands = analyze(runFixture(FIXTURES.find((f) => f.id === "py-islands")!));
    expect(islands.recursive).toBe(true);
    // grid writes: the sunk cells
    expect(islands.events.flat().filter((e) => e.k === "set-item").length).toBe(6);
  });

  it.skipIf(!hasPython)("BFS exposes a deque frontier, visited distances and graph shape", () => {
    const t = runFixture(FIXTURES.find((f) => f.id === "py-bfs")!);
    const rp = new Replayer(t);
    let sawQueue = false, sawDist = false, sawGraph = false;
    for (let i = 0; i < t.steps.length; i++) {
      const s = snap(rp.at(i));
      const labels = pointerLabels(s);
      for (const id of reachable(s)) {
        const o = s.heap[id];
        if (o.t === "list" && o.cls === "deque") sawQueue = true;
        const sh = detectShape(o, s.heap, { names: (labels[id] ?? []).map((l) => l.name) });
        if (sh === "graph") {
          sawGraph = true;
          const roles = graphRoles(s, labels, new Set(["0", "1", "2", "3", "4", "5"]), new Set());
          if (roles.labels.size > 1 && roles.labelName === "dist") sawDist = true;
        }
      }
    }
    expect(sawQueue).toBe(true);
    expect(sawGraph).toBe(true);
    expect(sawDist).toBe(true);
  });
});
