import type { Metadata } from "next";
import WorkflowWalkthrough from "@/components/workflow-walkthrough";

export const metadata: Metadata = {
  title: "How GTS Field Works | Guided Walkthrough",
  description: "A guided presentation of the GTS Field work order, installation, review, correction and closeout workflow.",
  robots: { index: false, follow: false },
};

export default function WalkthroughPage() {
  return <WorkflowWalkthrough />;
}
