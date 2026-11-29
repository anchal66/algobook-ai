/**
 * SEO helpers (pure, unit-tested): canonical site URL, plain-text descriptions from Markdown statements, and
 * schema.org JSON-LD for problem pages. Used by `robots.ts`, `sitemap.ts` and `/problems/[slug]`.
 */
export const SITE_URL = (process.env.NEXT_PUBLIC_APP_URL || "https://algobook.ai").replace(/\/$/, "");
export const SITE_NAME = "AlgoBook";

/** Markdown / KaTeX → one plain-text line, cut on a word boundary at `max` characters. */
export function plainText(md: string, max = 158): string {
  const text = md
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\$\$([\s\S]*?)\$\$/g, "$1")
    .replace(/\$([^$\n]+)\$/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\\(le|leq)\b/g, "≤").replace(/\\(ge|geq)\b/g, "≥").replace(/\\times\b/g, "×").replace(/\\[a-zA-Z]+/g, "")
    .replace(/(\*\*|__|\*|~~)(?=\S)|(?<=\S)(\*\*|__|\*|~~)/g, "") // emphasis markers: drop, do not leave spaces
    .replace(/(^|[\s(])_([^_\s][^_]*?)_(?=[\s.,;:!?)]|$)/g, "$1$2") // _emphasis_ (snake_case_names stay)
    .replace(/[#>*~|]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,;:!?)])/g, "$1")
    .trim();
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const sp = cut.lastIndexOf(" ");
  return (sp > max * 0.6 ? cut.slice(0, sp) : cut).replace(/[\s,.;:]+$/, "") + "…";
}

export interface ProblemSeo { slug: string; title: string; difficulty: string; tags: string[]; statementMd: string; number: number | null }

export function problemTitle(p: ProblemSeo): string {
  return `${p.title} — ${p.difficulty} coding problem`;
}

export function problemDescription(p: ProblemSeo): string {
  const lead = `${p.difficulty}${p.tags.length ? ` · ${p.tags.slice(0, 3).join(", ")}` : ""}. `;
  return lead + plainText(p.statementMd, 158 - lead.length);
}

/** schema.org LearningResource + BreadcrumbList for a public problem page. */
export function problemJsonLd(p: ProblemSeo): object[] {
  const url = `${SITE_URL}/problems/${p.slug}`;
  return [
    {
      "@context": "https://schema.org",
      "@type": "LearningResource",
      name: p.title,
      url,
      description: problemDescription(p),
      learningResourceType: "Coding exercise",
      educationalLevel: p.difficulty,
      keywords: p.tags.join(", "),
      teaches: p.tags.length ? p.tags : ["Data structures and algorithms"],
      inLanguage: "en",
      isAccessibleForFree: true,
      provider: { "@type": "Organization", name: SITE_NAME, url: SITE_URL },
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: SITE_NAME, item: SITE_URL },
        { "@type": "ListItem", position: 2, name: "Problems", item: `${SITE_URL}/problems` },
        { "@type": "ListItem", position: 3, name: p.title, item: url },
      ],
    },
  ];
}

/** JSON for a `<script type="application/ld+json">` that cannot break out of the script element. */
export function jsonLdScript(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
