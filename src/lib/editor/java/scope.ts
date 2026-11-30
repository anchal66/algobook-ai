/**
 * Structural scan of a Java file for editor intelligence: classes (incl. nested / anonymous / records / enums),
 * their fields and methods, and every parameter / local variable with the source range where it is in scope.
 * Pure and tolerant — unclosed braces extend to the end of the file, unparseable tokens are skipped.
 */
import { matchBrackets, tokenize, type Token } from "./lexer";
import { parseTypeArgs, parseTypeAt, t, type JType } from "./types";

export type VarKind = "param" | "local" | "field" | "lambda" | "for" | "catch" | "resource" | "pattern" | "enumConst";

export interface VarSym {
  name: string;
  /** null = untyped lambda parameter or `var` (resolved lazily from `lambdaArrow` / `initStart` / `iterStart`) */
  type: JType | null;
  kind: VarKind;
  /** offset of the name */
  offset: number;
  /** visible from here (end of the name) … */
  scopeStart: number;
  /** … to here (start of the closing token of the enclosing block / statement) */
  scopeEnd: number;
  isStatic?: boolean;
  /** `var x = <init>`: token index of the initializer */
  initStart?: number;
  /** `for (var x : <iter>)`: token index of the iterable expression */
  iterStart?: number;
  /** untyped lambda parameter: token index of `->` and the parameter's position */
  lambdaArrow?: number;
  lambdaIndex?: number;
  /** declaring class (fields) */
  owner?: ClassSym;
}

export interface MethodSym {
  name: string;
  ret: JType;
  params: { name: string; type: JType }[];
  varargs: boolean;
  isStatic: boolean;
  isCtor: boolean;
  offset: number;
  /** body range (offsets); -1 for abstract / interface methods */
  bodyStart: number;
  bodyEnd: number;
  owner: ClassSym;
}

export interface ClassSym {
  name: string;
  kind: "class" | "interface" | "enum" | "record" | "anonymous";
  typeParams: string[];
  supers: JType[];
  fields: VarSym[];
  methods: MethodSym[];
  /** body range (offsets of `{` and `}`) */
  bodyStart: number;
  bodyEnd: number;
  parent: ClassSym | null;
  isStatic: boolean;
}

export interface FileModel {
  src: string;
  tokens: Token[];
  match: Int32Array;
  classes: ClassSym[];
  /** params, locals, lambda / for / catch / pattern variables — fields live on their class */
  vars: VarSym[];
}

const MODIFIERS = new Set(["public", "private", "protected", "static", "final", "abstract", "synchronized", "native", "transient", "volatile", "strictfp", "default", "sealed", "non"]);
const CLASS_KW = new Set(["class", "interface", "enum", "record"]);

