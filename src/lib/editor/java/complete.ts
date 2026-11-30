/**
 * Java completion + signature help (editor-agnostic). Given the file text and a cursor offset it returns what a
 * LeetCode/IntelliJ-style editor offers there:
 *  - after `.` / `::` — members of the receiver's type (arrays, String, collections, ListNode/TreeNode, user
 *    classes, statics of Math/Integer/Arrays/…), with smart snippets and postfix templates (`nums.for`);
 *  - after `new` — constructors, the declared type's implementations first (`Map<…> m = new HashMap<>()`);
 *  - after a type in a declaration — variable-name suggestions;
 *  - elsewhere — locals/params/fields/methods in scope (with their types), snippets that use those names,
 *    then types and keywords.
 * Never touches the network; tolerant of half-typed code.
 */
import { COMMON_TYPES, type MethodDef } from "./jdk";
import { JAVA_KEYWORD_SET, PRIMITIVES, tokenize } from "./lexer";
import { Inference, type Ref } from "./infer";
import { methodAt, scanJava, visibleMethods, visibleVars, type FileModel, type VarSym } from "./scope";
import { parseTypeAt, t, typeToString, type JType } from "./types";

export type ItemKind = "variable" | "field" | "method" | "class" | "interface" | "keyword" | "snippet" | "constant" | "constructor" | "enumMember" | "property";

export interface JavaCompletionItem {
  label: string;
  kind: ItemKind;
  /** shown right after the label: `(int index)` */
  detail?: string;
  /** shown right-aligned: the type (`int[]`, `List<Integer>`) or return type */
  description?: string;
  documentation?: string;
  insertText: string;
  snippet?: boolean;
  sortText: string;
  filterText?: string;
  /** postfix templates: also delete the text from this offset up to the start of the typed word */
  removeFrom?: number;
  /** open parameter hints after inserting (method with parameters) */
  triggerParameterHints?: boolean;
  preselect?: boolean;
}

export interface JavaCompletionResult {
  items: JavaCompletionItem[];
  /** "member" results should not be mixed with word-based fallbacks */
  context: "none" | "member" | "new" | "declName" | "scope";
}

export interface JavaSignature {
  label: string;
  documentation?: string;
  parameters: { label: [number, number]; name: string; type: string }[];
}
export interface JavaSignatureHelp { signatures: JavaSignature[]; activeSignature: number; activeParameter: number }

// ------------------------------------------------------------------ model cache (one scan per text version)

let cacheSrc = "";
let cacheModel: FileModel | null = null;
export function modelFor(src: string): FileModel {
  if (cacheModel && cacheSrc === src) return cacheModel;
  cacheModel = scanJava(src);
  cacheSrc = src;
  return cacheModel;
}

/** Is `offset` inside a comment, string or char literal? */
export function inCommentOrString(src: string, offset: number): boolean {
  return tokenize(src.slice(0, offset)).endContext !== "code";
}

// ------------------------------------------------------------------ public API

export function javaCompletions(src: string, offset: number): JavaCompletionResult {
  if (inCommentOrString(src, offset)) return { items: [], context: "none" };
  const model = modelFor(src);
  const inf = new Inference(model);
  const { tokens } = model;
  // last token starting before the cursor
  let wi = -1;
  for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i].start < offset) { wi = i; break; }
  // the word being typed (if any) is not part of the context
  let before = wi;
  if (wi >= 0 && (tokens[wi].kind === "ident" || tokens[wi].kind === "keyword") && tokens[wi].end >= offset) before = wi - 1;
  const prevText = tokens[before]?.text;
  if (prevText === "." || prevText === "::") {
    if (tokens[before - 1]?.kind === "number") return { items: [], context: "none" };
    return { items: memberItems(inf, before, offset, prevText === "::"), context: "member" };
  }
  if (prevText === "new") return { items: newItems(inf, before, offset), context: "new" };
  const decl = declNameContext(inf, before);
  if (decl) return { items: declNameItems(decl, model, offset), context: "declName" };
  if (prevText === "@") return { items: ["Override", "SuppressWarnings", "FunctionalInterface"].map((a, i) => ({ label: a, kind: "class", insertText: a, sortText: `0${i}` })), context: "scope" };
  return { items: scopeItems(inf, offset), context: "scope" };
}

