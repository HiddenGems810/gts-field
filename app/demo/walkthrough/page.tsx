import type { Metadata } from "next";
import WorkflowWalkthrough from "@/components/workflow-walkthrough";

export const metadata: Metadata = {
  title: "How GTS OS & Field Work | 10-Step Company Know-How Guide",
  description:
    "Interactive 10-step operating guide from Customer Quote and Crew Dispatch through Offline Commissioning, Separated Billing Review, Job Costing, Closeout Warranties, and Data Migration.",
  robots: { index: false, follow: false },
};

export default function WalkthroughPage() {
  return <WorkflowWalkthrough />;
}
