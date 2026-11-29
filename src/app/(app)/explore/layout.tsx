import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Explore problems",
  description: "Browse every verified AlgoBook problem by topic, difficulty and company.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
