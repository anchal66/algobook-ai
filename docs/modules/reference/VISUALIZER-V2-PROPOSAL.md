# Visualizer v2 — "see exactly what is happening" (proposal, 2026-11-29)

> **Status: APPROVED and IMPLEMENTED (2026-11-30)** — build plan, results and deviations: `../08-MODULE-VISUALIZER-V2.md`
> (D-24). Original proposal text below, unchanged.
> Owner's ask: the Module 07 visualizer is too basic. Users who
> struggle with recursion, linked lists, trees, graphs and DP should *see* the algorithm move — boxes, arrows,
> heap, stack — not read a variables table like LeetCode Premium's debugger. Optional for the user, like today.
> When approved, this becomes `08-MODULE-VISUALIZER-V2.md` (task list + acceptance criteria) and decisions D-24…

## 1. What we have today (Module 07) and why it feels basic

The **data side is good and stays**: real execution traces (Pyodide `sys.settrace` for Python, acorn
instrumentation for JavaScript), a delta-encoded trace format (`src/lib/trace/types.ts`), a replayer with
checkpoints, shape detection (`shapes.ts`), divergence-at-failure, AI step narration. Never AI-simulated.

The **picture side is an MVP** (`src/components/workspace/Trace/MemoryCanvas.tsx`, ~280 lines for every renderer):

| Gap | Where | Effect on a learner |
|---|---|---|
| No motion between steps — each step re-renders cards; only a yellow `trace-flash` | `MemoryCanvas`, `globals.css` | You see *that* something changed, not *how*. A swap, a pointer moving, a node being re-linked all look the same. |
| Arrows are text glyphs (`→`, `↺`) in a flex row | `ListChainCard` | Reversing a list cannot be shown: the chain is re-derived from heads each step, so nodes jump between cards instead of arrows flipping. |
| No recursion call tree (spec V-10 promised one) | `FramesColumn` shows only the live stack | Recursion is the #1 confusing topic and there is no picture of the calls that already returned. |
| Graph = fixed circle, edges de-duplicated as undirected, visited/queue shown as separate arrays | `layoutGraph` | BFS/DFS "wave" is invisible; direction is lost. |
| Trace records **writes only** — no reads, no comparisons | tracers | DP cannot show "this cell came from those two cells"; binary search cannot show "compared 7 < 10 → go left". |
| No Stack/Queue/Heap views (spec had `StackQueueView`) | — | `heapq`, deque, explicit stacks render as plain arrays. |
| Every step is one line — no "zoom levels" | `Timeline` | A 600-step trace is tedious; beginners get lost in bookkeeping lines. |
| No plain-language "what just happened" without AI | — | Understanding depends on a quota'd AI call. |
| Java/C++ not supported (D-23) | — | Java is the platform's main language (v1 was Java-only). |
| Minor: `prev` state built with a fresh `Replayer` every cursor move | `TraceView.tsx` | Wasted work; matters once we tween between prev → current. |

## 2. Core idea

Keep the truthful trace. Add three layers on top of it:

```
 tracer (exists)  →  enriched trace  →  event inference  →  lens (topic-specific scene)  →  animated SVG stage
                     + reads/compares     swap, push, rewire,    recursion tree, list,        tween prev→next,
                                          pointer advance, …     tree, graph, DP, array…      captions, zoom levels
```

1. **Enriched trace** — also record *reads* (`a[i]`, `node.next`) and *comparisons* (`a < b` → result).
2. **Event inference** (pure TS, unit-tested) — diff step N-1 → N into human operations:
   `swap(arr, 2, 5)`, `append(stack, 7)`, `pop(queue) → 3`, `advance(curr: node1 → node2)`,
   `rewire(node2.next: node3 → node1)`, `call fib(3)`, `return 2`, `memo hit dp[4]`, `compare 7 < 10 = true`.
3. **Lenses** — a topic-specific scene chosen from problem tags + param types + variable names + the inferred
   events (user can override with a lens picker). Each lens = `detect()` + `layout()` + `render()`.
4. **Animated stage** — one SVG scene per lens, every object keyed by its stable heap id so it keeps its place;
   playback *tweens* from the previous state to the next one (we know both), scrubbing jumps without tweening.
   Pointer variables are drawn as labelled flags with real curved arrows to what they point at.

Same engine serves Python and JS today and any future tracer (Java) because it only consumes the trace format.

