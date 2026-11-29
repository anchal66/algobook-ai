/**
 * Public, server-rendered problem page body (SEO): what search engines and signed-out visitors see at
 * `/problems/[slug]` — title, difficulty, topics, statement, examples and constraints, with a "sign in to
 * solve" call to action. Only public fields (D-06 shared problem bank); hidden tests / reference code never.
 */
import Link from "next/link";
import { ArrowRight, Bot, Play, ShieldCheck } from "lucide-react";
import { DifficultyBadge } from "@/components/ui/badge";
import { StatementMarkdown } from "@/components/workspace/Description/StatementMarkdown";
import { ExampleBlock } from "@/components/workspace/Description/ExampleBlock";
import type { ProblemPublic } from "@/lib/data/problems";

export type ProblemPreviewData = Pick<ProblemPublic, "slug" | "number" | "title" | "difficulty" | "tags" | "statementMd" | "examples" | "constraints" | "followUp" | "params" | "languages">;

export function ProblemPreview({ problem }: { problem: ProblemPreviewData }) {
  const next = `/login?next=${encodeURIComponent(`/problems/${problem.slug}`)}`;
  return (
    <article className="mx-auto max-w-[860px] px-5 py-10 sm:px-8" itemScope itemType="https://schema.org/LearningResource">
      <nav aria-label="Breadcrumb" className="mb-4 text-sm text-text-3">
        <Link href="/" className="hover:text-text-1">AlgoBook</Link> <span aria-hidden>/</span> <span>Problems</span> <span aria-hidden>/</span> <span className="text-text-2">{problem.title}</span>
      </nav>
      <header className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-text-1 sm:text-3xl" itemProp="name">{problem.number ? `${problem.number}. ` : ""}{problem.title}</h1>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <DifficultyBadge difficulty={problem.difficulty} />
          {problem.tags.map((t) => <span key={t} className="rounded-full bg-surface-2 px-2.5 py-0.5 text-xs text-text-2" itemProp="keywords">{t}</span>)}
        </div>
      </header>
      <div className="mb-8 flex flex-col gap-3 rounded-[12px] border border-line bg-surface-1 p-4 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-text-2">Solve it in Java, Python, C++ or JavaScript — judged on hidden tests, with AI hints and a step-by-step visualizer.</p>
        <Link href={next} className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-[8px] bg-brand px-4 py-2 text-sm font-medium text-white hover:opacity-90">Sign in to solve <ArrowRight className="size-4" /></Link>
      </div>
      <section aria-label="Problem statement" className="ws-statement text-[15px] leading-7 text-text-1" itemProp="description">
        <StatementMarkdown markdown={problem.statementMd} />
      </section>
      {problem.examples.length > 0 && (
        <section aria-label="Examples" className="mt-6">
          {problem.examples.map((ex, i) => <ExampleBlock key={i} index={i + 1} example={ex} params={problem.params} />)}
        </section>
      )}
      {problem.constraints.length > 0 && (
        <section aria-label="Constraints" className="mt-6">
          <h2 className="mb-2 text-sm font-semibold text-text-1">Constraints</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm text-text-2">
            {problem.constraints.map((c, i) => <li key={i}><StatementMarkdown markdown={c} /></li>)}
          </ul>
        </section>
      )}
      {problem.followUp && <p className="mt-6 text-sm text-text-2"><span className="font-semibold text-text-1">Follow-up: </span>{problem.followUp}</p>}
      <ul className="mt-10 grid gap-3 text-sm text-text-2 sm:grid-cols-3">
        <li className="flex items-start gap-2"><ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand" /> Verified: a reference solution passes every hidden test.</li>
        <li className="flex items-start gap-2"><Play className="mt-0.5 size-4 shrink-0 text-brand" /> Watch your code run line by line in the visualizer.</li>
        <li className="flex items-start gap-2"><Bot className="mt-0.5 size-4 shrink-0 text-brand" /> Stuck? Progressive AI hints, never the full answer first.</li>
      </ul>
    </article>
  );
}
