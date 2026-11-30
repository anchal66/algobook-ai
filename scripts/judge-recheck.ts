/**
 * Re-runs stored reference solutions against every sample + hidden test (read-only; nothing is written).
 * Use after a runtime change (e.g. Java 13 → 17) to prove existing problems still pass.
 *
 *   npm run judge:recheck -- --lang java [--limit 20] [--id <problemId>]       # backend from JUDGE_BACKEND
 *   JUDGE_BACKEND=local npm run judge:recheck -- --lang java                     # free: host toolchain
 *
 * Each problem is one judge batch on Judge0 — keep --limit small there (≈ 45 batches/day for the whole app).
 */
import { args } from "./_bootstrap";
import { getAdminDb } from "../src/lib/firebase-admin";
import * as problems from "../src/lib/data/problems";
import { verifyReference } from "../src/lib/judge/service";
import type { Language } from "../src/lib/data/schema";

async function main() {
  const a = args();
  const lang = String(a.lang ?? "java") as Language;
  const limit = a.limit ? Number(a.limit) : Infinity;
  const db = getAdminDb();
  const ids = a.id ? [String(a.id)] : (await db.collection("problems").where("status", "==", "verified").select("languages").get()).docs
    .filter((d) => ((d.data().languages as string[]) ?? []).includes(lang)).map((d) => d.id);
  console.log(`backend=${process.env.JUDGE_BACKEND ?? "judge0"} lang=${lang} problems=${Math.min(ids.length, limit)}/${ids.length}`);
  let ok = 0, fail = 0, skipped = 0;
  const failures: string[] = [];
  for (const id of ids.slice(0, Number.isFinite(limit) ? limit : undefined)) {
    const p = await problems.getPublic(id);
    const [tests, drivers] = await Promise.all([problems.getPrivateTests(id), problems.getDrivers(id)]);
    const reference = (tests as unknown as { referenceSolution?: Record<string, string> } | null)?.referenceSolution?.[lang];
    if (!p || !tests || !drivers || !reference || !drivers.drivers[lang]) { skipped++; continue; }
    const r = await verifyReference({ id, checker: p.checker, limits: p.limits, sampleTests: p.sampleTests, hiddenTests: tests.hiddenTests, drivers: drivers.drivers }, lang, reference);
    if (r.verdict === "AC") ok++;
    else { fail++; failures.push(`${id} "${p.title}": ${r.verdict} ${r.passed}/${r.total}${r.compileOutput ? ` — ${r.compileOutput.slice(0, 200).replace(/\s+/g, " ")}` : ""}`); }
    if ((ok + fail) % 25 === 0) console.log(`  … ${ok + fail} checked (${fail} failing)`);
  }
  console.log(`RESULT ok=${ok} fail=${fail} skipped=${skipped}`);
  for (const f of failures) console.log("  FAIL " + f);
  process.exit(fail ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
