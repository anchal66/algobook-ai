import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

/** Crawl the public site (landing, legal, public profiles, problem pages); keep APIs and signed-in areas out. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{
      userAgent: "*",
      allow: "/",
      disallow: ["/api/", "/dev/", "/admin", "/dashboard", "/settings", "/projects", "/project/", "/rooms", "/interview", "/daily", "/explore", "/leaderboard", "/profile", "/login"],
    }],
    sitemap: `${SITE_URL}/sitemap.xml`,
    host: SITE_URL,
  };
}
