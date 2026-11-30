import { afterEach, describe, expect, it } from "vitest";
import { GENERATE_BUDGET, LUNA, MODEL_POLICY, MODEL_PRICES, REPAIR_LADDER, estimateCost, generationPolicyFor, modelFor, repairEffortFor } from "./models";

describe("models", () => {
  afterEach(() => { delete process.env.AI_MODEL_OVERRIDE_GENERATE; });

  it("prices a typical Luna generation call under 1 cent", () => {
    const usd = estimateCost(LUNA, { inputTokens: 1600, cachedTokens: 1100, outputTokens: 6000, reasoningTokens: 2500 });
    expect(usd).toBeCloseTo((500 * 0.1 + 1100 * 0.01 + 6000 * 0.5) / 1e6, 6);
    expect(usd).toBeLessThan(0.01);
  });

  it("applies the batch discount", () => {
    const full = estimateCost(LUNA, { inputTokens: 1000, cachedTokens: 0, outputTokens: 1000, reasoningTokens: 0 });
    expect(estimateCost(LUNA, { inputTokens: 1000, cachedTokens: 0, outputTokens: 1000, reasoningTokens: 0 }, 0.5)).toBeCloseTo(full / 2, 9);
  });

  it("uses the policy model unless a known override is set", () => {
    expect(modelFor("generate")).toBe(MODEL_POLICY.generate.model);
    process.env.AI_MODEL_OVERRIDE_GENERATE = "gpt-6.1-terra";
    expect(modelFor("generate")).toBe("gpt-6.1-terra");
    // the previous generation stays available as a per-purpose rollback
    process.env.AI_MODEL_OVERRIDE_GENERATE = "gpt-5.6-luna";
    expect(modelFor("generate")).toBe("gpt-5.6-luna");
    process.env.AI_MODEL_OVERRIDE_GENERATE = "not-a-model";
    expect(modelFor("generate")).toBe(MODEL_POLICY.generate.model);
  });

  it("every policy model has a price", () => {
    for (const p of Object.values(MODEL_POLICY)) expect(MODEL_PRICES[p.model]).toBeDefined();
  });

  it("defaults every text purpose to the newest Luna and repairs on Luna then Terra", () => {
    for (const [purpose, p] of Object.entries(MODEL_POLICY)) if (purpose !== "embed") expect(p.model).toBe("gpt-6-luna");
    expect(REPAIR_LADDER.map((r) => r.model)).toEqual(["gpt-6-luna", "gpt-6.1-terra"]);
    expect(repairEffortFor("static", REPAIR_LADDER[0])).toBe("medium");
    expect(repairEffortFor("judge", REPAIR_LADDER[1])).toBe("medium");
  });
  it("gives Hard generation enough output budget for long reasoning, also under an effort override", () => {
    expect(generationPolicyFor("Easy")).toEqual({ reasoning: "medium", maxOutputTokens: 12000 });
    expect(generationPolicyFor("Medium")).toEqual({ reasoning: "high", maxOutputTokens: 14000 });
    expect(generationPolicyFor("Hard")).toEqual({ reasoning: "high", maxOutputTokens: 24000 });
    expect(MODEL_POLICY.generate.maxOutputTokens).toBe(Math.max(...Object.values(GENERATE_BUDGET)));
    process.env.AI_REASONING_OVERRIDE_GENERATE = "xhigh";
    try {
      expect(generationPolicyFor("Hard")).toEqual({ reasoning: "xhigh", maxOutputTokens: 24000 });
      expect(generationPolicyFor("Easy")).toEqual({ reasoning: "xhigh", maxOutputTokens: 24000 });
    } finally {
      delete process.env.AI_REASONING_OVERRIDE_GENERATE;
    }
  });
});