## 3. Lenses — what the user would see

### 3.1 Recursion & backtracking (highest priority)
- **Live recursion tree** growing as calls happen: each node = `fib(3)` with its args; the active path glows;
  finished calls collapse to show their return value; the value *travels up the edge* to the parent on return.
- **Call stack as physical plates** beside the tree, synced: push slides a plate in, return slides it out.
- **Base case** nodes get a badge; **memo hits** appear as ghost nodes ("cached → 3") so users see why memoisation
  turns the tree into a line.
- **Backtracking** (subsets, permutations, N-Queens): the `path` array shown as a growing/shrinking strip with
  "choose / explore / un-choose" labels; pruned branches drawn crossed-out.
- Counters: total calls, max depth, repeated sub-problems ("fib(2) computed 3 times").

### 3.2 Linked lists
- Nodes keep **fixed positions** (order of creation), arrows are real curves. When `node.next` is reassigned the
  arrow **detaches and swings** to its new target — reversal finally looks like reversal.
- Pointer flags `prev`, `curr`, `next`, `slow`, `fast`, `dummy` hover above nodes and **glide** when they move.
- Unreachable nodes fade out (garbage); `None/null` drawn as a ground symbol.
- Cycle problems: list laid out on a loop; slow/fast race visible.

### 3.3 Trees (binary, BST, n-ary)
- Tidy layout (d3-hierarchy). Node states coloured: unvisited · on the stack · visited · returned (linked to the
  recursion lens — the call tree *is* the traversal).
- Traversal trail drawn as a path; return values float up to the parent ("left=2, right=1 → 3").
- BST ops show the comparison at each node: `7 < 10 → left` (from compare events).
- Level-order: a queue conveyor beside the tree; nodes visibly fly from tree into the queue and out.

### 3.4 Graphs & grids
- Force layout computed once and frozen; **directed** edges when the adjacency is not symmetric; weights on edges.
- Visited / frontier / done = node colours, not a separate array. BFS shows the **wave by distance**; DFS shows
  discovery/finish order with the stack.
- Dijkstra: distance labels on nodes, edge relaxation flash, priority queue shown as a heap tree.
- Union-Find: forest view with path compression animating.
- Grid problems (islands, flood fill, shortest path in a maze): the grid *is* the graph — flood-fill wave on cells.

### 3.5 Dynamic programming
- Table (1-D or 2-D) fills **cell by cell** in the actual order the code fills it.
- On each write, **arrows from the cells that were read** to compute it (needs read tracking) plus a formula ribbon
  with real values substituted: `dp[3][4] = dp[2][4] + dp[3][3] = 5 + 4 = 9`.
- Heat map by value; the final answer cell pulses; optional "trace back the answer" path for LCS / knapsack.
- Top-down memo: recursion tree on the left, memo table on the right, each memo write links the two.

### 3.6 Arrays, pointers, sorting, searching
- Two pointers / sliding window: shaded window between `l` and `r`, window sum/count shown live.
- Binary search: `lo..hi` range shrinks, `mid` marker, discarded half greys out.
- Sorting: optional **bars view** (height = value), swaps animate, compared pair highlighted.
- Prefix sums, monotonic stack (stack tower beside the array, popped elements "fall off").

### 3.7 Stack / Queue / Heap / HashMap
- Stack = vertical tower (push/pop), Queue/deque = horizontal conveyor, `heapq` = array **and** tree view with
  sift-up/down, HashMap = key→value table with *lookup hit / miss* flashes (from reads).

## 4. Learning features around the picture

| Feature | Why | Cost |
|---|---|---|
| **Zoom levels**: every line · every iteration · every call · only data changes | Skip bookkeeping steps; beginners follow the story | Pure derivation from the trace |
| **"What just happened" captions** — deterministic, from inferred events ("`curr.next` now points back to node 1") | Free, instant, exact; AI stays optional | Template strings |
| **Predict mode** — playback pauses at key steps and asks "what will `curr` be next?" / "which cell fills next?" | Active recall is what actually builds understanding | Questions generated from the trace, answer known exactly |
| **Compare with reference** (Module 07 V-21) — same input, your code vs editorial solution, first state divergence marked | Shows *where* the logic differs, not only the output | Same pipeline on editorial code |
| Conditional breakpoints (`i == 3`), watch expressions, variable history sparkline | Power-user debugging | Small |
| AI narration (exists) — attach to chapters/events instead of raw steps | Better explanations for less tokens | Prompt change |
| Later: share a trace link / export GIF | Social + teaching | Later |

