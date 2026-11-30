/**
 * Type inference over the scanned file: the type of a receiver chain (`map.get(k).`, `grid[i].`, `root.left.`),
 * member lookup through supertypes with generic substitution, overload choice by argument count/types, and the
 * types of `var` locals and untyped lambda parameters (from the functional interface they are passed as).
 */
import { JDK, type ClassDef, type FieldDef, type MethodDef } from "./jdk";
import { PRIMITIVES } from "./lexer";
import { classAt, methodAt, userClass, visibleMethods, visibleVars, type ClassSym, type FileModel, type VarSym } from "./scope";
import { boxed, elementOfArray, parseTypeAt, substitute, t, unboxedName, type JType } from "./types";

export interface Ref {
  type: JType;
  /** true when the expression names a class (`Math`, `Integer`, `Map.Entry`) rather than a value */
  isStatic: boolean;
}

const NUMERIC_RANK: Record<string, number> = { byte: 1, short: 2, char: 2, int: 3, long: 4, float: 5, double: 6 };

export class Inference {
  private userDefs = new Map<string, ClassDef | null>();
  private resolving = new Set<VarSym>();
  constructor(readonly model: FileModel) {}

  private txt(i: number): string | undefined { return this.model.tokens[i]?.text; }
  private kind(i: number) { return this.model.tokens[i]?.kind; }

  // ---------------------------------------------------------------- classes & members

  /** Class definition: the student's own classes win over the built-in table (so a custom ListNode is honoured). */
  classDef(name: string): ClassDef | null {
    const n = name === "Entry" ? "Map.Entry" : name;
    if (!this.userDefs.has(n)) {
      const c = userClass(this.model, n);
      this.userDefs.set(n, c ? toClassDef(c) : null);
    }
    return this.userDefs.get(n) ?? JDK.get(n) ?? null;
  }

  /** `type` and all its supertypes with type arguments substituted, nearest first, ending with Object. */
  supertypes(type: JType): JType[] {
    const out: JType[] = [];
    const seen = new Set<string>();
    const visit = (ty: JType) => {
      if (seen.has(ty.name)) return;
      seen.add(ty.name);
      out.push(ty);
      const def = this.classDef(ty.name);
      if (!def) return;
      const env = envOf(def, ty);
      for (const s of def.supers) visit(substitute(s, env));
    };
    visit(type);
    if (!seen.has("Object")) out.push(t("Object"));
    return out;
  }

  /** Methods and fields visible on a value (or, with `isStatic`, on a class name) of `type`. */
  members(ref: Ref): { methods: MethodDef[]; fields: FieldDef[]; nested: string[] } {
    const { type, isStatic } = ref;
    const methods: MethodDef[] = [];
    const fields: FieldDef[] = [];
    const nested: string[] = [];
    if (type.dims > 0) {
      if (isStatic) return { methods, fields, nested };
      fields.push({ name: "length", type: t("int"), isStatic: false, doc: "Number of elements in the array (a field, not a method).", owner: "array" });
      methods.push({ name: "clone", ret: type, params: [], varargs: false, isStatic: false, typeParams: [], doc: "A shallow copy of the array.", owner: "array" });
      for (const m of this.classDef("Object")!.methods) methods.push(m);
      return { methods, fields, nested };
    }
    if (PRIMITIVES.has(type.name)) return { methods, fields, nested };
    const sigs = new Set<string>();
    const fieldNames = new Set<string>();
    for (const st of this.supertypes(type)) {
      const def = this.classDef(st.name);
      if (!def) continue;
      const env = envOf(def, st);
      for (const m of def.methods) {
        if (isStatic && !m.isStatic) continue;
        // statics are reachable through the class only (keeps instance lists focused, like IntelliJ)
        if (!isStatic && m.isStatic && !def.user) continue;
        const sm = substMethod(m, env);
        const sig = m.name + "(" + sm.params.map((p) => p.type.name + "[]".repeat(p.type.dims)).join(",") + ")";
        if (sigs.has(sig)) continue;
        sigs.add(sig);
        methods.push(sm);
      }
      for (const f of def.fields) {
        if (isStatic && !f.isStatic) continue;
        if (fieldNames.has(f.name)) continue;
        fieldNames.add(f.name);
        fields.push({ ...f, type: substitute(f.type, env) });
      }
      if (isStatic && st === type) for (const n of def.nested ?? []) nested.push(n);
      if (isStatic) break; // statics are not inherited through the class reference in practice (Integer.MAX_VALUE etc.)
    }
    return { methods, fields, nested };
  }