export function javaSignatureHelp(src: string, offset: number): JavaSignatureHelp | null {
  if (inCommentOrString(src, offset)) return null;
  const model = modelFor(src);
  const inf = new Inference(model);
  const { tokens, match } = model;
  let k = -1;
  for (let i = tokens.length - 1; i >= 0; i--) if (tokens[i].end <= offset) { k = i; break; }
  let commas = 0;
  let open = -1;
  for (; k >= 0; k--) {
    const s = tokens[k].text;
    if (s === ")" || s === "]" || s === "}") { if (match[k] < 0) return null; k = match[k]; continue; }
    if (s === ",") { commas++; continue; }
    if (s === "(") { open = k; break; }
    if (s === "[" || s === "{" || s === ";") return null;
  }
  if (open < 0) return null;
  const { methods, ctor } = inf.callCandidates(open, offset);
  if (!methods.length) return null;
  const signatures = methods.map((m) => signatureOf(m, !!ctor));
  let active = methods.findIndex((m) => m.params.length > commas || (m.varargs && m.params.length > 0));
  // prefer the overload whose arity matches the arguments typed so far
  const exact = methods.findIndex((m) => m.params.length === inf.callArgs(open).length);
  if (exact >= 0 && methods[exact].params.length > commas) active = exact;
  if (active < 0) active = 0;
  const am = methods[active];
  const activeParameter = am.varargs ? Math.min(commas, am.params.length - 1) : commas;
  return { signatures, activeSignature: active, activeParameter };
}

function signatureOf(m: MethodDef, isCtor: boolean): JavaSignature {
  let label = isCtor ? `${m.owner.replace(/^Map\./, "")}(` : `${typeToString(m.ret)} ${m.name}(`;
  const parameters: JavaSignature["parameters"] = [];
  m.params.forEach((p, i) => {
    if (i) label += ", ";
    const ty = m.varargs && i === m.params.length - 1 ? typeToString({ ...p.type, dims: p.type.dims - 1 }) + "..." : typeToString(p.type);
    const text = `${ty} ${p.name}`;
    parameters.push({ label: [label.length, label.length + text.length], name: p.name, type: ty });
    label += text;
  });
  label += ")";
  return { label, documentation: m.doc, parameters };
}

// ------------------------------------------------------------------ member completion

function memberItems(inf: Inference, dot: number, offset: number, methodRef: boolean): JavaCompletionItem[] {
  const recvEnd = dot - 1;
  const recvStart = inf.chainStart(recvEnd);
  const ref = inf.exprType(recvStart, recvEnd, offset);
  if (!ref) return [];
  const items: JavaCompletionItem[] = [];
  const { methods, fields, nested } = inf.members(ref);
  if (!methodRef) {
    for (const f of fields) {
      items.push({
        label: f.name, kind: f.isStatic && /^[A-Z_0-9]+$/.test(f.name) ? "constant" : "field", description: typeToString(f.type),
        documentation: f.doc, insertText: f.name, sortText: `0${f.name}`,
      });
    }
    for (const n of nested) items.push({ label: n, kind: "interface", insertText: n, description: `${ref.type.name}.${n}`, sortText: `1${n}` });
  }
  const objectNames = new Set(["equals", "hashCode", "toString"]);
  for (const m of methods) {
    const params = m.params.map((p) => `${typeToString(p.type)} ${p.name}`).join(", ");
    const fromObject = m.owner === "Object" || (objectNames.has(m.name) && m.owner !== ref.type.name);
    items.push({
      label: m.name, kind: "method", detail: `(${params})`, description: typeToString(m.ret), documentation: m.doc,
      insertText: methodRef ? m.name : m.params.length ? `${m.name}($0)` : `${m.name}()`, snippet: !methodRef && m.params.length > 0,
      triggerParameterHints: !methodRef && m.params.length > 0, sortText: `${fromObject ? "3" : "1"}${m.name}`,
    });
  }
  if (!ref.isStatic && !methodRef) items.push(...smartMemberItems(inf, ref, recvStart, recvEnd, offset));
  return items;
}

