import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Admin",
  description: "AlgoBook admin console.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
