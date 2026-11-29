/** `handler()` error mapping: one envelope `{ error: { code, message } }` for every failure. */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
vi.mock("@/lib/auth/requireUser", () => ({ requireUser: vi.fn(), optionalUser: vi.fn(async () => null) }));
import { handler } from "@/lib/api/handler";
import { ApiError } from "@/lib/api/errors";

const req = (body?: unknown, url = "http://x/api/t") => new Request(url, body === undefined ? {} : { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body), headers: { "content-type": "application/json" } });
const quiet = () => { vi.spyOn(console, "info").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); };

describe("handler()", () => {
  it("returns the handler's object as JSON (200)", async () => {
    quiet();
    const res = await handler({ evt: "t", auth: "none" }, async () => ({ ok: 1 }))(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: 1 });
  });
  it("passes a Response through untouched (headers kept)", async () => {
    const res = await handler({ evt: "t", auth: "none" }, async () => new Response("x", { status: 201, headers: { "cache-control": "public" } }))(req());
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("public");
  });
  it("maps zod validation failures to 400 VALIDATION", async () => {
    quiet();
    const res = await handler({ evt: "t", auth: "none", body: z.object({ n: z.number() }) }, async () => ({}))(req({ n: "nope" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error.code).toBe("VALIDATION");
  });
  it("maps invalid JSON to 400 VALIDATION", async () => {
    quiet();
    const res = await handler({ evt: "t", auth: "none", body: z.object({}) }, async () => ({}))(req("{not json"));
    expect(res.status).toBe(400);
  });
  it("maps ApiError to its status and code", async () => {
    quiet();
    const res = await handler({ evt: "t", auth: "none" }, async () => { throw new ApiError(409, "USE_CONTEST_ARENA", "use the arena"); })(req());
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: { code: "USE_CONTEST_ARENA", message: "use the arena" } });
  });
  it("hides unexpected errors behind 500 INTERNAL", async () => {
    quiet();
    const res = await handler({ evt: "t", auth: "none" }, async () => { throw new Error("db password is hunter2"); })(req());
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error.code).toBe("INTERNAL");
    expect(JSON.stringify(body)).not.toContain("hunter2");
  });
});
