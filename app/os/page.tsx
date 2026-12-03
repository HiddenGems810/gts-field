import type { Metadata } from "next";
import OsShell from "@/components/gts-os/OsShell";

export const metadata: Metadata = {
  title: "GTS OS — Unified Business Operating Platform",
  description:
    "Georgia Technology Systems proprietary operating foundation unifying Field Execution, Workforce Operations, Transactional Finance, Client Hub, and Executive Intelligence.",
};

export default function OsPage() {
  return <OsShell />;
}