/** Postfix templates and idiom snippets that reuse the receiver's real name. */
function smartMemberItems(inf: Inference, ref: Ref, recvStart: number, recvEnd: number, offset: number): JavaCompletionItem[] {
  const { tokens, src } = inf.model;
  const recvText = src.slice(tokens[recvStart].start, tokens[recvEnd].end);
  if (recvText.includes("\n")) return [];
  const removeFrom = tokens[recvStart].start;
  const type = ref.type;
  const taken = new Set(visibleVars(inf.model, offset).map((v) => v.name));
  const idx = freshName(["i", "j", "k", "l", "m"], taken);
  const out: JavaCompletionItem[] = [];
  const postfix = (label: string, detail: string, body: string) => out.push({
    label, kind: "snippet", detail: ` ${detail}`, description: "postfix", insertText: body, snippet: true, removeFrom, sortText: `2${label}`,
    documentation: `Replaces \`${recvText}.${label}\` with:\n\n${body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, "")}`,
  });
  const sizeExpr = type.dims > 0 ? `${recvText}.length` : type.name === "String" || type.name === "StringBuilder" ? `${recvText}.length()` : `${recvText}.size()`;
  const isList = type.dims === 0 && inf.supertypes(type).some((s) => s.name === "List");
  const isIterable = type.dims > 0 || inf.supertypes(type).some((s) => s.name === "Iterable");
  const isString = type.dims === 0 && (type.name === "String" || type.name === "StringBuilder");
  const isMap = type.dims === 0 && inf.supertypes(type).some((s) => s.name === "Map");

  if (isIterable || isString) {
    const elem = isString ? t("char") : inf.elementType(type) ?? t("Object");
    const elemName = freshName([elementName(recvText, elem)], taken);
    const iterExpr = type.name === "String" ? `${recvText}.toCharArray()` : recvText;
    if (type.name !== "StringBuilder") postfix("for", `for (${typeToString(elem)} ${elemName} : ${iterExpr})`, `for (${typeToString(elem)} \${1:${elemName}} : ${iterExpr}) {\n\t$0\n}`);
    if (type.dims > 0 || isList || isString) {
      postfix("fori", `for (int ${idx} = 0; ${idx} < ${sizeExpr}; ${idx}++)`, `for (int \${1:${idx}} = 0; \${1:${idx}} < ${sizeExpr}; \${1:${idx}}++) {\n\t$0\n}`);
      postfix("forr", `for (int ${idx} = ${sizeExpr} - 1; ${idx} >= 0; ${idx}--)`, `for (int \${1:${idx}} = ${sizeExpr} - 1; \${1:${idx}} >= 0; \${1:${idx}}--) {\n\t$0\n}`);
    }
  }
  if (isMap) {
    const mt = inf.supertypes(type).find((s) => s.name === "Map")!;
    const [K, V] = [mt.args[0] ?? t("Object"), mt.args[1] ?? t("Object")];
    const entry = freshName(["entry", "e"], taken);
    postfix("for", `for (Map.Entry<${typeToString(K)}, ${typeToString(V)}> ${entry} : ${recvText}.entrySet())`,
      `for (Map.Entry<${typeToString(K)}, ${typeToString(V)}> \${1:${entry}} : ${recvText}.entrySet()) {\n\t$0\n}`);
    const key = bestVarOfType(inf, offset, K) ?? "key";
    if (["Integer", "Long"].includes(V.name)) {
      const zero = V.name === "Long" ? "0L" : "0";
      out.push({
        label: "getOrDefault", kind: "method", detail: `(${key}, ${zero})`, description: typeToString(V), insertText: `getOrDefault(\${1:${key}}, ${zero})`,
        snippet: true, sortText: "0getOrDefault", documentation: "Value for the key, or 0 when it is absent.",
      });
      out.push({
        label: "put", kind: "snippet", detail: `(${key}, ${recvText}.getOrDefault(${key}, ${zero}) + 1)`, description: "count",
        insertText: `put(\${1:${key}}, ${recvText}.getOrDefault(\${1:${key}}, ${zero}) + 1);`, snippet: true, sortText: "0put~",
        documentation: "Increment the count for the key (frequency map idiom).",
      });
      out.push({
        label: "merge", kind: "snippet", detail: `(${key}, 1, Integer::sum)`, description: "count", insertText: `merge(\${1:${key}}, 1${V.name === "Long" ? "L" : ""}, ${V.name}::sum);`,
        snippet: true, sortText: "0merge~", documentation: "Increment the count for the key with merge.",
      });
    }
    const impl = implFor(V);
    if (impl) {
      const lp = freshName(["k", "x", "key"], new Set([...taken, key]));
      out.push({
        label: "computeIfAbsent", kind: "snippet", detail: `(${key}, ${lp} -> new ${impl}<>())`, description: typeToString(V),
        insertText: `computeIfAbsent(\${1:${key}}, ${lp} -> new ${impl}<>())$0`, snippet: true, sortText: "0computeIfAbsent~",
        documentation: `Get the ${V.name} for the key, creating an empty ${impl} first — then chain .add(…).`,
      });
    }
  }
  if (type.dims === 0 && ["Queue", "Deque", "ArrayDeque", "LinkedList", "PriorityQueue", "Stack"].some((n) => inf.supertypes(type).some((s) => s.name === n))) {
    const elem = inf.elementType(type) ?? t("Object");
    const stackish = /stack|stk|st$/i.test(recvText) || type.name === "Stack";
    const take = stackish ? "pop" : "poll";
    const cur = freshName([stackish ? "top" : "cur", "node", "x"], taken);
    postfix("while", `while (!${recvText}.isEmpty()) { … ${recvText}.${take}(); }`,
      `while (!${recvText}.isEmpty()) {\n\t${typeToString(elem)} \${1:${cur}} = ${recvText}.${take}();\n\t$0\n}`);
  }
  if (type.dims === 0 && (type.name === "ListNode")) {
    const cur = freshName(["cur", "node", "p"], taken);
    postfix("while", `while (${recvText} != null) { … }`, `ListNode \${1:${cur}} = ${recvText};\nwhile (\${1:${cur}} != null) {\n\t$0\n\t\${1:${cur}} = \${1:${cur}}.next;\n}`);
  }
  if (type.dims === 0 && !PRIMITIVES.has(type.name)) {
    postfix("null", `if (${recvText} == null)`, `if (${recvText} == null) {\n\t$0\n}`);
    postfix("nn", `if (${recvText} != null)`, `if (${recvText} != null) {\n\t$0\n}`);
  }
  return out;
}

