import { describe, expect, it } from "vitest";
import { parseServiceAccountJson } from "./service-account";

const KEY = { type: "service_account", project_id: "demo-project", private_key: "-----BEGIN PRIVATE KEY-----\nAAA\nBBB\n-----END PRIVATE KEY-----\n", client_email: "x@demo-project.iam.gserviceaccount.com" };

describe("parseServiceAccountJson", () => {
  it("parses one-line JSON as stored in Vercel", () => {
    expect(parseServiceAccountJson(JSON.stringify(KEY))).toEqual(KEY);
  });

  it("parses pretty-printed JSON", () => {
    expect(parseServiceAccountJson(`\n${JSON.stringify(KEY, null, 2)}\n`)).toEqual(KEY);
  });

  it("repairs a key whose \\n escapes were expanded by dotenv (vercel env pull)", () => {
    const expanded = JSON.stringify(KEY).replace(/\\n/g, "\n");
    expect(() => JSON.parse(expanded)).toThrow();
    expect(parseServiceAccountJson(expanded)).toEqual(KEY);
  });

  it("rejects garbage without echoing the value", () => {
    const secret = "not-json-SECRET-VALUE";
    expect(() => parseServiceAccountJson(secret)).toThrow(/not valid JSON/);
    try { parseServiceAccountJson(secret); } catch (e) { expect((e as Error).message).not.toContain("SECRET"); }
  });
});
