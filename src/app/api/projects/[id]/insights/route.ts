import { z } from "zod";
import { handler } from "@/lib/api/handler";
import * as projects from "@/lib/data/projects";
import { generateInsights } from "@/lib/ai/features";

export const maxDuration = 60;
const FRESH_MS = 10 * 60_000;
/** Learners may force a rebuild once the plan is a minute old (admins any time); each rebuild is one small Luna call. */
const FORCE_MIN_AGE_MS = 60_000;
const BodySchema = z.object({ force: z.boolean().optional() });

/** Creates (or regenerates) the AI study plan stored on `projects.insights`. Cached for 10 minutes unless `force`. */
export const POST = handler({ evt: "projects.insights", body: BodySchema }, async ({ user, body, params }) => {
  const project = await projects.getOwned(params.id, user.uid);
  const existing = project.insights as (Record<string, unknown> & { generatedAt?: { toMillis(): number } }) | null;
  const generatedAt = existing?.generatedAt && typeof existing.generatedAt.toMillis === "function" ? existing.generatedAt.toMillis() : 0;
  const age = Date.now() - generatedAt;
  const forced = body.force && (user.isAdmin || age >= FORCE_MIN_AGE_MS);
  if (existing && !forced && age < FRESH_MS) {
    const { generatedAt: _g, ...rest } = existing;
    return { insights: rest, cached: true, ...(body.force ? { retryAfterSec: Math.max(1, Math.ceil((FORCE_MIN_AGE_MS - age) / 1000)) } : {}) };
  }
  const { insights, costUsd } = await generateInsights(project, user.uid);
  return { insights, cached: false, ...(user.isAdmin ? { costUsd } : {}) };
});
