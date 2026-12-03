import {
  OsDomainError,
  assertOsPermission,
  escapeCsvCell,
} from "./finance-engine.ts";
import type {
  EmployeeRecord,
  GtsOsWorkspace,
  LeaveRequest,
  LocationPolicyMode,
  OsRole,
  ShiftAssignment,
  TimeEntry,
} from "./types.ts";

export type ScheduleConflict = {
  id: string;
  employeeId: string;
  employeeName: string;
  severity: "overlap" | "expired_certification";
  date: string;
  summary: string;
  shiftIds: string[];
  projectIds: string[];
};

function parseMinutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((part) => Number(part));
  if (!Number.isFinite(h) || !Number.isFinite(m)) return 0;
  return h * 60 + m;
}

export function detectScheduleConflicts(
  workspace: GtsOsWorkspace,
  referenceDate = "2026-12-03",
): ScheduleConflict[] {
  const conflicts: ScheduleConflict[] = [];
  const activeShifts = workspace.shifts.filter((s) => s.status !== "cancelled");

  // 1. Overlapping shifts for the same employee on the same date
  const byEmpDate = new Map<string, ShiftAssignment[]>();
  for (const shift of activeShifts) {
    const key = `${shift.employeeId}:${shift.date}`;
    const list = byEmpDate.get(key) ?? [];
    list.push(shift);
    byEmpDate.set(key, list);
  }

  for (const [, list] of byEmpDate.entries()) {
    if (list.length < 2) continue;
    const sorted = [...list].sort(
      (a, b) => parseMinutesOfDay(a.startTime) - parseMinutesOfDay(b.startTime),
    );
    for (let i = 0; i < sorted.length - 1; i += 1) {
      const a = sorted[i];
      const b = sorted[i + 1];
      if (parseMinutesOfDay(a.endTime) > parseMinutesOfDay(b.startTime)) {
        const emp = workspace.employees.find((e) => e.id === a.employeeId);
        conflicts.push({
          id: `conf-overlap-${a.id}-${b.id}`,
          employeeId: a.employeeId,
          employeeName: emp?.name ?? a.employeeId,
          severity: "overlap",
          date: a.date,
          summary: `${emp?.name ?? a.employeeId} double-booked on ${a.date}: ${a.workOrderCode} (${a.startTime}-${a.endTime}) overlaps ${b.workOrderCode} (${b.startTime}-${b.endTime}).`,
          shiftIds: [a.id, b.id],
          projectIds: [a.projectId, b.projectId],
        });
      }
    }
  }

  // 2. Expired required certifications for scheduled technicians
  for (const shift of activeShifts) {
    const emp = workspace.employees.find((e) => e.id === shift.employeeId);
    if (!emp) continue;
    const expired = emp.certifications.filter(
      (c) => c.requiredForField && c.expiresOn < referenceDate,
    );
    if (expired.length > 0) {
      conflicts.push({
        id: `conf-cert-${shift.id}`,
        employeeId: emp.id,
        employeeName: emp.name,
        severity: "expired_certification",
        date: shift.date,
        summary: `${emp.name} scheduled on ${shift.workOrderCode} (${shift.date}) with expired required certification: ${expired.map((c) => `${c.name} (expired ${c.expiresOn})`).join(", ")}.`,
        shiftIds: [shift.id],
        projectIds: [shift.projectId],
      });
    }
  }

  return conflicts;
}

