import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AppShell } from "@/components/shell/AppShell";

/** Signed-in areas are personal: keep them out of search results (public pages: landing, profiles, problems). */
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Signed-in app routes share the nav rail + top bar shell (Module 05 U-08). */
export default function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
