import type { MetadataRoute } from "next";
import * as problems from "@/lib/data/problems";
import { SITE_URL } from "@/lib/seo";

/** Regenerated daily: the marketing pages plus every verified public problem page. */
export const revalidate = 86400;

const STATIC: { path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }[] = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/about", priority: 0.6, changeFrequency: "monthly" },
  { path: "/contact", priority: 0.4, changeFrequency: "yearly" },
  { path: "/privacy", priority: 0.2, changeFrequency: "yearly" },
  { path: "/terms", priority: 0.2, changeFrequency: "yearly" },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();
  const out: MetadataRoute.Sitemap = STATIC.map((s) => ({ url: `${SITE_URL}${s.path}`, lastModified: now, changeFrequency: s.changeFrequency, priority: s.priority }));
  try {
    const { items } = await problems.catalog();
    for (const p of items) out.push({ url: `${SITE_URL}/problems/${p.slug}`, lastModified: p.createdAt ? new Date(p.createdAt) : now, changeFrequency: "monthly", priority: 0.7 });
  } catch (e) {
    // no database (local without credentials / outage): still serve the static part
    console.warn(JSON.stringify({ evt: "sitemap.problems_failed", message: (e as Error).message }));
  }
  return out;
}
