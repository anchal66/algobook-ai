# Module 08 — Visualizer v2 ("see exactly what is happening")

| Field | Value |
|---|---|
| **Status** | COMPLETE (2026-11-30) — shipped with the review fixes + SEO (`reference/REVIEW-FIXES-2026-11-30.md`); SHA in `STATUS.md` |
| Branch | `module/08-visualizer-v2` |
| Depends on | 07 (tracers, trace format, replay, Trace UI), 03 (workspace, Solutions tab) |
| Independent of | Judge0, OpenAI (everything new runs in the browser; the existing optional AI explain is unchanged) |
| Decisions used | D-23 (real execution only, Python + JavaScript in-browser; Java/C++ deferred), D-24 (this module's defaults) |
| Proposal | `reference/VISUALIZER-V2-PROPOSAL.md` (the why; owner approved "implement full things" 2026-11-30) |

## 0. Context for a fresh assistant
Module 07 shipped an exact, real-execution visualizer whose *picture* was an MVP: static cards that flashed,
text arrows, no call tree, writes only. v2 keeps the tracers and the trace format and adds three layers on top:
richer recording (reads + comparisons), an analysis pass that names operations, and an animated stage with
topic-specific views and learning modes. No new runtime dependency (framer-motion was already installed;
layouts are hand-written and deterministic). Cost to the owner: $0 per use.

## 1. What the learner gets
- **Animated stage**: objects keep their place; single steps tween (swaps slide, pointers glide, arrows swing,
  frames slide in/out), jumps redraw instantly, `prefers-reduced-motion` never moves.
- **Views**: arrays as cells / bars / stack / queue / heap-as-tree (switch per object); two-pointer windows and
  binary-search ranges; grids & DP tables with read→write arrows, a formula ribbon and fill order; maps and sets
  with lookup / "not found" answers; linked lists with fixed node slots, swinging `next` arrows and variable
  flags; trees coloured by recursion state with return values; graphs (adjacency or node objects) with a frozen
  force layout, direction, weights, visited / queue order / distance / current edge.
- **Recursion call tree** (Memory | Call tree | Both): grows with calls, return values travel to the parent,
  memo hits and repeated sub-problems marked, click to jump. Stack column shows calls with their arguments.
- **"What just happened" captions** — deterministic plain language from the trace (no AI).
- **Step by**: line · change · loop pass · call.
- **Predict mode**: pauses and asks (return value, where a pointer moves, what a cell / key / variable becomes,
  what gets popped, is x in the map) — answers come from the trace; score shown.
- **Stop when** condition: `i == 3`, `len(stack) > 2`, `curr is None`, `d['a'] > 1` (safe parser, no eval).
- **Watch the reference run** (Module 07 V-21): Solutions → "Watch it run" animates the AlgoBook reference in
  Python/JavaScript on the selected case — also for learners whose editor language is Java/C++.
- Legend popover; Module 07 features (breakpoints, chapters, jump to failure, AI explain) unchanged.

## 2. Scope
**In:** everything in §1, `/dev/visualizer` QA bench (dev builds only), tests.
**Out (unchanged from D-23):** Java/C++ tracing of the learner's own code (needs a tracer service on a
self-hosted judge VPS — proposal §6), GIF export / share links, first-run tour (still deferred).

## 3. Technical specification
### 3.1 Trace format additions (`src/lib/trace/types.ts`, backwards compatible)
`Step.reads?: {id, k}[]` (container/field reads since the previous step, primitive keys, objects on the heap
only; cap 24), `Step.cmp?: {l, op, r, res}[]` (single comparisons, cap 8), `Step.params?: string[]` on call
steps, `HeapObj list.cls = "deque"` for Python deques, `SpecialValue {sp:"repr"}` for operands without a heap id.
- **Python** (`python/tracer.ts`): `ast.NodeTransformer` rewrites the student's code before `compile` —
  `a[i]→_ab_rd`, `x.f→_ab_ra`, `d.get(k)→_ab_get`, single `Compare→_ab_cmp`; Store/Del targets, slices,
  chained comparisons and method callees untouched; `copy_location` keeps settrace lines; helper names have a
  single underscore (class-body name mangling); falls back to the plain source if the rewrite fails.
- **JavaScript** (`js/instrument.ts` `rewriteReads`, `js/runtime.ts` `rd/mc/cmp`): member reads, `Map/Set`
  `get/has`, comparisons; targets, `delete`, optional chains, `super`, private fields and callees untouched
  (keeps `this`); same native error messages.
