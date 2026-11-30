# AlgoBook v2 — Module Status Tracker

Legend: `NOT STARTED` · `STARTED` (branch created, reading done) · `IN PROGRESS` (code being written) · `COMPLETE` (Definition of Done in `00-MASTER-PLAN.md §10` met)

Update this table **and** the header of the module file whenever a status changes. Keep the history table append-only.

## Overview

| # | Module | Status | Branch | Started | Completed | Owner / assistant | Notes |
|---|---|---|---|---|---|---|---|
| 01 | Foundation — auth, schema v2, wipe, Judge service, run/submit, rules, quotas | COMPLETE | `module/01-foundation` | 2026-09-07 | 2026-09-08 | Claude (Opus 5) + Avinash | Merged and pushed; rules v2 + 13 indexes live; D-02 wipe run by the owner and the fixtures restored. Acceptance suite green on real Judge0 (AC 13/13 in all four languages, WA/TLE/CE, rules and ownership checks). Open risk: Judge0's free tier allows ~50 executions/day (D-05). |
| 02 | AI Engine — model policy, verified generation, hints/editorial/review/chat/completion, pre-gen, cost telemetry | COMPLETE | `module/02-ai-engine` | 2026-09-07 | 2026-09-08 | Claude (Fable 5.1) | api-smoke 59/59, browser checklist passed on `/dev/api-smoke`, 55 unit tests; verified with the new `JUDGE_BACKEND=local` because Judge0's free tier was exhausted. Open: large-sample eval (≥ 85 % first pass), pregen job never executed, D-03 reasoning effort. |
| 03 | Editor Workspace — LeetCode-parity problem page + AI extras | COMPLETE | `module/03-workspace` | 2026-09-08 | 2026-09-08 | Claude (Fable 5.1) | 14/14 browser checklist on `dev-local`, 78 tests, build green, QA captures in `qa/03`. Bundled Monaco (no CDN). Fixed Module 01 draft persistence + HMR Firestore singleton. Open: re-run once on real Judge0. |
| 04 | Practice Intelligence — mastery/SRS fixes, recommender v2, rating, streaks, leaderboard, achievements, daily, mock interview | COMPLETE | `module/04-intelligence` | 2026-09-08 | 2026-09-08 | Claude (Fable 5.1) | Built in parallel with 03 in its own worktree from `main` 75c61f7. 152 vitest (97 engine), api-smoke 80/80, acceptance script green (template reuse, calibration, freeze), rules v2.1 released, stats migration applied. Merged after Module 03 (`8b8dbc5`) as `1979fab`; merged tree build/tsc/175 tests green. Open: leaderboard p95 413–473 ms on the dev server from this machine vs the 300 ms target (auth baseline alone 325–400 ms; O(page) reads hold — expect < 300 ms in-region). |
| 05 | Design System & Pages — tokens, motion/3D, landing, dashboard, explore, wizard, profile, leaderboard, settings, admin, final QA | COMPLETE | `module/05-design-pages` | 2026-09-08 | 2026-09-08 | Claude (Fable 5.1) | All pages + design system shipped; 180 tests, lint 0 errors, build green, axe 0 serious/critical on every page, Lighthouse desktop ≥ 92 perf / 100 bp; mobile perf on auth pages below the 80 target (client-rendered behind auth). QA in `qa/05`. Open: real-Judge0 pass of the whole app, notification emails, contact admin UI. |
| 06 | Competition Rooms — create/join with code, host approval, configurable contests, live leaderboard, anti-cheat with consent, scoring/rating | COMPLETE | `module/06-rooms` | 2026-09-29 | 2026-09-29 | Claude (Fable 5.1) | `room:smoke` all green on `dev-local`; browser walkthrough host + scripted member; 222 tests, build green. Runs in Judge0 budget mode. Deviations: polling instead of Firestore listeners (D-16), external paste not exercised in the pane. Rooms index deployed (READY) and a production `room:smoke` passed on real Judge0 (2026-09-29). |
| 07 | Code Visualizer — in-browser line-by-line replay (Python via Pyodide, JavaScript via instrumentation), memory canvas, timeline, AI step explanations | COMPLETE | `module/07-visualizer` | 2026-09-29 | 2026-09-29 | Claude (Fable 5.1) | Browser-verified Python + JavaScript on `dev-local`; 209 tests, build green. Deferred: first-run tour, qa/07 captures, reference-solution replay, Java/C++ (D-23). OpenAI billing restored 2026-09-29 (`npm run openai:check`). |
| 08 | Visualizer v2 — animated stage (arrays/bars/stack/queue/heap, DP grids, maps, linked lists, trees, graphs), call tree, captions, predict mode, stop-when, step-by levels, watch the reference run | COMPLETE | `module/08-visualizer-v2` | 2026-11-30 | 2026-11-30 | Claude (Opus 5.5) | 313 tests, build green, browser-verified on `/dev/visualizer` (16 fixtures). Shipped together with the owner's review fixes (security, payments, rooms, judge deadline, deps 29→0 audit findings) and SEO — see `reference/REVIEW-FIXES-2026-11-30.md`. AI models on `gpt-6-luna` / `gpt-6.1-terra` (run `npm run openai:check` + `ai:eval` with the production key). Signed-in flows to re-check on production. |

