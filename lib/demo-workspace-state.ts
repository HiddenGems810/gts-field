export type DemoJobStatus = "active" | "upcoming" | "review" | "correction" | "approved" | "complete" | "cancelled";
export type DemoJobFilter = "all" | "upcoming" | "active" | "review" | "completed" | "cancelled";

export function demoJobFilter(status: DemoJobStatus): Exclude<DemoJobFilter, "all"> {
  if (status === "review" || status === "correction" || status === "approved") return "review";
  if (status === "complete") return "completed";
  return status;
}
