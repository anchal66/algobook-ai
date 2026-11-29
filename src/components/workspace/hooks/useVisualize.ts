"use client";
/** Visualize flow (Module 07 V-07/V-08): build stdin for the chosen case, fetch the driver, trace in the worker, open the Trace tab. */
import { useCallback } from "react";
import { toast } from "sonner";
import { ApiError, getDriver } from "@/lib/workspace/api";
import { fromHuman } from "@/lib/judge/human";
import { cancelTrace, runTrace, TraceRunError, warmPython } from "@/lib/trace/run";
import { track } from "@/lib/analytics";
import { useWorkspace } from "@/store/workspace";
import { useTrace } from "@/store/trace";
import type { Language } from "@/types";

export const VISUALIZABLE: ReadonlySet<Language> = new Set<Language>(["python", "javascript"]);

const driverCache = new Map<string, string>();

export function canVisualize(language: Language): language is "python" | "javascript" {
  return VISUALIZABLE.has(language);
}

export function traceSourceKey(language: string, code: string, caseIndex: number, values: string[]): string {
  return `${language}\u0000${caseIndex}\u0000${values.join("\u0001")}\u0000${code}`;
}

/** Visualize a reference solution instead of the editor's code (Visualizer v2 — works for Java/C++ users too). */
export interface VisualizeReference { code: string; language: "python" | "javascript"; title: string }

export function useVisualize(): { visualize: (caseIndex?: number, reference?: VisualizeReference) => Promise<void> } {
  const visualize = useCallback(async (caseIndexArg?: number, reference?: VisualizeReference) => {
    const ws = useWorkspace.getState();
    const tr = useTrace.getState();
    const { problem, cases } = ws;
    const language = reference?.language ?? ws.language;
    if (!problem) return;
    if (!canVisualize(language)) { toast("Visualize is available for Python and JavaScript"); return; }
    const caseIndex = Math.max(0, Math.min(cases.length - 1, caseIndexArg ?? (ws.consoleTab === "result" ? ws.activeResultCase : ws.activeCase)));
    const c = cases[caseIndex];
    if (!c) return;
    const enc = fromHuman(problem.params, c.values);
    if (!enc.ok) {
      ws.setUi({ consoleTab: "testcase" });
      ws.setActiveCase(caseIndex);
      toast.error("Fix the highlighted test case input first");
      return;
    }
    const code = reference?.code ?? ws.code[language] ?? "";
    ws.setUi({ consoleTab: "trace", maximized: "console" });
    tr.setStatus({ status: "preparing", progress: null, error: null });
    try {
      const key = `${problem.id}:${language}`;
      let driver = driverCache.get(key);
      if (!driver) { driver = (await getDriver(problem.id, language)).driver; driverCache.set(key, driver); }
      tr.setStatus({ status: "loading" });
      const started = Date.now();
      const trace = await runTrace({
        lang: language, user: code, driver, stdin: enc.stdin, expected: c.expected,
        onProgress: (p) => useTrace.getState().setStatus({ status: p.phase === "loading-python" ? "loading" : "running", progress: p }),
      });
      // the learner may have opened another problem while this was tracing: never show it there
      if (useWorkspace.getState().problem?.id !== problem.id) return;
      useTrace.getState().setTrace(trace, caseIndex, traceSourceKey(language, code, caseIndex, c.values), code, reference ? { kind: "reference", title: reference.title } : { kind: "mine" });
      if (trace.divergeAt !== undefined) useTrace.getState().setCursor(trace.divergeAt);
      else if (trace.exception) useTrace.getState().setCursor(trace.exception.step);
      track(reference ? "visualize_reference" : "visualize", { language, steps: trace.steps.length, truncated: String(trace.truncated), ms: Date.now() - started });
    } catch (e) {
      const msg = e instanceof TraceRunError ? e.message : e instanceof ApiError ? (e.code === "LANGUAGE_NOT_READY" ? "This language is still being prepared for the problem." : e.message) : (e as Error)?.message ?? "The visualizer failed";
      const line = e instanceof TraceRunError ? e.line : null;
      if (e instanceof TraceRunError && e.message === "Cancelled") return;
      if (useWorkspace.getState().problem?.id !== problem.id) return;
      useTrace.getState().setStatus({ status: "error", error: { message: msg, line }, progress: null });
    }
  }, []);
  return { visualize };
}

/** Stops a running trace (the workspace calls this when the problem changes or unmounts). */
export function stopVisualize(): void { cancelTrace(); }

/** Starts downloading the Python runtime early (hover on Visualize) so the first Python trace starts sooner. */
export function prewarmVisualizer(language: Language): void { if (language === "python") warmPython(); }