## Task roll-up (update counts when you tick tasks)

| Module | Total tasks | Done | Deferred | Pushed to `main` (SHA) |
|---|---|---|---|---|
| 01 | 27 | 27 | 0 | `1afb319` (module ship), docs through `bd3fb73` |
| 02 | 23 | 23 | 0 | `fbf0b60` (merge of `module/02-ai-engine`, pushed 2026-09-08) |
| 03 | 35 | 35 | 0 | `8b8dbc5` (merge of `module/03-workspace`, pushed 2026-09-08) |
| 04 | 25 | 25 | 0 | `1979fab` (merge of `module/04-intelligence`, pushed 2026-09-08) |
| 05 | 29 | 29 | 0 | `4f527dc` (merge of `module/05-design-pages`, pushed 2026-09-08) · tag `v2.0.0` |
| 06 | 27 | 27 | 0 | `8406a62` (merge of `module/06-rooms`, pushed 2026-09-29) |
| 07 | 21 | 19 | 2 | `bb2614d` (merge of `module/07-visualizer`, pushed 2026-09-29) |
| 08 | 16 | 16 | 0 | `54041cc` (merge of `module/08-visualizer-v2`, pushed 2026-11-30) |

The last task of every module is "Ship it": commit, merge the module branch into `main`, rebuild, push, and record the SHA above. A module is not `COMPLETE` until it is pushed.

## History (append-only)

