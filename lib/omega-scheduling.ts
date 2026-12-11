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
  location_id?: string | null;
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
 * Returns true when Alt (Windows/Linux) or Option (macOS) is held during drag-and-drop.
 */
export function isDuplicateModifierActive(ev: { altKey?: boolean }): boolean {
  return Boolean(ev.altKey);
}

export type DuplicateDatePlan = {
  mode: "next_day" | "next_week" | "range" | "repeat_weeks" | "dates";
  sourceDate: string;
  rangeStart?: string;
  rangeEnd?: string;
  weekdaysOnly?: boolean;
  repeatWeeks?: number;
  explicitDates?: string[];
};

export function expandDuplicateDates(plan: DuplicateDatePlan): string[] {
  const set = new Set<string>();
  if (plan.mode === "next_day") {
    set.add(shiftDateByDays(plan.sourceDate, 1));
  } else if (plan.mode === "next_week") {
    set.add(shiftDateByDays(plan.sourceDate, 7));
  } else if (plan.mode === "repeat_weeks") {
    const weeks = Math.max(1, Math.min(12, plan.repeatWeeks ?? 2));
    for (let w = 1; w <= weeks; w += 1) {
      set.add(shiftDateByDays(plan.sourceDate, w * 7));
    }
  } else if (plan.mode === "range" && plan.rangeStart && plan.rangeEnd) {
    const start = new Date(`${plan.rangeStart}T12:00:00Z`);
    const end = new Date(`${plan.rangeEnd}T12:00:00Z`);
    for (let cursor = new Date(start); cursor <= end && set.size < 60; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
      const dow = cursor.getUTCDay();
      if (plan.weekdaysOnly && (dow === 0 || dow === 6)) continue;
      set.add(cursor.toISOString().slice(0, 10));
    }
  } else if (plan.mode === "dates" && plan.explicitDates) {
    for (const d of plan.explicitDates) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) set.add(d);
    }
  }
  return Array.from(set).sort();
}

export type BulkDuplicatePreview = {
  operationalDays: number;
  technicianCount: number;
  assignmentsToCreate: number;
  totalLaborHours: number;
  dateRangeLabel: string;
  conflictCount: number;
};

