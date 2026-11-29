import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Dashboard",
  description: "Your practice at a glance: streak, rating, mastery and what to solve next.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
