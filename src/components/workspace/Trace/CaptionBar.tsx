"use client";
/**
 * "What just happened" (Visualizer v2 §3.3): deterministic plain-language captions for the current step,
 * built from the real trace — no AI. In predict mode the bar turns into the question card: the learner
 * picks an answer, sees whether it was right, then reveals the step.
 */
import { useMemo } from "react";
import { ArrowDownRight, Brain, Check, CircleHelp, CornerDownRight, Eye, Info, MoveRight, PhoneIncoming, TriangleAlert, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { captions, type CaptionTone } from "@/lib/trace/captions";
import type { Trace } from "@/lib/trace/types";
import { useTrace } from "@/store/trace";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useStage } from "@/components/workspace/Trace/stage/context";
import { Legend } from "@/components/workspace/Trace/stage/parts";

const TONE: Record<CaptionTone, { icon: typeof Info; cls: string }> = {
  call: { icon: PhoneIncoming, cls: "text-brand-to" },
  return: { icon: CornerDownRight, cls: "text-accepted" },
  exception: { icon: TriangleAlert, cls: "text-wrong" },
  yes: { icon: Check, cls: "text-accepted" },
  no: { icon: X, cls: "text-wrong" },
  change: { icon: ArrowDownRight, cls: "text-medium" },
  move: { icon: MoveRight, cls: "text-brand-to" },
  info: { icon: Info, cls: "text-fg-3" },
};

function PredictCard() {
  const q = useTrace((s) => s.question);
  const answered = useTrace((s) => s.answered);
  const answer = useTrace((s) => s.answer);
  const reveal = useTrace((s) => s.reveal);
  const score = useTrace((s) => s.score);
  if (!q) return null;
  const right = answered !== null && answered === q.answer;
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Predict the next step">
      <Brain className="size-4 shrink-0 text-brand-to" />
      <span className="min-w-0 break-words text-[13px] font-medium text-fg-1">{q.prompt}</span>
      <div className="flex flex-wrap gap-1.5">
        {q.options.map((o, i) => (
          <button key={i} type="button" disabled={answered !== null} onClick={() => answer(i)}
            className={cn("min-h-7 max-w-[260px] break-all rounded-[6px] border px-2.5 py-0.5 font-mono text-[12px] transition-colors",
              answered === null ? "border-line bg-ws-panel text-fg-1 hover:border-brand-from/60 hover:bg-brand-from/10" :
              i === q.answer ? "border-accepted bg-accepted/15 text-accepted" : i === answered ? "border-wrong bg-wrong/10 text-wrong" : "border-line text-fg-3")}>
            {o}
          </button>
        ))}
      </div>
      {answered !== null && (
        <span className={cn("text-[12px] font-medium", right ? "text-accepted" : "text-wrong")}>{right ? "Correct!" : "Not quite."} {q.reveal}</span>
      )}
      <button type="button" onClick={reveal} className="ml-auto flex h-7 items-center gap-1 rounded-[6px] bg-brand-from/15 px-2.5 text-[12px] font-medium text-brand-to hover:bg-brand-from/25" autoFocus={answered !== null}>
        <Eye className="size-3.5" /> {answered === null ? "Skip & show" : "Show me"}
      </button>
      <span className="font-mono text-[11px] tabular-nums text-fg-3" aria-label="Score">{score.right}/{score.total}</span>
    </div>
  );
}

export function CaptionBar({ trace }: { trace: Trace }) {
  const ctx = useStage();
  const question = useTrace((s) => s.question);
  const items = useMemo(() => captions(ctx.events, { state: ctx.state, prev: ctx.prev, lang: ctx.lang }), [ctx.events, ctx.state, ctx.prev, ctx.lang]);
  const ranLine = ctx.cursor > 0 ? trace.steps[ctx.cursor - 1]?.line : null;
  return (
    <div className="flex min-h-9 items-center gap-2 border-t border-line bg-ws-panel px-3 py-1.5" aria-live="polite">
      {question ? <PredictCard /> : (
        <>
          <span className="shrink-0 text-[10px] font-medium uppercase tracking-wide text-fg-3">{ctx.cursor === 0 ? "Start" : `Line ${ranLine} ran`}</span>
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-0.5">
            {items.length === 0 && <span className="text-[12px] text-fg-3">{ctx.cursor === 0 ? "The test harness is about to call your function." : "Nothing changed — the line only moved execution along."}</span>}
            {items.map((c, i) => {
              const t = TONE[c.tone];
              const Icon = t.icon;
              return <span key={i} className="flex min-w-0 max-w-full items-start gap-1 text-[12.5px] leading-[18px] text-fg-1"><Icon className={cn("mt-0.5 size-3.5 shrink-0", t.cls)} /><span className="min-w-0 break-words">{c.text}</span></span>;
            })}
          </div>
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" aria-label="What the colours mean" className="flex size-6 shrink-0 items-center justify-center rounded-[5px] text-fg-3 hover:bg-ws-hover hover:text-fg-1"><CircleHelp className="size-4" /></button>
            </PopoverTrigger>
            <PopoverContent side="top" align="end" className="w-64 p-3">
              <p className="mb-2 text-xs font-medium text-fg-1">How to read the picture</p>
              <Legend />
              <p className="mt-2 text-[11px] text-fg-3">Captions are generated from the real run of your code — they are exact, not AI guesses.</p>
            </PopoverContent>
          </Popover>
        </>
      )}
    </div>
  );
}