function implFor(v: JType): string | null {
  if (v.dims > 0) return null;
  const m: Record<string, string> = { List: "ArrayList", ArrayList: "ArrayList", LinkedList: "LinkedList", Set: "HashSet", HashSet: "HashSet", TreeSet: "TreeSet", Map: "HashMap", HashMap: "HashMap", TreeMap: "TreeMap", Deque: "ArrayDeque", Queue: "ArrayDeque", ArrayDeque: "ArrayDeque", PriorityQueue: "PriorityQueue" };
  return m[v.name] ?? null;
}

// ------------------------------------------------------------------ `new` completion

const IMPLS: Record<string, string[]> = {
  List: ["ArrayList", "LinkedList"], Collection: ["ArrayList", "HashSet"], Map: ["HashMap", "TreeMap", "LinkedHashMap"],
  Set: ["HashSet", "TreeSet", "LinkedHashSet"], Queue: ["LinkedList", "ArrayDeque", "PriorityQueue"], Deque: ["ArrayDeque", "LinkedList"],
  SortedMap: ["TreeMap"], NavigableMap: ["TreeMap"], SortedSet: ["TreeSet"], NavigableSet: ["TreeSet"], CharSequence: ["StringBuilder"],
};

function newItems(inf: Inference, newIdx: number, offset: number): JavaCompletionItem[] {
  const { tokens } = inf.model;
  // expected type: `Type name = new …` / `name = new …`
  let expected: JType | null = null;
  if (tokens[newIdx - 1]?.text === "=" && tokens[newIdx - 2]?.kind === "ident") {
    const nameTok = tokens[newIdx - 2];
    const v = visibleVars(inf.model, offset).find((x) => x.name === nameTok.text) ?? inf.model.vars.find((x) => x.offset === nameTok.start);
    expected = v ? inf.varType(v) : null;
  } else if (tokens[newIdx - 1]?.text === "return") {
    expected = methodAt(inf.model, offset)?.ret ?? null;
  }
  const items: JavaCompletionItem[] = [];
  const seen = new Set<string>();
  const add = (name: string, rank: string, preselect = false) => {
    if (seen.has(name)) return;
    seen.add(name);
    const def = inf.classDef(name);
    if (!def || !def.ctors.length && !def.user) return;
    const generic = def.typeParams.length > 0;
    // cursor inside the parentheses only when every constructor needs arguments
    const anyParams = def.ctors.length > 0 && def.ctors.every((c) => c.params.length > 0);
    const insert = `${name}${generic ? "<>" : ""}(${anyParams ? "$0" : ""})`;
    items.push({
      label: name, kind: "constructor", detail: generic ? "<>()" : "()", description: def.doc ? "" : undefined, documentation: def.doc,
      insertText: insert, snippet: anyParams, triggerParameterHints: anyParams, sortText: rank + name, preselect,
    });
  };
  if (expected) {
    if (expected.dims > 0) {
      const base = typeToString({ ...expected, dims: 0 });
      const rest = "[]".repeat(expected.dims - 1);
      items.push({ label: `${base}[n]${rest}`, kind: "constructor", description: typeToString(expected), insertText: `${base}[\${1:n}]${rest}`, snippet: true, sortText: "00", preselect: true });
      items.push({ label: `${base}[]${rest}{…}`, kind: "constructor", description: typeToString(expected), insertText: `${base}[]${rest}{\${1}}`, snippet: true, sortText: "01" });
    } else {
      const impls = IMPLS[expected.name] ?? [];
      add(expected.name, "00", true);
      impls.forEach((n, i) => add(n, `0${i + 1}`, !items.length && i === 0));
    }
  }
  for (const c of inf.model.classes) if (c.kind === "class" || c.kind === "record") add(c.name, "1");
  for (const n of COMMON_TYPES) add(n, "2");
  for (const p of ["int", "long", "char", "boolean", "double"]) items.push({ label: `${p}[]`, kind: "keyword", insertText: `${p}[\${1:n}]`, snippet: true, sortText: `3${p}` });
  return items;
}

// ------------------------------------------------------------------ declaration names

interface DeclCtx { type: JType }

