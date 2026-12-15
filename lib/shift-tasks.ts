export type ShiftTaskRow = {
  id: string;
  assignment_group_id: string;
  assigned_employee_id?: string | null;
  description: string;
  sort_order: number;
  is_completed: boolean;
  completed_at: string | null;
  completed_by_user_id: string | null;
  completed_by_employee_id?: string | null;
  completed_by_name: string;
  revision: number;
  is_archived?: boolean;
  created_at?: string;
  updated_at?: string;
};

export type ShiftTaskDraft = {
  id?: string;
  tempKey: string;
  description: string;
  sort_order: number;
  is_completed?: boolean;
  completed_at?: string | null;
  completed_by_name?: string;
  is_removed?: boolean;
};

/**
 * Splits a pasted multiline checklist (e.g. Apple Notes) into clean ordered task items.
 * Strips common list prefixes (-, *, •, ☐, [ ], numbered prefixes) and skips blank lines.
 */
export function parseMultilineTaskPaste(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .trim()
        .replace(/^([-*•◦▪▫]|\[[ xX]?\]|[☐☑✓✔]|\d+[.)])\s+/, "")
        .trim(),
    )
    .filter((line) => line.length > 0)
    .map((line) => line.slice(0, 500));
}

/**
 * Computes canonical progress from a shift group's shared task list.
 * Returns empty label when total === 0 so calendar cells never show meaningless "0/0".
 */
export function summarizeShiftTasks(tasks: ShiftTaskRow[]): {
  completed: number;
  total: number;
  percent: number;
  label: string;
  compact: string;
} {
  const active = tasks.filter((t) => !t.is_archived);
  const total = active.length;
  if (total === 0) {
    return { completed: 0, total: 0, percent: 0, label: "", compact: "" };
  }
  const completed = active.filter((t) => t.is_completed).length;
  const percent = Math.round((completed / total) * 100);
  return {
    completed,
    total,
    percent,
    label: `${completed}/${total} tasks complete`,
    compact: `${completed}/${total}`,
  };
}

/**
 * Formats completed shift tasks into a clean summary block for optional insertion
 * into a technician's Daily Job Report without manual re-entry.
 */
export function formatCompletedTasksForDailyReport(tasks: ShiftTaskRow[]): string {
  const done = tasks
    .filter((t) => !t.is_archived && t.is_completed)
    .sort((a, b) => a.sort_order - b.sort_order);
  if (done.length === 0) return "";
  return [
    "Completed Shift Tasks:",
    ...done.map((t) => `- ${t.description}${t.completed_by_name ? ` (${t.completed_by_name})` : ""}`),
  ].join("\n");
}
