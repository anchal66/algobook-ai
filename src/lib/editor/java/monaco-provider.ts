"use client";
/**
 * Monaco adapter for the Java intelligence core (`complete.ts`): a completion provider (scope-, type- and
 * receiver-aware, triggered on `.`) and a signature-help provider (parameter hints on `(` / `,`). Loaded with a
 * dynamic import the first time a Java editor mounts, so other languages and the initial workspace JS never pay
 * for it. Registered once per page; coexists with the AI inline-completion provider (ghost text is a separate
 * Monaco feature).
 */
import type * as Monaco from "monaco-editor";
import { javaCompletions, javaSignatureHelp, type ItemKind } from "./complete";

let registered: Monaco.IDisposable | null = null;

export function registerJavaIntelligence(monaco: typeof Monaco): Monaco.IDisposable {
  if (registered) return registered;
  const K = monaco.languages.CompletionItemKind;
  const KIND: Record<ItemKind, Monaco.languages.CompletionItemKind> = {
    variable: K.Variable, field: K.Field, method: K.Method, class: K.Class, interface: K.Interface, keyword: K.Keyword,
    snippet: K.Snippet, constant: K.Constant, constructor: K.Constructor, enumMember: K.EnumMember, property: K.Property,
  };

  const completion = monaco.languages.registerCompletionItemProvider("java", {
    triggerCharacters: ["."],
    provideCompletionItems(model, position) {
      const offset = model.getOffsetAt(position);
      const { items } = javaCompletions(model.getValue(), offset);
      const word = model.getWordUntilPosition(position);
      const range = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, word.endColumn);
      const suggestions: Monaco.languages.CompletionItem[] = items.map((it) => {
        const s: Monaco.languages.CompletionItem = {
          label: { label: it.label, detail: it.detail, description: it.description },
          kind: KIND[it.kind],
          insertText: it.insertText,
          range,
          sortText: it.sortText,
        };
        if (it.snippet) s.insertTextRules = monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet;
        if (it.documentation) s.documentation = { value: it.documentation };
        if (it.filterText) s.filterText = it.filterText;
        if (it.preselect) s.preselect = true;
        if (it.triggerParameterHints) s.command = { id: "editor.action.triggerParameterHints", title: "Parameter hints" };
        if (it.removeFrom !== undefined) {
          // postfix template: drop the receiver (`nums.`) that the template re-emits
          const from = model.getPositionAt(it.removeFrom);
          s.additionalTextEdits = [{ range: new monaco.Range(from.lineNumber, from.column, position.lineNumber, word.startColumn), text: "" }];
        }
        return s;
      });
      return { suggestions };
    },
  });

  const signature = monaco.languages.registerSignatureHelpProvider("java", {
    signatureHelpTriggerCharacters: ["(", ","],
    signatureHelpRetriggerCharacters: [")"],
    provideSignatureHelp(model, position) {
      const help = javaSignatureHelp(model.getValue(), model.getOffsetAt(position));
      if (!help) return null;
      return {
        value: {
          signatures: help.signatures.map((s) => ({
            label: s.label,
            documentation: s.documentation ? { value: s.documentation } : undefined,
            parameters: s.parameters.map((p) => ({ label: p.label })),
          })),
          activeSignature: help.activeSignature,
          activeParameter: help.activeParameter,
        },
        dispose() { /* nothing to free */ },
      };
    },
  });

  registered = { dispose: () => { completion.dispose(); signature.dispose(); registered = null; } };
  return registered;
}
