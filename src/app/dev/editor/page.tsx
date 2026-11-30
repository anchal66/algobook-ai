import { notFound } from "next/navigation";
import { EditorLab } from "./lab";

/**
 * `/dev/editor` — development-only QA bench for the workspace editor: the real MonacoEditor (themes, settings,
 * Java intelligence) on LeetCode-style starter code, without sign-in or a problem document. 404 in production.
 */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <EditorLab />;
}
