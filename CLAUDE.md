# AlgoBook AI — guide for Claude

AI-powered, LeetCode-style DSA practice platform. Users create goal-based *projects*; the app serves verified
problems (AI-generated + curated pool), runs code on Judge0, and adapts via mastery/SRS. Extras beyond LeetCode:
AI hints/editorials/tutor chat/inline completion, mock interviews, daily challenge, competition rooms, and an
in-browser code visualizer. Owner: Avinash (repo `anchal66/algobook-ai`, branch `main`).

## Read first
- `docs/modules/00-MASTER-PLAN.md` — architecture, Firestore schema, API surface, AI model policy, design tokens,
  **Definition of Done (§10)**. Shared contracts live here; change them here in the same commit.
- `docs/modules/STATUS.md` — module status + pushed SHAs (append-only history).
- `docs/modules/DECISIONS.md` — D-01…D-23. If a decision is `OPEN`, follow its documented default.
- The module file you are touching (`docs/modules/0N-MODULE-*.md`) and `docs/modules/reference/*`
  (`IO-FORMAT.md` canonical stdin, `JUDGE0-SELF-HOST.md`, `PRACTICE-ENGINE.md`, `CODE-VISUALIZER-DISCUSSION.md`,
  `VISUALIZER-V2-PROPOSAL.md`, `AUDIT-2026-09-08.md`).

Modules 01–08 are COMPLETE (08 = Visualizer v2). The 2026-11-30 review fixes + SEO are summarised in
`docs/modules/reference/REVIEW-FIXES-2026-11-30.md` — read it before touching auth, submit, payments, rooms or SEO.

## Stack
Next.js 16 App Router (Turbopack for `dev` and `build`), React 19.2, TypeScript (`typescript` is aliased to
`@typescript/typescript6`; `@typescript/native` = TS 7), Tailwind v4 + shadcn/ui (new-york, Radix, lucide),
Monaco (bundled, no CDN; `monaco-editor` aliased to its ESM API in `next.config.ts`), zustand, zod v4,
Firebase Auth (client) + firebase-admin (server), OpenAI Responses API, Judge0 CE (RapidAPI), Pyodide, acorn,
recharts, framer-motion (lazy, limited use), R3F (landing/login only). Node **24.x** pinned (Node 20 crashes
firebase-admin/jose on Vercel; `overrides` pins `jwks-rsa → jose@^5`). Hosting: Vercel (crons in `vercel.json`).

## Commands
```bash
npm run dev            # next dev --turbopack (port 3000)
npm run build          # must be green before any merge
npm run typecheck      # tsc --noEmit
npm run lint
npm test               # vitest run (node env)
```
- Dev without burning Judge0 quota: `JUDGE_BACKEND=local npm run dev` (launch config `dev-local`; uses the host
  toolchain, refused in production).
  Java runs on JDK 17 everywhere: Judge0 language 91 in production, and the local judge picks `JAVA17_HOME` or
  `java_home -v 17` (compiles with `--release 17`). After a runtime change: `npm run judge:recheck -- --lang java`.
- Visualizer QA without a backend: launch config `dev-lab` → `/dev/visualizer` (dev builds only; 14 fixture programs
  through the real tracers). Without `.env.local`, `dev-lab` starts with obvious offline placeholders (pages render,
  API routes that need Firestore/OpenAI fail). Fixture integration test: `src/lib/trace/fixtures.test.ts`.
- Scripts: `npm run <name>` → `NODE_OPTIONS=--conditions=react-server tsx scripts/<x>.ts`. Every script imports
  `scripts/_bootstrap.ts` first (loads `.env.local`, `args()`, guards the Firebase project `algobook-c9caa`).
  Useful: `db:deploy` (rules + indexes), `db:status`, `judge0:quota`, `api:smoke`, `room:smoke`, `ai:eval`,
  `openai:check`, `dev:token`, `qa:screenshots`, `qa:lighthouse`. `db:wipe` is destructive — never run unasked.

## Layout
```
src/app/(app)/         authed pages: dashboard, explore, projects, daily, interview, leaderboard, profile, rooms, settings, admin
src/app/(marketing)/   landing, about, contact, privacy, terms        src/app/login, src/app/[username] (public profile + OG)
src/app/project/[projectId]/solve/[problemId], src/app/problems/[slug], src/app/rooms/[id]/play/[index]  → the workspace
src/app/api/**         route handlers (Node runtime); api/cron/* run from vercel.json
src/lib/api/           handler(), ApiError, assertCron, sse          src/lib/api-client.ts  apiFetch (client)
src/lib/auth/          requireUser/optionalUser, quotas               src/lib/plans.ts  PLAN_LIMITS (free/pro)
src/lib/data/          Firestore repositories (server-only) + schema.ts (zod, single source of types)
src/lib/judge/         assemble, stdin, human, checkers, service, budget, judge0/local backends
src/lib/ai/            models.ts (MODEL_POLICY), client.ts (aiCall/aiStream), features, generate, drivers, prompts/
src/lib/practice/      mastery, SRS, recommender, rating, streaks, interview     src/lib/rooms/  room engines
src/lib/trace/         visualizer: tracers (python/, js/), trace format, replay, shapes, analyze (events, call tree,
                       stops), captions, predict, condition, roles, layout — all pure + unit-tested
src/components/workspace/  the problem page (Layout, Code, Console, Trace, TopBar, hooks…); Trace/stage/* = visualizer views
src/components/design/     motion kit, charts, 3D           src/components/ui/  shadcn primitives
src/store/             zustand: workspace, trace, me, settings, session, room
src/jobs/              daily-challenge, leaderboard-snapshot, pregen
firebase/              firestore.rules (deny-all to clients), firestore.indexes.json
public/trace/python-worker.js   static module worker for Pyodide (see gotchas)
```

