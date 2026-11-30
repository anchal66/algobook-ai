"use client";
/** Project overview (Module 05 U-15): header + Solve · Plan · Problems · Activity · Settings. Replaces the v1 insights/history pages. */
import { timelineLabels } from "@/lib/app/timeline";
import { projectProgress } from "@/lib/app/progress";
import { Suspense, use } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Building2, CalendarDays, Play } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useQuery } from "@/lib/app/query";
import { ApiError, getProject } from "@/lib/app/api";
import { errorText } from "@/lib/app/errors";
import { AppShell } from "@/components/shell/AppShell";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { ActivityTab, PlanTab, ProblemsTab, SettingsTab } from "@/components/project/tabs";
import { COMPANY_LABEL } from "@/components/dashboard/ProjectCard";
import { titleCase } from "@/lib/app/format";
import { useNow } from "@/lib/app/useNow";

const TABS = ["plan", "problems", "activity", "settings"] as const;
type Tab = (typeof TABS)[number];

function Overview({ projectId }: { projectId: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const sp = useSearchParams();
  const tab: Tab = (TABS as readonly string[]).includes(sp.get("tab") ?? "") ? (sp.get("tab") as Tab) : "plan";
  const now = useNow();
  const q = useQuery(user ? `/api/projects/${projectId}` : null, () => getProject(projectId), { staleMs: 30_000 });
  const project = q.data?.project;
  const items = q.data?.items ?? [];
  const nextItem = items.find((i) => i.status !== "solved");
  const solveHref = nextItem ? `/project/${projectId}/solve/${nextItem.problemId}` : `/project/${projectId}/solve/next`;

  if (q.loading) return <div className="space-y-4"><Skeleton className="h-24" /><Skeleton className="h-96" /></div>;
  // a failed background refetch keeps showing the data we have; the error page is only for "nothing to show"
  if (!project) {
    const status = q.error instanceof ApiError ? q.error.status : 0;
    const notFound = !q.error || status === 404 || status === 403;
    return <EmptyState title={notFound ? "Project not found" : "Couldn't load this project"} description={notFound ? "It may have been deleted." : errorText(q.error)} action={<>{!notFound && <Button variant="brand" onClick={() => void q.refetch()}>Retry</Button>}<Button asChild variant="outline"><Link href="/projects">All projects</Link></Button></>} />;
  }

  const pr = project.progress;
  const prog = projectProgress(project, now);
  const timeline = prog.timeline;
  const labels = timelineLabels(timeline);
  const company = project.templateId ? COMPANY_LABEL[project.templateId] ?? titleCase(project.templateId) : null;

  return (
    <>
      <div className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs text-text-3"><Link href="/projects" className="hover:text-text-1">Projects</Link><span>/</span><span>{project.title}</span></div>
          <h1 className="mt-1 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight text-text-1">{project.title}{company && <Badge variant="brand"><Building2 />{company}</Badge>}{prog.done ? <Badge variant="ok">{timeline.ended ? "Ended" : "Plan complete"}</Badge> : prog.onTrack !== null && pr.items > 0 && <Badge variant={prog.onTrack ? "ok" : "warn"} title={`${prog.expectedSolved} of ${prog.target} expected by today`}>{prog.onTrack ? "On track" : "Behind pace"}</Badge>}</h1>
          {project.purpose && <p className="mt-1 text-sm text-text-2">{project.purpose}</p>}
          <div className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
            <div><div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-text-3"><span>Problems</span><span className="tabular">{prog.target ? <><span className="font-medium text-text-1">{prog.solved}</span>/{prog.target} planned · {prog.pct}%</> : <><span className="font-medium text-text-1">{prog.solved}</span> solved</>}</span></div><Progress value={prog.pct ?? 0} className="mt-1 h-1.5" /></div>
            <div><div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-xs text-text-3"><span className="flex items-center gap-1 tabular"><CalendarDays className="size-3.5" />{labels.day}</span><span className="tabular">{labels.left}</span></div><Progress value={timeline.pct} className="mt-1 h-1.5" indicatorClassName="bg-text-3" /></div>
          </div>
        </div>
        <Button asChild variant="brand" size="lg" className="max-w-full shrink-0"><Link href={solveHref}><Play className="size-4 shrink-0" /> <span className="truncate">{nextItem ? `Solve: ${nextItem.title}` : pr.items ? "Get next problem" : "Start solving"}</span></Link></Button>
      </div>
      <Tabs value={tab} onValueChange={(v) => router.replace(`/project/${projectId}?tab=${v}`, { scroll: false })}>
        <TabsList>
          <TabsTrigger value="plan">Plan</TabsTrigger>
          <TabsTrigger value="problems">Problems <Badge size="sm" className="ml-1">{items.length}</Badge></TabsTrigger>
          <TabsTrigger value="activity">Activity</TabsTrigger>
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="plan"><PlanTab project={project} /></TabsContent>
        <TabsContent value="problems"><ProblemsTab project={project} items={items} /></TabsContent>
        <TabsContent value="activity"><ActivityTab project={project} /></TabsContent>
        <TabsContent value="settings"><SettingsTab project={project} /></TabsContent>
      </Tabs>
    </>
  );
}

export default function ProjectOverviewPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = use(params);
  return (
    <AppShell>
      <Suspense fallback={<Skeleton className="h-96" />}><Overview projectId={projectId} /></Suspense>
    </AppShell>
  );
}
