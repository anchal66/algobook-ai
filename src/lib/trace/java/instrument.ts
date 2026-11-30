/**
 * Java source instrumentation for the visualizer (2026-11-30). Parses the student's code with `java-parser` and inserts
 * calls to the `AbTrace` runtime (runtime.ts):
 *   - method/constructor entry: `AbTrace.enter(name, line, params…); try {` … `} catch (Throwable e) { AbTrace.thrown(e); throw e; } finally { AbTrace.exit(); }`
 *   - before every statement: `AbTrace.line(line, names, values);` with the variables definitely assigned there
 *     (parameters, `this` when the class has fields, locals declared with an initializer, loop / catch / resource variables)
 *   - loop bodies start with a hook on the loop's own line, so each iteration shows the header like Python does
 *   - `return e;` → `return AbTrace.ret(e);`
 * Nothing is inserted inside lambdas (captured locals must stay effectively final) and no line breaks are added, so
 * every line number — the trace's and the compiler's — is the editor's. Server-only (the parser is ~1 MB).
 */
type JavaParse = (text: string) => unknown;
let parser: Promise<JavaParse> | null = null;
/** `java-parser` (and chevrotain) are ESM-only: a dynamic import works from Next's server, vitest and tsx scripts alike. */
function loadParser(): Promise<JavaParse> {
  parser ??= import("java-parser").then((m) => m.parse as JavaParse);
  return parser;
}

interface Tok { image: string; startOffset: number; endOffset: number; startLine: number }
interface Node { name: string; children: Record<string, (Node | Tok)[]>; location: { startOffset: number; endOffset: number; startLine: number } }

const isTok = (x: Node | Tok): x is Tok => (x as Tok).image !== undefined;
const kid = (n: Node | undefined, name: string): Node | undefined => n?.children[name]?.find((x): x is Node => !isTok(x));
const kids = (n: Node | undefined, name: string): Node[] => (n?.children[name] ?? []).filter((x): x is Node => !isTok(x));
const tok = (n: Node | undefined, name: string): Tok | undefined => n?.children[name]?.find(isTok);

export class JavaInstrumentError extends Error {
  constructor(message: string, public readonly line: number | null) { super(message); this.name = "JavaInstrumentError"; }
}

interface Edit { at: number; text: string; open: boolean; depth: number; seq: number }

interface Ctx {
  /** Inside a method/constructor body we instrument (false in lambdas, initializers, field initializers). */
  inMethod: boolean;
  isVoid: boolean;
  includeThis: boolean;
  scopes: string[][];
  depth: number;
}

export interface InstrumentResult { code: string; methods: number; hooks: number }