| Date | Module | Event | By |
|---|---|---|---|
| 2026-09-07 | all | Plan authored; audit of v1 complete; OpenAI key validated; LeetCode UI surveyed | Claude (planning session) |
| 2026-09-07 | all | Owner decided D-01 (Java+Python+C+++JS), D-02 (wipe everything incl. subscriptions), D-04 (free tier default), D-05 (RapidAPI now, abstracted); Modules 01/02/03 updated accordingly | Avinash + Claude |
| 2026-09-07 | 01 | STARTED → IN PROGRESS; all code delivered on `module/01-foundation`; deps bumped to latest; Two Sum verified on Judge0 in 4 languages; API + browser checks pass except the 3 that need the Firestore deploy | Claude |
| 2026-09-07 | 01 | Missing-index fallbacks + programmatic `npm run db:deploy`; api-smoke 32/33; merged into `main` and pushed as `1afb319` | Claude |
| 2026-09-07 | 01 | Firestore rules v2 released and all 13 indexes issued; rules verified from a client token. Only the D-02 wipe remains | Claude |
| 2026-09-07 | 01 | Rules v2 confirmed live (ruleset created 17:44 UTC, matches `firebase/firestore.rules`); indexes CREATING; wipe not yet run | Claude |
| 2026-09-07 | 02 | NOT STARTED → STARTED on `module/02-ai-engine`; context read; OpenAI Responses API + zod v4 structured outputs probed OK on `gpt-5.6-luna` | Claude |
| 2026-09-08 | 02 | IN PROGRESS → COMPLETE; merged into `main` and pushed as `fbf0b60` | Claude |
| 2026-09-08 | 01 | D-02 wipe run by the owner; fixtures restored; acceptance suite re-run on real Judge0 against the post-wipe data → Module 01 **COMPLETE** | Claude (Opus 5) |
| 2026-09-08 | 03 | NOT STARTED → STARTED on `module/03-workspace`; context read; Module 03 deps installed | Claude (Fable 5.1) |
| 2026-09-08 | 03 | IN PROGRESS → COMPLETE; workspace delivered and browser-verified; merged into `main` and pushed as `8b8dbc5` | Claude (Fable 5.1) |
| 2026-09-08 | 04 | NOT STARTED → STARTED on `module/04-intelligence` (own worktree from `main` 75c61f7, in parallel with 03 per owner); context read | Claude (Fable 5.1) |
| 2026-09-08 | 04 | STARTED → IN PROGRESS → COMPLETE on `module/04-intelligence`: engine + jobs + routes shipped, 152 vitest / api-smoke 80/80 / acceptance green, rules v2.1 released, `db:migrate:stats` applied; merged into `main` (SHA recorded in the next docs commit) | Claude (Fable 5.1) |
| 2026-09-08 | 04 | Merged into `main` after Module 03 (conflicts in `STATUS.md` / `package.json` resolved); merged tree: build green, 175 vitest, no secrets in `.next/static`; pushed as `1979fab` | Claude (Fable 5.1) |
| 2026-09-08 | 05 | NOT STARTED → STARTED on `module/05-design-pages` from `main` 3882407; context read (Master Plan §2/§6/§8/§10, DECISIONS D-06/08/09/12/13 defaults, Module 03/04 status logs) | Claude (Fable 5.1) |
| 2026-09-08 | 05 | STARTED → IN PROGRESS → COMPLETE; design system, shell and all pages; merged into `main` and pushed as `4f527dc`, tagged `v2.0.0` | Claude (Fable 5.1) |
| 2026-09-08 | all | Post-ship audit (AI cost/model fit, pages, workspace, API/security, ops) + production incident (Vercel Node 20 `require(esm)` crash in firebase-admin → every API 500; fixed by pinning Node 24). Fixes and remaining items in `docs/modules/reference/AUDIT-2026-09-08.md` | Claude (Fable 5.1) |
| 2026-09-29 | 06 | Plan authored for Competition Rooms (Module 06) and discussion paper for the code visualizer (D-23); decisions D-16…D-23 opened | Claude (Fable 5.1) |
| 2026-09-29 | 06/07 | Owner kept the RapidAPI free tier and delegated D-16…D-23: Module 06 revised with budget mode; Module 07 (visualizer) plan authored | Claude (Fable 5.1) |
| 2026-09-29 | 07 | NOT STARTED → COMPLETE: visualizer built and browser-verified; merged into `main` | Claude (Fable 5.1) |
| 2026-09-29 | 06 | NOT STARTED → COMPLETE: rooms built, smoke + browser verified; merged into `main` | Claude (Fable 5.1) |
| 2026-11-30 | 08 | Proposal `reference/VISUALIZER-V2-PROPOSAL.md` written; owner asked to implement all of it → NOT STARTED → IN PROGRESS; built + verified on `module/08-visualizer-v2` (uncommitted); CLAUDE.md added | Claude (Opus 5.5) |
| 2026-11-30 | 02 | AI model policy switched to the newest OpenAI models (`gpt-6-luna` default, `gpt-6.1-terra` repair #2; Sol/Astra ids updated); old ids kept as overrides; `npm run openai:check` / `ai:eval` still to run with a real key | Claude (Opus 5.5) |
| 2026-11-30 | all | Owner review fixes (security, correctness, cost, visualizer, low items) + SEO on `module/08-visualizer-v2`; Module 08 → COMPLETE; merged into `main` and pushed | Claude (Opus 5.5) |
| 2026-11-30 | 02 | `openai:check` ok on `gpt-6-luna` / `gpt-6.1-terra` with the production key; `ai:eval` (n = 15, local judge): 15/15 verified, 66.7 % first pass, 93.3 % without repair, $0.0042 mean (`qa/02` run7); Hard generation budget 16k → 24k. Sitemap submitted in Search Console (331 URLs read; live test: indexable, breadcrumbs valid) | Claude (Opus 5.5) |
| 2026-11-30 | 04 | End-to-end audit as a fresh student (wizard → plan → next → run → submit AC/WA → next; single, 4-topic, no-topic and returning projects on `dev-local` + production Firestore, QA account deleted after). Fixed: reused problems outside the chosen topics (31/121 "array" problems were DP/graph/heap), warm-ups/redirects leaving the focus, Medium after one Easy solve, project goal/level ignored, "Returning after a break" not wired, "New topic" on started topics, plan listing unchosen topics. D-25. 386 tests | Claude (Opus 5.5) |
| 2026-11-30 | 05 | Owner report "30-day project shows Day 1 of 1010 left" + independent review of the project area: header labels ran together; duration slider changed by touch swipes (now preset buttons + Custom); Settings duration box clamped every keystroke; day count in 24 h steps and never "Ended"; progress/"Completed"/pace measured against problems-so-far (100 % after every solve); card ring always full; Plan tab showed the old plan after Settings changes; Regenerate did nothing for learners; template switching kept old text/duration; weekly hours discarded; project pages stale after solving; Activity tab lost the previous year; Problems tab capped at 50 submissions; reserved purposes hid projects; error states. D-26. 400 tests | Claude (Opus 5.5) |
| 2026-11-30 | 01 | Java Run/Submit: Judge0 language 62 (OpenJDK 13) → 91 (JDK 17.0.6, the newest on hosted Judge0 CE; Java 21 needs a self-hosted judge). Local judge pinned to JDK 17. `judge:recheck`: 327/327 Java references pass on local JDK 17, 3/3 on Judge0 JDK 17 | Claude (Opus 5.5) |
| 2026-11-30 | 08 | Java visualizer (D-27): instrumentation + `AbTrace` runtime on Judge0 JDK 17 (single submission, ~2–3 s); quota `visualizeJava`, app cap 40/day; Watch-it-run uses the Java reference while runs are left. Verified: 11 Java integration tests on local JDK 17, one Judge0 run (Two Sum, Accepted, 16 steps), browser on `dev-local` (trace, memory, error paths). `java-parser` added; lodash/lodash-es overridden (audit 0). Also: Monaco "Canceled" rejections filtered | Claude (Opus 5.5) |
| 2026-11-30 | 03 | Java IntelliSense: Monaco completion + signature help driven by a pure scope/type engine (`src/lib/editor/java/`, curated JDK 17 table, lazy chunk); params/locals/fields/methods with types, member completion on arrays/String/collections/ListNode/TreeNode incl. nested generics, postfix templates and idiom snippets with the real names; `/dev/editor` QA bench. 42 new tests (444 total), build green; on topic branch `feat/java-intellisense` (not merged) | Claude (Opus 5.5) |
| 2026-11-30 | 03 | Java IntelliSense (`feat/java-intellisense`, 035a91d) merged into `main` as b2f9034 and deployed: scope- and type-aware completion (params, locals, fields, members by declared type) and signature help; 444 tests, typecheck, lint, build green | Claude (Opus 5.5) |
