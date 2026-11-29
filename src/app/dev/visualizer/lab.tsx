"use client";
/** Client side of `/dev/visualizer`: pick a fixture, trace it in the browser, show it in the real TraceView. */
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { runTrace, TraceRunError } from "@/lib/trace/run";
import { useTrace } from "@/store/trace";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FIXTURES, type LabFixture } from "./fixtures";

const TraceView = dynamic(() => import("@/components/workspace/Trace/TraceView").then((m) => m.TraceView), { ssr: false });

export function VisualizerLab() {
  const trace = useTrace((s) => s.trace);
  const [active, setActive] = useState<LabFixture | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const seq = useRef(0);
  const run = useCallback(async (f: LabFixture) => {
    const mine = ++seq.current;
    setActive(f); setBusy(true); setError(null);
    try {
      const t = await runTrace({ lang: f.lang, user: f.code, driver: f.driver, stdin: "", expected: f.expected });
      if (mine !== seq.current) return;
      useTrace.getState().setTrace(t, 0, null, f.code);
      if (t.divergeAt !== undefined) useTrace.getState().setCursor(t.divergeAt);
    } catch (e) {
      if (mine !== seq.current || (e instanceof TraceRunError && e.message === "Cancelled")) return;
      setError(e instanceof TraceRunError ? e.message : (e as Error).message);
    } finally { if (mine === seq.current) setBusy(false); }
  }, []);

  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("f");
    const f = FIXTURES.find((x) => x.id === id);
    const t = f ? setTimeout(() => void run(f), 0) : null;
    return () => { if (t) clearTimeout(t); useTrace.getState().reset(); };
  }, [run]);

  return (
    <TooltipProvider delayDuration={300}>
      <div className="flex h-dvh flex-col bg-ws-page text-fg-1">
        <header className="flex items-center gap-2 border-b border-line bg-ws-bar px-3 py-1.5">
          <span className="text-sm font-semibold">Visualizer lab</span>
          <span className="text-xs text-fg-3">dev only · real tracers, no backend</span>
          {busy && <span className="ml-2 flex items-center gap-1 text-xs text-fg-2"><Loader2 className="size-3.5 animate-spin" /> tracing {active?.title}… {active?.lang === "python" ? "(first Python run downloads the runtime)" : ""}</span>}
          {error && <span className="ml-2 text-xs text-wrong" role="alert">{error}</span>}
        </header>
        <div className="flex min-h-0 flex-1">
          <nav className="ws-scroll w-52 shrink-0 overflow-y-auto border-r border-line bg-ws-bar p-2" aria-label="Fixtures">
            {FIXTURES.map((f) => (
              <button key={f.id} type="button" data-fixture={f.id} onClick={() => void run(f)}
                className={cn("mb-1 block w-full rounded-[6px] px-2 py-1.5 text-left hover:bg-ws-hover", active?.id === f.id && "bg-brand-from/15")}>
                <span className="block text-[13px] text-fg-1">{f.title}</span>
                <span className="block text-[11px] text-fg-3">{f.topic} · {f.lang === "python" ? "Python" : "JavaScript"}</span>
              </button>
            ))}
          </nav>
          <main className="min-h-0 min-w-0 flex-1">
            {trace ? <TraceView trace={trace} onRerun={() => active && void run(active)} /> : <div className="flex h-full items-center justify-center text-sm text-fg-3">Pick a fixture to visualize.</div>}
          </main>
        </div>
      </div>
    </TooltipProvider>
  );
}
