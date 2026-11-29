import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Daily challenge",
  description: "Today's daily coding challenge — keep your streak alive.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
