import { notFound } from "next/navigation";
import { VisualizerLab } from "./lab";

/**
 * `/dev/visualizer` — development-only QA bench for the visualizer (Visualizer v2). Runs fixture programs
 * through the real in-browser tracers and renders the real TraceView; needs no sign-in, Firestore or judge.
 * Returns 404 in production builds.
 */
export default function Page() {
  if (process.env.NODE_ENV === "production") notFound();
  return <VisualizerLab />;
}