  /** Element type of something an enhanced for loop can iterate. */
  elementType(type: JType): JType | null {
    if (type.dims > 0) return elementOfArray(type);
    for (const st of this.supertypes(type)) if (st.name === "Iterable") return st.args[0] ?? t("Object");
    return null;
  }

  isAssignable(from: JType, to: JType): boolean {
    if (from.dims !== to.dims) return to.name === "Object" && to.dims === 0;
    if (from.name === to.name) return true;
    if (from.dims === 0) {
      const fr = NUMERIC_RANK[from.name] ?? NUMERIC_RANK[unboxedName(from.name) ?? ""];
      const tr = NUMERIC_RANK[to.name];
      if (fr && tr) return fr <= tr;
      if (PRIMITIVES.has(from.name)) return boxed(from).name === to.name || to.name === "Object";
    }
    return this.supertypes(from).some((s) => s.name === to.name);
  }

  // ---------------------------------------------------------------- variables

  /** Declared or inferred type of a variable. */
  varType(v: VarSym): JType | null {
    if (v.type) return v.type;
    if (this.resolving.has(v)) return null;
    this.resolving.add(v);
    try {
      if (v.initStart !== undefined) {
        const end = this.exprEnd(v.initStart);
        return this.exprType(v.initStart, end - 1, v.offset)?.type ?? null;
      }
      if (v.iterStart !== undefined) {
        const end = this.exprEnd(v.iterStart);
        const it = this.exprType(v.iterStart, end - 1, v.offset);
        return it ? this.elementType(it.type) : null;
      }
      if (v.lambdaArrow !== undefined) return this.lambdaParamType(v.lambdaArrow, v.lambdaIndex ?? 0);
      return null;
    } finally {
      this.resolving.delete(v);
    }
  }

  /** End (exclusive token index) of the expression starting at `i`: `;` / `,` at depth 0, or an unmatched closer. */
  exprEnd(i: number): number {
    const { tokens, match } = this.model;
    while (i < tokens.length) {
      const s = tokens[i].text;
      if (s === "(" || s === "[" || s === "{") { i = match[i] + 1; continue; }
      if (s === ";" || s === "," || s === ")" || s === "]" || s === "}" || s === ":") return i;
      i++;
    }
    return tokens.length;
  }

  // ---------------------------------------------------------------- expressions

  /** First token of the primary/member chain ending at token `end` (inclusive). */
  chainStart(end: number): number {
    const { tokens, match } = this.model;
    let k = end;
    for (;;) {
      const s = tokens[k]?.text;
      if (s === undefined) return k + 1;
      if (s === ")") {
        const open = match[k];
        if (open < 0) return k + 1;
        k = open - 1;
        // generic diamond / type args before the parenthesis: new ArrayList<>(…)
        if (this.txt(k) === ">") {
          const lt = this.angleOpen(k);
          if (lt >= 0 && this.kind(lt - 1) === "ident") k = lt - 1;
        }
        if (this.kind(k) === "ident") {
          // method call or constructor
          let q = k;
          while (this.txt(q - 1) === "." && this.kind(q - 2) === "ident" && this.txt(q - 3) === "new") q -= 2; // new java.util.X(…)
          if (this.txt(q - 1) === "new") return q - 1;
          if (this.txt(k - 1) === ".") { k -= 2; continue; }
          return k;
        }
        return open; // parenthesised expression or cast group
      }
      if (s === "]") {
        const open = match[k];
        if (open < 0) return k + 1;
        k = open - 1;
        if (this.txt(k) === "]" || this.kind(k) === "ident" || this.txt(k) === ")") continue;
        // new int[n][m]
        if (this.kind(k) === "keyword" && PRIMITIVES.has(this.txt(k)!) && this.txt(k - 1) === "new") return k - 1;
        return open + 1;
      }
      if (s === "}") {
        // new int[]{…}
        const open = match[k];
        if (open > 0 && this.txt(open - 1) === "]") { k = open - 1; continue; }
        return k + 1;
      }
      const kd = tokens[k].kind;
      if (kd === "ident" || kd === "string" || kd === "char" || kd === "number" || s === "this" || s === "super" || s === "true" || s === "false") {
        if (this.txt(k - 1) === "." ) { k -= 2; continue; }
        if (this.txt(k - 1) === "new") return k - 1;
        return k;
      }
      return k + 1;
    }
  }

