/**
 * Tolerant Java tokenizer for editor intelligence. Never throws: unterminated strings, comments and text
 * blocks simply run to the end of the input, which is what half-typed code looks like.
 */

export type TokKind = "ident" | "keyword" | "number" | "string" | "char" | "op" | "punct";

export interface Token {
  kind: TokKind;
  text: string;
  /** offset of the first character */
  start: number;
  /** offset one past the last character */
  end: number;
}

export const JAVA_KEYWORD_SET = new Set([
  "abstract", "assert", "boolean", "break", "byte", "case", "catch", "char", "class", "const", "continue", "default", "do", "double",
  "else", "enum", "extends", "final", "finally", "float", "for", "goto", "if", "implements", "import", "instanceof", "int", "interface",
  "long", "native", "new", "package", "private", "protected", "public", "return", "short", "static", "strictfp", "super", "switch",
  "synchronized", "this", "throw", "throws", "transient", "try", "void", "volatile", "while", "true", "false", "null",
]);

export const PRIMITIVES = new Set(["int", "long", "short", "byte", "char", "boolean", "double", "float", "void"]);

const PUNCT = new Set(["(", ")", "{", "}", "[", "]", ";", ",", ".", "@"]);
// longest first
const OPS = [">>>=", "<<=", ">>=", "...", "->", "::", "++", "--", "&&", "||", "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<"];

const isIdStart = (c: string) => /[A-Za-z_$À-￿]/.test(c);
const isIdPart = (c: string) => /[A-Za-z0-9_$À-￿]/.test(c);

/** Where an offset sits lexically: in code, or inside a comment / string / char literal. */
export type LexContext = "code" | "comment" | "string";

export interface LexResult {
  tokens: Token[];
  /** context of the end of the input (used for "is the cursor inside a comment / string?") */
  endContext: LexContext;
}

export function tokenize(src: string): LexResult {
  const tokens: Token[] = [];
  const n = src.length;
  let i = 0;
  let endContext: LexContext = "code";
  while (i < n) {
    const c = src[i];
    endContext = "code";
    if (c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") {
      const e = src.indexOf("\n", i);
      if (e < 0) { endContext = "comment"; break; }
      i = e + 1; continue;
    }
    if (c === "/" && src[i + 1] === "*") {
      const e = src.indexOf("*/", i + 2);
      if (e < 0) { endContext = "comment"; break; }
      i = e + 2; continue;
    }
    if (c === '"') {
      const start = i;
      if (src.startsWith('"""', i)) {
        const e = src.indexOf('"""', i + 3);
        if (e < 0) { endContext = "string"; tokens.push({ kind: "string", text: src.slice(start), start, end: n }); break; }
        i = e + 3;
        tokens.push({ kind: "string", text: src.slice(start, i), start, end: i });
        continue;
      }
      i++;
      let closed = false;
      while (i < n) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === '"') { i++; closed = true; break; }
        if (src[i] === "\n") break;
        i++;
      }
      if (!closed && i >= n) endContext = "string";
      tokens.push({ kind: "string", text: src.slice(start, Math.min(i, n)), start, end: Math.min(i, n) });
      continue;
    }
    if (c === "'") {
      const start = i;
      i++;
      let closed = false;
      while (i < n) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "'") { i++; closed = true; break; }
        if (src[i] === "\n") break;
        i++;
      }
      if (!closed && i >= n) endContext = "string";
      tokens.push({ kind: "char", text: src.slice(start, Math.min(i, n)), start, end: Math.min(i, n) });
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) {
      const start = i;
      i++;
      while (i < n && /[0-9A-Za-z_.]/.test(src[i])) {
        // `1.` followed by an identifier is a member access on a number literal (rare) — stop at `..`
        if (src[i] === "." && !/[0-9]/.test(src[i + 1] ?? "")) break;
        i++;
      }
      tokens.push({ kind: "number", text: src.slice(start, i), start, end: i });
      continue;
    }
    if (isIdStart(c)) {
      const start = i;
      i++;
      while (i < n && isIdPart(src[i])) i++;
      const text = src.slice(start, i);
      tokens.push({ kind: JAVA_KEYWORD_SET.has(text) ? "keyword" : "ident", text, start, end: i });
      continue;
    }
    if (PUNCT.has(c) && !(c === "." && src.startsWith("...", i))) {
      tokens.push({ kind: "punct", text: c, start: i, end: i + 1 });
      i++;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    // `>>` is never merged so generic closers like `Map<String, List<Integer>>` stay two `>` tokens
    const text = op ?? c;
    tokens.push({ kind: "op", text, start: i, end: i + text.length });
    i += text.length;
  }
  return { tokens, endContext };
}

/** Index of the matching closer for every opener ( [ { — or `tokens.length` when it is never closed. */
export function matchBrackets(tokens: Token[]): Int32Array {
  const match = new Int32Array(tokens.length).fill(-1);
  const stack: number[] = [];
  const pair: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind !== "punct") continue;
    if (t.text === "(" || t.text === "[" || t.text === "{") stack.push(i);
    else if (t.text in pair) {
      // pop until the right kind of opener (tolerates a stray closer)
      let k = stack.length - 1;
      while (k >= 0 && tokens[stack[k]].text !== pair[t.text]) k--;
      if (k < 0) continue;
      while (stack.length - 1 > k) { const o = stack.pop()!; match[o] = i; }
      const o = stack.pop()!;
      match[o] = i;
      match[i] = o;
    }
  }
  for (const o of stack) match[o] = tokens.length;
  return match;
}