export function computeBulkDuplicatePreview(params: {
  startTime: string;
  endTime: string;
  userIds: string[];
  targetDates: string[];
  existingShifts: Array<{ user_id: string; shift_date: string; status?: string }>;
  approvedLeaves: Array<{ user_id?: string | null; start_date: string; end_date: string; status: string }>;
}): BulkDuplicatePreview {
  const hours = shiftDurationHours(params.startTime, params.endTime);
  const uniqueUsers = Array.from(new Set(params.userIds.filter(Boolean)));
  const uniqueDates = Array.from(new Set(params.targetDates.filter(Boolean))).sort();
  const assignmentsToCreate = uniqueUsers.length * uniqueDates.length;
  const totalLaborHours = Math.round(hours * assignmentsToCreate * 100) / 100;

  let conflictCount = 0;
  for (const uid of uniqueUsers) {
    for (const day of uniqueDates) {
      const hasShift = params.existingShifts.some(
        (s) => s.user_id === uid && s.shift_date === day && s.status !== "called_out",
      );
      const hasPto = params.approvedLeaves.some(
        (l) => l.user_id === uid && l.status === "approved" && day >= l.start_date && day <= l.end_date,
      );
      if (hasShift || hasPto) conflictCount += 1;
    }
  }

  return {
    operationalDays: uniqueDates.length,
    technicianCount: uniqueUsers.length,
    assignmentsToCreate,
    totalLaborHours,
    dateRangeLabel:
      uniqueDates.length === 0
        ? "No dates selected"
        : uniqueDates.length === 1
          ? uniqueDates[0]
          : `${uniqueDates[0]} → ${uniqueDates[uniqueDates.length - 1]}`,
    conflictCount,
  };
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

// ============================================================================
// LONG-RANGE PLANNING HORIZONS (Day, 1W, 2W, 4W, 10W, Month, Custom)
// ============================================================================

export type PlanningHorizon = "day" | "1w" | "2w" | "4w" | "10w" | "month" | "custom";

export type HorizonRange = {
  horizon: PlanningHorizon;
  startDate: string;
  endDate: string;
  dates: string[];
  weekStarts: string[];
  presentation: "daily" | "weekly";
};

export function buildHorizonRange(
  anchorDate: string,
  horizon: PlanningHorizon,
  customEndDate?: string,
): HorizonRange {
  const start = horizon === "day" ? anchorDate : getMondayOfWeek(anchorDate);
  let totalDays = 7;
  if (horizon === "day") totalDays = 1;
  else if (horizon === "1w") totalDays = 7;
  else if (horizon === "2w") totalDays = 14;
  else if (horizon === "4w") totalDays = 28;
  else if (horizon === "10w") totalDays = 70;
  else if (horizon === "month") totalDays = 35;
  else if (horizon === "custom" && customEndDate && customEndDate >= start) {
    const diffMs = new Date(`${customEndDate}T12:00:00Z`).getTime() - new Date(`${start}T12:00:00Z`).getTime();
    totalDays = Math.min(120, Math.max(1, Math.floor(diffMs / 86_400_000) + 1));
  }

  const dates = Array.from({ length: totalDays }, (_, i) => shiftDateByDays(start, i));
  const endDate = dates[dates.length - 1] ?? start;
  const weekStarts: string[] = [];
  for (let i = 0; i < totalDays; i += 7) {
    weekStarts.push(shiftDateByDays(start, i));
  }

  return {
    horizon,
    startDate: start,
    endDate,
    dates,
    weekStarts,
    presentation: totalDays <= 14 ? "daily" : "weekly",
  };
}

export type WeeklyEmployeeBucket = {
  weekStart: string;
  capacityHours: number;
  confirmedHours: number;
  tentativeHours: number;
  ptoHours: number;
  remainingHours: number;
  utilizationPct: number;
  overallocated: boolean;
  shiftCount: number;
};

export type WeeklyForecastRow = {
  employee: SchedulableEmployee;
  weeks: WeeklyEmployeeBucket[];
  totalScheduledHours: number;
  totalCapacityHours: number;
  overallocatedWeeks: number;
};

export function computeWeeklyForecastBuckets(
  employees: SchedulableEmployee[],
  weekStarts: string[],
  shifts: ScheduleShiftRecord[],
  leaves: LeaveRequestRecord[],
  availability: AvailabilityBlockRecord[],
): {
  rows: WeeklyForecastRow[];
  weekTotals: Array<{
    weekStart: string;
    capacityHours: number;
    confirmedHours: number;
    tentativeHours: number;
    ptoHours: number;
    remainingHours: number;
    utilizationPct: number;
    overallocatedCount: number;
  }>;
  overallocatedEmployees: string[];
} {
  const weekTotals = weekStarts.map((ws) => ({
    weekStart: ws,
    capacityHours: 0,
    confirmedHours: 0,
    tentativeHours: 0,
    ptoHours: 0,
    remainingHours: 0,
    utilizationPct: 0,
    overallocatedCount: 0,
  }));

  const overallocatedSet = new Set<string>();

  const rows: WeeklyForecastRow[] = employees.map((emp) => {
    let totalScheduledHours = 0;
    let totalCapacityHours = 0;
    let overallocatedWeeks = 0;

    const weeks: WeeklyEmployeeBucket[] = weekStarts.map((ws, idx) => {
      const workDays = enumerateWeekdays(ws, 5);
      const allSeven = Array.from({ length: 7 }, (_, i) => shiftDateByDays(ws, i));
      const allSevenSet = new Set(allSeven);

      const summary = computeProjectedManpower([emp], workDays, shifts, leaves, availability);
      // Include weekend shifts if any exist in this 7-day bucket
      const empShifts = shifts.filter(
        (s) =>
          s.status !== "called_out" &&
          allSevenSet.has(s.shift_date) &&
          (s.user_id === emp.user_id || (emp.employee_id && s.employee_id === emp.employee_id)),
      );
      const effectivePool = Math.max(0, summary.totalCapacityHours - summary.approvedTimeOffHours - summary.unavailableHours);
      const allocated = summary.confirmedHours + summary.tentativeHours;
      const overallocated = allocated > effectivePool && effectivePool > 0;
      const util = effectivePool > 0 ? Math.round((allocated / effectivePool) * 1000) / 10 : allocated > 0 ? 100 : 0;

      totalScheduledHours += allocated;
      totalCapacityHours += effectivePool;
      if (overallocated) {
        overallocatedWeeks += 1;
        overallocatedSet.add(emp.display_name);
      }

      weekTotals[idx].capacityHours += effectivePool;
      weekTotals[idx].confirmedHours += summary.confirmedHours;
      weekTotals[idx].tentativeHours += summary.tentativeHours;
      weekTotals[idx].ptoHours += summary.approvedTimeOffHours;
      if (overallocated) weekTotals[idx].overallocatedCount += 1;

      return {
        weekStart: ws,
        capacityHours: effectivePool,
        confirmedHours: summary.confirmedHours,
        tentativeHours: summary.tentativeHours,
        ptoHours: summary.approvedTimeOffHours,
        remainingHours: Math.max(0, Math.round((effectivePool - allocated) * 10) / 10),
        utilizationPct: util,
        overallocated,
        shiftCount: empShifts.length,
      };
    });

    return {
      employee: emp,
      weeks,
      totalScheduledHours: Math.round(totalScheduledHours * 10) / 10,
      totalCapacityHours: Math.round(totalCapacityHours * 10) / 10,
      overallocatedWeeks,
    };
  });

  for (const wt of weekTotals) {
    const alloc = wt.confirmedHours + wt.tentativeHours;
    wt.capacityHours = Math.round(wt.capacityHours * 10) / 10;
    wt.confirmedHours = Math.round(wt.confirmedHours * 10) / 10;
    wt.tentativeHours = Math.round(wt.tentativeHours * 10) / 10;
    wt.ptoHours = Math.round(wt.ptoHours * 10) / 10;
    wt.remainingHours = Math.max(0, Math.round((wt.capacityHours - alloc) * 10) / 10);
    wt.utilizationPct = wt.capacityHours > 0 ? Math.round((alloc / wt.capacityHours) * 1000) / 10 : 0;
  }

  return {
    rows,
    weekTotals,
    overallocatedEmployees: Array.from(overallocatedSet),
  };
}

// ============================================================================
// BULK LOCATION CSV / PASTE PARSER WITH PREVIEW & DUPLICATE DETECTION
// ============================================================================

export type ParsedLocationDraft = {
  location_code: string;
  label: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  site_contact_name: string;
  site_contact_phone: string;
  billing_entity_name: string;
  error?: string;
  duplicate?: boolean;
};

export function parseBulkLocationsCsv(
  rawText: string,
  existingCodes: string[] = [],
): ParsedLocationDraft[] {
  const existingSet = new Set(existingCodes.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const seenInBatch = new Set<string>();

  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  // Skip optional header row
  const startIdx = /^code\b|^location[_\s-]?code\b|^site[_\s-]?code\b/i.test(lines[0]) ? 1 : 0;

  return lines.slice(startIdx).map((line) => {
    const cols = line.split(",").map((c) => c.trim());
    const location_code = cols[0] ?? "";
    const label = cols[1] ?? "";
    const address = cols[2] ?? "";
    const city = cols[3] ?? "";
    const state = cols[4] ?? "";
    const postal_code = cols[5] ?? "";
    const site_contact_name = cols[6] ?? "";
    const site_contact_phone = cols[7] ?? "";
    const billing_entity_name = cols[8] ?? "";

    const normCode = location_code.toLowerCase();
    const normKey = normCode || `${address.toLowerCase()}|${city.toLowerCase()}`;
    const duplicate = Boolean(
      (normCode && existingSet.has(normCode)) || (normKey && seenInBatch.has(normKey)),
    );
    if (normKey) seenInBatch.add(normKey);

    let error: string | undefined;
    if (label.length < 2) error = "Location name required";
    else if (address.length < 2) error = "Street address required";
    else if (duplicate) error = "Duplicate location";

    return {
      location_code,
      label,
      address,
      city,
      state,
      postal_code,
      site_contact_name,
      site_contact_phone,
      billing_entity_name,
      error,
      duplicate,
    };
  });
}