  angleOpen(gt: number): number {
    let depth = 0;
    for (let k = gt; k >= 0; k--) {
      const s = this.txt(k);
      if (s === ">") depth++;
      else if (s === "<") { depth--; if (depth === 0) return k; }
      else if (s === ";" || s === "{" || s === "}" || s === "(" || s === ")") return -1;
    }
    return -1;
  }

  /** Type of the expression spanning tokens [start, end] (inclusive), looked up at `offset`. Only chains. */
  exprType(start: number, end: number, offset: number): Ref | null {
    if (end < start) return null;
    const cs = this.chainStart(end);
    if (cs !== start) {
      // ternary `c ? a : b` — take the true branch; casts `(T) x`
      const s = this.txt(start);
      if (s === "(") {
        const close = this.model.match[start];
        const r = parseTypeAt(this.model.tokens, start + 1);
        if (r && r.next === close && close < end) return { type: r.type, isStatic: false };
      }
      return cs > start && cs <= end ? this.evalChain(cs, end, offset) : null;
    }
    return this.evalChain(start, end, offset);
  }

  /** Evaluate the chain [start, end] (inclusive). */
  evalChain(start: number, end: number, offset: number): Ref | null {
    const { tokens, match } = this.model;
    let j = start;
    let ref: Ref | null = null;
    const tok = tokens[j];
    if (!tok) return null;
    const s = tok.text;
    if (s === "new") {
      const r = parseTypeAt(tokens, j + 1);
      if (!r) return null;
      j = r.next;
      let type = r.type;
      if (this.txt(j) === "[") {
        let dims = 0;
        while (this.txt(j) === "[" && j <= end) { dims++; j = match[j] + 1; }
        if (this.txt(j) === "{") j = match[j] + 1;
        type = { ...type, dims: type.dims + dims };
      } else if (this.txt(j) === "(") {
        j = match[j] + 1;
        if (this.txt(j) === "{") j = match[j] + 1;
        if (type.args.length === 0) type = this.diamondTarget(start, type);
      } else if (this.txt(j) === "{") j = match[j] + 1; // new int[]{…}
      ref = { type, isStatic: false };
    } else if (tok.kind === "string") { ref = { type: t("String"), isStatic: false }; j++; }
    else if (tok.kind === "char") { ref = { type: t("char"), isStatic: false }; j++; }
    else if (tok.kind === "number") {
      const n = s.toLowerCase();
      const type = /[lL]$/.test(n) ? "long" : /^0x/.test(n) ? "int" : /[.efd]/.test(n) ? "double" : "int";
      ref = { type: t(type), isStatic: false };
      j++;
    } else if (s === "true" || s === "false") { ref = { type: t("boolean"), isStatic: false }; j++; }
    else if (s === "this") {
      const c = classAt(this.model, offset);
      if (!c) return null;
      ref = { type: t(c.kind === "anonymous" ? c.supers[0]?.name ?? "Object" : c.name, c.typeParams.map((p) => t(p))), isStatic: false };
      j++;
    } else if (s === "super") {
      const c = classAt(this.model, offset);
      ref = { type: c?.supers[0] ?? t("Object"), isStatic: false };
      j++;
    } else if (s === "(") {
      const close = match[start];
      if (close > end) return null;
      ref = this.exprType(start + 1, close - 1, offset);
      if (!ref) return null;
      j = close + 1;
    } else if (tok.kind === "ident") {
      if (this.txt(j + 1) === "(") {
        const m = this.pickMethod(visibleMethods(this.model, offset).filter((x) => x.name === s).map(methodSymToDef), j + 1, {}, offset);
        if (!m) return null;
        ref = { type: m.ret, isStatic: false };
        j = match[j + 1] + 1;
      } else {
        const v = visibleVars(this.model, offset).find((x) => x.name === s);
        if (v) {
          const ty = this.varType(v);
          if (!ty) return null;
          ref = { type: ty, isStatic: false };
          j++;
        } else if (this.classDef(s)) {
          ref = { type: t(s), isStatic: true };
          j++;
        } else if (/^[a-z]/.test(s)) {
          // package-qualified class: java.util.Arrays
          let k = j;
          while (this.txt(k + 1) === "." && this.kind(k + 2) === "ident" && !this.classDef(this.txt(k + 2)!)) k += 2;
          if (this.txt(k + 1) === "." && this.classDef(this.txt(k + 2) ?? "")) { ref = { type: t(this.txt(k + 2)!), isStatic: true }; j = k + 3; }
          else return null;
        } else return null;
      }
    } else return null;

    // postfix: [i]  .field  .method(…)
    while (ref && j <= end) {
      const p = this.txt(j);
      if (p === "[") {
        if (ref.type.dims === 0) return null;
        ref = { type: elementOfArray(ref.type), isStatic: false };
        j = match[j] + 1;
        continue;
      }
      if (p === "." && (this.kind(j + 1) === "ident" || this.txt(j + 1) === "<")) {
        let n = j + 1;
        if (this.txt(n) === "<") { // explicit method type args: Collections.<Integer>emptyList()
          let d = 0;
          for (; n <= end; n++) { if (this.txt(n) === "<") d++; else if (this.txt(n) === ">" && --d === 0) { n++; break; } }
        }
        const name = this.txt(n)!;
        if (this.txt(n + 1) === "(") {
          const mem = this.members(ref);
          const m = this.pickMethod(mem.methods.filter((x) => x.name === name), n + 1, {}, offset);
          if (!m) return null;
          ref = { type: m.ret, isStatic: false };
          j = match[n + 1] + 1;
          continue;
        }
        if (ref.isStatic) {
          const def = this.classDef(ref.type.name);
          if (def?.nested?.includes(name)) { ref = { type: t(`${ref.type.name}.${name}`), isStatic: true }; j = n + 1; continue; }
        }
        const f: FieldDef | undefined = this.members(ref).fields.find((x) => x.name === name);
        if (!f) return null;
        ref = { type: f.type, isStatic: false };
        j = n + 1;
        continue;
      }
      return null;
    }
    return ref;
  }

