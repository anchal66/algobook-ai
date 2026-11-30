/**
 * Builds the single `Main.java` the judge runs for a Java trace, and turns the judge's output back into a `Trace`.
 * Layout keeps the student's line numbers recoverable: line 1 = every import, lines 2… = the student's code with its
 * own import lines blanked (so compiler errors map back as `line - 1`), then the driver, the runtime and `Main`.
 */
import { instrumentJava } from "@/lib/trace/java/instrument";
import { JAVA_RUNTIME, JAVA_TRACE_MARKER } from "@/lib/trace/java/runtime";
import type { Trace } from "@/lib/trace/types";

const IMPORT_LINE = /^\s*import\s+(?:static\s+)?[\w.*]+\s*;\s*$/;
const IMPLICIT = ["import java.util.*;", "import java.io.*;", "import java.util.stream.*;"];
/** `public` on any top-level type other than Main (Judge0 compiles one public class per file). */
const PUBLIC_TYPE = /\bpublic\s+(?=(?:final\s+|abstract\s+|static\s+)*(?:class|interface|enum|record)\s+\w+)/g;

export const USER_LINE_OFFSET = 1;

export interface JavaTraceProgram { source: string; userLines: number; hooks: number }

export async function assembleJavaTrace(userCode: string, driverCode: string): Promise<JavaTraceProgram> {
  const imports = new Set(IMPLICIT);
  const userLines = userCode.split("\n");
  const keptUser = userLines.map((l) => { if (IMPORT_LINE.test(l)) { imports.add(l.trim()); return ""; } return l; }).join("\n");
  const inst = await instrumentJava(keptUser);
  const user = inst.code.replace(PUBLIC_TYPE, "");
  const driver = driverCode
    .split("\n").map((l) => { if (IMPORT_LINE.test(l)) { imports.add(l.trim()); return ""; } return l; }).join("\n")
    .replace(/\bMain\b/g, "AbDriverMain")
    .replace(PUBLIC_TYPE, "");
  const main = "public class Main { public static void main(String[] args) { AbTrace.run(() -> AbDriverMain.main(args)); } }";
  const source = [[...imports].join(" "), user, "", "// ---- driver ----", driver, "", JAVA_RUNTIME, main, ""].join("\n");
  return { source, userLines: userLines.length, hooks: inst.hooks };
}

export class JavaTraceOutputError extends Error {
  constructor(message: string, public readonly kind: "compile" | "runtime" | "timeout" | "output", public readonly line: number | null = null) {
    super(message);
    this.name = "JavaTraceOutputError";
  }
}

/** First `Main.java:N: error: …` that points into the student's code, as a 1-based editor line. */
export function userCompileError(compileOutput: string, userLines: number): { line: number | null; message: string } {
  const lines = compileOutput.split("\n");
  for (const l of lines) {
    const m = /Main\.java:(\d+):\s*error:\s*(.*)$/.exec(l);
    if (!m) continue;
    const line = Number(m[1]) - USER_LINE_OFFSET;
    if (line >= 1 && line <= userLines) return { line, message: `Line ${line}: ${m[2]}` };
  }
  return { line: null, message: "Your code doesn't compile — Run it to see the compiler message." };
}

/** Parses the runtime's marker + JSON from the program's stdout. */
export function parseJavaTraceOutput(stdout: string): Trace {
  const at = stdout.lastIndexOf(JAVA_TRACE_MARKER);
  if (at < 0) throw new JavaTraceOutputError("The visualizer produced no trace (the program may have been stopped by the judge).", "output");
  const json = stdout.slice(at + JAVA_TRACE_MARKER.length).trim();
  try {
    return JSON.parse(json) as Trace;
  } catch {
    throw new JavaTraceOutputError("The trace was cut off — try a smaller input.", "output");
  }
}
