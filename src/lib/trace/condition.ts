/**
 * "Stop when…" conditions for the visualizer (Visualizer v2 §3.5). A tiny, safe expression language over the
 * live variables — never `eval`:  `i == 3`, `left > right and mid != 0`, `len(stack) >= 2`, `node.val == 5`,
 * `curr is None`, `count['a'] > 1`. Python and JavaScript spellings are both accepted.
 */
import { isRef, type HeapObj, type TraceState, type Value } from "@/lib/trace/types";

/** `.field`, `[3]` / `['a']` (literal key) or `[i]` (key read from a variable). */
type Part = { f: string } | { lit: string | number } | { v: string };
type Tok = { t: "num"; v: number } | { t: "str"; v: string } | { t: "id"; v: string } | { t: "op"; v: string } | { t: "p"; v: string };
type Expr =
  | { k: "lit"; v: number | string | boolean | null }
  | { k: "path"; base: string; parts: Part[] }
  | { k: "len"; arg: Expr }
  | { k: "cmp"; op: string; l: Expr; r: Expr }
  | { k: "and" | "or"; l: Expr; r: Expr }
  | { k: "not"; e: Expr }
  | { k: "truthy"; e: Expr };

const OPS = ["===", "!==", "==", "!=", "<=", ">=", "<", ">", "&&", "||", "!"];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9]/.test(c) || (c === "-" && /[0-9]/.test(src[i + 1] ?? "") && (out.length === 0 || out[out.length - 1].t === "op" || (out[out.length - 1].t === "p" && (out[out.length - 1].v === "(" || out[out.length - 1].v === "["))))) {
      let j = i + 1; while (j < src.length && /[0-9.]/.test(src[j])) j++;
      out.push({ t: "num", v: Number(src.slice(i, j)) }); i = j; continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1; while (j < src.length && src[j] !== c) j++;
      if (j >= src.length) throw new Error("Unclosed string");
      out.push({ t: "str", v: src.slice(i + 1, j) }); i = j + 1; continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1; while (j < src.length && /[\w$]/.test(src[j])) j++;
      out.push({ t: "id", v: src.slice(i, j) }); i = j; continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (op) { out.push({ t: "op", v: op }); i += op.length; continue; }
    if ("()[].".includes(c)) { out.push({ t: "p", v: c }); i++; continue; }
    throw new Error(`Unexpected "${c}"`);
  }
  return out;
}

class Parser {
  private i = 0;
  constructor(private readonly toks: Tok[]) {}
  private peek(): Tok | undefined { return this.toks[this.i]; }
  private isWord(w: string): boolean { const t = this.peek(); return !!t && t.t === "id" && t.v === w; }
  private isOp(o: string): boolean { const t = this.peek(); return !!t && t.t === "op" && t.v === o; }
  private isP(p: string): boolean { const t = this.peek(); return !!t && t.t === "p" && t.v === p; }
  private expectP(p: string): void { if (!this.isP(p)) throw new Error(`Expected "${p}"`); this.i++; }
  parse(): Expr { const e = this.or(); if (this.i < this.toks.length) throw new Error("Unexpected input after the condition"); return e; }
  private or(): Expr { let l = this.and(); while (this.isWord("or") || this.isOp("||")) { this.i++; l = { k: "or", l, r: this.and() }; } return l; }
  private and(): Expr { let l = this.not(); while (this.isWord("and") || this.isOp("&&")) { this.i++; l = { k: "and", l, r: this.not() }; } return l; }
  private not(): Expr { if (this.isWord("not") || this.isOp("!")) { this.i++; return { k: "not", e: this.not() }; } return this.cmp(); }
  private cmp(): Expr {
    const l = this.operand();
    const t = this.peek();
    if (t && t.t === "op" && ["===", "!==", "==", "!=", "<=", ">=", "<", ">"].includes(t.v)) { this.i++; return { k: "cmp", op: t.v.replace("===", "==").replace("!==", "!="), l, r: this.operand() }; }
    if (this.isWord("is")) { this.i++; let op = "=="; if (this.isWord("not")) { this.i++; op = "!="; } return { k: "cmp", op, l, r: this.operand() }; }
    if (this.isWord("in")) throw new Error('"in" is not supported — compare values instead');
    return { k: "truthy", e: l };
  }
  private operand(): Expr {
    const t = this.peek();
    if (!t) throw new Error("Incomplete condition");
    if (t.t === "num") { this.i++; return { k: "lit", v: t.v }; }
    if (t.t === "str") { this.i++; return { k: "lit", v: t.v }; }
    if (t.t === "p" && t.v === "(") { this.i++; const e = this.or(); this.expectP(")"); return e; }
    if (t.t === "id") {
      this.i++;
      if (t.v === "True" || t.v === "true") return { k: "lit", v: true };
      if (t.v === "False" || t.v === "false") return { k: "lit", v: false };
      if (t.v === "None" || t.v === "null" || t.v === "undefined") return { k: "lit", v: null };
      if (t.v === "len" && this.isP("(")) { this.i++; const arg = this.operand(); this.expectP(")"); return { k: "len", arg }; }
      const parts: Part[] = [];
      for (;;) {
        if (this.isP(".")) {
          this.i++; const n = this.peek(); if (!n || n.t !== "id") throw new Error("Expected a field name after '.'");
          this.i++; parts.push({ f: n.v });
        } else if (this.isP("[")) {
          this.i++; const k = this.peek();
          if (!k || (k.t !== "num" && k.t !== "str" && k.t !== "id")) throw new Error("Expected an index");
          this.i++; parts.push(k.t === "id" ? { v: k.v } : { lit: k.v });
          this.expectP("]");
        } else break;
      }
      return { k: "path", base: t.v, parts };
    }
    throw new Error(`Unexpected "${t.v}"`);
  }
}

