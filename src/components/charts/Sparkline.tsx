"use client";
/** 12-point sparkline for stat tiles: dependency-free inline SVG (2 px line + 10 % area wash), so the dashboard ships without recharts. */
import { CHART } from "@/components/charts/common";

const VB_W = 100;

export function Sparkline({ values, height = 36, color = CHART.brand, className, label }: { values: number[]; height?: number; color?: string; className?: string; label?: string }) {
  const pts = values.filter((v) => Number.isFinite(v));
  const aria = label ?? (pts.length ? `Trend of ${pts.length} point${pts.length === 1 ? "" : "s"}, from ${Math.round(pts[0])} to ${Math.round(pts[pts.length - 1])}` : "No trend data");
  if (pts.length === 0) return <div className={className} style={{ height }} role="img" aria-label={aria} />;
  // y in viewBox units == px (viewBox height = rendered height); x is stretched to the container width.
  const pad = 2, h = height, inner = Math.max(1, h - pad * 2);
  const min = Math.min(...pts), max = Math.max(...pts), span = max - min;
  const y = (v: number) => (span === 0 ? h / 2 : pad + inner - ((v - min) / span) * inner);
  const coords = pts.length === 1
    ? [[0, y(pts[0])], [VB_W, y(pts[0])]] // one point → flat line across
    : pts.map((v, i) => [(i / (pts.length - 1)) * VB_W, y(v)]);
  const line = coords.map(([x, yy]) => `${x.toFixed(2)},${yy.toFixed(2)}`).join(" ");
  const area = `0,${h} ${line} ${VB_W},${h}`;
  return (
    <div className={className} style={{ height }}>
      <svg role="img" aria-label={aria} width="100%" height={h} viewBox={`0 0 ${VB_W} ${h}`} preserveAspectRatio="none" className="block overflow-visible">
        <polygon points={area} fill={color} fillOpacity={0.1} stroke="none" />
        <polyline points={line} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}
