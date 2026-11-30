/**
 * AI model policy and prices (Master Plan §7). The ONLY place model ids may appear.
 * `AI_MODEL_OVERRIDE_<PURPOSE>` (e.g. AI_MODEL_OVERRIDE_GENERATE=gpt-6.1-terra) overrides per purpose.
 *
 * 2026-11-30: moved to OpenAI's newest family members (developers.openai.com/api/docs/models + /pricing):
 * gpt-6-luna (default, half the price of gpt-5.6-luna), gpt-6.1-terra, gpt-6.2-sol, gpt-6.2-astra. The previous
 * ids stay known so an env override can roll back per purpose and logged usage keeps its price.
 */
export type AiPurpose =
  | "generate" | "repair" | "driver" | "hint3" | "editorial" | "review" | "explain" | "chat" | "complete" | "insights" | "embed" | "trace_explain";

export type ModelId =
  | "gpt-6-luna" | "gpt-6.1-terra" | "gpt-6.2-sol" | "gpt-6.2-astra"
  // previous generation — still served; kept for per-purpose rollback via AI_MODEL_OVERRIDE_* and for pricing old usage logs
  | "gpt-5.6-luna" | "gpt-5.6-terra" | "gpt-5.6-sol" | "gpt-6-astra"
  | "text-embedding-3-small";

/** Current family members (one place to bump on the next release). Sol and Astra reject reasoning effort `none`. */
export const LUNA: ModelId = "gpt-6-luna";
export const TERRA: ModelId = "gpt-6.1-terra";
export const SOL: ModelId = "gpt-6.2-sol";
export const ASTRA: ModelId = "gpt-6.2-astra";
export const EMBED: ModelId = "text-embedding-3-small";
export type ReasoningEffort = "none" | "low" | "medium" | "high" | "xhigh" | "max";
export type Verbosity = "low" | "medium" | "high";

/** USD per 1M tokens. `cached` applies to prompt-cache hits (input side). */
export const MODEL_PRICES: Record<ModelId, { input: number; cached: number; output: number }> = {
  "gpt-6-luna": { input: 0.1, cached: 0.01, output: 0.5 },
  "gpt-6.1-terra": { input: 1, cached: 0.05, output: 5 },
  "gpt-6.2-sol": { input: 2, cached: 0.1, output: 10 },
  "gpt-6.2-astra": { input: 8, cached: 0.4, output: 40 },
  "gpt-5.6-luna": { input: 0.2, cached: 0.02, output: 1.2 },
  "gpt-5.6-terra": { input: 2, cached: 0.2, output: 12 },
  "gpt-5.6-sol": { input: 4, cached: 0.4, output: 20 },
  "gpt-6-astra": { input: 10, cached: 1, output: 50 },
  "text-embedding-3-small": { input: 0.02, cached: 0.02, output: 0 },
};

export interface PurposePolicy {
  model: ModelId;
  reasoning?: ReasoningEffort;
  verbosity?: Verbosity;
  maxOutputTokens: number;
}

export const MODEL_POLICY: Record<AiPurpose, PurposePolicy> = {
  generate: { model: LUNA, reasoning: "high", verbosity: "low", maxOutputTokens: 24000 }, // ceiling (Hard); reasoning tokens count against it — per-difficulty budgets in GENERATE_BUDGET
  repair: { model: LUNA, reasoning: "xhigh", verbosity: "low", maxOutputTokens: 20000 },
  driver: { model: LUNA, reasoning: "medium", verbosity: "low", maxOutputTokens: 8000 },
  hint3: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 1200 },
  explain: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 1200 },
  review: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 2500 },
  editorial: { model: LUNA, reasoning: "medium", verbosity: "medium", maxOutputTokens: 10000 },
  chat: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 1500 },
  complete: { model: LUNA, reasoning: "none", verbosity: "low", maxOutputTokens: 96 },
  insights: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 2500 },
  trace_explain: { model: LUNA, reasoning: "low", verbosity: "low", maxOutputTokens: 400 }, // Module 07 visualizer narration
  embed: { model: EMBED, maxOutputTokens: 0 },
};

