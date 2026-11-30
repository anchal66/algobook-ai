/**
 * A project's calendar position (project header + dashboard card). Days are calendar days in the viewer's timezone:
 * the day a project is created is "Day 1", the next local midnight starts "Day 2" (not 24 h after creation).
 * `daysLeft` counts today, so "Day 1 of 30" has 30 days left and the last day has 1; after it the project has ended.
 */
export interface ProjectTimeline { day: number; durationDays: number; daysLeft: number; ended: boolean; pct: number }

function localDayNumber(ms: number): number {
  const d = new Date(ms);
  return Math.round(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86_400_000);
}

export function projectTimeline(createdAt: string | number | Date, durationDays: number, now: number): ProjectTimeline {
  const total = Math.max(1, Math.round(durationDays) || 1);
  const created = new Date(createdAt).getTime();
  const elapsed = Number.isFinite(created) ? Math.max(0, localDayNumber(now) - localDayNumber(created)) : 0;
  const day = elapsed + 1;
  const ended = day > total;
  return { day: Math.min(day, total), durationDays: total, daysLeft: ended ? 0 : total - day + 1, ended, pct: ended ? 100 : Math.round(((day - 1) / total) * 100) };
}

/** "Day 3 of 30" + "28 days left" / "Last day"; after the last day "30-day plan" + "Ended". */
export function timelineLabels(t: ProjectTimeline): { day: string; left: string } {
  if (t.ended) return { day: `${t.durationDays}-day plan`, left: "Ended" };
  return { day: `Day ${t.day} of ${t.durationDays}`, left: t.daysLeft === 1 ? "Last day" : `${t.daysLeft} days left` };
}

/** Activity is stored per calendar year: a project that crosses New Year needs both years. */
export function yearsSpanned(createdAt: string, now: Date = new Date()): number[] {
  const start = new Date(createdAt).getFullYear();
  const end = now.getFullYear();
  if (!Number.isFinite(start) || start > end) return [end];
  const years: number[] = [];
  for (let y = Math.max(start, end - 4); y <= end; y++) years.push(y);
  return years;
}