  /** `List<int[]> x = new ArrayList<>()` — the diamond takes the declared type's arguments. */
  private diamondTarget(newIdx: number, type: JType): JType {
    if (this.txt(newIdx - 1) !== "=" || this.kind(newIdx - 2) !== "ident") return type;
    const nameTok = this.model.tokens[newIdx - 2];
    const v = this.model.vars.find((x) => x.offset === nameTok.start) ?? this.model.classes.flatMap((c) => c.fields).find((x) => x.offset === nameTok.start);
    const declared = v?.type;
    if (!declared || !declared.args.length) return type;
    if (declared.name === type.name) return declared;
    // map the declared supertype's args onto the implementation's params (HashMap<K,V> → Map<K,V>)
    const def = this.classDef(type.name);
    if (!def) return type;
    const probe = t(type.name, def.typeParams.map((p) => t(p)));
    const sup = this.supertypes(probe).find((s) => s.name === declared.name);
    if (!sup) return type;
    const env: Record<string, JType> = {};
    sup.args.forEach((a, i) => { if (declared.args[i] && def.typeParams.includes(a.name)) env[a.name] = declared.args[i]; });
    return t(type.name, def.typeParams.map((p) => env[p] ?? t("Object")));
  }

  // ---------------------------------------------------------------- calls

  /** Top-level argument token ranges of the call whose `(` is at `open`: [start, endExclusive][]. */
  callArgs(open: number): [number, number][] {
    const { tokens, match } = this.model;
    const close = Math.min(match[open], tokens.length);
    const out: [number, number][] = [];
    let a = open + 1;
    if (a >= close) return out;
    let k = a;
    while (k < close) {
      const s = tokens[k].text;
      if (s === "(" || s === "[" || s === "{") { k = match[k] + 1; continue; }
      if (s === ",") { out.push([a, k]); a = k + 1; }
      k++;
    }
    out.push([a, close]);
    return out;
  }

