"use client";
/** Small building blocks shared by the stage views: object card with labels + view switcher, value text, legend. */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { formatValue } from "@/lib/trace/replay";
import type { HeapObj, TraceLanguage, Value } from "@/lib/trace/types";

export function Labels({ labels, extra }: { labels: { name: string; frameId: number }[]; extra?: ReactNode }) {
  if (!labels.length && !extra) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {labels.map((l) => <span key={`${l.frameId}:${l.name}`} className="max-w-full break-all rounded-[4px] bg-brand-from/15 px-1.5 py-0.5 font-mono text-[11px] font-medium text-brand-to">{l.name}</span>)}
      {extra && <span className="min-w-0 break-words text-[11px] text-fg-3">{extra}</span>}
    </div>
  );
}

export interface ViewOption<V extends string> { value: V; label: string }

export function ObjCard<V extends string>({ labels, extra, views, view, onView, selected, children, id, className }: {
  labels: { name: string; frameId: number }[]; extra?: ReactNode; views?: ViewOption<V>[]; view?: V; onView?: (v: V) => void;
  selected?: boolean; children: ReactNode; id?: string; className?: string;
}) {
  return (
    <div data-heap-id={id} className={cn("rounded-[8px] border border-line bg-ws-bar p-2", selected && "ring-2 ring-brand-from/60", className)}>
      <div className="mb-1.5 flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <Labels labels={labels} extra={extra} />
        {views && views.length > 1 && onView && (
          <div role="radiogroup" aria-label="Draw as" className="flex shrink-0 overflow-hidden rounded-[5px] border border-line">
            {views.map((o) => (
              <button key={o.value} type="button" role="radio" aria-checked={o.value === view} onClick={() => onView(o.value)}
                className={cn("px-1.5 py-0.5 text-[10px] font-medium transition-colors", o.value === view ? "bg-brand-from/20 text-fg-1" : "text-fg-3 hover:bg-ws-hover hover:text-fg-1")}>{o.label}</button>
            ))}
          </div>
        )}
      </div>
      {children}
    </div>
  );
}

/** Compact cell text: refs to nodes show their value, tuples `(a, b)`, long strings clipped. */
export function cellText(v: Value | undefined, heap: Record<string, HeapObj>, lang: TraceLanguage): string {
  if (v === undefined) return "";
  if (v === null) return lang === "python" ? "None" : "null";
  if (typeof v === "boolean") return lang === "python" ? (v ? "True" : "False") : String(v);
  if (typeof v === "string") return v.length === 1 ? v : JSON.stringify(v);
  if (typeof v === "object" && "ref" in v) {
    const o = heap[v.ref];
    if (o?.t === "node") { const x = o.fields.val ?? o.fields.value; return x !== undefined && !(typeof x === "object" && x && "ref" in x) ? `•${formatValue(x)}` : "•"; }
    if (o?.t === "tuple") return `(${o.items.slice(0, 3).map((x) => cellText(x, heap, lang)).join(",")}${o.n > 3 ? ",…" : ""})`;
    if (o?.t === "list") return `[${o.items.slice(0, 3).map((x) => cellText(x, heap, lang)).join(",")}${o.n > 3 ? ",…" : ""}]`;
  }
  return formatValue(v, heap);
}

export function Legend() {
  const items: [string, string][] = [
    ["bg-brand-from", "where we are / pointers"],
    ["bg-medium", "just changed"],
    ["bg-info", "just read (looked at)"],
    ["bg-accepted", "returned / done / visited"],
    ["bg-brand-to", "waiting in a queue or stack"],
    ["bg-wrong", "error / not found"],
  ];
  return (
    <ul className="grid gap-1 text-[11px] text-fg-2">
      {items.map(([c, t]) => <li key={t} className="flex items-center gap-2"><span className={cn("size-2.5 rounded-full", c)} />{t}</li>)}
    </ul>
  );
}

/** Short label for a fixed-size shape (node circle / box): keeps `max` characters and marks the cut with "…". */
export function fitLabel(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, Math.max(1, max - 1)) + "…";
}

