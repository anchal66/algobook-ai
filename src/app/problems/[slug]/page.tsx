import type { Metadata } from "next";
import { cache } from "react";
import * as problems from "@/lib/data/problems";
import { jsonLdScript, problemDescription, problemJsonLd, problemTitle, SITE_NAME } from "@/lib/seo";
import { ProblemPreview, type ProblemPreviewData } from "@/components/seo/ProblemPreview";
import { ProblemGate } from "@/app/problems/[slug]/ProblemGate";

/**
 * `/problems/[slug]` (D-06): signed-in learners get the workspace; search engines and signed-out visitors get a
 * server-rendered public page (statement, examples, constraints) with real title / description / canonical /
 * JSON-LD. Regenerated hourly; any data error falls back to the plain workspace (never a crash).
 */
export const revalidate = 3600;

const loadPreview = cache(async (slug: string): Promise<ProblemPreviewData | null> => {
  try {
    const p = await problems.resolve(slug);
    if (!p || p.status !== "verified") return null;
    const { slug: s, number, title, difficulty, tags, statementMd, examples, constraints, followUp, params, languages } = p;
    return { slug: s, number, title, difficulty, tags, statementMd, examples, constraints, followUp, params, languages };
  } catch {
    return null;
  }
});

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const p = await loadPreview(slug);
  if (!p) return { title: "Problem", robots: { index: false, follow: false } };
  const title = problemTitle(p);
  const description = problemDescription(p);
  const url = `/problems/${p.slug}`;
  return {
    title,
    description,
    keywords: [p.title, ...p.tags, `${p.difficulty} coding problem`, "coding interview", "DSA practice"],
    alternates: { canonical: url },
    openGraph: { title: `${p.title} · ${SITE_NAME}`, description, url, type: "article", siteName: SITE_NAME },
    twitter: { card: "summary_large_image", title: `${p.title} · ${SITE_NAME}`, description },
  };
}

export default async function ProblemPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = await loadPreview(slug);
  return (
    <>
      {p && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdScript(problemJsonLd(p)) }} />}
      <ProblemGate slug={p?.slug ?? slug} preview={p ? <ProblemPreview problem={p} /> : null} />
    </>
  );
}
