/**
 * Keeps the AI study plan consistent with what the recommender will actually serve (2026-11-30): a project with focus
 * topics only lists those topics (plus helper techniques that ride along with them) in its key topics and weekly plan,
 * and "Learn the basics" plans no Hard problems (the recommender never serves Hard for that goal). Pure.
 */
import { HELPER_TOPICS, normalizeTags, type CoreTopic } from "@/lib/practice/topics";
import type { Insights } from "@/lib/ai/schemas";

export function alignInsightsWithProject(data: Insights, project: { selectedTopics: string[]; goalType: string }): Insights {
  const out: Insights = { ...data, weeklyPlan: data.weeklyPlan.map((w) => ({ ...w, focus: [...w.focus] })), keyTopics: [...data.keyTopics] };
  const focus = normalizeTags(project.selectedTopics);
  if (focus.length) {
    const allowed = new Set<CoreTopic>([...focus, ...HELPER_TOPICS]);
    const keep = (topics: string[]) => normalizeTags(topics).filter((t) => allowed.has(t));
    out.keyTopics = [...new Set<string>([...focus, ...keep(data.keyTopics)])].slice(0, 8);
    out.weeklyPlan = out.weeklyPlan.map((w, i) => {
      const kept = keep(w.focus);
      const anchor = kept.find((t) => focus.includes(t)) ?? focus[i % focus.length];
      return { ...w, focus: [...new Set<string>([anchor, ...kept])].slice(0, 4) };
    });
  }
  if (project.goalType === "learn-basics" && out.hardCount > 0) {
    out.mediumCount += out.hardCount;
    out.hardCount = 0;
  }
  out.totalRecommended = out.easyCount + out.mediumCount + out.hardCount;
  return out;
}
