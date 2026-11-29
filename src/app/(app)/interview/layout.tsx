import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Mock interview",
  description: "Timed mock coding interviews with an AI interviewer's feedback.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
