/**
 * Layout helpers for the visualizer stage (Visualizer v2 §3.4). Pure and deterministic so the same trace
 * always draws the same picture: a tidy tree layout (binary trees keep empty left/right slots; also used
 * for the recursion call tree and heap-as-tree), a small seeded force-directed graph layout, and positions
 * for a binary heap stored in an array.
 */

export interface Pt { x: number; y: number }
export interface TidyNode extends Pt { id: string; depth: number; parent: string | null }

/**
 * Leaves take consecutive slots, parents sit over the middle of their children. `children` may return
 * `null` entries for empty binary slots (they still take a slot so left/right stay distinct).
 */
export function tidyLayout(roots: string[], children: (id: string) => (string | null)[], o: { dx?: number; dy?: number; maxNodes?: number } = {}): { nodes: TidyNode[]; width: number; height: number; truncated: boolean } {
  const dx = o.dx ?? 44, dy = o.dy ?? 52, maxNodes = o.maxNodes ?? 300;
  const nodes: TidyNode[] = [];
  const seen = new Set<string>();
  let slot = 0, maxDepth = 0, truncated = false;
  const place = (id: string | null, depth: number, parent: string | null): number => {
    maxDepth = Math.max(maxDepth, depth);
    if (id === null) return slot++;
    if (seen.has(id)) return slot++;
    if (nodes.length >= maxNodes) { truncated = true; return slot++; }
    seen.add(id);
    const kids = children(id);
    const real = kids.filter((k) => k !== null);
    let x: number;
    if (!real.length) x = slot++;
    else {
      const xs = kids.map((k) => place(k, depth + 1, id));
      x = (xs[0] + xs[xs.length - 1]) / 2;
    }
    nodes.push({ id, x: x * dx + dx / 2, y: depth * dy + dy / 2, depth, parent });
    return x;
  };
  for (const r of roots) { place(r, 0, null); slot += 0.5; }
  return { nodes, width: Math.max(1, Math.ceil(slot)) * dx, height: (maxDepth + 1) * dy, truncated };
}

/** Deterministic pseudo-random numbers (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/**
 * Fruchterman–Reingold layout, run to rest synchronously (n ≤ ~80). Seeded from a circle (or from
 * `seed` positions when the graph grew), so repeated calls give the same picture.
 */
