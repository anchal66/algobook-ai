/** Integrity-event rate window (pure, unit-tested). Stored on the member doc so the limit holds across instances. */
export const RATE_WINDOW_MS = 60_000;
export const RATE_MAX = 40;

/** The member's event-rate window at `nowMs`: a new window starts once the old one is over (or the clock went back). */
export function eventRateWindow(prev: { windowStart: number; count: number } | undefined, nowMs: number, windowMs = RATE_WINDOW_MS): { windowStart: number; count: number } {
  return prev && nowMs - prev.windowStart < windowMs && nowMs >= prev.windowStart ? { ...prev } : { windowStart: nowMs, count: 0 };
}