## Conventions that matter
- **API routes** always go through `handler()` (`src/lib/api/handler.ts`): `{ evt, body?/query? (zod), auth?,
  feature?, admin? }`. Throw `ApiError.*` (`notFound`, `quotaExceeded`, `paymentRequired`, …); the wrapper turns
  it into `{ error: { code, message } }`. Quota: `feature` asserts, call `consumeQuota()` after success.
  Example: `src/app/api/run/route.ts`. Long routes set `export const maxDuration`.
- **Auth**: client calls via `apiFetch` (attaches the Firebase ID token). Never accept a `userId` from the client.
- **Firestore is server-only.** The browser initialises Auth only; rules are deny-all. Data modules start with
  `import "server-only"`. Never import runtime values from `src/lib/data/schema.ts` (it pulls firebase-admin
  `Timestamp`) into client code — use `@/types` or local enums.
- **Model ids appear only in `src/lib/ai/models.ts`** (`MODEL_POLICY` per purpose, Luna-first per D-03; since
  2026-11-30 `LUNA = gpt-6-luna`, `TERRA = gpt-6.1-terra`, `SOL = gpt-6.2-sol`, `ASTRA = gpt-6.2-astra`; old `gpt-5.6-*`
  ids stay valid for `AI_MODEL_OVERRIDE_*` rollback). Scripts import the constants, never literals. New AI
  feature = new purpose + `FeatureKey` + `PLAN_LIMITS` entry + restricted-session guard (no AI during interviews
  / active rooms: `assertNotInActiveInterview`, `assertNotInActiveRoom`).
- **Judge0 budget is tiny** (RapidAPI free tier ≈ 45–50 batches/day for the whole app, D-05). One Run/Submit = one
  batch (≤ 6 cases). Background work must be marked `asBackground()` and yields to users. Prefer in-browser
  execution (visualizer) or `JUDGE_BACKEND=local` for development.
- **Hidden tests and drivers never reach the browser** (exception: `GET /api/problems/:id/driver` for
  python/javascript, used by the visualizer; drivers contain no expected outputs).
- **Visualizer**: traces are real execution, never AI-simulated; AI only narrates (`trace_explain`, quota
  `visualizeExplain`). Captions / predict questions are deterministic from the trace. Visualizer code (incl.
  framer-motion) is lazy-loaded — workspace initial JS must not grow. Step `i` shows the state *before* its line;
  its events/reads/compares describe what step `i-1`'s line did. Stage views read `StageContext`; tween only on
  single steps (`moveKind === "step"`), never on jumps or with reduced motion.
- **Styling**: tokens in `src/app/globals.css` (`@theme inline`, `:root`/`.dark`, brand indigo→cyan), dark default
  via next-themes. Motion kit `src/components/design/motion.tsx` is CSS-based (framer-free); framer-motion only in
  lazy-loaded `motion-fx.tsx`. Respect `prefers-reduced-motion`. Docs in module 05 still say framer — the code wins.
- **Tests** sit next to code (`*.test.ts`), vitest node env, `server-only` stubbed (`src/test/server-only-stub.ts`).
  Keep logic in pure helpers so it is testable without Firestore.
- Client data cache is home-grown (`src/lib/app/query.ts`, `useSyncExternalStore`), not SWR/React Query.

## Workflow (from the master plan)
- Feature work on `module/0N-short-name` (or a topic branch); conventional commits with scope
  (`feat(module-07): …`, `fix(rooms): …`, `docs(module-06): …`, `chore: …`), descriptive bodies.
- Definition of Done: tasks ticked or deferred with a reason → `npm run build` green, 0 TS/ESLint errors → browser
  checklist (desktop + mobile, dark + light) in the Browser pane on `dev-local` → no console errors → no secrets in
  `.next/static` (`grep -r "OPENAI\|RAPIDAPI_KEY" .next/static`) → update module header, status log, `STATUS.md` →
  merge `--no-ff` into `main`, rebuild, push, record the SHA in a docs commit.
- Never commit `.env*`, `firebase/*-adminsdk-*.json`, or `backups/`. Don't open `.env*` files.

