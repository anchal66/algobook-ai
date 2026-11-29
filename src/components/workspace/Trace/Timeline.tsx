"use client";
/**
 * Step through (Module 07 V-14, Visualizer v2 §3.5): scrubber, playback, jump buttons, chapter strip, plus
 * the v2 controls — "step by" level (line / change / loop pass / call), predict mode with its score, and a
 * "stop when" condition (`i == 3`, `len(stack) > 2`, `curr is None`).
 */
import { useMemo, useState } from "react";
import { AlertTriangle, Brain, ChevronLeft, ChevronRight, CornerDownRight, Pause, Play, PhoneIncoming, SkipBack, SkipForward, Square, X } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { chapters as deriveChapters, findStep } from "@/lib/trace/replay";
import { parseCondition } from "@/lib/trace/condition";
import type { Zoom } from "@/lib/trace/analyze";
import type { Trace } from "@/lib/trace/types";
import { useTrace, type PlaybackSpeed } from "@/store/trace";

const SPEEDS: PlaybackSpeed[] = [0.25, 0.5, 1, 2, 4];
const ZOOMS: { value: Zoom; label: string; hint: string }[] = [
  { value: "line", label: "Line", hint: "Every executed line" },
  { value: "change", label: "Change", hint: "Only steps where data changes" },
  { value: "iteration", label: "Loop pass", hint: "One loop iteration or function call at a time" },
  { value: "call", label: "Call", hint: "Only function calls and returns" },
];
const btn = "flex size-7 items-center justify-center rounded-[5px] text-fg-2 transition-colors hover:bg-ws-hover hover:text-fg-1 disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-from/60";

function Tip({ label, children }: { label: string; children: React.ReactElement }) {
  return <Tooltip><TooltipTrigger asChild>{children}</TooltipTrigger><TooltipContent side="top">{label}</TooltipContent></Tooltip>;
}

function ConditionInput() {
  const condition = useTrace((s) => s.condition);
  const setCondition = useTrace((s) => s.setCondition);
  const [draft, setDraft] = useState(condition);
  const parsed = draft.trim() ? parseCondition(draft) : null;
  const invalid = parsed !== null && !parsed.ok;
  const apply = () => { if (!invalid) setCondition(draft.trim()); };
  return (
    <div className="flex items-center gap-1">
      <label className={cn("flex h-7 items-center gap-1 rounded-[5px] border bg-ws-panel px-1.5 text-[11px]", invalid ? "border-wrong/70" : condition ? "border-brand-from/60" : "border-line")} title={invalid && parsed && !parsed.ok ? parsed.error : "Playback stops when this becomes true, e.g. i == 3, len(stack) > 2, curr is None"}>
        <Square className={cn("size-3", condition ? "fill-brand-from text-brand-from" : "text-fg-3")} />
        <span className="text-fg-3">Stop when</span>
        <input value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") apply(); e.stopPropagation(); }} onBlur={apply}
          placeholder="i == 3" aria-label="Stop when condition" aria-invalid={invalid} className="w-24 bg-transparent font-mono text-fg-1 outline-none placeholder:text-fg-3" />
        {condition && <button type="button" aria-label="Clear condition" onClick={() => { setDraft(""); setCondition(""); }} className="text-fg-3 hover:text-fg-1"><X className="size-3" /></button>}
      </label>
    </div>
  );
}

export interface TimelineProps { trace: Trace; onNext: () => void; onPrev: () => void; onPlay: () => void }

