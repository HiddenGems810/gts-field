export type ScheduleShiftRecord = {
  id: string;
  employee_id: string;
  user_id?: string | null;
  project_id: string | null;
  service_request_id?: string | null;
  work_order_code: string;
  shift_date: string; // YYYY-MM-DD
  start_time: string; // HH:MM
  end_time: string;   // HH:MM
  status: string;
  assignment_type?: "project" | "service_call" | "shop" | "tentative";
  confirmation_status?: "confirmed" | "tentative";
  crew_label?: string;
  notes?: string;
};

export type LeaveRequestRecord = {
  id: string;
  employee_id: string;
  user_id?: string | null;
  start_date: string; // YYYY-MM-DD
  end_date: string;   // YYYY-MM-DD
  reason: string;
  status: "pending" | "approved" | "denied";
};

export type AvailabilityBlockRecord = {
  id: string;
  user_id: string;
  unavailable_date: string;
  all_day: boolean;
  reason: string;
};

export type SchedulableEmployee = {
  user_id: string;
  employee_id?: string | null;
  display_name: string;
  role: string;
  daily_capacity_hours?: number;
};

export type ManpowerSummary = {
  totalCapacityHours: number;
  confirmedHours: number;
  tentativeHours: number;
  approvedTimeOffHours: number;
  unavailableHours: number;
  unallocatedHours: number;
  projectedUtilizationPct: number;
  availableByDay: Record<string, number>;
  conflicts: Array<{
    userId: string;
    employeeName: string;
    date: string;
    reason: string;
  }>;
};

export const PROJECT_JOB_FOLDERS = [
  { code: "01_proposals_contracts", label: "01 – Proposals & Contracts", fieldAccessible: false },
  { code: "02_scope_of_work", label: "02 – Scope of Work", fieldAccessible: true },
  { code: "03_drawings_specs", label: "03 – Drawings & Specifications", fieldAccessible: true },
  { code: "04_materials_pos", label: "04 – Materials & Purchase Orders", fieldAccessible: false },
  { code: "05_daily_reports", label: "05 – Daily Job Reports", fieldAccessible: true },
  { code: "06_project_photos", label: "06 – Project Photographs", fieldAccessible: true },
  { code: "07_change_orders", label: "07 – Change Orders", fieldAccessible: false },
  { code: "08_expenses_receipts", label: "08 – Expenses & Receipts", fieldAccessible: false },
  { code: "09_billing_invoices", label: "09 – Billing & Invoices", fieldAccessible: false },
  { code: "10_testing_commissioning", label: "10 – Testing & Commissioning", fieldAccessible: true },
  { code: "11_closeout_docs", label: "11 – Closeout Documentation", fieldAccessible: true },
  { code: "12_warranty_service", label: "12 – Warranty & Service Records", fieldAccessible: true },
] as const;

export function parseTimeToHours(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((part) => Number(part));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h + m / 60;
}

export function shiftDurationHours(startTime: string, endTime: string): number {
  const diff = parseTimeToHours(endTime) - parseTimeToHours(startTime);
  return diff > 0 ? Math.round(diff * 100) / 100 : 0;
}