export function scanJava(src: string): FileModel {
  const { tokens } = tokenize(src);
  const match = matchBrackets(tokens);
  const classes: ClassSym[] = [];
  const vars: VarSym[] = [];
  const N = tokens.length;
  const off = (i: number) => (i < N ? tokens[i].start : src.length);
  const txt = (i: number) => tokens[i]?.text;
  /** offset where a scope closed by token `close` ends */
  const endOff = (close: number) => (close >= N ? src.length : tokens[close].start);

  /** End of the statement starting at j: index of `;` at depth 0, or of an unmatched closer, or limit. */
  function stmtEnd(j: number, limit: number): number {
    while (j < limit) {
      const s = txt(j);
      if (s === "(" || s === "[" || s === "{") { j = match[j] + 1; continue; }
      if (s === ";" || s === ")" || s === "]" || s === "}") return j;
      j++;
    }
    return limit;
  }

  /** Skip annotations and modifiers. */
  function skipModifiers(j: number): number {
    for (;;) {
      if (txt(j) === "@" && tokens[j + 1]?.kind === "ident" && txt(j + 1) !== "interface") {
        j += 2;
        while (txt(j) === "." && tokens[j + 1]?.kind === "ident") j += 2;
        if (txt(j) === "(") j = match[j] + 1;
        continue;
      }
      if (MODIFIERS.has(txt(j) ?? "")) {
        if (txt(j) === "non" && txt(j + 1) === "-") j += 3; // non-sealed
        else j++;
        continue;
      }
      return j;
    }
  }

  /** Parse `(Type a, final Type b...)` → params. `open` is the `(`. */
  function parseParamList(open: number): { params: { name: string; type: JType; offset: number }[]; varargs: boolean } {
    const close = Math.min(match[open], N);
    const params: { name: string; type: JType; offset: number }[] = [];
    let varargs = false;
    let j = open + 1;
    while (j < close) {
      j = skipModifiers(j);
      const r = parseTypeAt(tokens, j, { allowVarargs: true });
      if (!r || tokens[r.next]?.kind !== "ident") {
        // skip to the next comma
        while (j < close && txt(j) !== ",") j = txt(j) === "(" || txt(j) === "[" || txt(j) === "{" ? match[j] + 1 : j + 1;
        j++;
        continue;
      }
      if (txt(r.next - 1) === "...") varargs = true;
      let type = r.type;
      let k = r.next + 1;
      while (txt(k) === "[" && txt(k + 1) === "]") { type = { ...type, dims: type.dims + 1 }; k += 2; }
      params.push({ name: tokens[r.next].text, type, offset: tokens[r.next].start });
      j = k;
      while (j < close && txt(j) !== ",") j++;
      j++;
    }
    return { params, varargs };
  }

  /** Class / interface / enum / record declaration at `j` (the keyword). Returns the index after it. */
  function scanClassDecl(j: number, parent: ClassSym | null, isStatic: boolean): number {
    const kind = txt(j) as ClassSym["kind"];
    const nameTok = tokens[j + 1];
    if (!nameTok || nameTok.kind !== "ident") return j + 1;
    const cls: ClassSym = {
      name: nameTok.text, kind, typeParams: [], supers: [], fields: [], methods: [], bodyStart: -1, bodyEnd: -1, parent,
      isStatic: isStatic || kind !== "class" || parent === null,
    };
    let k = j + 2;
    if (txt(k) === "<") {
      let depth = 0;
      for (; k < N; k++) {
        if (txt(k) === "<") depth++;
        else if (txt(k) === ">") { depth--; if (depth === 0) { k++; break; } }
        else if (depth === 1 && tokens[k].kind === "ident" && (txt(k - 1) === "<" || txt(k - 1) === ",")) cls.typeParams.push(tokens[k].text);
      }
    }
    let recordOpen = -1;
    if (kind === "record" && txt(k) === "(") { recordOpen = k; k = match[k] + 1; }
    // extends / implements / permits
    while (k < N && txt(k) !== "{" && txt(k) !== ";") {
      if (txt(k) === "extends" || txt(k) === "implements" || txt(k) === ",") {
        const r = parseTypeAt(tokens, k + 1);
        if (r) { cls.supers.push(r.type); k = r.next; continue; }
      }
      k++;
    }
    classes.push(cls);
    if (txt(k) !== "{") return k + 1;
    cls.bodyStart = off(k);
    cls.bodyEnd = endOff(match[k]);
    if (recordOpen >= 0) {
      for (const p of parseParamList(recordOpen).params) {
        cls.fields.push({ name: p.name, type: p.type, kind: "field", offset: p.offset, scopeStart: cls.bodyStart, scopeEnd: cls.bodyEnd, owner: cls });
        cls.methods.push({ name: p.name, ret: p.type, params: [], varargs: false, isStatic: false, isCtor: false, offset: p.offset, bodyStart: -1, bodyEnd: -1, owner: cls });
      }
    }
    scanClassBody(k, cls);
    return match[k] + 1;
  }

  function scanClassBody(open: number, cls: ClassSym): void {
    const end = Math.min(match[open], N);
    let j = open + 1;
    if (cls.kind === "enum") {
      // constants: A, B(1), C { ... } ;
      while (j < end && txt(j) !== ";" && txt(j) !== "}") {
        j = skipModifiers(j);
        if (tokens[j]?.kind === "ident") {
          cls.fields.push({ name: tokens[j].text, type: t(cls.name), kind: "enumConst", offset: tokens[j].start, scopeStart: cls.bodyStart, scopeEnd: cls.bodyEnd, isStatic: true, owner: cls });
          j++;
          if (txt(j) === "(") j = match[j] + 1;
          if (txt(j) === "{") j = match[j] + 1;
        } else if (txt(j) === ",") j++;
        else break;
      }
      if (txt(j) === ";") j++;
    }
    while (j < end) {
      if (txt(j) === ";") { j++; continue; }
      const start = j;
      const hadStatic = (() => { for (let k = j; k < N && (MODIFIERS.has(txt(k) ?? "") || txt(k) === "@"); k++) if (txt(k) === "static") return true; return false; })();
      j = skipModifiers(j);
      if (j >= end) break;
      if (CLASS_KW.has(txt(j) ?? "") && tokens[j + 1]?.kind === "ident" && txt(j) !== "record" || (txt(j) === "record" && tokens[j + 1]?.kind === "ident" && txt(j + 2) !== "=" && txt(j + 2) !== ";")) {
        j = scanClassDecl(j, cls, hadStatic);
        continue;
      }
      if (txt(j) === "@" && txt(j + 1) === "interface") { j = scanClassDecl(j + 1, cls, true); continue; }
      if (txt(j) === "{") {
        // initializer block
        walk(j + 1, Math.min(match[j], N), cls, true);
        j = match[j] + 1;
        continue;
      }
      // generic method type params
      if (txt(j) === "<") {
        const r = parseTypeArgs(tokens, j);
        if (r) j = r.next;
      }
      // constructor
      if (tokens[j]?.kind === "ident" && txt(j) === cls.name && txt(j + 1) === "(") {
        j = scanMethod(j, t(cls.name, cls.typeParams.map((p) => t(p))), cls, false, true);
        continue;
      }
      const r = parseTypeAt(tokens, j);
      if (!r || tokens[r.next]?.kind !== "ident") {
        // not a member — step over it (an opener is skipped whole so a half-typed member cannot derail the scan)
        if (txt(j) === "(" || txt(j) === "[") j = match[j] + 1;
        else if (txt(j) === "{") { walk(j + 1, Math.min(match[j], N), cls, true); j = match[j] + 1; }
        else j = Math.max(j + 1, start + 1);
        continue;
      }
      const nameIdx = r.next;
      if (txt(nameIdx + 1) === "(") {
        j = scanMethod(nameIdx, r.type, cls, hadStatic, false);
        continue;
      }
      // field declarators: a [= init] (, b [= init])* ;
      let k = nameIdx;
      for (;;) {
        if (tokens[k]?.kind !== "ident") break;
        let type = r.type;
        let m = k + 1;
        while (txt(m) === "[" && txt(m + 1) === "]") { type = { ...type, dims: type.dims + 1 }; m += 2; }
        cls.fields.push({
          name: tokens[k].text, type: r.type.name === "var" ? null : type, kind: "field", offset: tokens[k].start,
          scopeStart: cls.bodyStart, scopeEnd: cls.bodyEnd, isStatic: hadStatic || cls.kind === "interface", owner: cls,
        });
        if (txt(m) === "=") {
          const e = stmtEndOrComma(m + 1, end);
          walk(m + 1, e, cls, false);
          m = e;
        }
        if (txt(m) === ",") { k = m + 1; continue; }
        k = m;
        break;
      }
      j = Math.max(k + (txt(k) === ";" ? 1 : 0), start + 1);
    }
  }

  /** `;` or `,` at depth 0 (or an unmatched closer / limit). */
  function stmtEndOrComma(j: number, limit: number): number {
    while (j < limit) {
      const s = txt(j);
      if (s === "(" || s === "[" || s === "{") { j = match[j] + 1; continue; }
      if (s === ";" || s === "," || s === ")" || s === "]" || s === "}") return j;
      j++;
    }
    return limit;
  }

  /** Method or constructor whose name is at `nameIdx`. Returns the index after it. */
  function scanMethod(nameIdx: number, ret: JType, cls: ClassSym, isStatic: boolean, isCtor: boolean): number {
    const open = nameIdx + 1;
    const { params, varargs } = parseParamList(open);
    let k = Math.min(match[open], N) + 1;
    while (k < N && txt(k) !== "{" && txt(k) !== ";" && txt(k) !== "}") k++; // throws …, default value
    const hasBody = txt(k) === "{";
    const bodyEndIdx = hasBody ? match[k] : -1;
    const m: MethodSym = {
      name: tokens[nameIdx].text, ret, params: params.map(({ name, type }) => ({ name, type })), varargs, isStatic, isCtor,
      offset: tokens[nameIdx].start, bodyStart: hasBody ? off(k) : -1, bodyEnd: hasBody ? endOff(bodyEndIdx) : -1, owner: cls,
    };
    cls.methods.push(m);
    if (!hasBody) return k + 1;
    for (const p of params) vars.push({ name: p.name, type: p.type, kind: "param", offset: p.offset, scopeStart: p.offset + p.name.length, scopeEnd: m.bodyEnd });
    walk(k + 1, Math.min(bodyEndIdx, N), cls, true);
    return bodyEndIdx + 1;
  }

  /** Lambda at `arrow` (`->`): registers its parameters; returns nothing (the body is walked by the caller). */
  function lambdaParams(arrow: number, limit: number): void {
    const prev = arrow - 1;
    const body = arrow + 1;
    let scopeEndIdx: number;
    if (txt(body) === "{") scopeEndIdx = match[body];
    else scopeEndIdx = stmtEndOrComma(body, limit);
    const scopeEnd = endOff(scopeEndIdx);
    if (tokens[prev]?.kind === "ident") {
      // switch rule `case A ->` / `case A, B ->` is not a lambda
      let q = prev - 1;
      while (txt(q) === "," && tokens[q - 1] && tokens[q - 1].kind !== "punct") q -= 2;
      if (txt(q) === "case") return;
      vars.push({ name: tokens[prev].text, type: null, kind: "lambda", offset: tokens[prev].start, scopeStart: tokens[arrow].end, scopeEnd, lambdaArrow: arrow, lambdaIndex: 0 });
      return;
    }
    if (txt(prev) !== ")") return;
    const open = match[prev];
    if (open < 0) return;
    // (a, b) or (int a, int b)
    let idx = 0;
    let j = open + 1;
    while (j < prev) {
      let e = j;
      while (e < prev && txt(e) !== ",") e = txt(e) === "(" || txt(e) === "[" ? match[e] + 1 : e + 1;
      const last = e - 1;
      if (tokens[last]?.kind === "ident") {
        let type: JType | null = null;
        if (last > j) {
          const r = parseTypeAt(tokens, skipModifiers(j), { allowVarargs: true });
          if (r && r.next === last && r.type.name !== "var") type = r.type;
        }
        vars.push({ name: tokens[last].text, type, kind: "lambda", offset: tokens[last].start, scopeStart: tokens[arrow].end, scopeEnd, lambdaArrow: arrow, lambdaIndex: idx });
      }
      idx++;
      j = e + 1;
    }
  }

  /** End (token index) of the statement whose body starts at `b` (a block or a single statement). */
  function bodyEnd(b: number, limit: number): number {
    if (txt(b) === "{") return match[b];
    // if/for/while chains without braces: take the next `;` at depth 0 (good enough for scoping)
    const e = stmtEnd(b, limit);
    return txt(e) === ";" ? e + 1 : e;
  }

  /**
   * Walk the tokens [from, to) of a block (`decls` = true: local declarations allowed) or an expression
   * (`decls` = false), registering variables and recursing into nested blocks, lambdas and anonymous classes.
   */
  function walk(from: number, to: number, cls: ClassSym, decls: boolean): void {
    const blockEnd = endOff(to);
    let atStmt = true;
    /** type of the declaration statement in progress, for `int a = 1, b = 2;` */
    let declType: JType | null | undefined;
    let depth = 0;
    let j = from;
    while (j < to) {
      const tok = tokens[j];
      const s = tok.text;

      if (s === "{") {
        const prev = txt(j - 1);
        const close = Math.min(match[j], N);
        let inExpr = true;
        if (prev === "->") {
          walk(j + 1, close, cls, true); // lambda block body
        } else if (prev === "=" || prev === "]" || prev === "," || (!decls && prev === "{")) {
          walk(j + 1, close, cls, false); // array initializer
        } else if (prev === ")" && newTypeName(match[j - 1]) !== null) {
          const typeName = newTypeName(match[j - 1])!;
          const anon: ClassSym = {
            name: typeName, kind: "anonymous", typeParams: [], supers: [t(typeName)], fields: [], methods: [],
            bodyStart: tok.start, bodyEnd: endOff(match[j]), parent: cls, isStatic: false,
          };
          classes.push(anon);
          scanClassBody(j, anon);
        } else {
          walk(j + 1, close, cls, true); // block statement
          inExpr = false;
        }
        j = match[j] + 1;
        if (!inExpr) { atStmt = true; declType = undefined; } else atStmt = false;
        continue;
      }
      if (s === "(") depth++;
      else if (s === ")") depth = Math.max(0, depth - 1);
      if (s === "->") lambdaParams(j, to);

      if (s === ";" && depth === 0) { atStmt = true; declType = undefined; j++; continue; }
      if (s === "}" ) { atStmt = true; declType = undefined; j++; continue; }

      if (decls && depth === 0 && atStmt && (s === "for" || s === "catch" || s === "try" || s === "while" || s === "if" || s === "switch") && txt(j + 1) === "(") {
        const open = j + 1;
        const close = Math.min(match[open], N);
        if (s === "for") forHeader(open, close, to);
        else if (s === "catch") catchHeader(open, close);
        else if (s === "try") tryHeader(open, close);
        // scan the header as an expression (lambdas inside), then continue after it as a new statement
        walk(open + 1, close, cls, false);
        j = close + 1;
        atStmt = true;
        continue;
      }

      if (s === "instanceof") {
        const r = parseTypeAt(tokens, skipModifiers(j + 1));
        if (r && tokens[r.next]?.kind === "ident") {
          const nt = tokens[r.next];
          vars.push({ name: nt.text, type: r.type, kind: "pattern", offset: nt.start, scopeStart: nt.end, scopeEnd: blockEnd });
          j = r.next + 1;
          atStmt = false;
          continue;
        }
      }

      if (decls && depth === 0 && atStmt) {
        const k = skipModifiers(j);
        if (CLASS_KW.has(txt(k) ?? "") && tokens[k + 1]?.kind === "ident" && (txt(k) !== "record" || txt(k + 2) === "(")) {
          j = scanClassDecl(k, cls, false); // local class
          continue;
        }
        const d = declAt(k);
        if (d) {
          declType = d.type;
          j = declarator(d.nameIdx, d.type, blockEnd);
          atStmt = false;
          continue;
        }
      }
      if (decls && depth === 0 && s === "," && declType !== undefined && tokens[j + 1]?.kind === "ident" && [",", "=", ";", "["].includes(txt(j + 2) ?? "")) {
        j = declarator(j + 1, declType, blockEnd);
        continue;
      }
      atStmt = depth === 0 && (s === ":" || s === "else" || s === "do");
      j++;
    }
  }

  /** A local declaration starting at `k`: `Type name` followed by `= ; , [ :` (or the end of input). */
  function declAt(k: number): { type: JType | null; nameIdx: number } | null {
    const tk = tokens[k];
    if (!tk || (tk.kind !== "ident" && !(tk.kind === "keyword" && /^(int|long|short|byte|char|boolean|double|float)$/.test(tk.text)))) return null;
    const r = parseTypeAt(tokens, k);
    if (!r || tokens[r.next]?.kind !== "ident") return null;
    const after = txt(r.next + 1);
    if (after !== undefined && !["=", ";", ",", "[", ":", ")"].includes(after)) {
      // tolerate a half-typed declaration on its own line: `int count` ⏎ `count = …`
      const nameTok = tokens[r.next];
      const nextTok = tokens[r.next + 1];
      if (!nextTok || !/\n/.test(src.slice(nameTok.end, nextTok.start))) return null;
    }
    return { type: r.type.name === "var" ? null : r.type, nameIdx: r.next };
  }

  /** Register the declarator whose name is at `nameIdx`; returns the index after its initializer. */
  function declarator(nameIdx: number, type: JType | null, scopeEnd: number): number {
    const nt = tokens[nameIdx];
    let m = nameIdx + 1;
    let ty = type;
    while (txt(m) === "[" && txt(m + 1) === "]") { if (ty) ty = { ...ty, dims: ty.dims + 1 }; m += 2; }
    const v: VarSym = { name: nt.text, type: ty, kind: "local", offset: nt.start, scopeStart: nt.end, scopeEnd };
    if (txt(m) === "=") v.initStart = m + 1;
    vars.push(v);
    return m;
  }

  function forHeader(open: number, close: number, limit: number): void {
    const scopeEnd = endOff(bodyEnd(close + 1, limit));
    const k = skipModifiers(open + 1);
    const r = parseTypeAt(tokens, k);
    if (!r || tokens[r.next]?.kind !== "ident") return;
    const type = r.type.name === "var" ? null : r.type;
    if (txt(r.next + 1) === ":") {
      const nt = tokens[r.next];
      vars.push({ name: nt.text, type, kind: "for", offset: nt.start, scopeStart: nt.end, scopeEnd, iterStart: r.next + 2 });
      return;
    }
    // classic: int i = 0, j = n - 1;
    let n = r.next;
    for (;;) {
      const nt = tokens[n];
      if (!nt || nt.kind !== "ident") return;
      let ty = type;
      let m = n + 1;
      while (txt(m) === "[" && txt(m + 1) === "]") { if (ty) ty = { ...ty, dims: ty.dims + 1 }; m += 2; }
      vars.push({ name: nt.text, type: ty, kind: "for", offset: nt.start, scopeStart: nt.end, scopeEnd, initStart: txt(m) === "=" ? m + 1 : undefined });
      const e = stmtEndOrComma(m, close);
      if (txt(e) !== ",") return;
      n = e + 1;
    }
  }

  function catchHeader(open: number, close: number): void {
    const blockOpen = close + 1;
    if (txt(blockOpen) !== "{") return;
    const last = close - 1;
    if (tokens[last]?.kind !== "ident") return;
    const r = parseTypeAt(tokens, skipModifiers(open + 1));
    const nt = tokens[last];
    vars.push({ name: nt.text, type: r ? r.type : t("Exception"), kind: "catch", offset: nt.start, scopeStart: nt.end, scopeEnd: endOff(match[blockOpen]) });
  }

  function tryHeader(open: number, close: number): void {
    const blockOpen = close + 1;
    const scopeEnd = txt(blockOpen) === "{" ? endOff(match[blockOpen]) : endOff(close);
    let j = open + 1;
    while (j < close) {
      const r = parseTypeAt(tokens, skipModifiers(j));
      if (r && tokens[r.next]?.kind === "ident" && txt(r.next + 1) === "=") {
        const nt = tokens[r.next];
        vars.push({ name: nt.text, type: r.type.name === "var" ? null : r.type, kind: "resource", offset: nt.start, scopeStart: nt.end, scopeEnd, initStart: r.next + 2 });
      }
      const e = stmtEnd(j, close);
      j = e + 1;
    }
  }

  function newTypeName(open: number): string | null {
    let k = open - 1;
    if (txt(k) === ">") {
      let depth = 0;
      for (; k >= 0; k--) {
        if (txt(k) === ">") depth++;
        else if (txt(k) === "<") { depth--; if (depth === 0) { k--; break; } }
      }
    }
    if (tokens[k]?.kind !== "ident") return null;
    const name = tokens[k].text;
    while (txt(k - 1) === "." && tokens[k - 2]?.kind === "ident") k -= 2;
    return txt(k - 1) === "new" ? name : null;
  }

  // top level: package / imports / classes (plus stray statements while the student is mid-edit)
  let j = 0;
  const top: ClassSym = { name: "", kind: "class", typeParams: [], supers: [], fields: [], methods: [], bodyStart: 0, bodyEnd: src.length, parent: null, isStatic: true };
  while (j < N) {
    if (txt(j) === "import" || txt(j) === "package") { j = stmtEnd(j, N) + 1; continue; }
    const k = skipModifiers(j);
    if (CLASS_KW.has(txt(k) ?? "") && tokens[k + 1]?.kind === "ident") { j = scanClassDecl(k, null, true); continue; }
    if (txt(k) === "@" && txt(k + 1) === "interface") { j = scanClassDecl(k + 1, null, true); continue; }
    if (txt(k) === "{") { walk(k + 1, Math.min(match[k], N), top, true); j = match[k] + 1; continue; }
    j = Math.max(k, j) + 1;
  }
  return { src, tokens, match, classes, vars };
}

