/**
 * Minimal Java type model: a (possibly generic) name plus array dimensions. Wildcards collapse to their bound
 * (`? extends T` → T, `? super T` → T, `?` → Object), which is all completion needs.
 */
import { PRIMITIVES, tokenize, type Token } from "./lexer";

export interface JType {
  /** simple name (`List`, `int`, `Map.Entry` stays `Map.Entry`), or a type variable (`E`) */
  name: string;
  args: JType[];
  dims: number;
  /** true for `var` locals whose type comes from the initializer */
  inferred?: boolean;
}

export const t = (name: string, args: JType[] = [], dims = 0): JType => ({ name, args, dims });
export const OBJECT = t("Object");
export const STRING = t("String");
export const INT = t("int");

export const isPrimitive = (ty: JType) => ty.dims === 0 && PRIMITIVES.has(ty.name);

/** Display form: `Map<String, List<Integer>>`, `int[][]`. */
export function typeToString(ty: JType | null | undefined): string {
  if (!ty) return "?";
  const args = ty.args.length ? `<${ty.args.map(typeToString).join(", ")}>` : "";
  return ty.name + args + "[]".repeat(ty.dims);
}

export const elementOfArray = (ty: JType): JType => ({ ...ty, dims: Math.max(0, ty.dims - 1) });

/** Strip `java.util.` style qualifiers but keep nested-type names like `Map.Entry`. */
function normalizeName(parts: string[]): string {
  // drop lowercase package segments: java.util.Map.Entry → Map.Entry
  let k = 0;
  while (k < parts.length - 1 && /^[a-z]/.test(parts[k])) k++;
  return parts.slice(k).join(".");
}

export interface TypeParse {
  type: JType;
  /** index of the first token after the type */
  next: number;
}

/**
 * Parse a type starting at `tokens[i]`. Returns null when the tokens there cannot be a type. Accepts
 * annotations-free forms: `int`, `int[]`, `List<int[]>`, `Map<String, List<Integer>>`, `java.util.Map.Entry<K, V>`,
 * `T...` (varargs counts as one more dimension), and the `var` pseudo-type.
 */
export function parseTypeAt(tokens: Token[], i: number, opts: { allowVarargs?: boolean } = {}): TypeParse | null {
  const tok = tokens[i];
  if (!tok) return null;
  let name: string;
  let j = i;
  if (tok.kind === "keyword") {
    if (!PRIMITIVES.has(tok.text)) return null;
    name = tok.text;
    j++;
  } else if (tok.kind === "ident") {
    const parts = [tok.text];
    j++;
    // qualified: a.b.C — only continue through `.ident` when what follows still looks like part of a type
    while (tokens[j]?.text === "." && tokens[j + 1]?.kind === "ident") { parts.push(tokens[j + 1].text); j += 2; }
    name = normalizeName(parts);
  } else if (tok.text === "?") {
    // wildcard
    j++;
    if ((tokens[j]?.text === "extends" || tokens[j]?.text === "super") ) {
      const b = parseTypeAt(tokens, j + 1);
      if (!b) return null;
      return b;
    }
    return { type: OBJECT, next: j };
  } else return null;

  let args: JType[] = [];
  if (tokens[j]?.text === "<" && name !== "void" && !PRIMITIVES.has(name)) {
    const r = parseTypeArgs(tokens, j);
    if (!r) return null;
    args = r.args;
    j = r.next;
    // Outer.Inner<...>.More — rare; ignore
  }
  let dims = 0;
  while (tokens[j]?.text === "[" && tokens[j + 1]?.text === "]") { dims++; j += 2; }
  if (opts.allowVarargs && tokens[j]?.text === "...") { dims++; j++; }
  return { type: { name, args, dims }, next: j };
}

/** `<` ... `>` (diamond `<>` gives an empty list). `tokens[i]` must be `<`. */
export function parseTypeArgs(tokens: Token[], i: number): { args: JType[]; next: number } | null {
  if (tokens[i]?.text !== "<") return null;
  let j = i + 1;
  const args: JType[] = [];
  if (tokens[j]?.text === ">") return { args, next: j + 1 };
  for (;;) {
    const r = parseTypeAt(tokens, j);
    if (!r) return null;
    args.push(r.type);
    j = r.next;
    if (tokens[j]?.text === ",") { j++; continue; }
    if (tokens[j]?.text === ">") return { args, next: j + 1 };
    return null;
  }
}

const cache = new Map<string, JType>();
/** Parse a type from source text (used by the JDK table). Throws on malformed input — table bugs, not user code. */
export function parseType(src: string): JType {
  const hit = cache.get(src);
  if (hit) return hit;
  const toks = tokenize(src).tokens;
  const r = parseTypeAt(toks, 0, { allowVarargs: true });
  if (!r || r.next !== toks.length) throw new Error(`bad type: ${src}`);
  cache.set(src, r.type);
  return r.type;
}

/** Replace type variables using `env` (`E` → `Integer`). Unknown variables stay as-is. */
export function substitute(ty: JType, env: Record<string, JType>): JType {
  const hit = ty.args.length === 0 ? env[ty.name] : undefined;
  if (hit) return { ...hit, dims: hit.dims + ty.dims };
  if (!ty.args.length) return ty;
  return { ...ty, args: ty.args.map((a) => substitute(a, env)) };
}

const BOXES: Record<string, string> = { int: "Integer", long: "Long", char: "Character", boolean: "Boolean", double: "Double", float: "Float", short: "Short", byte: "Byte" };
const UNBOX: Record<string, string> = Object.fromEntries(Object.entries(BOXES).map(([k, v]) => [v, k]));
export const boxed = (ty: JType): JType => (isPrimitive(ty) && BOXES[ty.name] ? t(BOXES[ty.name]) : ty);
export const unboxedName = (name: string): string | undefined => UNBOX[name];
