export type WorkOrderGroup = "upcoming" | "active" | "completed" | "cancelled";
export type WorkOrderStatus = "active" | "complete" | "cancelled";

export function localDateKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function workOrderGroup(status: WorkOrderStatus, scheduledFor: string | null, today = localDateKey()): WorkOrderGroup {
  if (status === "complete") return "completed";
  if (status === "cancelled") return "cancelled";
  return scheduledFor && /^\d{4}-\d{2}-\d{2}$/.test(scheduledFor) && scheduledFor > today ? "upcoming" : "active";
}

export function mergeTeamMessages<T extends { id: string; created_at: string }>(current: readonly T[], incoming: readonly T[]): T[] {
  const messages = new Map(current.map((message) => [message.id, message]));
  for (const message of incoming) messages.set(message.id, message);
  return [...messages.values()].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
}
