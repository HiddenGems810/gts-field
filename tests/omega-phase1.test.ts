import assert from "node:assert/strict";
import test from "node:test";
import {
  computeProjectedManpower,
  enumerateWeekdays,
  PROJECT_JOB_FOLDERS,
  type LeaveRequestRecord,
  type ScheduleShiftRecord,
  type SchedulableEmployee,
} from "../lib/omega-scheduling.ts";

test("projected manpower engine matches Section 4.2 illustrative weekly schedule exactly", () => {
  // Exact 6-technician, 5-day (Mon-Fri) schedule from Section 4.2:
  // Total capacity: 240 hrs | Confirmed: 136 hrs | Tentative: 16 hrs | PTO: 16 hrs | Unallocated: 72 hrs | Utilization: 67.9%
  const days = enumerateWeekdays("2026-12-14", 5); // Mon Dec 14 - Fri Dec 18
  const employees: SchedulableEmployee[] = [
    { user_id: "u1", employee_id: "e1", display_name: "Tech 1", role: "technician" },
    { user_id: "u2", employee_id: "e2", display_name: "Tech 2", role: "technician" },
    { user_id: "u3", employee_id: "e3", display_name: "Tech 3", role: "technician" },
    { user_id: "u4", employee_id: "e4", display_name: "Tech 4", role: "technician" },
    { user_id: "u5", employee_id: "e5", display_name: "Tech 5", role: "technician" },
    { user_id: "u6", employee_id: "e6", display_name: "Tech 6", role: "technician" },
  ];

  const mkShift = (
    id: string,
    emp: string,
    dayIdx: number,
    code: string,
    type: ScheduleShiftRecord["assignment_type"] = "project",
    conf: ScheduleShiftRecord["confirmation_status"] = "confirmed",
  ): ScheduleShiftRecord => ({
    id,
    employee_id: emp,
    project_id: null,
    work_order_code: code,
    shift_date: days[dayIdx],
    start_time: "08:00",
    end_time: "16:00",
    status: "scheduled",
    assignment_type: type,
    confirmation_status: conf,
  });

  const shifts: ScheduleShiftRecord[] = [
    // Tech 1: Mon-Wed Job A (24h)
    mkShift("s1", "e1", 0, "Job A"),
    mkShift("s2", "e1", 1, "Job A"),
    mkShift("s3", "e1", 2, "Job A"),
    // Tech 2: Mon-Fri Job A (40h)
    mkShift("s4", "e2", 0, "Job A"),
    mkShift("s5", "e2", 1, "Job A"),
    mkShift("s6", "e2", 2, "Job A"),
    mkShift("s7", "e2", 3, "Job A"),
    mkShift("s8", "e2", 4, "Job A"),
    // Tech 3: Mon-Tue Svc (16h)
    mkShift("s9", "e3", 0, "Svc", "service_call"),
    mkShift("s10", "e3", 1, "Svc", "service_call"),
    // Tech 4: Wed-Fri Job A (24h)
    mkShift("s11", "e4", 2, "Job A"),
    mkShift("s12", "e4", 3, "Job A"),
    mkShift("s13", "e4", 4, "Job A"),
    // Tech 5: Thu-Fri Svc (16h) — Mon-Tue PTO
    mkShift("s14", "e5", 3, "Svc", "service_call"),
    mkShift("s15", "e5", 4, "Svc", "service_call"),
    // Tech 6: Mon-Tue Job A (16h), Wed-Thu Tentative (16h)
    mkShift("s16", "e6", 0, "Job A"),
    mkShift("s17", "e6", 1, "Job A"),
    mkShift("s18", "e6", 2, "Tent.", "tentative", "tentative"),
    mkShift("s19", "e6", 3, "Tent.", "tentative", "tentative"),
  ];

  const leaves: LeaveRequestRecord[] = [
    { id: "l1", employee_id: "e5", start_date: days[0], end_date: days[1], reason: "PTO", status: "approved" },
  ];

  const summary = computeProjectedManpower(employees, days, shifts, leaves);
  assert.equal(summary.totalCapacityHours, 240);
  assert.equal(summary.confirmedHours, 136);
  assert.equal(summary.tentativeHours, 16);
  assert.equal(summary.approvedTimeOffHours, 16);
  assert.equal(summary.unallocatedHours, 72);
  assert.equal(summary.projectedUtilizationPct, 67.9);
  assert.deepEqual(
    days.map((d) => summary.availableByDay[d]),
    [1, 1, 2, 2, 3],
  );
  assert.equal(summary.conflicts.length, 0);
});

test("manpower engine flags overlapping shifts and PTO collisions accurately", () => {
  const days = ["2026-12-14"];
  const employees: SchedulableEmployee[] = [
    { user_id: "u1", employee_id: "e1", display_name: "Alex Tech", role: "technician" },
    { user_id: "u2", employee_id: "e2", display_name: "Sam Tech", role: "technician" },
  ];
  const shifts: ScheduleShiftRecord[] = [
    {
      id: "a1",
      employee_id: "e1",
      project_id: null,
      work_order_code: "WO-100",
      shift_date: "2026-12-14",
      start_time: "08:00",
      end_time: "12:00",
      status: "scheduled",
    },
    {
      id: "a2",
      employee_id: "e1",
      project_id: null,
      work_order_code: "WO-200",
      shift_date: "2026-12-14",
      start_time: "11:00",
      end_time: "15:00",
      status: "scheduled",
    },
    {
      id: "a3",
      employee_id: "e2",
      project_id: null,
      work_order_code: "WO-300",
      shift_date: "2026-12-14",
      start_time: "08:00",
      end_time: "16:00",
      status: "scheduled",
    },
  ];
  const leaves: LeaveRequestRecord[] = [
    { id: "l2", employee_id: "e2", start_date: "2026-12-14", end_date: "2026-12-14", reason: "Medical", status: "approved" },
  ];

  const summary = computeProjectedManpower(employees, days, shifts, leaves);
  assert.equal(summary.conflicts.length, 2);
  assert.match(summary.conflicts[0].reason, /Overlapping assignments/);
  assert.match(summary.conflicts[1].reason, /approved time off/);
});

test("12-folder project documentation structure strictly isolates financial/commercial folders from field access", () => {
  assert.equal(PROJECT_JOB_FOLDERS.length, 12);
  const restrictedCodes = PROJECT_JOB_FOLDERS.filter((f) => !f.fieldAccessible).map((f) => f.code);
  assert.deepEqual(restrictedCodes, [
    "01_proposals_contracts",
    "04_materials_pos",
    "07_change_orders",
    "08_expenses_receipts",
    "09_billing_invoices",
  ]);
});
