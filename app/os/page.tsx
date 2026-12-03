import type { Metadata } from "next";
import OsShell from "@/components/gts-os/OsShell";

export const metadata: Metadata = {
  title: "GTS OS — Enterprise Operations & Billing Platform",
  description:
    "Georgia Technology Systems platform for Field Operations, Crew Scheduling, Milestone Invoicing, Client Accounts, and Executive Reporting.",
};

export default function OsPage() {
  return <OsShell />;
}