  /** Choose the overload for the call at `open` and return it with its return type resolved. */
  pickMethod(cands: MethodDef[], open: number, env: Record<string, JType>, offset: number): MethodDef | null {
    if (!cands.length) return null;
    const args = this.callArgs(open);
    const argTypes = args.map(([a, b]) => (this.isLambda(a, b) ? null : this.exprType(a, b - 1, offset)?.type ?? null));
    let best: MethodDef | null = null;
    let bestScore = -Infinity;
    for (const m of cands) {
      const n = m.params.length;
      if (!(args.length === n || (m.varargs && args.length >= n - 1))) continue;
      let score = 0;
      for (let i = 0; i < args.length; i++) {
        const at = argTypes[i];
        const p = m.params[Math.min(i, n - 1)];
        if (!at || !p) continue;
        const pt = m.varargs && i >= n - 1 && at.dims < p.type.dims ? elementOfArray(p.type) : p.type;
        if (m.typeParams.includes(pt.name) && pt.args.length === 0) { score += 1; continue; }
        score += at.name === pt.name && at.dims === pt.dims ? 3 : this.isAssignable(at, pt) ? 1 : -5;
      }
      if (score > bestScore) { bestScore = score; best = m; }
    }
    if (!best) best = cands.find((m) => m.params.length >= args.length) ?? cands[0];
    // bind method type params from argument types
    const menv: Record<string, JType> = { ...env };
    const chosen = best;
    argTypes.forEach((at, i) => {
      const p = chosen.params[Math.min(i, chosen.params.length - 1)];
      if (!at || !p) return;
      const vararg = chosen.varargs && i >= chosen.params.length - 1 && at.dims < p.type.dims;
      this.unify(vararg ? elementOfArray(p.type) : p.type, at, chosen.typeParams, menv);
    });
    return best.typeParams.length ? substMethod(best, menv) : best;
  }

  private isLambda(a: number, b: number): boolean {
    for (let k = a; k < b; k++) {
      const s = this.txt(k);
      if (s === "->" || s === "::") return true;
      if (s === "(" ) { const m = this.model.match[k]; if (this.txt(m + 1) === "->") return true; k = m; }
    }
    return false;
  }

  /** Bind type variables of `param` (from `tvars`) by matching against the argument type. */
  unify(param: JType, arg: JType, tvars: string[], env: Record<string, JType>): void {
    if (param.args.length === 0 && tvars.includes(param.name)) {
      if (env[param.name] || arg.dims < param.dims) return;
      const bound = { ...arg, dims: arg.dims - param.dims };
      env[param.name] = bound.dims === 0 ? boxed(bound) : bound;
      return;
    }
    if (param.dims > 0) {
      if (arg.dims >= param.dims) this.unify(elementOfArray(param), elementOfArray(arg), tvars, env);
      return;
    }
    if (!param.args.length || arg.dims > 0) return;
    const sup = this.supertypes(arg).find((s) => s.name === param.name);
    if (!sup) return;
    param.args.forEach((pa, i) => { if (sup.args[i]) this.unify(pa, sup.args[i], tvars, env); });
  }

  /** Methods a call at `open` (the `(`) may resolve to, with the receiver's type args substituted. */
  callCandidates(open: number, offset: number): { methods: MethodDef[]; ctor?: JType } {
    const { tokens } = this.model;
    let k = open - 1;
    if (this.txt(k) === ">") {
      const lt = this.angleOpen(k);
      if (lt < 0) return { methods: [] };
      k = lt - 1;
    }
    if (tokens[k]?.kind !== "ident" && this.txt(k) !== "this" && this.txt(k) !== "super") return { methods: [] };
    const name = tokens[k].text;
    let q = k;
    while (this.txt(q - 1) === "." && this.kind(q - 2) === "ident" && this.txt(q - 3) !== undefined && this.chainIsQualifiedNew(q)) q -= 2;
    if (this.txt(q - 1) === "new") {
      const r = parseTypeAt(tokens, q);
      let type = r?.type ?? t(name);
      if (!type.args.length) type = this.diamondTarget(q - 1, type);
      const def = this.classDef(type.name);
      if (!def) return { methods: [], ctor: type };
      const env = envOf(def, type);
      return { methods: def.ctors.map((c) => substMethod({ ...c, ret: type }, env)), ctor: type };
    }
    if (this.txt(k - 1) === ".") {
      const recvEnd = k - 2;
      const recv = this.exprType(this.chainStart(recvEnd), recvEnd, offset);
      if (!recv) return { methods: [] };
      return { methods: this.members(recv).methods.filter((m) => m.name === name) };
    }
    if (name === "this" || name === "super") return { methods: [] };
    return { methods: visibleMethods(this.model, offset).filter((m) => m.name === name).map(methodSymToDef) };
  }

