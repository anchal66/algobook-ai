/** Sign-out must never let an in-flight request write the previous user's data back into the cache. */
import { describe, expect, it } from "vitest";
import { clearQueries, load, peekQuery } from "@/lib/app/query";

describe("query cache", () => {
  it("drops results of requests that started before clearQueries()", async () => {
    let resolveOld!: (v: string) => void;
    const old = load("/api/me", () => new Promise<string>((r) => { resolveOld = r; }));
    clearQueries();
    // the new user's request starts and finishes first
    await load("/api/me", async () => "new-user");
    resolveOld("old-user");
    await old;
    expect(peekQuery<string>("/api/me")?.data).toBe("new-user");
  });
  it("a request that starts after clearQueries() is stored normally", async () => {
    clearQueries();
    await load("/api/x", async () => 42);
    expect(peekQuery<number>("/api/x")?.data).toBe(42);
  });
});
