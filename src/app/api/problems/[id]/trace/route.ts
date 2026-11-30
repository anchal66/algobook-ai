import { z } from "zod";
import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import * as problems from "@/lib/data/problems";
import { consumeQuota } from "@/lib/auth/quotas";
import { LANGUAGES } from "@/lib/judge/languages";
import { JUDGE0_STATUS, runSingle } from "@/lib/judge/judge0";
import { assembleJavaTrace, JavaTraceOutputError, parseJavaTraceOutput, userCompileError } from "@/lib/trace/java/assemble";
import { JavaInstrumentError } from "@/lib/trace/java/instrument";

export const maxDuration = 60;

const BodySchema = z.object({
  language: z.literal("java"),
  code: z.string().min(1).max(60_000),
  stdin: z.string().max(20_000),
});

/**
 * Java visualizer (2026-11-30): instruments the learner's code, runs it with the problem's driver on the judge as one
 * single submission (JDK 17), and returns the trace. Python/JavaScript trace in the browser and never call this.
 * Quota `visualizeJava` is only spent when a trace comes back; syntax/compile errors are free.
 */
export const POST = handler({ evt: "problems.trace", feature: "visualizeJava", body: BodySchema }, async ({ user, body, params }) => {
  const p = await problems.resolve(params.id);
  if (!p || p.status === "draft") throw ApiError.notFound("Problem not found");
  if (!p.languages.includes("java")) throw new ApiError(409, "LANGUAGE_NOT_READY", "Java is not available for this problem yet");
  const driver = (await problems.getDrivers(p.id))?.drivers.java;
  if (!driver) throw new ApiError(409, "LANGUAGE_NOT_READY", "Java is not available for this problem yet");

  let program;
  try {
    program = await assembleJavaTrace(body.code, driver);
  } catch (e) {
    if (e instanceof JavaInstrumentError) throw new ApiError(422, "TRACE_SYNTAX", e.message, { line: e.line });
    throw e;
  }

  const raw = await runSingle({
    source_code: program.source, language_id: LANGUAGES.java.id, stdin: body.stdin,
    cpu_time_limit: 10, wall_time_limit: 20, memory_limit: 512_000, max_file_size: 20_480,
  });
  if (raw.status.id === JUDGE0_STATUS.COMPILATION_ERROR) {
    const ce = userCompileError(raw.compile_output ?? "", program.userLines);
    if (ce.line === null) console.error(JSON.stringify({ evt: "trace.java.compile_internal", problemId: p.id, output: (raw.compile_output ?? "").slice(0, 2000) }));
    throw new ApiError(422, "TRACE_COMPILE", ce.message, { line: ce.line });
  }
  if (raw.status.id === JUDGE0_STATUS.TLE) throw new ApiError(422, "TRACE_TIMEOUT", "Your code ran for too long on the judge — try a smaller input, or check for a loop that never ends.");

  let trace;
  try {
    trace = parseJavaTraceOutput(raw.stdout ?? "");
  } catch (e) {
    if (e instanceof JavaTraceOutputError) {
      console.error(JSON.stringify({ evt: "trace.java.no_output", problemId: p.id, status: raw.status, stderr: (raw.stderr ?? "").slice(0, 1000), message: raw.message }));
      throw new ApiError(422, "TRACE_FAILED", raw.status.id === JUDGE0_STATUS.INTERNAL_ERROR ? "The judge is busy right now — try Visualize again in a moment." : e.message);
    }
    throw e;
  }
  await consumeQuota(user.uid, "visualizeJava");
  return { trace };
});