export function Timeline({ trace, onNext, onPrev, onPlay }: TimelineProps) {
  const cursor = useTrace((s) => s.cursor);
  const setCursor = useTrace((s) => s.setCursor);
  const playing = useTrace((s) => s.playing);
  const setPlaying = useTrace((s) => s.setPlaying);
  const speed = useTrace((s) => s.speed);
  const setSpeed = useTrace((s) => s.setSpeed);
  const selected = useTrace((s) => s.selected);
  const zoom = useTrace((s) => s.zoom);
  const setZoom = useTrace((s) => s.setZoom);
  const predict = useTrace((s) => s.predict);
  const setPredict = useTrace((s) => s.setPredict);
  const score = useTrace((s) => s.score);
  const n = trace.steps.length;
  const last = Math.max(0, n - 1);
  const chapterList = useMemo(() => deriveChapters(trace).filter((c) => c.kind === "call" || c.kind === "loop"), [trace]);
  const current = trace.steps[cursor];
  const failureStep = trace.divergeAt ?? trace.exception?.step;

  const jump = (dir: 1 | -1, pred: Parameters<typeof findStep>[3]) => { const i = findStep(trace, cursor, dir, pred); if (i !== null) setCursor(i); };
  const nextChange = () => {
    if (!selected) return jump(1, (s) => s.changed.length > 0);
    jump(1, (s) => s.changed.some((c) => c === selected || c.endsWith(`:${selected}`)));
  };

  return (
    <div className="flex flex-col gap-1.5 border-t border-line bg-ws-bar px-2 py-1.5">
      <div className="flex flex-wrap items-center gap-1">
        <Tip label="First step"><button type="button" onClick={() => setCursor(0)} disabled={cursor === 0} aria-label="First step" className={btn}><SkipBack className="size-4" /></button></Tip>
        <Tip label="Previous step ←"><button type="button" onClick={onPrev} disabled={cursor === 0} aria-label="Previous step" className={btn}><ChevronLeft className="size-4" /></button></Tip>
        <Tip label={playing ? "Pause (space)" : "Play (space)"}>
          <button type="button" onClick={() => { if (playing) setPlaying(false); else { if (cursor >= last) setCursor(0); onPlay(); } }} aria-label={playing ? "Pause" : "Play"} className={cn(btn, "bg-brand-from/15 text-brand-to hover:bg-brand-from/25")}>{playing ? <Pause className="size-4" /> : <Play className="size-4" />}</button>
        </Tip>
        <Tip label="Next step →"><button type="button" onClick={onNext} disabled={cursor >= last} aria-label="Next step" className={btn}><ChevronRight className="size-4" /></button></Tip>
        <Tip label="Last step"><button type="button" onClick={() => setCursor(last)} disabled={cursor >= last} aria-label="Last step" className={btn}><SkipForward className="size-4" /></button></Tip>
        <span className="h-4 w-px bg-line/70" />
        <Tip label="Next function call"><button type="button" onClick={() => jump(1, (s) => s.ev === "call")} aria-label="Next call" className={btn}><PhoneIncoming className="size-4" /></button></Tip>
        <Tip label="Next return"><button type="button" onClick={() => jump(1, (s) => s.ev === "return")} aria-label="Next return" className={btn}><CornerDownRight className="size-4" /></button></Tip>
        <Tip label={selected ? "Next change of the selected value" : "Next change of anything (select a value to narrow)"}><button type="button" onClick={nextChange} aria-label="Next change" className={cn(btn, "w-auto px-1.5 text-[11px] font-medium")}>Δ{selected ? " sel" : ""}</button></Tip>
        {failureStep !== undefined && (
          <Tip label={trace.exception ? "Jump to the exception" : "Jump to where the output stopped matching"}><button type="button" onClick={() => setCursor(failureStep)} aria-label="Jump to failure" className={cn(btn, "text-wrong hover:text-wrong")}><AlertTriangle className="size-4" /></button></Tip>
        )}
        <span className="h-4 w-px bg-line/70" />
        <label className="flex items-center gap-1 text-[11px] text-fg-3">
          Step by
          <select aria-label="Step by" value={zoom} onChange={(e) => setZoom(e.target.value as Zoom)} className="h-7 rounded-[5px] border border-line bg-ws-panel px-1 text-[11px] text-fg-1" title={ZOOMS.find((z) => z.value === zoom)?.hint}>
            {ZOOMS.map((z) => <option key={z.value} value={z.value}>{z.label}</option>)}
          </select>
        </label>
        <Tip label={predict ? "Predict mode on — playback pauses and asks what happens next" : "Predict mode: guess what each line does before you see it"}>
          <button type="button" aria-pressed={predict} onClick={() => setPredict(!predict)} className={cn(btn, "w-auto gap-1 px-2 text-[11px] font-medium", predict && "bg-brand-from/20 text-fg-1")}>
            <Brain className="size-4" /> Predict{predict && score.total > 0 ? ` ${score.right}/${score.total}` : ""}
          </button>
        </Tip>
        <ConditionInput />
        <div className="ml-auto flex items-center gap-1">
          <span className="font-mono text-[11px] tabular-nums text-fg-2">step {cursor + 1}/{n}{current ? ` · line ${current.line}` : ""}</span>
          <select aria-label="Playback speed" value={speed} onChange={(e) => setSpeed(Number(e.target.value) as PlaybackSpeed)} className="h-7 rounded-[5px] border border-line bg-ws-panel px-1 text-[11px] text-fg-1">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </div>
      </div>
      <div className="relative">
        <input
          type="range" min={0} max={last} value={cursor} onChange={(e) => { setPlaying(false); setCursor(Number(e.target.value)); }}
          aria-label="Trace position" className="trace-scrubber w-full"
        />
        {failureStep !== undefined && n > 1 && <span aria-hidden className="pointer-events-none absolute top-0 h-full w-0.5 bg-wrong" style={{ left: `calc(${(failureStep / last) * 100}% )` }} />}
      </div>
      {chapterList.length > 0 && n > 1 && (
        <div className="ws-scroll flex gap-1 overflow-x-auto pb-0.5" role="list" aria-label="Chapters">
          {chapterList.slice(0, 200).map((c, i) => {
            const on = cursor >= c.from && cursor <= c.to;
            return (
              <button key={i} type="button" role="listitem" onClick={() => setCursor(c.from)} className={cn("h-5 shrink-0 rounded-[4px] px-1.5 font-mono text-[10px] transition-colors", c.kind === "call" ? "bg-brand-from/10 text-brand-to" : "bg-ws-panel text-fg-2", on && "ring-1 ring-brand-from/70 text-fg-1")}>
                {c.kind === "loop" ? "↻ " : ""}{c.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