  private chainIsQualifiedNew(q: number): boolean {
    // walk back over a.b.C to see whether it is preceded by `new`
    let k = q;
    while (this.txt(k - 1) === "." && this.kind(k - 2) === "ident") k -= 2;
    return this.txt(k - 1) === "new";
  }

  /** Type of parameter `idx` of the lambda whose arrow is at `arrow`, from the functional interface it targets. */
  lambdaParamType(arrow: number, idx: number): JType | null {
    const { match } = this.model;
    const prev = arrow - 1;
    const lstart = this.txt(prev) === ")" ? match[prev] : prev;
    const before = lstart - 1;
    const offset = this.model.tokens[arrow].start;
    let target: JType | null = null;
    if (this.txt(before) === "=" && this.kind(before - 1) === "ident") {
      const nameTok = this.model.tokens[before - 1];
      const v = this.model.vars.find((x) => x.offset === nameTok.start) ?? this.model.classes.flatMap((c) => c.fields).find((x) => x.offset === nameTok.start);
      target = v?.type ?? null;
    } else if (this.txt(before) === "return") {
      target = methodAt(this.model, offset)?.ret ?? null;
    } else if (this.txt(before) === "(" || this.txt(before) === ",") {
      // argument of a call: find the call's `(` and the argument index
      let open = -1;
      let argIdx = 0;
      for (let k = before; k >= 0; k--) {
        const s = this.txt(k);
        if (s === ")" || s === "]" || s === "}") { k = match[k]; continue; }
        if (s === ",") { argIdx++; continue; }
        if (s === "(") { open = k; break; }
        if (s === ";" || s === "{") break;
      }
      if (open < 0) return null;
      const { methods } = this.callCandidates(open, offset);
      const args = this.callArgs(open);
      for (const m0 of methods) {
        if (m0.params.length <= argIdx && !m0.varargs) continue;
        if (m0.params.length !== args.length && !m0.varargs) continue;
        // bind method type params from the other (non-lambda) arguments
        const menv: Record<string, JType> = {};
        args.forEach(([a, b], i) => {
          if (i === argIdx || this.isLambda(a, b) || !m0.params[i]) return;
          const at = this.exprType(a, b - 1, offset)?.type;
          if (at) this.unify(m0.params[i].type, at, m0.typeParams, menv);
        });
        const pt = substitute(m0.params[Math.min(argIdx, m0.params.length - 1)].type, menv);
        const r = this.samParam(pt, idx);
        if (r) return r;
      }
      return null;
    }
    return target ? this.samParam(target, idx) : null;
  }

  private samParam(fi: JType, idx: number): JType | null {
    const def = this.classDef(fi.name);
    if (!def?.sam) return null;
    const p = def.sam.params[idx];
    if (!p) return null;
    const r = substitute(p, envOf(def, fi));
    // unresolved type variable → unknown
    if (r.args.length === 0 && r.dims === 0 && def.typeParams.includes(r.name)) return null;
    return r;
  }
}

export function envOf(def: ClassDef, type: JType): Record<string, JType> {
  const env: Record<string, JType> = {};
  def.typeParams.forEach((p, i) => { if (type.args[i]) env[p] = type.args[i]; });
  return env;
}

function substMethod(m: MethodDef, env: Record<string, JType>): MethodDef {
  if (!Object.keys(env).length) return m;
  return { ...m, ret: substitute(m.ret, env), params: m.params.map((p) => ({ name: p.name, type: substitute(p.type, env) })) };
}

export function methodSymToDef(m: ClassSym["methods"][number]): MethodDef {
  return { name: m.name, ret: m.ret, params: m.params, varargs: m.varargs, isStatic: m.isStatic, typeParams: [], owner: m.owner.name };
}

function toClassDef(c: ClassSym): ClassDef {
  return {
    name: c.name, typeParams: c.typeParams, supers: c.supers, user: true, isInterface: c.kind === "interface",
    methods: c.methods.filter((m) => !m.isCtor).map(methodSymToDef),
    ctors: c.methods.filter((m) => m.isCtor).map((m) => ({ ...methodSymToDef(m), ret: t(c.name) })),
    fields: c.fields.map((f) => ({ name: f.name, type: f.type ?? t("Object"), isStatic: !!f.isStatic, owner: c.name })),
    nested: [],
  };
}
