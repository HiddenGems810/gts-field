import type { Metadata } from "next";
import WorkflowWalkthrough from "@/components/workflow-walkthrough";

export const metadata: Metadata = {
  title: "GTS OS & Field Operations | Workflow Guide",
  description:
    "Step-by-step operating guide covering commercial quoting, dispatch, offline installation checks, billing review gates, job costing, warranties, and data import.",
  robots: { index: false, follow: false },
};

export default function WalkthroughPage() {
  return <WorkflowWalkthrough />;
}