## Env (names only — see `src/lib/env.ts`)
Server: `OPENAI_API_KEY`, `FIREBASE_SERVICE_ACCOUNT_KEY|_PATH`, `CQ_PAYMENT_GATEWAY_URL`, `CQ_PAYMENT_GATEWAY_KEY`,
`RAPIDAPI_KEY`, `JUDGE0_BASE_URL`, `JUDGE0_HOST_HEADER`, `JUDGE0_AUTH_TOKEN`, `JUDGE0_DAILY_CAP`, `JUDGE_BACKEND`,
`ADMIN_UIDS`, `CRON_SECRET`, `PREGEN_*`, `AI_MODEL_OVERRIDE_<PURPOSE>`, `AI_REASONING_OVERRIDE_<PURPOSE>`,
`JUDGE0_TRACE_DAILY_CAP` (Java visualizer runs/day, app-wide), `JAVA17_HOME` (local judge).
Client: `NEXT_PUBLIC_FIREBASE_*`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_GA_ID`.
Missing `RAPIDAPI_KEY` only warns; Run/Submit then return 503.

## Gotchas
- Pyodide is self-hosted: `scripts/copy-pyodide.mjs` (npm `predev` / `prebuild`) copies `node_modules/pyodide` into
  `public/pyodide/v<version>/` (gitignored, lint-ignored). Bump `PYODIDE_VERSION` in `public/trace/python-worker.js`
  together with the package or the copy step fails on purpose.
- `requireUser` no longer calls `verifyIdToken(token, true)`: revocation/disabled state is cached per uid for 5 min
  (`src/lib/auth/revocation.ts`; admins always fresh).
- Submit reads/writes `problems/{id}/stats/perf` (counts, Beats-% samples, rating mirror) inside its transaction —
  not the problem doc. Room polls read `rooms/{id}/meta/roster` — keep it updated in the same batch as member writes.
- Judging is deadline-bound (`runCases` 50 s; retry only with ≥ 15 s left) — keep route `maxDuration` ≥ 60.
- Dependency pins in `overrides`: `monaco-editor` 0.55.1 (0.58 changed its ESM layout), patched `dompurify`,
  `@grpc/grpc-js`, `katex`. Keep `npm audit --omit=dev` at 0.
- SEO: `/problems/[slug]` is a server-rendered public page for signed-out visitors / crawlers (`ProblemGate`);
  signed-in areas are `noindex` via `(app)/layout.tsx`; `robots.ts` / `sitemap.ts` at the app root.
- Turbopack emits classic workers and Pyodide refuses them → the Python tracer runs from the static module worker
  `public/trace/python-worker.js`; the JS tracer uses a normal bundled worker (`src/lib/trace/worker.ts`).
- A stale Turbopack CSS chunk can hide new styles until a recompile — restart dev before debugging "missing" CSS.
- `src/lib/firebase-admin.ts` keeps a `globalThis` singleton so HMR doesn't re-init Firestore.
- Local env: `vercel link --scope avinash-anchals-projects` + `vercel env pull .env.local --environment=production`. Pulled "Sensitive"
  values arrive as `[SENSITIVE]` (set a local `CRON_SECRET` ≥ 16 chars). dotenv expands the `\n` escapes of
  `FIREBASE_SERVICE_ACCOUNT_KEY`; `parseServiceAccountJson` repairs that, but locally prefer
  `FIREBASE_SERVICE_ACCOUNT_PATH=firebase/<…-adminsdk-…>.json` (gitignored). The key wins over the path when both are set.
- Missing composite index → `src/lib/data/_firestore.ts` falls back to in-memory filtering and logs
  `firestore.missing_index`; add the index to `firebase/firestore.indexes.json` and `npm run db:deploy`.
- Two `ApiError` classes exist: client (`src/lib/api-client.ts`) and server (`src/lib/api/errors.ts`).
- Rooms use polling (3 s lobby / 5 s arena), not Firestore listeners (D-16).
- Recommendations follow the **project** (D-25): its focus topics bound recommendations, warm-ups, redirects and reused
  pool problems (`fitsTopicScope` in `practice/topics.ts`); its goal/level (not the profile) drive difficulty.
- Java is traced on the judge (D-27): `src/lib/trace/java/instrument.ts` inserts `AbTrace.enter/line/ret/exit` calls
  (java-parser, server-only, ESM → loaded with dynamic `import()`, never adds line breaks), `runtime.ts` is the Java
  `AbTrace` class (reflection heap, same delta format), `POST /api/problems/:id/trace` runs it as ONE Judge0 *single*
  submission (separate RapidAPI quota from Run/Submit batches; app-wide cap `JUDGE0_TRACE_DAILY_CAP`, default 40;
  plan quota `visualizeJava`). A JDI debugger cannot work there: the sandbox has no network, not even loopback.
  `java.test.ts` compiles/runs real programs on the local JDK 17. C++ is still not traceable.
- Python tracer rewrites the student's AST (`_ab_rd/_ab_ra/_ab_get/_ab_cmp`): helper names must not start with `__`
  (class-body name mangling). Python reports closure variables as locals — use `Step.params` for real call arguments.
- In dev, React StrictMode runs effects twice: a second `runTrace` cancels the first (`TraceRunError("Cancelled")`) —
  ignore that error rather than showing it.
- The Browser pane only reaches the port `preview_start` assigns; launch configs should honour `${PORT}`.