export function forceLayout(ids: string[], edges: [string, string][], o: { width?: number; height?: number; iterations?: number; seed?: Map<string, Pt> } = {}): Map<string, Pt> {
  const n = ids.length;
  const W = o.width ?? Math.max(220, 70 * Math.sqrt(Math.max(1, n)) * 1.6), H = o.height ?? Math.max(180, 70 * Math.sqrt(Math.max(1, n)) * 1.2);
  const pos = new Map<string, Pt>();
  const rand = rng(n * 7919 + edges.length * 31);
  ids.forEach((id, i) => {
    const s = o.seed?.get(id);
    if (s) pos.set(id, { ...s });
    else { const a = (2 * Math.PI * i) / Math.max(1, n); pos.set(id, { x: W / 2 + (W / 3) * Math.cos(a) + rand() * 4, y: H / 2 + (H / 3) * Math.sin(a) + rand() * 4 }); }
  });
  if (n <= 1) { if (n === 1) pos.set(ids[0], { x: W / 2, y: H / 2 }); return pos; }
  const k = Math.sqrt((W * H) / n) * 0.75;
  let t = W / 8;
  const iters = o.iterations ?? (n > 50 ? 160 : 260);
  const idx = new Map(ids.map((id, i) => [id, i]));
  const E = edges.filter(([a, b]) => a !== b && idx.has(a) && idx.has(b));
  const disp = ids.map(() => ({ x: 0, y: 0 }));
  for (let it = 0; it < iters; it++) {
    for (const d of disp) { d.x = 0; d.y = 0; }
    for (let i = 0; i < n; i++) {
      const p = pos.get(ids[i])!;
      for (let j = i + 1; j < n; j++) {
        const q = pos.get(ids[j])!;
        let dx = p.x - q.x, dy = p.y - q.y;
        let d = Math.hypot(dx, dy);
        if (d < 0.01) { dx = 0.01 * (i + 1); dy = 0.01 * (j + 1); d = Math.hypot(dx, dy); }
        const f = (k * k) / d;
        disp[i].x += (dx / d) * f; disp[i].y += (dy / d) * f;
        disp[j].x -= (dx / d) * f; disp[j].y -= (dy / d) * f;
      }
    }
    for (const [a, b] of E) {
      const i = idx.get(a)!, j = idx.get(b)!;
      const p = pos.get(a)!, q = pos.get(b)!;
      const dx = p.x - q.x, dy = p.y - q.y;
      const d = Math.max(0.01, Math.hypot(dx, dy));
      const f = (d * d) / k;
      disp[i].x -= (dx / d) * f; disp[i].y -= (dy / d) * f;
      disp[j].x += (dx / d) * f; disp[j].y += (dy / d) * f;
    }
    for (let i = 0; i < n; i++) {
      const p = pos.get(ids[i])!;
      // gentle gravity keeps disconnected components on screen
      disp[i].x += (W / 2 - p.x) * 0.02; disp[i].y += (H / 2 - p.y) * 0.02;
      const d = Math.max(0.01, Math.hypot(disp[i].x, disp[i].y));
      p.x += (disp[i].x / d) * Math.min(d, t);
      p.y += (disp[i].y / d) * Math.min(d, t);
    }
    t = Math.max(0.5, t * 0.97);
  }
  // normalise into [pad, W - pad] × [pad, H - pad]
  const pad = 22;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const sx = (W - 2 * pad) / Math.max(1, maxX - minX), sy = (H - 2 * pad) / Math.max(1, maxY - minY);
  const s = Math.min(sx, sy, 1.6);
  for (const p of pos.values()) { p.x = pad + (p.x - minX) * s; p.y = pad + (p.y - minY) * s; }
  return pos;
}

/** Bounding size of a set of points (plus padding). */
export function extent(points: Iterable<Pt>, pad = 22): { width: number; height: number } {
  let w = 0, h = 0;
  for (const p of points) { w = Math.max(w, p.x); h = Math.max(h, p.y); }
  return { width: w + pad, height: h + pad };
}

/** Positions of a binary heap stored in an array (index i → children 2i+1, 2i+2). */
export function heapTreeLayout(n: number, o: { dx?: number; dy?: number } = {}): { nodes: { index: number; x: number; y: number; parent: number | null }[]; width: number; height: number } {
  const ids = Array.from({ length: n }, (_, i) => String(i));
  const layout = tidyLayout(n ? ["0"] : [], (id) => { const i = Number(id); const l = 2 * i + 1, r = 2 * i + 2; return l >= n ? [] : [String(l), r < n ? String(r) : null]; }, { dx: o.dx ?? 40, dy: o.dy ?? 46, maxNodes: 127 });
  void ids;
  return { nodes: layout.nodes.map((p) => ({ index: Number(p.id), x: p.x, y: p.y, parent: p.parent === null ? null : Number(p.parent) })), width: layout.width, height: layout.height };
}

/**
 * A cubic Bézier from `a` to `b` with a fixed command structure ("M … C …") so framer-motion can tween
 * between two arrows. `bend` > 0 curves below the straight line (used for back-pointing arrows).
 */
export function arrowPath(a: Pt, b: Pt, bend = 0): string {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = Math.max(1, Math.hypot(dx, dy));
  const nx = -dy / len, ny = dx / len;
  const c1 = { x: a.x + dx * 0.25 + nx * bend, y: a.y + dy * 0.25 + ny * bend };
  const c2 = { x: a.x + dx * 0.75 + nx * bend, y: a.y + dy * 0.75 + ny * bend };
  void mx; void my;
  return `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
}