### 3.2 Analysis (`analyze.ts`, pure, tested)
One pass → per-step `TraceEvent[]` (call, return, exception, compare, swap, push/pop end|front|index, set-item,
resize, dict-set/del, set-add/del, field (rewire), pointer (with `via`), assign, new, output), call tree
(`CallNode`: args from real params, children, start/end, ret, key, repeat, kind normal|base|memo, subject node),
`recursive`, zoom stops, `firstWrite` / `writeCount` (DP fill), `swapped`, linked-list `slots`.
### 3.3 Helpers (pure, tested)
`captions.ts` (captions + `accessNames` + `nodeLabel` + `fmt`), `predict.ts` (`questionFor`), `condition.ts`
(`parseCondition`), `roles.ts` (list views, pointers, windows/search ranges, grid cursor, graph roles),
`layout.ts` (tidy tree, seeded Fruchterman–Reingold, heap tree, tweenable Bézier arrows).
### 3.4 UI (`src/components/workspace/Trace/*`)
`TraceView` (analysis once per trace, three replayers: current / previous / look-ahead, StageContext, playback
by stops, predict + breakpoints + exception + stop-when), `stage/context.tsx` (shared ctx, `tween`), `stage/*`
views (ArrayView, MatrixView, DictView/SetView, LinkedListView, TreeView, GraphView, CallTreeView, parts),
`MemoryCanvas` (routing), `CaptionBar` (+ predict card + legend), `FramesColumn` (plates), `Timeline` (step by,
predict, stop when). Store `useTrace` gains zoom, panel, predict/question/score, condition, views, moveKind,
source. Solutions tab gains "Watch it run"; `useVisualize(caseIndex, reference?)`.
### 3.5 Performance
Analysis is O(steps × changed objects); captions/questions computed only for the current step; force layouts
cached per graph; everything stays in the lazily loaded visualizer chunk (workspace initial JS unchanged).

## 4. Tasks
- [x] V2-01 Trace format additions + backwards-compatible replay/format helpers
- [x] V2-02 Python reads/compares (AST rewrite) + deque tag + call params + tests
- [x] V2-03 JavaScript reads/compares (`rewriteReads`, runtime) + call params + tests
- [x] V2-04 Analysis pass (events, call tree, memo/base, stops, DP fill, slots) + tests
- [x] V2-05 Captions, predict questions, conditions, roles, layouts + tests
- [x] V2-06 Store v2 (zoom, panel, predict, condition, views, moveKind, source)
- [x] V2-07 Stage context + motion rules (tween on step, instant on jump, reduced motion)
- [x] V2-08 Views: arrays (cells/bars/stack/queue/heap, pointers, ranges, arcs, fill), grids/DP, maps, sets
- [x] V2-09 Views: linked lists, trees (recursion states), graphs (force layout + roles)
- [x] V2-10 Call tree panel + stack plates
- [x] V2-11 Caption bar, predict card, legend; timeline v2 (step by, predict, stop when); playback rewrite
- [x] V2-12 Watch the reference run (Solutions tab, reference banner, Java/C++ hint)
- [x] V2-13 `/dev/visualizer` QA bench + fixture integration test (14 fixtures through the real tracers)
- [x] V2-14 Browser checklist (§6) + sanity pass of existing pages (reduced motion not emulated — logic only; see status log)
- [x] V2-15 Docs (this file, STATUS, DECISIONS D-24, CLAUDE.md)
- [x] V2-16 Ship it — commit, merge `module/08-visualizer-v2` into `main`, rebuild, push, record the SHA (owner: "commit push and deploy")

## 5. Acceptance criteria
1. Every `/dev/visualizer` fixture traces in the browser and its final output equals the expected output.
2. Reverse list: arrows swing, `prev/curr/nxt` flags glide, nodes never jump. Bubble sort (bars): swaps slide.
3. fib(5): call tree with 15 calls, values travel up; memoised fib shows memo hits; subsets shows push/pop of `path`.
4. Unique paths: each write shows arrows from the two read cells and a formula ribbon; unfilled cells dimmed.
5. Two Sum: "Is 7 in seen? no" caption and the map's "not found" row; BFS: visited / queue order / distances.
6. Predict mode asks, scores and reveals; "Stop when i == 3" halts playback; step by "call" skips lines.
7. Workspace initial JS unchanged; axe has no new serious issues in the visualizer; dark + light; reduced motion.
8. All existing tests green, `tsc` clean, lint 0 errors, `next build` green; existing pages still render.