/** `Type |` at the start of a statement or parameter: suggest a variable name for that type. */
function declNameContext(inf: Inference, before: number): DeclCtx | null {
  const { tokens, match } = inf.model;
  const last = tokens[before];
  if (!last) return null;
  if (!(last.kind === "ident" || last.text === ">" || last.text === "]" || (last.kind === "keyword" && PRIMITIVES.has(last.text) && last.text !== "void"))) return null;
  // statement start: walk back over matched groups to `;` `{` `}` `(` `,`
  let k = before;
  for (; k >= 0; k--) {
    const s = tokens[k].text;
    if (s === ")" || s === "]") { if (match[k] < 0) return null; k = match[k]; continue; }
    if (s === ">") { const lt = inf.angleOpen(k); if (lt < 0) return null; k = lt; continue; }
    if (s === ";" || s === "{" || s === "}" || s === "(" || s === ",") break;
    if (s === "=" || s === "return" || s === "." || s === "new" || s === "?" || s === ":" || s === "->") return null;
  }
  let st = k + 1;
  // `,` only counts inside a parameter list
  if (tokens[k]?.text === ",") {
    let q = k - 1;
    for (; q >= 0; q--) {
      const s = tokens[q].text;
      if (s === ")" || s === "]" || s === "}") { q = match[q]; continue; }
      if (s === "(") break;
      if (s === ";" || s === "{") return null;
    }
    if (q < 0 || tokens[q - 1]?.kind !== "ident") return null;
  }
  if (tokens[k]?.text === "(") {
    const kw = tokens[k - 1]?.text;
    if (!(kw === "for" || kw === "catch" || tokens[k - 1]?.kind === "ident")) return null;
  }
  while (st <= before && ["final", "public", "private", "protected", "static", "@"].includes(tokens[st].text)) st += tokens[st].text === "@" ? 2 : 1;
  const r = parseTypeAt(tokens, st);
  if (!r || r.next !== before + 1) return null;
  const ty = r.type;
  const known = PRIMITIVES.has(ty.name) || ty.name === "var" || !!inf.classDef(ty.name) || (/^[A-Z]/.test(ty.name) && ty.args.length > 0);
  if (!known) return null;
  // `Solution|` alone (single ident, no generics/dims) may also be an expression being typed — only accept known types
  return { type: ty };
}

function declNameItems(ctx: DeclCtx, model: FileModel, offset: number): JavaCompletionItem[] {
  const taken = new Set(visibleVars(model, offset).map((v) => v.name));
  const names = nameSuggestions(ctx.type).filter((n) => !taken.has(n) && !JAVA_KEYWORD_SET.has(n));
  return names.map((n, i) => ({ label: n, kind: "variable", description: typeToString(ctx.type), insertText: n, sortText: `0${String(i).padStart(2, "0")}`, preselect: i === 0 }));
}

export function nameSuggestions(ty: JType): string[] {
  const s = typeToString(ty);
  const table: Record<string, string[]> = {
    int: ["count", "n", "ans", "res", "sum", "max", "min", "left", "right"], long: ["sum", "ans", "res", "total"], boolean: ["found", "ok", "flag"],
    char: ["c", "ch"], double: ["avg", "d", "ans"], String: ["s", "str", "res", "word", "key"],
    "int[]": ["dp", "arr", "res", "ans", "count", "prefix"], "int[][]": ["dp", "grid", "matrix", "dirs", "res"], "boolean[]": ["visited", "seen", "dp"],
    "boolean[][]": ["visited", "seen", "dp"], "char[]": ["chars", "arr"], "char[][]": ["board", "grid"], "String[]": ["words", "parts", "tokens"], "long[]": ["dp", "prefix"],
    StringBuilder: ["sb", "res"], ListNode: ["dummy", "cur", "prev", "node", "head", "next"], TreeNode: ["node", "cur", "root", "left", "right"],
  };
  if (table[s]) return table[s];
  if (ty.dims > 0) return ["arr", "res"];
  const byName: Record<string, string[]> = {
    List: ["res", "list", "result", "ans", "path"], ArrayList: ["res", "list", "result"], LinkedList: ["list", "queue"],
    Map: ["map", "count", "freq", "memo", "graph", "seen"], HashMap: ["map", "count", "freq", "memo"], TreeMap: ["map", "tree"], LinkedHashMap: ["map", "cache"],
    Set: ["set", "seen", "visited"], HashSet: ["set", "seen", "visited"], TreeSet: ["set", "sorted"],
    Queue: ["queue", "q"], Deque: ["stack", "queue", "dq"], ArrayDeque: ["stack", "queue", "dq"], Stack: ["stack", "st"],
    PriorityQueue: ["pq", "heap", "minHeap", "maxHeap"], Iterator: ["it"], "Map.Entry": ["entry", "e"], Integer: ["num", "val", "count"], Character: ["c", "ch"],
  };
  if (ty.name === "List" && ty.args[0]?.name === "List") return ["res", "result", "ans"];
  if (byName[ty.name]) return byName[ty.name];
  const base = ty.name.replace(/^.*\./, "");
  return [base[0].toLowerCase() + base.slice(1)];
}

// ------------------------------------------------------------------ scope completion