type RV = number | string | boolean | null | undefined | { ref: string };

function lookup(state: TraceState, name: string): RV {
  for (let k = state.stack.length - 1; k >= 0; k--) {
    const locals = state.locals[String(state.stack[k].id)];
    if (locals && name in locals) return toRV(locals[name]);
  }
  return undefined;
}

function toRV(v: Value | undefined): RV {
  if (v === undefined) return undefined;
  if (v === null || typeof v !== "object") return v;
  if (isRef(v)) return v;
  if (v.sp === "inf") return Infinity;
  if (v.sp === "-inf") return -Infinity;
  if (v.sp === "nan") return NaN;
  if (v.sp === "bigint") return Number(v.v);
  return undefined;
}

function sizeOf(o: HeapObj | undefined): number | undefined {
  if (!o) return undefined;
  if (o.t === "list" || o.t === "tuple" || o.t === "set" || o.t === "dict") return o.n;
  return undefined;
}

function evalExpr(e: Expr, state: TraceState): RV {
  switch (e.k) {
    case "lit": return e.v;
    case "path": {
      let cur: RV = lookup(state, e.base);
      for (const p of e.parts) {
        if (cur === undefined || cur === null || typeof cur !== "object") return undefined;
        const o: HeapObj | undefined = state.heap[cur.ref];
        if (!o) return undefined;
        if ("f" in p) {
          if (p.f === "length" && o.t !== "node") { cur = sizeOf(o); continue; }
          cur = o.t === "node" ? toRV(o.fields[p.f]) : undefined;
          continue;
        }
        const key: RV = "lit" in p ? p.lit : lookup(state, p.v);
        if (key === undefined || (key !== null && typeof key === "object")) return undefined;
        if (o.t === "list" || o.t === "tuple") {
          if (typeof key !== "number" || !Number.isInteger(key)) return undefined;
          cur = toRV(o.items[key < 0 ? o.n + key : key]);
        } else if (o.t === "dict") {
          const hit = o.entries.find(([k]) => k === key);
          cur = hit ? toRV(hit[1]) : undefined;
        } else if (o.t === "node") cur = toRV(o.fields[String(key)]);
        else return undefined;
      }
      return cur;
    }
    case "len": { const v = evalExpr(e.arg, state); if (v && typeof v === "object") return sizeOf(state.heap[v.ref]); if (typeof v === "string") return v.length; return undefined; }
    case "cmp": {
      const l = evalExpr(e.l, state), r = evalExpr(e.r, state);
      const a = l && typeof l === "object" ? l.ref : l, b = r && typeof r === "object" ? r.ref : r;
      switch (e.op) {
        case "==": return a === b || (a == null && b == null);
        case "!=": return !(a === b || (a == null && b == null));
        case "<": return a != null && b != null && a < b;
        case "<=": return a != null && b != null && a <= b;
        case ">": return a != null && b != null && a > b;
        case ">=": return a != null && b != null && a >= b;
      }
      return false;
    }
    case "and": return truthy(evalExpr(e.l, state)) && truthy(evalExpr(e.r, state));
    case "or": return truthy(evalExpr(e.l, state)) || truthy(evalExpr(e.r, state));
    case "not": return !truthy(evalExpr(e.e, state));
    case "truthy": return truthy(evalExpr(e.e, state));
  }
}

function truthy(v: RV): boolean {
  if (v === undefined || v === null || v === false || v === 0 || v === "") return false;
  if (typeof v === "number" && Number.isNaN(v)) return false;
  return true;
}

export type Condition = { ok: true; test: (state: TraceState) => boolean; source: string } | { ok: false; error: string; source: string };

/** Parses a condition; `test` never throws (missing variables make it false). */
export function parseCondition(source: string): Condition {
  const src = source.trim();
  if (!src) return { ok: false, error: "Empty condition", source };
  try {
    const expr = new Parser(tokenize(src)).parse();
    return { ok: true, source: src, test: (state) => { try { return truthy(evalExpr(expr, state)); } catch { return false; } } };
  } catch (e) {
    return { ok: false, error: (e as Error).message, source };
  }
}