/** Innermost class whose body contains `offset`. */
export function classAt(model: FileModel, offset: number): ClassSym | null {
  let best: ClassSym | null = null;
  for (const c of model.classes) {
    if (c.bodyStart < 0 || offset <= c.bodyStart || offset > c.bodyEnd) continue;
    if (!best || c.bodyStart >= best.bodyStart) best = c;
  }
  return best;
}

/** Innermost method whose body contains `offset`. */
export function methodAt(model: FileModel, offset: number): MethodSym | null {
  let best: MethodSym | null = null;
  for (const c of model.classes) for (const m of c.methods) {
    if (m.bodyStart < 0 || offset <= m.bodyStart || offset > m.bodyEnd) continue;
    if (!best || m.bodyStart >= best.bodyStart) best = m;
  }
  return best;
}

/**
 * Variables visible at `offset`, innermost first (later declarations shadow earlier ones), then the fields of
 * the enclosing classes (inner to outer).
 */
export function visibleVars(model: FileModel, offset: number): VarSym[] {
  const out: VarSym[] = [];
  const seen = new Set<string>();
  const cls = classAt(model, offset);
  const locals = model.vars
    .filter((v) => v.scopeStart <= offset && offset <= v.scopeEnd)
    .sort((a, b) => b.offset - a.offset);
  for (const v of locals) if (!seen.has(v.name)) { seen.add(v.name); out.push(v); }
  for (let c = cls; c; c = c.parent) for (const f of c.fields) if (!seen.has(f.name)) { seen.add(f.name); out.push(f); }
  return out;
}

/** Methods callable without a receiver at `offset` (enclosing classes, inner to outer). */
export function visibleMethods(model: FileModel, offset: number): MethodSym[] {
  const out: MethodSym[] = [];
  for (let c = classAt(model, offset); c; c = c.parent) for (const m of c.methods) if (!m.isCtor) out.push(m);
  return out;
}

export function userClass(model: FileModel, name: string): ClassSym | undefined {
  return model.classes.find((c) => c.name === name && c.kind !== "anonymous");
}