const STATEMENT_KEYWORDS = ["return", "if", "else", "for", "while", "do", "break", "continue", "new", "switch", "case", "default", "try", "catch", "finally", "throw", "this", "null", "true", "false", "final", "var", "instanceof"];
const MEMBER_KEYWORDS = ["public", "private", "protected", "static", "final", "void", "class", "interface", "enum", "record", "abstract", "extends", "implements", "throws"];
const PRIMITIVE_KW = ["int", "long", "boolean", "char", "double", "float", "short", "byte"];

function scopeItems(inf: Inference, offset: number): JavaCompletionItem[] {
  const model = inf.model;
  const items: JavaCompletionItem[] = [];
  const method = methodAt(model, offset);
  const vars = visibleVars(model, offset);
  const inStatic = !!method?.isStatic;
  let rank = 0;
  for (const v of vars) {
    if (v.kind === "field" && inStatic && !v.isStatic) continue;
    const ty = inf.varType(v);
    const isField = v.kind === "field" || v.kind === "enumConst";
    items.push({
      label: v.name, kind: v.kind === "enumConst" ? "enumMember" : isField ? "field" : "variable", description: ty ? typeToString(ty) : undefined,
      documentation: kindDoc(v), insertText: v.name, sortText: `0${isField ? "5" : "0"}${String(rank++).padStart(3, "0")}`,
    });
  }
  const seenMethods = new Set<string>();
  for (const m of visibleMethods(model, offset)) {
    if (inStatic && !m.isStatic) continue;
    const params = m.params.map((p) => `${typeToString(p.type)} ${p.name}`).join(", ");
    const key = `${m.name}(${params})`;
    if (seenMethods.has(key)) continue;
    seenMethods.add(key);
    items.push({
      label: m.name, kind: "method", detail: `(${params})`, description: typeToString(m.ret), documentation: `${m.owner.name}.${m.name}`,
      insertText: m.params.length ? `${m.name}($0)` : `${m.name}()`, snippet: m.params.length > 0, triggerParameterHints: m.params.length > 0, sortText: `07${m.name}`,
    });
  }
  if (method) items.push(...scopeSnippets(inf, offset, vars));
  else items.push(...memberLevelSnippets());
  // types
  const typeNames = new Set<string>();
  for (const c of model.classes) if (c.kind !== "anonymous" && c.name) typeNames.add(c.name);
  for (const n of COMMON_TYPES) typeNames.add(n);
  for (const n of typeNames) {
    const def = inf.classDef(n);
    items.push({ label: n, kind: def?.isInterface ? "interface" : "class", documentation: def?.doc, insertText: n, sortText: `3${n}` });
  }
  for (const p of PRIMITIVE_KW) items.push({ label: p, kind: "keyword", insertText: p, sortText: `4${p}` });
  for (const k of method ? STATEMENT_KEYWORDS : MEMBER_KEYWORDS) items.push({ label: k, kind: "keyword", insertText: k, sortText: `5${k}` });
  return items;
}

function kindDoc(v: VarSym): string | undefined {
  switch (v.kind) {
    case "param": return "parameter";
    case "local": return "local variable";
    case "for": return "loop variable";
    case "lambda": return "lambda parameter";
    case "catch": return "exception";
    case "field": return "field";
    default: return undefined;
  }
}

interface Iter { name: string; type: JType; size: string; elem: JType; iterExpr: string }