export function clockInEmployee(
  workspace: GtsOsWorkspace,
  input: {
    employeeId: string;
    projectId: string;
    note?: string;
    locationLabel?: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): { workspace: GtsOsWorkspace; entry: TimeEntry } {
  assertOsPermission(input.actorRole, "clock_in_out");
  const now = input.now ?? new Date().toISOString();
  const emp = workspace.employees.find((e) => e.id === input.employeeId && e.active);
  const project = workspace.projects.find((p) => p.id === input.projectId);
  if (!emp || !project) {
    throw new OsDomainError("VALIDATION_FAILED", "Active employee and project are required to clock in.");
  }

  const existingOpen = workspace.timeEntries.find(
    (t) =>
      t.employeeId === emp.id &&
      (t.status === "active" || t.status === "on_break"),
  );
  if (existingOpen) {
    throw new OsDomainError(
      "INVALID_STATE",
      `${emp.name} already has an open shift on ${existingOpen.workOrderCode}. Clock out first.`,
    );
  }

  const policy: LocationPolicyMode = workspace.settings.locationPolicy;
  let locationSummary = "Location logging disabled by org privacy policy";
  if (policy === "city_zone_only") {
    locationSummary = emp.locationConsentGranted
      ? `${project.siteLocation} (city zone recorded)`
      : "Location consent pending";
  } else if (policy === "site_radius_verified") {
    locationSummary = emp.locationConsentGranted
      ? (input.locationLabel?.trim() || `${project.siteName} · verified 150m site geofence`)
      : "Blocked: employee privacy consent not granted";
  }

  const entry: TimeEntry = {
    id: `te-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    employeeId: emp.id,
    projectId: project.id,
    workOrderCode: project.code,
    date: now.slice(0, 10),
    clockInIso: now,
    breakStartedIso: null,
    breakMinutes: 0,
    clockOutIso: null,
    status: "active",
    locationPolicy: policy,
    locationSummary,
    note: (input.note ?? "").trim(),
    supervisorNote: "",
    reviewedBy: null,
    reviewedAt: null,
    computedMinutes: 0,
    laborCostCents: 0,
  };

  return {
    entry,
    workspace: {
      ...workspace,
      updatedAt: now,
      timeEntries: [entry, ...workspace.timeEntries],
      auditEvents: [
        {
          id: `aud-${Date.now()}-ci`,
          timestamp: now,
          actorName: input.actorName,
          actorRole: input.actorRole,
          domain: "operations",
          action: "clock_in",
          entityType: "time_entry",
          entityId: entry.id,
          summary: `${emp.name} clocked in on ${project.code} (${locationSummary})`,
        },
        ...workspace.auditEvents,
      ],
    },
  };
}

export function toggleBreakTimeEntry(
  workspace: GtsOsWorkspace,
  input: {
    entryId: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "clock_in_out");
  const now = input.now ?? new Date().toISOString();
  const entry = workspace.timeEntries.find((t) => t.id === input.entryId);
  if (!entry) throw new OsDomainError("VALIDATION_FAILED", "Time entry not found.");
  if (entry.status !== "active" && entry.status !== "on_break") {
    throw new OsDomainError("INVALID_STATE", "Only an active shift can start or end a break.");
  }

  let updated: TimeEntry;
  if (entry.status === "active") {
    updated = { ...entry, status: "on_break", breakStartedIso: now };
  } else {
    const breakElapsedMin = Math.max(
      1,
      Math.round(
        (Date.parse(now) - Date.parse(entry.breakStartedIso ?? now)) / 60000,
      ),
    );
    updated = {
      ...entry,
      status: "active",
      breakStartedIso: null,
      breakMinutes: entry.breakMinutes + breakElapsedMin,
    };
  }

  return {
    ...workspace,
    updatedAt: now,
    timeEntries: workspace.timeEntries.map((t) => (t.id === entry.id ? updated : t)),
  };
}

export function clockOutTimeEntry(
  workspace: GtsOsWorkspace,
  input: {
    entryId: string;
    note?: string;
    overrideDurationMinutes?: number;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "clock_in_out");
  const now = input.now ?? new Date().toISOString();
  const entry = workspace.timeEntries.find((t) => t.id === input.entryId);
  if (!entry) throw new OsDomainError("VALIDATION_FAILED", "Time entry not found.");
  if (entry.status !== "active" && entry.status !== "on_break") {
    throw new OsDomainError("INVALID_STATE", "Shift is already clocked out.");
  }

  const emp = workspace.employees.find((e) => e.id === entry.employeeId);
  let totalBreak = entry.breakMinutes;
  if (entry.status === "on_break" && entry.breakStartedIso) {
    totalBreak += Math.max(
      1,
      Math.round((Date.parse(now) - Date.parse(entry.breakStartedIso)) / 60000),
    );
  }

  const elapsedRaw =
    typeof input.overrideDurationMinutes === "number" && input.overrideDurationMinutes > 0
      ? Math.round(input.overrideDurationMinutes)
      : Math.max(15, Math.round((Date.parse(now) - Date.parse(entry.clockInIso)) / 60000));

  const workedMinutes = Math.max(1, elapsedRaw - totalBreak);
  const laborCostCents = Math.round(
    (workedMinutes / 60) * (emp?.loadedHourlyCostCents ?? 4500),
  );

  const updated: TimeEntry = {
    ...entry,
    breakStartedIso: null,
    breakMinutes: totalBreak,
    clockOutIso: now,
    status: "submitted",
    note: input.note?.trim() || entry.note,
    computedMinutes: workedMinutes,
    laborCostCents,
  };

  return {
    ...workspace,
    updatedAt: now,
    timeEntries: workspace.timeEntries.map((t) => (t.id === entry.id ? updated : t)),
    auditEvents: [
      {
        id: `aud-${Date.now()}-co`,
        timestamp: now,
        actorName: input.actorName,
        actorRole: input.actorRole,
        domain: "operations",
        action: "clock_out_submitted",
        entityType: "time_entry",
        entityId: entry.id,
        summary: `Shift submitted on ${entry.workOrderCode}: ${workedMinutes} min worked (${totalBreak} min break)`,
      },
      ...workspace.auditEvents,
    ],
  };
}

export function reviewTimeEntry(
  workspace: GtsOsWorkspace,
  input: {
    entryId: string;
    decision: "approved" | "correction_requested";
    supervisorNote?: string;
    adjustedMinutes?: number;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "approve_timesheets");
  const now = input.now ?? new Date().toISOString();
  const entry = workspace.timeEntries.find((t) => t.id === input.entryId);
  if (!entry) throw new OsDomainError("VALIDATION_FAILED", "Time entry not found.");
  if (entry.status === "active" || entry.status === "on_break") {
    throw new OsDomainError("INVALID_STATE", "Employee must clock out before timesheet approval.");
  }
  if (input.decision === "correction_requested" && !(input.supervisorNote ?? "").trim()) {
    throw new OsDomainError("VALIDATION_FAILED", "Enter a supervisor note describing the requested timesheet correction.");
  }

  const emp = workspace.employees.find((e) => e.id === entry.employeeId);
  const minutes =
    typeof input.adjustedMinutes === "number" && input.adjustedMinutes > 0
      ? Math.round(input.adjustedMinutes)
      : entry.computedMinutes;
  const laborCostCents = Math.round(
    (minutes / 60) * (emp?.loadedHourlyCostCents ?? 4500),
  );

  const updated: TimeEntry = {
    ...entry,
    status: input.decision,
    supervisorNote: (input.supervisorNote ?? "").trim(),
    reviewedBy: input.actorName,
    reviewedAt: now,
    computedMinutes: minutes,
    laborCostCents,
  };

  return {
    ...workspace,
    updatedAt: now,
    timeEntries: workspace.timeEntries.map((t) => (t.id === entry.id ? updated : t)),
    auditEvents: [
      {
        id: `aud-${Date.now()}-tr`,
        timestamp: now,
        actorName: input.actorName,
        actorRole: input.actorRole,
        domain: "operations",
        action: `timesheet_${input.decision}`,
        entityType: "time_entry",
        entityId: entry.id,
        summary: `${emp?.name ?? entry.employeeId} (${entry.workOrderCode}): ${input.decision} · ${minutes} min`,
      },
      ...workspace.auditEvents,
    ],
  };
}

export function decideLeaveRequest(
  workspace: GtsOsWorkspace,
  input: {
    leaveId: string;
    decision: "approved" | "denied";
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "approve_timesheets");
  const now = input.now ?? new Date().toISOString();
  const req = workspace.leaveRequests.find((l) => l.id === input.leaveId);
  if (!req) throw new OsDomainError("VALIDATION_FAILED", "Leave request not found.");
  const updated: LeaveRequest = {
    ...req,
    status: input.decision,
    decidedBy: input.actorName,
  };
  return {
    ...workspace,
    updatedAt: now,
    leaveRequests: workspace.leaveRequests.map((l) => (l.id === req.id ? updated : l)),
    auditEvents: [
      {
        id: `aud-${Date.now()}-lv`,
        timestamp: now,
        actorName: input.actorName,
        actorRole: input.actorRole,
        domain: "operations",
        action: `leave_${input.decision}`,
        entityType: "leave_request",
        entityId: req.id,
        summary: `Leave ${req.startDate} to ${req.endDate} marked ${input.decision}`,
      },
      ...workspace.auditEvents,
    ],
  };
}

export function exportApprovedPayrollCsv(workspace: GtsOsWorkspace): string {
  const threshold = workspace.settings.overtimeDailyMinutesThreshold;
  const approved = workspace.timeEntries.filter((t) => t.status === "approved");
  const header = [
    "EmployeeID",
    "EmployeeName",
    "Date",
    "WorkOrderCode",
    "RegularHours",
    "OvertimeHours",
    "BreakMinutes",
    "LoadedHourlyRateUSD",
    "EstimatedLaborCostUSD",
    "ReviewedBy",
    "PayrollStatus",
  ];
  const empMap = new Map<string, EmployeeRecord>(
    workspace.employees.map((e) => [e.id, e]),
  );

  const lines = [
    header.map(escapeCsvCell).join(","),
    ...approved.map((entry) => {
      const emp = empMap.get(entry.employeeId);
      const regularMin = Math.min(entry.computedMinutes, threshold);
      const overtimeMin = Math.max(0, entry.computedMinutes - threshold);
      return [
        entry.employeeId,
        emp?.name ?? entry.employeeId,
        entry.date,
        entry.workOrderCode,
        (regularMin / 60).toFixed(2),
        (overtimeMin / 60).toFixed(2),
        entry.breakMinutes,
        ((emp?.loadedHourlyCostCents ?? 0) / 100).toFixed(2),
        (entry.laborCostCents / 100).toFixed(2),
        entry.reviewedBy ?? "",
        "EXPORT_ONLY_NO_LIVE_ACH",
      ]
        .map(escapeCsvCell)
        .join(",");
    }),
  ];
  return lines.join("\r\n");
}
