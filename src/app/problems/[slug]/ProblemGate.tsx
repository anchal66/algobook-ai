"use client";
/**
 * `/problems/[slug]` gate: the server renders the public problem page (SEO + signed-out visitors); once Firebase
 * auth resolves, a signed-in learner gets the workspace instead. While auth is still loading the preview stays
 * in the DOM (crawlers and no-JS readers see it) but invisible, so signed-in users never see it flash.
 */
import type { ReactNode } from "react";
import { useAuth } from "@/context/AuthContext";
import { WorkspaceClient } from "@/components/workspace/WorkspaceClient";
import { MarketingShell } from "@/components/marketing/MarketingShell";

export function ProblemGate({ slug, preview }: { slug: string; preview: ReactNode | null }) {
  const { user, loading } = useAuth();
  if (user || !preview) return <WorkspaceClient problemId={slug} projectId={null} />;
  return (
    <div className={loading ? "invisible" : undefined} aria-busy={loading || undefined}>
      <MarketingShell>{preview}</MarketingShell>
    </div>
  );
}