/** D-03: repair #1 Luna (effort chosen per feedback, see `repairEffortFor`), repair #2 Terra medium. */
export const REPAIR_LADDER: ReadonlyArray<{ model: ModelId; reasoning: ReasoningEffort }> = [
  { model: LUNA, reasoning: "high" },
  { model: TERRA, reasoning: "medium" },
];
/** Bulk pre-generation never waits on a user: a Terra repair ($0.04) costs 8× a fresh batch generation, so Luna only. */
export const PREGEN_REPAIR_LADDER: ReadonlyArray<{ model: ModelId; reasoning: ReasoningEffort }> = [{ model: LUNA, reasoning: "high" }];

/**
 * Repair effort by what went wrong (audit 2026-09-08): static contract errors (encoding, duplicate sample, class
 * names) are mechanical rewrites — `medium`; judge failures (WA/RE/CE/TLE) get `high`. `xhigh` measured 9k reasoning
 * tokens for a `[0,5,10]` → `3\n0 5 10` fix, which is where repair spend went.
 */
export function repairEffortFor(kind: "static" | "judge", rung: { model: ModelId; reasoning: ReasoningEffort }): ReasoningEffort {
  const override = process.env.AI_REASONING_OVERRIDE_REPAIR;
  if (override && EFFORTS.has(override)) return override as ReasoningEffort;
  if (rung.model !== LUNA && rung.model !== "gpt-5.6-luna") return rung.reasoning;
  return kind === "static" ? "medium" : "high";
}

/**
 * Generation effort/budget by difficulty. Easy problems' failure modes are spec discipline, not reasoning depth
 * (measured `medium` ≈ same verification outcome at ½ cost, ⅓ latency). `AI_REASONING_OVERRIDE_GENERATE` still wins.
 */
export function generationPolicyFor(difficulty: "Easy" | "Medium" | "Hard"): { reasoning: ReasoningEffort; maxOutputTokens: number } {
  const base = reasoningFor("generate") ?? "high";
  const override = process.env.AI_REASONING_OVERRIDE_GENERATE;
  // an override may raise effort beyond what the per-difficulty budgets assume, so it gets the full ceiling
  if (override && EFFORTS.has(override)) return { reasoning: override as ReasoningEffort, maxOutputTokens: MODEL_POLICY.generate.maxOutputTokens };
  return { reasoning: difficulty === "Easy" ? "medium" : base, maxOutputTokens: GENERATE_BUDGET[difficulty] };
}

/**
 * Output budget (reasoning + JSON) per difficulty. Hard was 16k until the 2026-11-30 eval on gpt-6-luna: 2 of 3 Hard
 * generations spent 14.6–16k tokens (mostly reasoning) and were cut off, costing a COMPACT retry (~$0.008, ~2 min).
 * Successful Hard calls used 10–13k, so 24k leaves headroom; tokens are billed only when used.
 */
export const GENERATE_BUDGET = { Easy: 12000, Medium: 14000, Hard: 24000 } as const;

/** Batch API is 50% off list price (Master Plan §7). */
export const BATCH_DISCOUNT = 0.5;

const KNOWN = new Set<string>(Object.keys(MODEL_PRICES));

export function isModelId(x: string): x is ModelId {
  return KNOWN.has(x);
}

const EFFORTS = new Set<string>(["none", "low", "medium", "high", "xhigh", "max"]);
/** `AI_REASONING_OVERRIDE_<PURPOSE>` (experiments / the eval script). */
export function reasoningFor(purpose: AiPurpose): ReasoningEffort | undefined {
  const override = process.env[`AI_REASONING_OVERRIDE_${purpose.toUpperCase()}`];
  if (override && EFFORTS.has(override)) return override as ReasoningEffort;
  return MODEL_POLICY[purpose].reasoning;
}

/** Effective model for a purpose (env override wins when it names a known model). */
export function modelFor(purpose: AiPurpose): ModelId {
  const override = process.env[`AI_MODEL_OVERRIDE_${purpose.toUpperCase()}`];
  if (override && isModelId(override)) return override;
  return MODEL_POLICY[purpose].model;
}

export interface TokenUsage {
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

/** Cost in USD for one call. Output tokens already include reasoning tokens. */
export function estimateCost(model: string, u: TokenUsage, discount = 1): number {
  const p = MODEL_PRICES[model as ModelId] ?? MODEL_PRICES[LUNA];
  const uncached = Math.max(0, u.inputTokens - u.cachedTokens);
  const usd = (uncached * p.input + u.cachedTokens * p.cached + u.outputTokens * p.output) / 1_000_000;
  return Math.round(usd * discount * 1e6) / 1e6;
}
