import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";
import * as submissions from "@/lib/data/submissions";
import * as problems from "@/lib/data/problems";
import { serialize } from "@/lib/data/schema";
import { redactFailedCase } from "@/lib/judge/service";

/** Includes the code and the first failed case (hidden test data redacted — also for submissions stored before 2026-11-30). */
export const GET = handler({ evt: "submissions.get" }, async ({ user, params }) => {
  const s = await submissions.get(params.id, user.uid);
  if (!s) throw ApiError.notFound("Submission not found");
  let failedCase = s.failedCase;
  if (failedCase && failedCase.hidden === undefined) {
    const p = await problems.resolve(s.problemId);
    // unknown problem: treat as hidden (never leak)
    failedCase = redactFailedCase(failedCase, p ? p.sampleTests.length : 0);
  }
  return { submission: serialize({ ...s, failedCase }) };
});
