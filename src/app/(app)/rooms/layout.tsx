import type { Metadata } from "next";
import type { ReactNode } from "react";

/** Route metadata only (the page is a client component and cannot export `metadata`). */
export const metadata: Metadata = {
  title: "Contest rooms",
  description: "Create or join live coding contests with friends.",
};

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