/** Snippets built from the names in scope: loops over the actual arrays/lists/strings, idioms on the real params. */
function scopeSnippets(inf: Inference, offset: number, vars: VarSym[]): JavaCompletionItem[] {
  const taken = new Set(vars.map((v) => v.name));
  const idx = freshName(["i", "j", "k", "l", "m"], taken);
  const idx2 = freshName(["j", "k", "l", "m"], new Set([...taken, idx]));
  const iters: Iter[] = [];
  let firstIntArray: string | null = null;
  for (const v of vars) {
    const ty = inf.varType(v);
    if (!ty) continue;
    if (ty.dims > 0) {
      iters.push({ name: v.name, type: ty, size: `${v.name}.length`, elem: { ...ty, dims: ty.dims - 1 }, iterExpr: v.name });
      if (!firstIntArray && ty.dims === 1 && (ty.name === "int" || ty.name === "long")) firstIntArray = v.name;
    } else if (ty.name === "String") iters.push({ name: v.name, type: ty, size: `${v.name}.length()`, elem: t("char"), iterExpr: `${v.name}.toCharArray()` });
    else if (inf.supertypes(ty).some((s) => s.name === "List")) iters.push({ name: v.name, type: ty, size: `${v.name}.size()`, elem: inf.elementType(ty) ?? t("Object"), iterExpr: v.name });
  }
  // nearest locals first, but parameters before fields (vars is already innermost-first)
  const top = iters.slice(0, 3);
  const out: JavaCompletionItem[] = [];
  const snip = (label: string, detail: string, body: string, doc?: string, sort = "1") =>
    out.push({ label, kind: "snippet", detail: ` ${detail}`, insertText: body, snippet: true, sortText: `${sort}${label}`, documentation: doc ?? body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\{?\d\}?/g, "") });

  top.forEach((it, n) => {
    const r = n === 0 ? "1" : "1~";
    const en = freshName([elementName(it.name, it.elem)], taken);
    snip("fori", `for (int ${idx} = 0; ${idx} < ${it.size}; ${idx}++)`, `for (int \${1:${idx}} = 0; \${1:${idx}} < ${it.size}; \${1:${idx}}++) {\n\t$0\n}`, undefined, r);
    snip("foreach", `for (${typeToString(it.elem)} ${en} : ${it.iterExpr})`, `for (${typeToString(it.elem)} \${1:${en}} : ${it.iterExpr}) {\n\t$0\n}`, undefined, r);
    if (n === 0) snip("forr", `for (int ${idx} = ${it.size} - 1; ${idx} >= 0; ${idx}--)`, `for (int \${1:${idx}} = ${it.size} - 1; \${1:${idx}} >= 0; \${1:${idx}}--) {\n\t$0\n}`, undefined, r);
    if (it.type.dims === 2 && n === 0) {
      const g = it.name;
      snip("forij", `for ${idx} < ${g}.length, ${idx2} < ${g}[${idx}].length`, `for (int ${idx} = 0; ${idx} < ${g}.length; ${idx}++) {\n\tfor (int ${idx2} = 0; ${idx2} < ${g}[${idx}].length; ${idx2}++) {\n\t\t$0\n\t}\n}`, undefined, r);
    }
  });
  if (!top.length) {
    snip("fori", `for (int ${idx} = 0; ${idx} < n; ${idx}++)`, `for (int \${1:${idx}} = 0; \${1:${idx}} < \${2:n}; \${1:${idx}}++) {\n\t$0\n}`);
  }
  snip("while", "while (condition)", "while (${1:condition}) {\n\t$0\n}");
  snip("ifelse", "if (…) { } else { }", "if (${1:condition}) {\n\t$0\n} else {\n\t\n}");
  snip("trycatch", "try { } catch (Exception e)", "try {\n\t$0\n} catch (${1:Exception} ${2:e}) {\n\t\n}");
  snip("sout", "System.out.println(…)", "System.out.println($0);");
  snip("soutv", "System.out.println(\"x = \" + x)", vars[0] ? `System.out.println("${vars[0].name} = " + ${vars[0].name});` : 'System.out.println("${1:x} = " + ${1:x});');
  const arr = firstIntArray ?? top.find((x) => x.type.dims > 0)?.name ?? null;
  const target = vars.find((v) => v.name === "target" || v.name === "k" || v.name === "key")?.name ?? "target";
  if (arr) {
    snip("bsearch", `binary search on ${arr}`, `int lo = 0, hi = ${arr}.length - 1;\nwhile (lo <= hi) {\n\tint mid = lo + (hi - lo) / 2;\n\tif (${arr}[mid] == \${1:${target}}) return mid;\n\telse if (${arr}[mid] < \${1:${target}}) lo = mid + 1;\n\telse hi = mid - 1;\n}\nreturn -1;`);
    snip("twoptr", `two pointers on ${arr}`, `int left = 0, right = ${arr}.length - 1;\nwhile (left < right) {\n\t$0\n}`);
    snip("swap", `swap ${arr}[${idx}] and ${arr}[${idx2}]`, `int tmp = ${arr}[\${1:${idx}}];\n${arr}[\${1:${idx}}] = ${arr}[\${2:${idx2}}];\n${arr}[\${2:${idx2}}] = tmp;`);
    snip("sort", `Arrays.sort(${arr})`, `Arrays.sort(${arr});`);
    snip("prefix", `prefix sums of ${arr}`, `int[] \${1:prefix} = new int[${arr}.length + 1];\nfor (int ${idx} = 0; ${idx} < ${arr}.length; ${idx}++) {\n\t\${1:prefix}[${idx} + 1] = \${1:prefix}[${idx}] + ${arr}[${idx}];\n}`);
  }
  const freqSrc = top[0];
  if (freqSrc && (freqSrc.elem.dims === 0)) {
    const K = freqSrc.elem.name === "char" ? "Character" : freqSrc.elem.name === "int" ? "Integer" : freqSrc.elem.name === "long" ? "Long" : typeToString(freqSrc.elem);
    const en = freshName([elementName(freqSrc.name, freqSrc.elem)], taken);
    const cnt = freshName(["count", "freq", "cnt"], taken);
    snip("freq", `Map<${K}, Integer> ${cnt} of ${freqSrc.name}`, `Map<${K}, Integer> \${1:${cnt}} = new HashMap<>();\nfor (${typeToString(freqSrc.elem)} ${en} : ${freqSrc.iterExpr}) {\n\t\${1:${cnt}}.put(${en}, \${1:${cnt}}.getOrDefault(${en}, 0) + 1);\n}\n$0`);
  }
  snip("bfs", "Queue + while loop", "Queue<${1:Integer}> queue = new ArrayDeque<>();\nqueue.offer(${2:start});\nwhile (!queue.isEmpty()) {\n\tint size = queue.size();\n\tfor (int s = 0; s < size; s++) {\n\t\t${1:Integer} cur = queue.poll();\n\t\t$0\n\t}\n}");
  snip("dirs", "int[][] dirs = {{1,0},{-1,0},{0,1},{0,-1}}", "int[][] dirs = {{1, 0}, {-1, 0}, {0, 1}, {0, -1}};");
  snip("hashmap", "Map<K, V> map = new HashMap<>()", "Map<${1:Integer}, ${2:Integer}> ${3:map} = new HashMap<>();");
  snip("arraylist", "List<T> list = new ArrayList<>()", "List<${1:Integer}> ${2:list} = new ArrayList<>();");
  snip("pq", "PriorityQueue<T> pq = new PriorityQueue<>((a, b) -> …)", "PriorityQueue<${1:int[]}> ${2:pq} = new PriorityQueue<>((a, b) -> ${3:a[0] - b[0]});");
  snip("dummy", "ListNode dummy = new ListNode(0)", "ListNode dummy = new ListNode(0);\nListNode cur = dummy;\n$0\nreturn dummy.next;");
  return out;
}