export function enumerateWeekdays(startDateIso: string, dayCount = 5): string[] {
  const result: string[] = [];
  const cursor = new Date(`${startDateIso}T12:00:00Z`);
  while (result.length < dayCount) {
    const dow = cursor.getUTCDay();
    if (dow !== 0 && dow !== 6) {
      result.push(cursor.toISOString().slice(0, 10));
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return result;
}

export function getMondayOfWeek(referenceDateIso: string): string {
  const d = new Date(`${referenceDateIso}T12:00:00Z`);
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().slice(0, 10);
}

export function shiftDateByDays(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

/**
 * Computes Projected Manpower Availability matching Section 4.2 of the GTS specification:
 * - Total capacity = sum(daily_capacity_hours per technician per scheduled workday)
 * - Approved PTO reduces effective available pool; unallocated = max(0, capacity - PTO - unavailable - confirmed - tentative)
 * - Projected utilization % = (confirmed + tentative) / (capacity - PTO - unavailable) * 100
 * - Detects shift/shift overlaps and shift/PTO collisions automatically
 */
export function computeProjectedManpower(
  employees: SchedulableEmployee[],
  dates: string[],
  shifts: ScheduleShiftRecord[],
  leaveRequests: LeaveRequestRecord[],
  availabilityBlocks: AvailabilityBlockRecord[] = [],
): ManpowerSummary {
  let totalCapacityHours = 0;
  let confirmedHours = 0;
  let tentativeHours = 0;
  let approvedTimeOffHours = 0;
  let unavailableHours = 0;
  const availableByDay: Record<string, number> = {};
  const conflicts: ManpowerSummary["conflicts"] = [];

  for (const day of dates) {
    availableByDay[day] = 0;
  }

  for (const emp of employees) {
    const dailyCap = emp.daily_capacity_hours ?? 8;
    for (const day of dates) {
      totalCapacityHours += dailyCap;

      const onApprovedPto = leaveRequests.some(
        (lr) =>
          lr.status === "approved" &&
          (lr.user_id === emp.user_id || (emp.employee_id && lr.employee_id === emp.employee_id)) &&
          day >= lr.start_date &&
          day <= lr.end_date,
      );

      const markedUnavailable = availabilityBlocks.some(
        (ab) => ab.user_id === emp.user_id && ab.unavailable_date === day && ab.all_day,
      );

      const dayShifts = shifts.filter(
        (s) =>
          s.shift_date === day &&
          s.status !== "called_out" &&
          (s.user_id === emp.user_id || (emp.employee_id && s.employee_id === emp.employee_id)),
      );

      if (onApprovedPto) {
        approvedTimeOffHours += dailyCap;
        if (dayShifts.length > 0) {
          conflicts.push({
            userId: emp.user_id,
            employeeName: emp.display_name,
            date: day,
            reason: `Scheduled on ${dayShifts[0].work_order_code} during approved time off`,
          });
        }
        continue;
      }

      if (markedUnavailable) {
        unavailableHours += dailyCap;
        if (dayShifts.length > 0) {
          conflicts.push({
            userId: emp.user_id,
            employeeName: emp.display_name,
            date: day,
            reason: `Scheduled on ${dayShifts[0].work_order_code} during marked unavailability`,
          });
        }
        continue;
      }

      if (dayShifts.length === 0) {
        availableByDay[day] = (availableByDay[day] ?? 0) + 1;
        continue;
      }

      // Check overlapping shifts on the same day
      const sorted = [...dayShifts].sort((a, b) => a.start_time.localeCompare(b.start_time));
      for (let i = 1; i < sorted.length; i += 1) {
        if (sorted[i].start_time < sorted[i - 1].end_time) {
          conflicts.push({
            userId: emp.user_id,
            employeeName: emp.display_name,
            date: day,
            reason: `Overlapping assignments: ${sorted[i - 1].work_order_code} & ${sorted[i].work_order_code}`,
          });
        }
      }

      for (const s of dayShifts) {
        const hrs = shiftDurationHours(s.start_time, s.end_time);
        if (s.confirmation_status === "tentative" || s.assignment_type === "tentative") {
          tentativeHours += hrs;
        } else {
          confirmedHours += hrs;
        }
      }
    }
  }

  const effectivePool = Math.max(0, totalCapacityHours - approvedTimeOffHours - unavailableHours);
  const allocated = confirmedHours + tentativeHours;
  const unallocatedHours = Math.max(0, Math.round((effectivePool - allocated) * 10) / 10);
  const projectedUtilizationPct =
    effectivePool > 0 ? Math.round((allocated / effectivePool) * 1000) / 10 : 0;

  return {
    totalCapacityHours: Math.round(totalCapacityHours * 10) / 10,
    confirmedHours: Math.round(confirmedHours * 10) / 10,
    tentativeHours: Math.round(tentativeHours * 10) / 10,
    approvedTimeOffHours: Math.round(approvedTimeOffHours * 10) / 10,
    unavailableHours: Math.round(unavailableHours * 10) / 10,
    unallocatedHours,
    projectedUtilizationPct,
    availableByDay,
    conflicts,
  };
}