## 6. Browser test checklist
1. [x] `/dev/visualizer` — each fixture traces; output = expected (or diverges, for the buggy one).
2. [x] Linked list, bars, stack, queue, heap views animate on single steps and redraw on scrub.
3. [x] Call tree (plain + memo + subsets), Memory | Call tree | Both toggle, click-to-jump.
4. [x] DP arrows + formula ribbon + fill order; islands grid colours and cursor.
5. [x] Map lookup / not-found, set chips, graph roles.
6. [x] Captions, predict mode, stop-when, step by levels, keyboard ←/→/space.
7. [x] Dark and light (reduced motion: code path only — `usePrefersReducedMotion` disables tweens; not emulated in the pane).
8. [x] Sanity: landing, login, a workspace page and other pages still render without console errors.

## 7. Status log
| Date | Status | Notes |
|---|---|---|
| 2026-11-30 | STARTED → IN PROGRESS | Owner asked to implement the whole proposal and test it, including a sanity pass of existing features. Defaults applied for the open proposal questions (D-24): all lenses, everything free, predict mode included, Java/C++ still deferred. |
| 2026-11-30 | IN PROGRESS (built, verified, not shipped) | **Built** on `module/08-visualizer-v2` (base `main` 8f0e3ec): trace format v2 (reads, compares, call params, deque tag), Python AST rewrite + JS `rewriteReads`, analysis pass, captions, predict, stop-when, roles, layouts, animated stage (arrays/bars/stack/queue/heap, grids/DP, maps/sets, linked lists, trees, graphs), call tree, stack plates, timeline v2, Solutions → "Watch it run", `/dev/visualizer` bench. **Tests:** 268 vitest (222 before + 46 new: tracer v2 ×9, analysis/captions/condition/predict/roles/layout ×20, fixture integration ×17 running all 14 lab fixtures through the real tracers), `tsc` clean, lint 0 errors (warnings identical per file to `main`), `next build` green, no secrets in `.next/static`. **Browser (desktop Browser pane, `dev-lab` config, real Pyodide from jsDelivr):** list reversal (arrows swing, flags glide, ∅ markers), plain fib call tree (base cases, recomputed badge, stack plates), unique-paths DP (read→write arrows + formula ribbon + fill order + cursor), BFS (current node/edge, queue order, distances, deque queue view), bubble sort (bars, compared bars), predict mode (question → answer → "Correct!" 1/1), stop-when `lo == 4` halted playback at the right step, tree DFS (recursion-coloured nodes + return values), Two Sum (membership captions + "not found" row); scripted pass over 7 more fixtures confirmed views, captions and output = expected; light theme checked. Fixed during verification: harness objects reported as "created" on call steps, null markers overlapping nodes, empty memory panel squeezing the call tree, closure variables treated as call arguments (memo detection), repeated base cases badged as recomputed work, predict prompts naming the wrong line, `lo/hi` shown as a window, tautological captions (`nums=nums`, `go = go()`), heap pushes described as "front". **Sanity:** every page route returns 200 (unknown → 404); landing, login and the workspace page render with no client errors; the only failing request is `/api/public/stats` (500) because this checkout has no Firestore credentials / `.env.local`. **Not verified here:** signed-in flows (Run/Submit, AI explain, the Solutions "Watch it run" button with a Pro account) — they need `.env.local`; `api:smoke` / `room:smoke` need a dev token. |
| 2026-11-30 | IN PROGRESS → COMPLETE | Owner review applied on the same branch (`reference/REVIEW-FIXES-2026-11-30.md`). Visualizer: operand descriptions O(1) without user code, huge-int crash fixed, rewrite overhead benchmarked (+10–20 %, step cap first), label overflow fixed (wrapping, sized call-tree boxes, fitted node labels + tooltips), Python warm-up no longer cancels real runs, stale traces dropped on problem change, Pyodide self-hosted. 313 tests, build green, all 16 lab fixtures browser-verified. Merged into `main` and pushed (owner asked to commit, push and deploy). |
| 2026-11-30 | SHIPPED | Merged into `main` as `54041cc` (feature commit `3e6c798`) and pushed; Vercel production deployment triggered by the push. |
