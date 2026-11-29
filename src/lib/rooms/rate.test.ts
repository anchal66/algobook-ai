import { describe, expect, it } from "vitest";
import { eventRateWindow, RATE_WINDOW_MS } from "@/lib/rooms/rate";

describe("integrity event rate window", () => {
  it("keeps counting inside the window and resets after it", () => {
    expect(eventRateWindow(undefined, 1000)).toEqual({ windowStart: 1000, count: 0 });
    expect(eventRateWindow({ windowStart: 1000, count: 7 }, 1000 + RATE_WINDOW_MS - 1)).toEqual({ windowStart: 1000, count: 7 });
    expect(eventRateWindow({ windowStart: 1000, count: 7 }, 1000 + RATE_WINDOW_MS)).toEqual({ windowStart: 1000 + RATE_WINDOW_MS, count: 0 });
  });
  it("a clock that went backwards starts a fresh window", () => {
    expect(eventRateWindow({ windowStart: 5000, count: 3 }, 4000)).toEqual({ windowStart: 4000, count: 0 });
  });
});
