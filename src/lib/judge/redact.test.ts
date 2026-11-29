/** Hidden tests never reach the browser (Master Plan §2) + judging deadline (both from the 2026-11-30 review). */
import { describe, expect, it } from "vitest";
import { canRetry, JUDGE_DEADLINE_MS, RETRY_MIN_MS, redactFailedCase, redactForClient } from "@/lib/judge/service";
import type { JudgeResult } from "@/lib/judge/types";

const result = (index: number): JudgeResult => ({
  verdict: "WA", passed: index, total: 5, runtimeMs: 10, memoryKb: 100, compileOutput: null, language: "python",
  failedCase: { index, input: "3\n1 2 3", expected: "6", actual: "5", stderr: "debug: 1 2 3", passed: false, status: "WA", timeMs: 1, memoryKb: 1, compileOutput: null },
  cases: [],
} as unknown as JudgeResult);

describe("hidden test redaction", () => {
  it("keeps a visible (sample) failed case intact", () => {
    const r = redactForClient(result(1), 2);
    expect(r.failedCase).toMatchObject({ index: 1, input: "3\n1 2 3", expected: "6", actual: "5", stderr: "debug: 1 2 3", hidden: false, status: "WA" });
    expect("cases" in r).toBe(false);
  });
  it("blanks input, expected, actual AND stderr of a hidden failed case (stderr can echo the input)", () => {
    const r = redactForClient(result(3), 2);
    expect(r.failedCase).toMatchObject({ index: 3, input: "", expected: "", actual: "", stderr: "", hidden: true, status: "WA" });
  });
  it("redacts stored legacy cases the same way and never trusts an unknown sample count", () => {
    expect(redactFailedCase({ index: 0, input: "x", expected: "y", actual: "z", stderr: "s" }, 0)).toMatchObject({ input: "", hidden: true });
    expect(redactFailedCase({ index: 0, input: "x", expected: null, actual: "z" }, 1)).toMatchObject({ input: "x", expected: "", stderr: "", hidden: false });
  });
  it("only no failed case → null", () => {
    expect(redactForClient({ ...result(0), failedCase: null, verdict: "AC" } as JudgeResult, 2).failedCase).toBeNull();
  });
});

describe("judging deadline", () => {
  it("retries internal errors only when the retry still fits before the route limit", () => {
    const start = 1_000_000, deadline = start + JUDGE_DEADLINE_MS;
    expect(canRetry(start + 10_000, deadline)).toBe(true);
    expect(canRetry(deadline - RETRY_MIN_MS, deadline)).toBe(true);
    expect(canRetry(deadline - RETRY_MIN_MS + 1, deadline)).toBe(false);
    expect(JUDGE_DEADLINE_MS).toBeLessThan(60_000);
  });
});
