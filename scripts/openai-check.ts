/** Checks the OpenAI key: access to the policy models (models.ts) and whether the account can bill a 1-token request. `npm run openai:check` */
import "./_bootstrap";
import OpenAI from "openai";
import { LUNA, TERRA } from "../src/lib/ai/models";

async function main() {
  const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY, maxRetries: 0 });
  for (const id of [LUNA, TERRA]) {
    try { const m = await client.models.retrieve(id); console.log(`models: ok (${m.id})`); } catch (e) { console.log(`models: FAIL ${id} — ${(e as Error).message}`); }
  }
  try {
    const r = await client.responses.create({ model: LUNA, input: "Reply with OK.", max_output_tokens: 16, reasoning: { effort: "none" }, store: false });
    console.log(`billing: ok — reply "${r.output_text.trim()}"`);
  } catch (e) {
    const err = e as { status?: number; code?: string; message?: string };
    console.log(`billing: FAIL status=${err.status} code=${err.code} message=${err.message?.slice(0, 160)}`);
  }
}
main();