function memberLevelSnippets(): JavaCompletionItem[] {
  const s = (label: string, detail: string, body: string): JavaCompletionItem => ({ label, kind: "snippet", detail: ` ${detail}`, insertText: body, snippet: true, sortText: `1${label}` });
  return [
    s("method", "private int helper(…) { }", "private ${1:int} ${2:helper}(${3}) {\n\t$0\n}"),
    s("dfs", "private void dfs(…) { }", "private void dfs(${1:int node}) {\n\t$0\n}"),
    s("main", "public static void main(String[] args)", "public static void main(String[] args) {\n\t$0\n}"),
    s("memo", "Map<Integer, Integer> memo field", "private final Map<${1:Integer}, ${2:Integer}> memo = new HashMap<>();"),
  ];
}

// ------------------------------------------------------------------ helpers

function freshName(cands: string[], taken: Set<string>): string {
  for (const c of cands) if (!taken.has(c)) return c;
  const base = cands[0];
  for (let n = 2; ; n++) if (!taken.has(base + n)) return base + n;
}

/** Singular element name for a collection variable: nums → num, intervals → interval, grid → row, s → c. */
export function elementName(collection: string, elem: JType): string {
  const n = collection;
  if (elem.name === "char" && elem.dims === 0) return "c";
  if (/^(grid|matrix|board|mat|dp)$/i.test(n)) return "row";
  if (/children$/i.test(n)) return n.replace(/ren$/i, "");
  if (/people$/i.test(n)) return "person";
  if (/ies$/i.test(n) && n.length > 4) return n.slice(0, -3) + "y";
  if (/(ches|shes|xes|sses)$/i.test(n)) return n.slice(0, -2);
  if (/[^s]s$/i.test(n) && n.length > 2) return n.slice(0, -1);
  if (elem.dims > 0) return elem.dims === 1 && elem.name === "int" ? "pair" : "row";
  const byType: Record<string, string> = { int: "num", long: "num", Integer: "num", Long: "num", String: "word", ListNode: "node", TreeNode: "node", double: "d", boolean: "b", Character: "c" };
  if (byType[elem.name]) return byType[elem.name];
  return elem.name ? elem.name[0].toLowerCase() + elem.name.slice(1).replace(/\W/g, "") : "item";
}

/** Nearest variable in scope assignable to `ty` (for idiom snippets: `count.put(num, …)` inside `for (int num : nums)`). */
function bestVarOfType(inf: Inference, offset: number, ty: JType): string | null {
  for (const v of visibleVars(inf.model, offset)) {
    if (v.kind === "field") continue;
    const vt = inf.varType(v);
    if (vt && inf.isAssignable(vt, ty)) return v.name;
  }
  return null;
}

/** Exposed for tests: the type of the expression ending right before `offset` (e.g. just before a `.`). */
export function typeAt(src: string, offset: number): string | null {
  const model = modelFor(src);
  const inf = new Inference(model);
  let end = -1;
  for (let i = model.tokens.length - 1; i >= 0; i--) if (model.tokens[i].end <= offset) { end = i; break; }
  if (end < 0) return null;
  const r = inf.exprType(inf.chainStart(end), end, offset);
  return r ? (r.isStatic ? `class ${typeToString(r.type)}` : typeToString(r.type)) : null;
}

