# Review fixes + SEO (2026-11-30)

Owner-supplied code review (security, correctness, cost, visualizer) plus "implement very good SEO". Every item was
re-verified against the code before changing it. Shipped together with Module 08 on `module/08-visualizer-v2`.

## High — security & integrity
| # | Finding | Verified | Fix |
|---|---|---|---|
| 1 | Inline completion works in interviews / live contests | yes | `assertNoRestrictedSession(uid, problemId?)` in `/api/ai/complete`; without a problem id any active session blocks; client stops after a 403 for that problem |
| 2 | Room run/submit caps and hidden verdicts bypassable via `/api/run` · `/api/submit` | yes | `assertNotLiveContestProblem` → 409 `USE_CONTEST_ARENA` while the caller's room is running/finalising; `/api/run` also rejects drafts |
| 3 | next / zod behind security fixes | yes | next 16.4.6, zod 4.6.7, firebase-admin 14.5.1; overrides `@grpc/grpc-js` ^1.14.7, `katex` → top-level 0.18.7, `dompurify` ^3.5.0, `monaco-editor` pinned 0.55.1 (0.58 restructures its ESM layout). `npm audit --omit=dev`: 29 → **0** |
| 4 | Hidden test data reaches the browser | yes | `redactFailedCase`: hidden ⇒ input/expected/actual/**stderr** blank (stderr can echo the input); stored already redacted; legacy docs redacted on read; list route drops `failedCase`; UI explains "failed on a hidden test" |

## High — frontend correctness
| # | Finding | Fix |
|---|---|---|
| 6 | Old user's data can return after sign-out | global `epoch` in `src/lib/app/query.ts`, bumped by `clearQueries()` |
| 7 | Trace can land on the wrong problem | `useVisualize` drops results for another problem; workspace cancels traces on problem change; `warmPython` is fire-and-forget (on Visualize hover) |
| 8 | Submissions tab spins forever on error | error state + retry rendered before the loading skeleton |

## Medium
- **Payments**: subscription doc id `tx_<tid>`, create inside a transaction (idempotent under concurrent redirects); early renewal starts at the current end (`subscriptionWindow`). Pure rules in `src/lib/payments.ts`.
- **Submit time / batches**: `runCases` has a 50 s deadline; polling is bounded by it; the internal-error retry (second batch) only runs with ≥ 15 s left.
- **Revocation on every request**: `verifyIdToken(token)` + per-uid cached `tokensValidAfterTime`/`disabled` (5 min; admins always fresh). Trade-off: a revoked session can live ≤ 5 min.
- **Room polling O(N²)**: compact roster doc `rooms/{id}/meta/roster` (≤ 200 entries) maintained with every member write; a poll is 3 reads. "Online" = seen within 85 s (roster `lastSeenAt` throttled to 40 s).
- **Problem doc rewrite per submit**: Beats-% samples + counts + rating mirror moved to `problems/{id}/stats/perf`; the transaction reads that small doc; counters use `FieldValue.increment`; legacy samples migrate on the first submit.
- **Recharts on the dashboard**: inline SVG `Sparkline`; dashboard imports no recharts.
- **Tutor chat re-parse per token**: streamed text flushed ≤ every 100 ms; finished bubbles memoised.
- **Lobby chat skips**: per-room `seq` allocated with the write; polling by cursor; de-dup by id. (Messages from before the deploy have no `seq` and are not shown.)
- **3D hero off-screen**: `frameloop` "never" when off-screen or the tab is hidden.
- **Chat cost tags**: `aiStream` passes `tags`; chat / visualizer explain tagged.

## Visualizer
- Rewrite overhead measured: +10–20 %; the 3,000-step cap is always hit first (< 60 ms natively), so the 5 s limit is not at risk.
- Comparison operands are O(1) and never run user code (Python: `type(len=…)` / `X object`; JS: no `join()`/`toString()`); huge Python ints no longer crash the tracer (> 3000 bits described).
- Text overflow: frames, captions, card headers, maps, DP ribbon wrap; call-tree boxes sized to their label; node labels fitted with "…" + tooltip. Stress fixture `py-long-names`.

## Low
- Security headers + limited CSP (`frame-ancestors`, `object-src`, `base-uri`, `upgrade-insecure-requests`), `poweredByHeader: false`. **Follow-up:** full script-src CSP with nonces.
- Pyodide self-hosted from `public/pyodide/v<version>/` (`scripts/copy-pyodide.mjs`, `predev`/`prebuild`, version-checked, immutable cache); no CDN.
- Integrity-event rate limit stored on the member doc (shared across instances). Contact form already used a Firestore counter.
- `Cache-Control` on `/api/public/stats` (CDN 5 min, SWR 10 min).
- `/api/run` rejects drafts; `.nvmrc` = 24; `set-state-in-effect` 14 → 9 (remaining: localStorage hydration, fetch-on-open and the editorial reset — need signed-in testing).
- Tests added: redaction, judging deadline, budget maths, `resolvePlan`, revocation rule, payment validation + renewal window, `handler()` error mapping, query epoch, rate window, SEO helpers, public problem page.

## SEO
- `robots.txt` (public site only; APIs, dev and signed-in areas disallowed) and `sitemap.xml` (marketing pages + every verified problem, daily).
- `/problems/[slug]`: server-rendered public page (statement, examples, constraints, CTA) for crawlers and signed-out visitors, real title / description / keywords / canonical / Open Graph, `LearningResource` + `BreadcrumbList` JSON-LD; signed-in learners get the workspace (no flash). Hourly ISR; data errors fall back to the workspace.
- Per-route titles/descriptions for every app page; `noindex` for signed-in areas, login, dev, rooms, projects, missing profiles/problems; canonical URLs for marketing pages and public profiles; optional `NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION` / `NEXT_PUBLIC_BING_SITE_VERIFICATION`.

## Verification
`tsc` clean · `vitest` 313 tests (44 files) · lint 0 errors (56 warnings, all pre-existing categories) · `next build` green · browser (`dev-lab`): headers, robots, sitemap, titles/noindex/canonical, self-hosted Pyodide, all 16 visualizer fixtures (output = expected), long-label layout. **Not verifiable here** (no `.env.local`): signed-in flows, payments, rooms end-to-end, live AI calls — check on production after deploy.