## 5. Technology choices

| Need | Recommendation | Alternatives considered |
|---|---|---|
| Animation | **framer-motion** (already a dependency, v13) on SVG `motion.g` keyed by heap id; spring/tween duration tied to playback speed; `prefers-reduced-motion` → instant | GSAP (licence + another lib), CSS transitions (already used, too limited for arrows), Motion Canvas / Manim (authored videos, not live traces) |
| Drawing surface | **One SVG stage per lens** with our own arrow router (cubic Bézier between object anchors, arrowheads, labels) | React Flow (heavy, interaction-oriented editor), Canvas/PixiJS (faster but loses DOM a11y/hover; keep as fallback if > 500 objects) |
| Tree layout | **d3-hierarchy** (`tree()`; ~10 KB, tree-shakeable) | current hand-rolled `layoutTree` |
| Graph layout | **d3-force**, run to rest once, then frozen; stable seed so re-runs look the same | elkjs / dagre (better for DAGs, heavier — consider for DP dependency graphs) |
| Read/compare tracking — JS | Extend `src/lib/trace/js/instrument.ts`: wrap member reads → `__t.rd(obj, key, line)`, comparisons → `__t.cmp(a, op, b)`; leave assignment targets and method-call callees alone (keep `this`) | — |
| Read/compare tracking — Python | AST rewrite before exec (`ast.NodeTransformer`): `Subscript`/`Attribute` loads → `__rd(...)`, `Compare` → `__cmp(...)`, `ast.copy_location` keeps line numbers so settrace stays aligned | `sys.monitoring` (3.12+) has no subscript-read events |
| Trace format | Backwards-compatible additions to `Step`: `reads?: [heapId, key][]`, `cmp?: {l, op, r, result}[]`; new caps for reads per step | — |
| Bundle | Everything stays in the lazy visualizer chunk; workspace initial JS unchanged (Module 07 §3.8 rule) | — |

## 6. Java / C++ (decision needed)
Java is the platform's main language, so v2 is incomplete without it. Options, honestly:
1. **Tracer service** (JDI-based, like Java Tutor's `traceprinter`) in a small container on the VPS that self-hosted
   Judge0 needs anyway (D-05): best fidelity, ~$5–12/month, ~1 s per trace. **Recommended when the VPS happens.**
2. **In-browser JVM** — CheerpJ (commercial licence needed for a paid product) or TeaVM (compile in the browser,
   instrument source first). Unproven for this; would need a 2–3 day research spike before promising anything.
3. Not recommended: AI translating Java → Python then tracing — breaks the "real execution, never simulated" rule
   (the translation can silently fix or add bugs).
Until then: Java users can watch the **reference solution** in Python/JS (V-21), which already teaches the pattern.

## 7. Proposed phasing (each phase shippable on its own)

| Phase | Contents | Size |
|---|---|---|
| **A. Stage engine** | SVG stage + stable positions + prev→next tweening, arrow router, pointer flags, event inference module, captions, zoom levels, call tree, replayer perf fix | L |
| **B. Lenses 1** | Recursion/backtracking, linked list, trees | L |
| **C. Lenses 2** | Read/compare tracking in both tracers, DP table with dependency arrows, graphs/grids, arrays (window, binary search, bars), stack/queue/heap | L |
| **D. Learning modes** | Predict mode, compare with reference (V-21), conditional breakpoints, first-run tour (deferred from 07) | M |
| **E. Java (and C++)** | Depends on §6 decision | M–L |

Each phase: unit tests for inference + layouts (fixtures per topic), browser checklist with one canonical problem
per lens (reverse list, max depth, fib/permutations, number of islands/BFS, climbing stairs/LCS, two-sum/sliding
window), dark + light, reduced motion, 1024 px.

## 8. Questions for the owner
1. Priority order of lenses — recommended: recursion → linked list → trees → DP → graphs → arrays.
2. Java: wait for the VPS (option 1), fund a research spike for in-browser (option 2), or reference-solution only?
3. Plans: keep everything free (acquisition feature, $0 per run) or make some lenses / predict mode Pro?
4. Predict mode (quiz while watching) — wanted in v2 or later?
5. Want a clickable mock-up of 2–3 lenses (static HTML, no tracer) before approving the build?