export async function instrumentJava(source: string): Promise<InstrumentResult> {
  const parse = await loadParser();
  let cst: Node;
  try {
    cst = parse(source) as unknown as Node;
  } catch (e) {
    const err = e as { message?: string; token?: { startLine?: number } };
    const m = /line:?\s*(\d+)/i.exec(err.message ?? "");
    const line = err.token?.startLine ?? (m ? Number(m[1]) : null);
    throw new JavaInstrumentError(`Your code has a syntax error${line ? ` near line ${line}` : ""}. Fix it (Run shows the compiler message) and try again.`, line ?? null);
  }

  const edits: Edit[] = [];
  let seq = 0, methods = 0, hooks = 0;
  const open = (at: number, text: string, depth: number) => edits.push({ at, text, open: true, depth, seq: seq++ });
  const close = (at: number, text: string, depth: number) => edits.push({ at, text, open: false, depth, seq: seq++ });

  const names = (ctx: Ctx): string[] => {
    const out: string[] = [];
    for (const s of ctx.scopes) for (const n of s) if (!out.includes(n)) out.push(n);
    return ctx.includeThis ? ["this", ...out] : out;
  };
  const hook = (line: number, ctx: Ctx): string => {
    hooks++;
    const ns = names(ctx);
    return `AbTrace.line(${line}, new String[]{${ns.map((n) => `"${n}"`).join(",")}}, new Object[]{${ns.join(",")}}); `;
  };
  const declared = (decl: Node | undefined, withInitOnly = true): string[] => {
    const out: string[] = [];
    for (const d of kids(kid(decl, "variableDeclaratorList"), "variableDeclarator")) {
      if (withInitOnly && !d.children.Equals) continue;
      const id = tok(kid(d, "variableDeclaratorId"), "Identifier");
      if (id) out.push(id.image);
    }
    return out;
  };

  const classHasInstanceFields = (body: Node | undefined): boolean => {
    for (const decl of kids(body, "classBodyDeclaration")) {
      const field = kid(kid(decl, "classMemberDeclaration"), "fieldDeclaration");
      if (!field) continue;
      const isStatic = kids(field, "fieldModifier").some((m) => m.children.Static);
      if (!isStatic) return true;
    }
    return false;
  };

  function walk(n: Node | Tok, ctx: Ctx): void {
    if (isTok(n)) return;
    switch (n.name) {
      case "classBody": return visitClassBody(n);
      case "enumBodyDeclarations": return visitClassBody(n);
      case "methodDeclaration": return visitMethod(n, ctx.includeThis);
      case "constructorDeclaration": return visitConstructor(n, ctx.includeThis);
      case "lambdaExpression": return walkChildren(n, { ...ctx, inMethod: false });
      case "instanceInitializer": case "staticInitializer": return walkChildren(n, { ...ctx, inMethod: false });
      case "block": return withScope(ctx, [], (c) => walkChildren(n, c));
      case "blockStatements": return visitBlockStatements(n, ctx);
      case "basicForStatement": return visitBasicFor(n, ctx);
      case "enhancedForStatement": return visitEnhancedFor(n, ctx);
      case "whileStatement": walkList(kids(n, "expression"), ctx); return loopBody(kid(n, "statement"), ctx, n.location.startLine, []);
      case "doStatement": loopBody(kid(n, "statement"), ctx, n.location.startLine, []); return walkList(kids(n, "expression"), ctx);
      case "ifStatement": {
        walkList(kids(n, "expression"), ctx);
        // `else` on the line of the closing `}` / `else if` chains: the branch's own line decides, not the `if`
        const [thenS, elseS] = kids(n, "statement");
        if (thenS) subStatement(thenS, ctx, n.location.startLine);
        if (elseS) subStatement(elseS, ctx, tok(n, "Else")?.startLine ?? n.location.startLine);
        return;
      }
      case "switchBlockStatementGroup": return withScope(ctx, [], (c) => walkChildren(n, c));
      case "tryWithResourcesStatement": return visitTryWithResources(n, ctx);
      case "catchClause": {
        const id = tok(kid(kid(n, "catchFormalParameter"), "variableDeclaratorId"), "Identifier");
        return withScope(ctx, id ? [id.image] : [], (c) => walkChildren(n, c));
      }
      case "returnStatement": return visitReturn(n, ctx);
      default: return walkChildren(n, ctx);
    }
  }
  function walkChildren(n: Node, ctx: Ctx): void {
    const c = { ...ctx, depth: ctx.depth + 1 };
    const all = Object.values(n.children).flat().sort((a, b) => start(a) - start(b));
    for (const k of all) walk(k, c);
  }
  function walkList(list: Node[], ctx: Ctx): void { for (const k of list) walk(k, ctx); }
  function withScope(ctx: Ctx, initial: string[], fn: (c: Ctx) => void): void {
    fn({ ...ctx, scopes: [...ctx.scopes, [...initial]], depth: ctx.depth + 1 });
  }
  const start = (x: Node | Tok) => (isTok(x) ? x.startOffset : x.location.startOffset);

  function visitClassBody(body: Node): void {
    const includeThis = classHasInstanceFields(body);
    walkChildren(body, { inMethod: false, isVoid: false, includeThis, scopes: [], depth: 0 });
  }

  function params(header: Node | undefined): string[] {
    const list = kid(kid(header, "methodDeclarator") ?? header, "formalParameterList");
    const out: string[] = [];
    for (const p of kids(list, "formalParameter")) {
      const reg = kid(p, "variableParaRegularParameter");
      const id = reg ? tok(kid(reg, "variableDeclaratorId"), "Identifier") : tok(kid(p, "variableArityParameter"), "Identifier");
      if (id) out.push(id.image);
    }
    return out;
  }

  function bodyWrap(lcurly: Tok, rcurly: Tok, afterOffset: number, fn: string, line: number, ps: string[], includeThis: boolean, depth: number): void {
    methods++;
    const ns = includeThis ? ["this", ...ps] : ps;
    open(afterOffset, ` AbTrace.enter("${fn}", ${line}, new String[]{${ns.map((n) => `"${n}"`).join(",")}}, new Object[]{${ns.join(",")}}); try { `, depth);
    close(rcurly.startOffset, ` } catch (Throwable __abE) { AbTrace.thrown(__abE); throw __abE; } finally { AbTrace.exit(); } `, depth);
    void lcurly;
  }

  function visitMethod(m: Node, classHasFields: boolean): void {
    const header = kid(m, "methodHeader");
    const declarator = kid(header, "methodDeclarator");
    const name = tok(declarator, "Identifier");
    const block = kid(kid(m, "methodBody"), "block");
    if (!name || !block) return; // abstract / native / interface method without body
    const isStatic = kids(m, "methodModifier").some((x) => x.children.Static) || kids(m, "interfaceMethodModifier").some((x) => x.children.Static);
    const isVoid = !!kid(header, "result")?.children.Void;
    const ps = params(header);
    const includeThis = !isStatic && classHasFields;
    const lc = tok(block, "LCurly")!, rc = tok(block, "RCurly")!;
    bodyWrap(lc, rc, lc.endOffset + 1, name.image, declarator!.location.startLine, ps, includeThis, 0);
    const ctx: Ctx = { inMethod: true, isVoid, includeThis, scopes: [ps], depth: 1 };
    const stmts = kid(block, "blockStatements");
    if (stmts) visitBlockStatements(stmts, ctx);
  }

  function visitConstructor(c: Node, classHasFields: boolean): void {
    const declarator = kid(c, "constructorDeclarator");
    const simple = kid(declarator, "simpleTypeName");
    const name = tok(kid(simple, "typeIdentifier"), "Identifier") ?? tok(simple, "Identifier") ?? tok(declarator, "Identifier");
    const body = kid(c, "constructorBody");
    if (!name || !body) return;
    const lc = tok(body, "LCurly")!, rc = tok(body, "RCurly")!;
    const explicit = kid(body, "explicitConstructorInvocation");
    if (explicit) walk(explicit, { inMethod: false, isVoid: true, includeThis: false, scopes: [], depth: 1 });
    const ps = params(declarator);
    bodyWrap(lc, rc, explicit ? explicit.location.endOffset + 1 : lc.endOffset + 1, name.image, declarator!.location.startLine, ps, classHasFields, 0);
    const stmts = kid(body, "blockStatements");
    if (stmts) visitBlockStatements(stmts, { inMethod: true, isVoid: true, includeThis: classHasFields, scopes: [ps], depth: 1 });
  }

  function visitBlockStatements(n: Node, ctx: Ctx): void {
    const scope = ctx.scopes[ctx.scopes.length - 1] ?? [];
    for (const bs of kids(n, "blockStatement")) {
      // loops get their hook from the body (once per iteration); one here too would repeat the header line
      if (ctx.inMethod && !isLoop(kid(bs, "statement"))) open(bs.location.startOffset, hook(bs.location.startLine, ctx), ctx.depth);
      walk(bs, ctx);
      const decl = kid(kid(bs, "localVariableDeclarationStatement"), "localVariableDeclaration");
      if (decl) for (const id of declared(decl)) if (!scope.includes(id)) scope.push(id);
    }
  }

  function isLoop(stmt: Node | undefined): boolean {
    if (!stmt) return false;
    if (stmt.children.forStatement || stmt.children.whileStatement) return true;
    if (kid(stmt, "statementWithoutTrailingSubstatement")?.children.doStatement) return true;
    const labeled = kid(stmt, "labeledStatement");
    return labeled ? isLoop(kid(labeled, "statement")) : false;
  }

  function isBlock(stmt: Node | undefined): Node | undefined {
    return kid(kid(stmt, "statementWithoutTrailingSubstatement"), "block");
  }

  /** if/else branches: a non-block branch on its own line gets braces and a hook (same-line branches need none). */
  function subStatement(stmt: Node, ctx: Ctx, parentLine: number): void {
    if (!ctx.inMethod || isBlock(stmt) || stmt.location.startLine === parentLine) return walk(stmt, ctx);
    const d = ctx.depth + 1;
    open(stmt.location.startOffset, `{ ${hook(stmt.location.startLine, ctx)}`, d);
    close(stmt.location.endOffset + 1, ` }`, d);
    walk(stmt, { ...ctx, depth: d + 1 });
  }

  /** Loop bodies start with a hook on the loop header's line (one per iteration). */
  function loopBody(stmt: Node | undefined, ctx: Ctx, headerLine: number, loopVars: string[]): void {
    if (!stmt) return;
    withScope(ctx, loopVars, (c) => {
      if (!c.inMethod) return walk(stmt, c);
      const block = isBlock(stmt);
      if (block) {
        const lc = tok(block, "LCurly")!;
        open(lc.endOffset + 1, ` ${hook(headerLine, c)}`, c.depth);
        return walk(stmt, c);
      }
      open(stmt.location.startOffset, `{ ${hook(headerLine, c)}${stmt.location.startLine === headerLine ? "" : hook(stmt.location.startLine, c)}`, c.depth);
      close(stmt.location.endOffset + 1, ` }`, c.depth);
      walk(stmt, { ...c, depth: c.depth + 1 });
    });
  }

  function visitBasicFor(n: Node, ctx: Ctx): void {
    const init = kid(n, "forInit");
    const vars = declared(kid(init, "localVariableDeclaration"));
    withScope(ctx, vars, (c) => {
      for (const part of ["forInit", "expression", "forUpdate"]) walkList(kids(n, part), c);
      loopBody(kid(n, "statement"), c, n.location.startLine, []);
    });
  }

  function visitEnhancedFor(n: Node, ctx: Ctx): void {
    walkList(kids(n, "expression"), ctx);
    const decl = kid(n, "localVariableDeclaration");
    const vars = declared(decl, false);
    loopBody(kid(n, "statement"), ctx, n.location.startLine, vars);
  }

  function visitTryWithResources(n: Node, ctx: Ctx): void {
    const vars: string[] = [];
    for (const r of kids(kid(kid(n, "resourceSpecification"), "resourceList"), "resource")) {
      const decl = kid(r, "localVariableDeclaration");
      if (decl) vars.push(...declared(decl));
      walk(r, ctx);
    }
    withScope(ctx, vars, (c) => walkList(kids(n, "block"), c));
    walkList([...kids(n, "catches"), ...kids(n, "finally")], ctx);
  }

  function visitReturn(n: Node, ctx: Ctx): void {
    const expr = kid(n, "expression");
    if (ctx.inMethod && !ctx.isVoid && expr) {
      open(expr.location.startOffset, "AbTrace.ret(", ctx.depth + 1);
      close(expr.location.endOffset + 1, ")", ctx.depth + 1);
    }
    walkChildren(n, ctx);
  }

  walk(cst, { inMethod: false, isVoid: false, includeThis: false, scopes: [], depth: 0 });

  // apply: by offset; at one offset closings (inner first) come before openings (outer first)
  edits.sort((a, b) => a.at - b.at || (a.open === b.open ? (a.open ? a.depth - b.depth : b.depth - a.depth) || a.seq - b.seq : a.open ? 1 : -1));
  let out = "", last = 0;
  for (const e of edits) { out += source.slice(last, e.at) + e.text; last = e.at; }
  out += source.slice(last);
  return { code: out, methods, hooks };
}
