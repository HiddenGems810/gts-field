import test from "node:test";
import assert from "node:assert/strict";
import {
  formatCompletedTasksForDailyReport,
  parseMultilineTaskPaste,
  summarizeShiftTasks,
  type ShiftTaskRow,
} from "../lib/shift-tasks.ts";

test("REQ-CL-10: parseMultilineTaskPaste parses Corey's Apple Notes checklist cleanly in exact order", () => {
  const pasted = `
    - Pull cable C17 to DMARC Location
    • Test & Label all cables

    [ ] Generate Asbuilt, return to office
    ☐ Mount 98" TV in main conference room
  `;
  const parsed = parseMultilineTaskPaste(pasted);
  assert.deepEqual(parsed, [
    "Pull cable C17 to DMARC Location",
    "Test & Label all cables",
    "Generate Asbuilt, return to office",
    'Mount 98" TV in main conference room',
  ]);
});

test("REQ-CL-10: summarizeShiftTasks suppresses 0/0 when shift has no tasks and computes exact ratio otherwise", () => {
  const empty = summarizeShiftTasks([]);
  assert.equal(empty.total, 0);
  assert.equal(empty.label, "");
  assert.equal(empty.compact, "");

  const tasks: ShiftTaskRow[] = [
    {
      id: "t1",
      assignment_group_id: "g1",
      description: "Pull cable C17 to DMARC Location",
      sort_order: 0,
      is_completed: true,
      completed_at: "2026-12-15T14:00:00Z",
      completed_by_user_id: "u1",
      completed_by_name: "Jordan Ellis",
      revision: 2,
    },
    {
      id: "t2",
      assignment_group_id: "g1",
      description: "Test & Label all cables",
      sort_order: 1,
      is_completed: true,
      completed_at: "2026-12-15T14:30:00Z",
      completed_by_user_id: "u2",
      completed_by_name: "Priya Nair",
      revision: 2,
    },
    {
      id: "t3",
      assignment_group_id: "g1",
      description: "Generate Asbuilt, return to office",
      sort_order: 2,
      is_completed: true,
      completed_at: "2026-12-15T15:00:00Z",
      completed_by_user_id: "u1",
      completed_by_name: "Jordan Ellis",
      revision: 2,
    },
    {
      id: "t4",
      assignment_group_id: "g1",
      description: 'Mount 98" TV in main conference room',
      sort_order: 3,
      is_completed: false,
      completed_at: null,
      completed_by_user_id: null,
      completed_by_name: "",
      revision: 1,
    },
  ];

  const summary = summarizeShiftTasks(tasks);
  assert.equal(summary.completed, 3);
  assert.equal(summary.total, 4);
  assert.equal(summary.percent, 75);
  assert.equal(summary.label, "3/4 tasks complete");
  assert.equal(summary.compact, "3/4");

  const reportBlock = formatCompletedTasksForDailyReport(tasks);
  assert.match(reportBlock, /Completed Shift Tasks:/);
  assert.match(reportBlock, /Pull cable C17 to DMARC Location \(Jordan Ellis\)/);
  assert.match(reportBlock, /Test & Label all cables \(Priya Nair\)/);
  assert.doesNotMatch(reportBlock, /Mount 98" TV/);
});
