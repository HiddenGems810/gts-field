"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import TimesheetRevisionPanel from "./TimesheetRevisionPanel";
import { evaluateShiftPublishReadiness, isInternalAssignmentType, type ShiftAssignmentType } from "@/lib/operational-readiness";
import ShiftDetailsDrawer, { type InteractiveShiftRow } from "./ShiftDetailsDrawer";
import { isDuplicateModifierActive } from "@/lib/omega-scheduling";
import {
  buildHorizonRange,
  computeProjectedManpower,
  computeWeeklyForecastBuckets,
  enumerateWeekdays,
  getMondayOfWeek,
  shiftDateByDays,
  type AvailabilityBlockRecord,
  type LeaveRequestRecord,
  type PlanningHorizon,
  type SchedulableEmployee,
  type ScheduleShiftRecord,
} from "@/lib/omega-scheduling";
import { getDisplayInitials } from "@/lib/navigation";
import type { CustomerLocationRow } from "@/components/omega/CustomerProfilePanel";
import { parseMultilineTaskPaste, summarizeShiftTasks, type ShiftTaskRow } from "@/lib/shift-tasks";

export type TimeEntrySummaryRow = {
  id: string;
  employee_id: string;
  user_id?: string | null;
  project_id?: string | null;
  work_order_id?: string | null;
  service_request_id?: string | null;
  entry_type?: string | null;
  job_reference?: string | null;
  work_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  computed_minutes?: number | null;
  status: string;
  location_consent_recorded?: boolean | null;
};

type ProjectOption = { id: string; project_code: string; proposal_title: string };
type ServiceOption = { id: string; ticket_number: string; title: string };

const JOB_COLORS = ["green", "amber", "plum", "blue", "coral"] as const;

function colorForJob(label: string): (typeof JOB_COLORS)[number] {
  let hash = 0;
  for (let i = 0; i < label.length; i += 1) {
    hash = (hash * 31 + label.charCodeAt(i)) | 0;
  }
  return JOB_COLORS[Math.abs(hash) % JOB_COLORS.length];
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map((n) => Number.parseInt(n, 10) || 0);
  return h * 60 + m;
}

function shiftDurationHours(start: string, end: string): number {
  return Math.max(0, (parseMinutes(end) - parseMinutes(start)) / 60);
}

function formatHHMM(totalMinutes: number): string {
  const mins = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}:${String(m).padStart(2, "0")}`;
}

function formatTime12(hhmm: string): string {
  const [hRaw, mRaw] = hhmm.split(":");
  const h = Number.parseInt(hRaw || "0", 10);
  const suffix = h >= 12 ? "p" : "a";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${(mRaw || "00").slice(0, 2)}${suffix}`;
}

function enumerateFullWeek(mondayIso: string): string[] {
  return Array.from({ length: 7 }, (_, i) => shiftDateByDays(mondayIso, i));
}

export default function ScheduleManpowerPanel({
  organizationId,
  employees,
  projects,
  serviceCalls,
  locations = [],
  initialShifts,
  initialShiftTasks = [],
  initialLeaveRequests,
  initialAvailability,
  initialTimeEntries = [],
  onDataChanged,
}: {
  organizationId: string;
  employees: SchedulableEmployee[];
  projects: ProjectOption[];
  serviceCalls: ServiceOption[];
  locations?: CustomerLocationRow[];
  initialShifts: ScheduleShiftRecord[];
  initialShiftTasks?: ShiftTaskRow[];
  initialLeaveRequests: LeaveRequestRecord[];
  initialAvailability: AvailabilityBlockRecord[];
  initialTimeEntries?: TimeEntrySummaryRow[];
  onDataChanged?: () => Promise<void> | void;
}) {
  const todayIso = new Date().toISOString().slice(0, 10);
  const [activeTab, setActiveTab] = useState<"matrix" | "attendance" | "timesheets" | "pto">("matrix");
  const [horizon, setHorizon] = useState<PlanningHorizon>("1w");
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(todayIso));
  const [customEndDate, setCustomEndDate] = useState(() => shiftDateByDays(getMondayOfWeek(todayIso), 27));
  const [shifts, setShifts] = useState<ScheduleShiftRecord[]>(initialShifts);
  const [shiftTasks, setShiftTasks] = useState<ShiftTaskRow[]>(initialShiftTasks);
  const [createTasksRaw, setCreateTasksRaw] = useState("");
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestRecord[]>(initialLeaveRequests);
  const [timeEntries, setTimeEntries] = useState<TimeEntrySummaryRow[]>(initialTimeEntries);
  const [employeeFilter, setEmployeeFilter] = useState("");
  const [locationFilterId, setLocationFilterId] = useState("");

  // Slide-over Shift Drawer (matches client desktop scheduling flow + 10-week location support)
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [activeShift, setActiveShift] = useState<InteractiveShiftRow | null>(null);
  const [draggingShift, setDraggingShift] = useState<InteractiveShiftRow | null>(null);
  const [dragMode, setDragMode] = useState<"move" | "copy">("move");
  const [dropTarget, setDropTarget] = useState<{ userId: string; day: string } | null>(null);
  const [undoBanner, setUndoBanner] = useState<{ label: string; run: () => Promise<void> } | null>(null);

  async function handleShiftDrop(targetUserId: string, targetDay: string, copyMode: boolean) {
    if (!draggingShift) return;
    const src = draggingShift;
    setDraggingShift(null);
    setDropTarget(null);
    if (!copyMode && src.user_id === targetUserId && src.shift_date === targetDay) return;
    setBusy(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      if (copyMode) {
        const { error } = await supabase.rpc("gts_os_bulk_duplicate_shifts", {
          target_organization_id: organizationId,
          target_source_shift_id: src.id,
          target_dates: [targetDay],
          target_user_ids: [targetUserId],
          target_confirmation_status: "tentative",
        });
        if (error) throw new Error(error.message);
        setNotice(`Copied shift "${src.work_order_code || src.assignment_type}" to ${targetDay} (Alt/Option + Drag; tasks reset to incomplete).`);
      } else {
        const prevUserId = src.user_id;
        const prevDate = src.shift_date;
        const { error } = await supabase.rpc("gts_os_update_shift_assignment", {
          target_organization_id: organizationId,
          target_shift_id: src.id,
          target_user_id: targetUserId,
          target_shift_date: targetDay,
        });
        if (error) throw new Error(error.message);
        setNotice(`Moved shift "${src.work_order_code || src.assignment_type}" to ${targetDay}.`);
        setUndoBanner({
          label: `Moved shift to ${targetDay}`,
          run: async () => {
            const sb = createSupabaseBrowserClient();
            await sb.rpc("gts_os_update_shift_assignment", {
              target_organization_id: organizationId,
              target_shift_id: src.id,
              target_user_id: prevUserId,
              target_shift_date: prevDate,
            });
            await refreshSchedule();
            setUndoBanner(null);
          },
        });
      }
      await refreshSchedule();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not update shift.");
    } finally {
      setBusy(false);
    }
  }
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(() =>
    employees.length > 0 ? [employees[0].user_id] : [],
  );
  const [assignmentType, setAssignmentType] = useState<ShiftAssignmentType>("project");
  const [confirmationStatus, setConfirmationStatus] = useState<"confirmed" | "tentative">("confirmed");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [serviceId, setServiceId] = useState(serviceCalls[0]?.id ?? "");
  const [shiftLocationId, setShiftLocationId] = useState("");
  const [shiftAddress, setShiftAddress] = useState("");
  const [shiftPocName, setShiftPocName] = useState("");
  const [shiftPocPhone, setShiftPocPhone] = useState("");
  const [shiftPocEmail, setShiftPocEmail] = useState("");
  const [shiftScope, setShiftScope] = useState("");
  const [shiftAccess, setShiftAccess] = useState("");
  const [startDate, setStartDate] = useState(weekStart);
  const [endDate, setEndDate] = useState(weekStart);
  const [startTime, setStartTime] = useState("07:00");
  const [endTime, setEndTime] = useState("15:30");
  const [label, setLabel] = useState("");
  const [crewLabel, setCrewLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const parsedDrawerTasks = useMemo(() => parseMultilineTaskPaste(createTasksRaw), [createTasksRaw]);
  const selectedDrawerLoc = locations.find((l) => l.id === shiftLocationId) ?? null;

  const drawerReadiness = useMemo(
    () =>
      evaluateShiftPublishReadiness({
        assignmentType,
        confirmationStatus,
        projectId: assignmentType === "project" ? projectId || null : null,
        serviceRequestId: assignmentType === "service_call" ? serviceId || null : null,
        siteAddress:
          shiftAddress.trim() ||
          (selectedDrawerLoc
            ? [selectedDrawerLoc.address, selectedDrawerLoc.city, selectedDrawerLoc.state, selectedDrawerLoc.postal_code]
                .filter(Boolean)
                .join(", ")
            : ""),
        pocName: shiftPocName.trim() || selectedDrawerLoc?.site_contact_name || "",
        pocPhone: shiftPocPhone.trim() || selectedDrawerLoc?.site_contact_phone || "",
        pocEmail: shiftPocEmail.trim() || selectedDrawerLoc?.site_contact_email || "",
        scopeSummary: shiftScope.trim(),
        notes: notes.trim(),
        tasks: parsedDrawerTasks,
        startTime,
        endTime,
        assignedUserCount: selectedUserIds.length,
      }),
    [
      assignmentType,
      confirmationStatus,
      projectId,
      serviceId,
      shiftAddress,
      selectedDrawerLoc,
      shiftPocName,
      shiftPocPhone,
      shiftPocEmail,
      shiftScope,
      notes,
      parsedDrawerTasks,
      startTime,
      endTime,
      selectedUserIds.length,
    ],
  );

  const hasUnsavedAssignDraft = Boolean(label.trim() || crewLabel.trim() || notes.trim() || createTasksRaw.trim() || shiftAddress.trim() || shiftPocName.trim());

  const requestCloseAssignDrawer = useCallback(() => {
    if (hasUnsavedAssignDraft && typeof window !== "undefined") {
      if (!window.confirm("Discard unsaved shift assignment details?")) return;
    }
    setDrawerOpen(false);
  }, [hasUnsavedAssignDraft]);

  useEffect(() => {
    if (!drawerOpen || typeof document === "undefined") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        requestCloseAssignDrawer();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [drawerOpen, requestCloseAssignDrawer]);

  const horizonRange = useMemo(
    () => buildHorizonRange(weekStart, horizon, customEndDate),
    [weekStart, horizon, customEndDate],
  );
  const fullWeekDays = useMemo(() => enumerateFullWeek(weekStart), [weekStart]);
  const workWeekDays = useMemo(() => enumerateWeekdays(weekStart, 5), [weekStart]);

  const visibleShifts = useMemo(() => {
    if (!locationFilterId) return shifts;
    return shifts.filter((s) => s.location_id === locationFilterId);
  }, [shifts, locationFilterId]);

  const manpower = useMemo(
    () =>
      computeProjectedManpower(
        employees,
        horizonRange.presentation === "daily" ? horizonRange.dates.filter((d) => {
          const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
          return dow !== 0 && dow !== 6;
        }) : workWeekDays,
        visibleShifts,
        leaveRequests,
        initialAvailability,
      ),
    [employees, horizonRange, workWeekDays, visibleShifts, leaveRequests, initialAvailability],
  );

  const weeklyForecast = useMemo(
    () =>
      computeWeeklyForecastBuckets(
        employees,
        horizonRange.weekStarts,
        visibleShifts,
        leaveRequests,
        initialAvailability,
      ),
    [employees, horizonRange.weekStarts, visibleShifts, leaveRequests, initialAvailability],
  );

  const filteredEmployees = useMemo(() => {
    const q = employeeFilter.trim().toLowerCase();
    if (!q) return employees;
    return employees.filter((e) => e.display_name.toLowerCase().includes(q));
  }, [employees, employeeFilter]);

  const pendingLeaves = leaveRequests.filter((l) => l.status === "pending");

  // Active open clock-ins right now
  const activeClockInByUser = useMemo(() => {
    const map = new Map<string, TimeEntrySummaryRow>();
    for (const te of timeEntries) {
      if (!te.clock_out_at && te.user_id) {
        map.set(te.user_id, te);
      }
    }
    return map;
  }, [timeEntries]);

  // Today's Live Attendance metrics (Video 1: Scheduled, Clocked in, Running late, Needs clock out)
  const attendanceToday = useMemo(() => {
    const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();
    const todayShifts = shifts.filter((s) => s.shift_date === todayIso && s.status !== "called_out");
    const rows = employees.map((emp) => {
      const empShifts = todayShifts.filter((s) => s.user_id === emp.user_id);
      const openEntry = activeClockInByUser.get(emp.user_id) ?? null;
      const completedToday = timeEntries.filter(
        (t) => t.user_id === emp.user_id && t.work_date === todayIso && t.clock_out_at,
      );
      const loggedMins = completedToday.reduce((sum, t) => sum + (t.computed_minutes ?? 0), 0);
      const firstShift = empShifts[0] ?? null;

      let state: "clocked_in" | "running_late" | "needs_clock_out" | "completed" | "scheduled" | "off" = "off";
      if (openEntry) {
        if (firstShift && nowMinutes > parseMinutes(firstShift.end_time) + 15) {
          state = "needs_clock_out";
        } else {
          state = "clocked_in";
        }
      } else if (loggedMins > 0) {
        state = "completed";
      } else if (firstShift) {
        state = nowMinutes > parseMinutes(firstShift.start_time) + 10 ? "running_late" : "scheduled";
      }
      return { emp, firstShift, openEntry, loggedMins, state };
    });

    return {
      rows,
      scheduledCount: rows.filter((r) => r.firstShift !== null).length,
      clockedInCount: rows.filter((r) => r.state === "clocked_in").length,
      runningLateCount: rows.filter((r) => r.state === "running_late").length,
      needsClockOutCount: rows.filter((r) => r.state === "needs_clock_out").length,
    };
  }, [employees, shifts, timeEntries, activeClockInByUser, todayIso]);

  // Weekly Timesheets summary (Regular, OT >40h, Total)
  const weeklyTimesheets = useMemo(() => {
    const weekSet = new Set(fullWeekDays);
    const rows = filteredEmployees.map((emp) => {
      const entries = timeEntries.filter((t) => t.user_id === emp.user_id && weekSet.has(t.work_date));
      const totalMins = entries.reduce((sum, t) => {
        if (typeof t.computed_minutes === "number" && t.computed_minutes > 0) return sum + t.computed_minutes;
        if (!t.clock_out_at) {
          return sum + Math.max(1, Math.floor((Date.now() - new Date(t.clock_in_at).getTime()) / 60000));
        }
        return sum;
      }, 0);
      const regularMins = Math.min(2400, totalMins);
      const otMins = Math.max(0, totalMins - 2400);
      return { emp, totalMins, regularMins, otMins, entryCount: entries.length };
    });
    const totalRegularMins = rows.reduce((sum, r) => sum + r.regularMins, 0);
    const totalOtMins = rows.reduce((sum, r) => sum + r.otMins, 0);

    return { rows, totalRegularMins, totalOtMins, totalMins: totalRegularMins + totalOtMins };
  }, [filteredEmployees, timeEntries, fullWeekDays]);

  async function refreshSchedule() {
    const supabase = createSupabaseBrowserClient();
    const [sQ, lQ, eQ, tQ, taskQ] = await Promise.all([
      supabase
        .from("gts_os_shifts")
        .select("id,employee_id,project_id,service_request_id,location_id,work_order_code,shift_date,start_time,end_time,status,assignment_type,confirmation_status,crew_label,notes,assignment_group_id")
        .eq("organization_id", organizationId)
        .order("shift_date", { ascending: true }),
      supabase
        .from("gts_os_leave_requests")
        .select("id,employee_id,start_date,end_date,reason,status")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false }),
      supabase.from("gts_os_employees").select("id,user_id").eq("organization_id", organizationId),
      supabase
        .from("gts_os_time_entries")
        .select("id,employee_id,user_id,project_id,work_order_id,service_request_id,entry_type,job_reference,work_date,clock_in_at,clock_out_at,computed_minutes,status,location_consent_recorded")
        .eq("organization_id", organizationId)
        .order("clock_in_at", { ascending: false })
        .limit(250),
      supabase
        .from("gts_os_shift_tasks")
        .select("id,assignment_group_id,assigned_employee_id,description,sort_order,is_completed,completed_at,completed_by_user_id,completed_by_employee_id,completed_by_name,revision,is_archived,created_at,updated_at")
        .eq("organization_id", organizationId)
        .eq("is_archived", false)
        .order("sort_order", { ascending: true }),
    ]);
    const userByEmp = new Map<string, string>();
    for (const row of (eQ.data ?? []) as Array<{ id: string; user_id: string | null }>) {
      if (row.user_id) userByEmp.set(row.id, row.user_id);
    }
    if (sQ.data) {
      setShifts(
        (sQ.data as ScheduleShiftRecord[]).map((s) => ({ ...s, user_id: userByEmp.get(s.employee_id) ?? null })),
      );
    }
    if (lQ.data) {
      setLeaveRequests(
        (lQ.data as LeaveRequestRecord[]).map((l) => ({ ...l, user_id: userByEmp.get(l.employee_id) ?? null })),
      );
    }
    if (tQ.data) {
      setTimeEntries(
        (tQ.data as TimeEntrySummaryRow[]).map((t) => ({ ...t, user_id: t.user_id ?? userByEmp.get(t.employee_id) ?? null })),
      );
    }
    if (!taskQ.error && Array.isArray(taskQ.data)) {
      setShiftTasks(taskQ.data as ShiftTaskRow[]);
    }
    if (onDataChanged) await onDataChanged();
  }

  function openDrawerForCell(userId?: string, dateIso?: string) {
    if (userId) setSelectedUserIds([userId]);
    if (dateIso) {
      setStartDate(dateIso);
      setEndDate(dateIso);
    } else {
      setStartDate(weekStart);
      setEndDate(weekStart);
    }
    setError("");
    setDrawerOpen(true);
  }

  function toggleTech(userId: string) {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  }

  async function handleCreateAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedUserIds.length === 0) {
      setError("Select at least one team member to schedule.");
      return;
    }
    if (!drawerReadiness.ready) {
      setError(`Complete the required job information before publishing (${drawerReadiness.missing.join(", ")}).`);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const parsedTasks = parseMultilineTaskPaste(createTasksRaw);
      const { data, error: rpcErr } = await supabase.rpc("gts_os_schedule_assignment_v2", {
        target_organization_id: organizationId,
        target_user_ids: selectedUserIds,
        target_start_date: startDate,
        target_end_date: endDate,
        target_start_time: startTime,
        target_end_time: endTime,
        target_assignment_type: assignmentType,
        target_confirmation_status: confirmationStatus,
        target_project_id: assignmentType === "project" && projectId ? projectId : null,
        target_service_request_id: assignmentType === "service_call" && serviceId ? serviceId : null,
        target_location_id: shiftLocationId || null,
        target_label: label.trim(),
        target_crew_label: crewLabel.trim(),
        target_notes: notes.trim(),
        target_tasks: parsedTasks.length > 0 ? parsedTasks : null,
        target_site_address: shiftAddress.trim(),
        target_poc_name: shiftPocName.trim(),
        target_poc_phone: shiftPocPhone.trim(),
        target_poc_email: shiftPocEmail.trim(),
        target_scope_summary: shiftScope.trim(),
        target_access_instructions: shiftAccess.trim(),
      });
      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }
      const res = (data ?? {}) as { created_count?: number; conflicts?: Array<{ date: string; reason: string }> };
      const conflictCount = Array.isArray(res.conflicts) ? res.conflicts.length : 0;
      setNotice(
        `${confirmationStatus === "confirmed" ? "Published" : "Saved tentative draft for"} ${res.created_count ?? 0} shift(s)${
          confirmationStatus === "confirmed" ? " and notified assigned crew." : " (unpublished — no technician notification sent)."
        }${
          parsedTasks.length > 0 ? ` Attached ${parsedTasks.length} shared shift task(s).` : ""
        }${
          conflictCount > 0 ? ` ${conflictCount} day(s) skipped due to approved time off.` : ""
        }`,
      );
      setDrawerOpen(false);
      setLabel("");
      setCrewLabel("");
      setNotes("");
      setShiftAddress("");
      setShiftPocName("");
      setShiftPocPhone("");
      setShiftPocEmail("");
      setShiftScope("");
      setShiftAccess("");
      setCreateTasksRaw("");
      await refreshSchedule();
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewLeave(reqId: string, decision: "approved" | "denied") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_review_time_off", {
        target_organization_id: organizationId,
        target_request_id: reqId,
        target_decision: decision,
      });
      if (rpcErr) {
        setError(rpcErr.message);
        return;
      }
      const res = (data ?? {}) as { conflicting_shifts?: number };
      setNotice(
        `Time-off request ${decision}.${
          res.conflicting_shifts ? ` Heads up: ${res.conflicting_shifts} existing shift(s) overlap these dates.` : ""
        }`,
      );
      await refreshSchedule();
    } finally {
      setBusy(false);
    }
  }

  const drawerHours = shiftDurationHours(startTime, endTime);

  return (
    <div className="hub-stack">
      <header className="hub-section-head">
        <div>
          <span className="team-kicker">MASTER SCHEDULE, LIVE ATTENDANCE & TIMESHEETS</span>
          <h1>Company Schedule & Time Clock</h1>
          <p>Assign crews across jobs, see who is clocked in live today, review weekly timesheets, and approve time off — all connected directly to your projects.</p>
        </div>
        <button type="button" className="inline-primary" onClick={() => openDrawerForCell()}>
          + Assign Crew
        </button>
      </header>

      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {notice && <div className="team-success-note" role="status">{notice}</div>}

      {/* Clean Sub-Navigation Matching Client Daily Flow */}
      <div className="omega-subtabs" role="tablist" aria-label="Schedule and Time Clock views">
        <button type="button" role="tab" aria-selected={activeTab === "matrix"} className={`hub-nav-btn${activeTab === "matrix" ? " is-active" : ""}`} onClick={() => setActiveTab("matrix")}>
          Master Schedule
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "attendance"} className={`hub-nav-btn${activeTab === "attendance" ? " is-active" : ""}`} onClick={() => setActiveTab("attendance")}>
          Today&apos;s Attendance <em>{attendanceToday.clockedInCount}</em>
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "timesheets"} className={`hub-nav-btn${activeTab === "timesheets" ? " is-active" : ""}`} onClick={() => setActiveTab("timesheets")}>
          Timesheets
        </button>
        <button type="button" role="tab" aria-selected={activeTab === "pto"} className={`hub-nav-btn${activeTab === "pto" ? " is-active" : ""}`} onClick={() => setActiveTab("pto")}>
          Time Off {pendingLeaves.length > 0 && <em>{pendingLeaves.length}</em>}
        </button>
      </div>

      {/* === TAB 1: PEOPLE x DAYS MASTER SCHEDULE MATRIX === */}
      {activeTab === "matrix" && (
        <div className="hub-stack">
          <div className="sched-toolbar">
            <div className="sched-week-nav">
              <button
                type="button"
                className="secondary-inline-btn"
                onClick={() => setWeekStart(shiftDateByDays(weekStart, -horizonRange.dates.length))}
              >
                ← Prev
              </button>
              <strong className="sched-week-label">
                {new Date(`${horizonRange.startDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })} –{" "}
                {new Date(`${horizonRange.endDate}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}
              </strong>
              <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(getMondayOfWeek(todayIso))}>Today</button>
              <button
                type="button"
                className="secondary-inline-btn"
                onClick={() => setWeekStart(shiftDateByDays(weekStart, horizonRange.dates.length))}
              >
                Next →
              </button>
            </div>

            <div className="sched-week-nav" role="group" aria-label="Planning horizon">
              {(
                [
                  ["day", "Day"],
                  ["1w", "1W"],
                  ["2w", "2W"],
                  ["4w", "4W"],
                  ["10w", "10W"],
                  ["month", "Month"],
                  ["custom", "Custom"],
                ] as Array<[PlanningHorizon, string]>
              ).map(([hId, hLabel]) => (
                <button
                  key={hId}
                  type="button"
                  className={horizon === hId ? "inline-primary" : "secondary-inline-btn"}
                  onClick={() => setHorizon(hId)}
                >
                  {hLabel}
                </button>
              ))}
              {horizon === "custom" && (
                <input
                  type="date"
                  className="sched-search-input"
                  style={{ minWidth: 145 }}
                  value={customEndDate}
                  min={weekStart}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  aria-label="Custom range end date"
                />
              )}
            </div>
          </div>

          <div className="sched-toolbar">
            <input
              type="search"
              className="sched-search-input"
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              placeholder="Filter team member…"
              aria-label="Search team member"
            />
            {locations.length > 0 && (
              <select
                className="sched-search-input"
                value={locationFilterId}
                onChange={(e) => setLocationFilterId(e.target.value)}
                aria-label="Filter by physical location"
              >
                <option value="">All Physical Locations ({locations.length})</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.location_code ? `${l.location_code} — ` : ""}{l.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          {weeklyForecast.overallocatedEmployees.length > 0 && (
            <div className="team-error" role="alert">
              <span>Overallocated crew in this horizon: {weeklyForecast.overallocatedEmployees.join(", ")}</span>
            </div>
          )}

          {/* Projected Manpower KPI Strip */}
          <section className="omega-kpi-strip" aria-label="Weekly manpower forecast">
            <div><span>CAPACITY ({horizon.toUpperCase()})</span><strong>{horizonRange.presentation === "weekly" ? `${weeklyForecast.weekTotals.reduce((s, w) => s + w.capacityHours, 0)}h` : `${manpower.totalCapacityHours}h`}</strong></div>
            <div><span>CONFIRMED</span><strong>{horizonRange.presentation === "weekly" ? `${weeklyForecast.weekTotals.reduce((s, w) => s + w.confirmedHours, 0)}h` : `${manpower.confirmedHours}h`}</strong></div>
            <div><span>TENTATIVE</span><strong>{horizonRange.presentation === "weekly" ? `${weeklyForecast.weekTotals.reduce((s, w) => s + w.tentativeHours, 0)}h` : `${manpower.tentativeHours}h`}</strong></div>
            <div><span>APPROVED PTO</span><strong>{horizonRange.presentation === "weekly" ? `${weeklyForecast.weekTotals.reduce((s, w) => s + w.ptoHours, 0)}h` : `${manpower.approvedTimeOffHours}h`}</strong></div>
            <div><span>UNALLOCATED</span><strong>{horizonRange.presentation === "weekly" ? `${weeklyForecast.weekTotals.reduce((s, w) => s + w.remainingHours, 0)}h` : `${manpower.unallocatedHours}h`}</strong></div>
            <div><span>UTILIZATION</span><strong>{manpower.projectedUtilizationPct}%</strong></div>
          </section>

          {manpower.conflicts.length > 0 && (
            <div className="team-error" role="alert">
              <span>{manpower.conflicts.length} scheduling conflict(s): {manpower.conflicts[0].employeeName} on {manpower.conflicts[0].date} ({manpower.conflicts[0].reason})</span>
            </div>
          )}

          {/* ADAPTIVE PRESENTATION: Detailed Daily Grid (<= 2W) OR Compressed Weekly Capacity Grid (4W / 10W / Month) */}
          {horizonRange.presentation === "weekly" ? (
            <div className="sched-matrix-wrap">
              <table className="sched-matrix is-weekly">
                <thead>
                  <tr>
                    <th className="sched-col-person">TEAM ({filteredEmployees.length})</th>
                    {weeklyForecast.weekTotals.map((wt, idx) => (
                      <th key={wt.weekStart}>
                        <div className="sched-day-head">
                          <strong>W{idx + 1} · {new Date(`${wt.weekStart}T12:00:00`).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</strong>
                          <small>{wt.confirmedHours + wt.tentativeHours}h / {wt.capacityHours}h · {wt.utilizationPct}%</small>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {weeklyForecast.rows
                    .filter((r) => filteredEmployees.some((fe) => fe.user_id === r.employee.user_id))
                    .map((row) => (
                      <tr key={row.employee.user_id}>
                        <th className="sched-col-person" scope="row">
                          <div className="sched-person-cell">
                            <span className="sched-avatar" aria-hidden="true">{getDisplayInitials(row.employee.display_name)}</span>
                            <div className="sched-person-meta">
                              <strong>{row.employee.display_name}</strong>
                              <small>{row.totalScheduledHours}h / {row.totalCapacityHours}h</small>
                            </div>
                          </div>
                        </th>
                        {row.weeks.map((wk) => {
                          const alloc = wk.confirmedHours + wk.tentativeHours;
                          const tone = wk.overallocated ? "coral" : alloc >= wk.capacityHours * 0.85 ? "amber" : alloc > 0 ? "green" : "pto";
                          return (
                            <td key={wk.weekStart}>
                              <div className="sched-cell-stack">
                                <button
                                  type="button"
                                  className={`sched-pill is-${tone}`}
                                  style={{ border: 0, textAlign: "left", cursor: "pointer" }}
                                  onClick={() => {
                                    setWeekStart(wk.weekStart);
                                    setHorizon("1w");
                                  }}
                                >
                                  <strong>{alloc}h / {wk.capacityHours}h ({wk.utilizationPct}%)</strong>
                                  <span>
                                    {wk.overallocated
                                      ? "OVERALLOCATED"
                                      : wk.ptoHours > 0
                                        ? `${wk.ptoHours}h PTO · ${wk.remainingHours}h free`
                                        : `${wk.remainingHours}h free · ${wk.shiftCount} shift${wk.shiftCount === 1 ? "" : "s"}`}
                                  </span>
                                </button>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="sched-matrix-wrap">
              <table className="sched-matrix">
                <thead>
                  <tr>
                    <th className="sched-col-person">TEAM ({filteredEmployees.length})</th>
                    {horizonRange.dates.map((day) => {
                      const dayShifts = visibleShifts.filter((s) => s.shift_date === day && s.status !== "called_out");
                      const dayHrs = dayShifts.reduce((sum, s) => sum + shiftDurationHours(s.start_time, s.end_time), 0);
                      const isToday = day === todayIso;
                      return (
                        <th key={day} className={isToday ? "is-today" : undefined}>
                          <div className="sched-day-head">
                            <strong>{new Date(`${day}T12:00:00`).toLocaleDateString("en-US", { weekday: "short", month: "numeric", day: "numeric" })}</strong>
                            <small>{Math.round(dayHrs)}h · {dayShifts.length} shift{dayShifts.length === 1 ? "" : "s"}</small>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {filteredEmployees.map((emp) => {
                    const empHorizonShifts = visibleShifts.filter(
                      (s) => s.user_id === emp.user_id && horizonRange.dates.includes(s.shift_date) && s.status !== "called_out",
                    );
                    const empMins = empHorizonShifts.reduce(
                      (sum, s) => sum + Math.round(shiftDurationHours(s.start_time, s.end_time) * 60),
                      0,
                    );
                    const activeClock = activeClockInByUser.get(emp.user_id);

                    return (
                      <tr key={emp.user_id}>
                        <th className="sched-col-person" scope="row">
                          <div className="sched-person-cell">
                            <span className="sched-avatar" aria-hidden="true">{getDisplayInitials(emp.display_name)}</span>
                            <div className="sched-person-meta">
                              <strong>{emp.display_name}</strong>
                              <small>
                                {formatHHMM(empMins)} · {empHorizonShifts.length} shift{empHorizonShifts.length === 1 ? "" : "s"}
                                {activeClock ? " · Clocked in" : ""}
                              </small>
                            </div>
                          </div>
                        </th>
                        {horizonRange.dates.map((day) => {
                          const cellShifts = empHorizonShifts.filter((s) => s.shift_date === day);
                          const onPto = leaveRequests.some(
                            (l) => l.user_id === emp.user_id && l.status === "approved" && day >= l.start_date && day <= l.end_date,
                          );
                          const isDropHover = dropTarget?.userId === emp.user_id && dropTarget?.day === day;
                          return (
                            <td
                              key={day}
                              className={day === todayIso ? "is-today" : undefined}
                              style={
                                isDropHover
                                  ? {
                                      outline: `2px dashed ${dragMode === "copy" ? "#16a34a" : "#2563eb"}`,
                                      background: dragMode === "copy" ? "rgba(22,163,74,0.08)" : "rgba(37,99,235,0.08)",
                                    }
                                  : undefined
                              }
                              onDragOver={(e) => {
                                if (!draggingShift) return;
                                e.preventDefault();
                                const nextMode = isDuplicateModifierActive(e) ? "copy" : "move";
                                e.dataTransfer.dropEffect = nextMode;
                                if (dragMode !== nextMode) setDragMode(nextMode);
                                if (!isDropHover) setDropTarget({ userId: emp.user_id, day });
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                const copyMode = isDuplicateModifierActive(e) || dragMode === "copy";
                                void handleShiftDrop(emp.user_id, day, copyMode);
                              }}
                            >
                              <div className="sched-cell-stack">
                                {onPto && (
                                  <div className="sched-pill is-pto">
                                    <strong>All Day</strong>
                                    <span>Approved Time Off</span>
                                  </div>
                                )}
                                {cellShifts.map((s) => {
                                  const tone = colorForJob(s.work_order_code || s.assignment_type || "shift");
                                  const clockedNow = day === todayIso && Boolean(activeClock);
                                  const sGroupId = (s as InteractiveShiftRow).assignment_group_id || s.id;
                                  const sTasks = shiftTasks.filter((t) => t.assignment_group_id === sGroupId && !t.is_archived);
                                  const sProgress = summarizeShiftTasks(sTasks);
                                  return (
                                    <div
                                      key={s.id}
                                      role="button"
                                      tabIndex={0}
                                      draggable
                                      aria-label={`Edit or duplicate shift ${s.work_order_code || s.assignment_type} for ${emp.display_name} on ${day}${sProgress.total > 0 ? ` (${sProgress.label})` : ""}`}
                                      title="Click to review/edit/duplicate · Drag to move · Hold Alt (Windows) or Option (Mac) + Drag to duplicate"
                                      className={`sched-pill is-${tone}${s.confirmation_status === "tentative" ? " is-tentative" : ""}`}
                                      style={{ cursor: "grab", userSelect: "none", overflowWrap: "break-word" }}
                                      onClick={() => setActiveShift(s as InteractiveShiftRow)}
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter" || e.key === " ") {
                                          e.preventDefault();
                                          setActiveShift(s as InteractiveShiftRow);
                                        } else if (e.key === "Escape") {
                                          setDraggingShift(null);
                                          setDropTarget(null);
                                        }
                                      }}
                                      onDragStart={(e) => {
                                        const mode = isDuplicateModifierActive(e) ? "copy" : "move";
                                        setDraggingShift(s as InteractiveShiftRow);
                                        setDragMode(mode);
                                        e.dataTransfer.effectAllowed = "copyMove";
                                        e.dataTransfer.setData("text/plain", s.id);
                                      }}
                                      onDragEnd={() => {
                                        setDraggingShift(null);
                                        setDropTarget(null);
                                      }}
                                    >
                                      <strong>{formatTime12(s.start_time)}–{formatTime12(s.end_time)}</strong>
                                      <span>{s.work_order_code || s.assignment_type}</span>
                                      {sProgress.total > 0 && (
                                        <small
                                          aria-label={sProgress.label}
                                          style={{
                                            display: "inline-flex",
                                            alignItems: "center",
                                            gap: 4,
                                            fontSize: 10.5,
                                            fontFamily: "var(--mono)",
                                            opacity: 0.92,
                                            marginTop: 2,
                                          }}
                                        >
                                          ☑ {sProgress.compact} tasks
                                        </small>
                                      )}
                                      {clockedNow && <em className="sched-live-dot">● Clocked in</em>}
                                    </div>
                                  );
                                })}
                                <button
                                  type="button"
                                  className="sched-cell-add"
                                  aria-label={`Assign ${emp.display_name} on ${day}`}
                                  onClick={() => openDrawerForCell(emp.user_id, day)}
                                >
                                  +
                                </button>
                              </div>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {filteredEmployees.length === 0 && (
                    <tr>
                      <td colSpan={horizonRange.dates.length + 1}>
                        <div className="team-empty"><strong>No matching team members.</strong></div>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* === TAB 2: TODAY'S LIVE ATTENDANCE (TIME CLOCK VIEW) === */}
      {activeTab === "attendance" && (
        <div className="hub-stack">
          <section className="omega-kpi-strip" aria-label="Today attendance summary">
            <div><span>SCHEDULED TODAY</span><strong>{attendanceToday.scheduledCount}</strong></div>
            <div><span>CLOCKED IN</span><strong>{attendanceToday.clockedInCount}</strong></div>
            <div><span>RUNNING LATE</span><strong>{attendanceToday.runningLateCount}</strong></div>
            <div><span>NEED TO CLOCK OUT</span><strong>{attendanceToday.needsClockOutCount}</strong></div>
          </section>

          <section className="pipeline-section">
            <div className="step-panel-heading">
              <span className="team-kicker">LIVE CREW STATUS · {todayIso}</span>
              <button type="button" className="secondary-inline-btn" onClick={() => void refreshSchedule()}>Refresh</button>
            </div>
            <div className="manager-order-list">
              {attendanceToday.rows.map(({ emp, firstShift, openEntry, loggedMins, state }) => (
                <div className="pipeline-row" key={emp.user_id}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="sched-avatar" aria-hidden="true">{getDisplayInitials(emp.display_name)}</span>
                    <div>
                      <strong>{emp.display_name}</strong>
                      <small>
                        {openEntry
                          ? `Clocked in ${new Date(openEntry.clock_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · ${openEntry.job_reference || "Active Job"}${openEntry.location_consent_recorded ? " · Location verified" : ""}`
                          : firstShift
                            ? `Scheduled ${formatTime12(firstShift.start_time)}–${formatTime12(firstShift.end_time)} · ${firstShift.work_order_code}`
                            : loggedMins > 0
                              ? `Shift complete · Total ${formatHHMM(loggedMins)}`
                              : "No shift scheduled today"}
                      </small>
                    </div>
                  </div>
                  <span className={`sched-status-tag is-${state}`}>
                    {state === "clocked_in"
                      ? "CLOCKED IN"
                      : state === "running_late"
                        ? "RUNNING LATE"
                        : state === "needs_clock_out"
                          ? "NEED CLOCK OUT"
                          : state === "completed"
                            ? `TOTAL ${formatHHMM(loggedMins)}`
                            : state === "scheduled"
                              ? "SCHEDULED"
                              : "OFF"}
                  </span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* === TAB 3: WEEKLY TIMESHEETS === */}
      {activeTab === "timesheets" && (
        <div className="hub-stack">
          <div className="sched-toolbar">
            <div className="sched-week-nav">
              <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(shiftDateByDays(weekStart, -7))}>← Prev Week</button>
              <strong className="sched-week-label">
                Pay Period: {weekStart} to {fullWeekDays[6]}
              </strong>
              <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(shiftDateByDays(weekStart, 7))}>Next Week →</button>
            </div>
            <input
              type="search"
              className="sched-search-input"
              value={employeeFilter}
              onChange={(e) => setEmployeeFilter(e.target.value)}
              placeholder="Search employee…"
              aria-label="Search employee timesheet"
            />
          </div>

          <section className="omega-kpi-strip" aria-label="Weekly timesheet totals">
            <div><span>REGULAR</span><strong>{formatHHMM(weeklyTimesheets.totalRegularMins)}</strong></div>
            <div><span>OVERTIME (&gt;40H)</span><strong>{formatHHMM(weeklyTimesheets.totalOtMins)}</strong></div>
            <div><span>TOTAL HOURS</span><strong>{formatHHMM(weeklyTimesheets.totalMins)}</strong></div>
            <div><span>TEAM MEMBERS</span><strong>{weeklyTimesheets.rows.length}</strong></div>
          </section>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {weeklyTimesheets.rows.map(({ emp, totalMins, regularMins, otMins, entryCount }) => (
                <div className="pipeline-row" key={emp.user_id}>
                  <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                    <span className="sched-avatar" aria-hidden="true">{getDisplayInitials(emp.display_name)}</span>
                    <div>
                      <strong>{emp.display_name}</strong>
                      <small>
                        Regular {formatHHMM(regularMins)} · OT {formatHHMM(otMins)} · {entryCount} clock entr{entryCount === 1 ? "y" : "ies"}
                      </small>
                    </div>
                  </div>
                  <span className="step-count">{totalMins > 0 ? formatHHMM(totalMins) : "--"}</span>
                </div>
              ))}
            </div>
          </section>
          <TimesheetRevisionPanel organizationId={organizationId} mode="admin" />
        </div>
      )}

      {/* === TAB 4: TIME-OFF APPROVALS === */}
      {activeTab === "pto" && (
        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">TIME-OFF REQUESTS</span>
            <span className="step-count">{pendingLeaves.length} PENDING</span>
          </div>
          <div className="manager-order-list">
            {leaveRequests.map((req) => {
              const empName = employees.find((e) => e.user_id === req.user_id)?.display_name ?? "Team Member";
              return (
                <div className="pipeline-row" key={req.id}>
                  <div>
                    <strong>{empName} · {req.start_date} to {req.end_date}</strong>
                    <small>{req.reason || "Time off requested"} · Status: {req.status.toUpperCase()}</small>
                  </div>
                  {req.status === "pending" ? (
                    <div className="pipeline-row-actions">
                      <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleReviewLeave(req.id, "approved")}>Approve</button>
                      <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void handleReviewLeave(req.id, "denied")}>Deny</button>
                    </div>
                  ) : (
                    <span className="step-count">{req.status.toUpperCase()}</span>
                  )}
                </div>
              );
            })}
            {leaveRequests.length === 0 && (
              <div className="team-empty"><strong>No time-off requests yet.</strong></div>
            )}
          </div>
        </section>
      )}

      {/* === SLIDE-OVER SHIFT EDITOR DRAWER (Portaled via shared shift-drawer-backdrop architecture) === */}
      {drawerOpen && typeof document !== "undefined" && createPortal(
        <div
          className="shift-drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) requestCloseAssignDrawer();
          }}
        >
          <aside className="shift-drawer-panel" role="dialog" aria-modal="true" aria-label="Schedule Shift and Notify Crew">
            <div className="shift-drawer-head">
              <div>
                <span className="team-kicker">MASTER SCHEDULE · ASSIGN CREW</span>
                <h2 style={{ margin: "4px 0 0", fontSize: "1.15rem" }}>Schedule Shift &amp; Notify Crew</h2>
                <p style={{ margin: "2px 0 0" }}>{drawerHours.toFixed(1)} hours per day</p>
              </div>
              <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} aria-label="Close shift editor" onClick={requestCloseAssignDrawer}>✕</button>
            </div>

            <form className="hub-stack" style={{ paddingTop: 14 }} onSubmit={handleCreateAssignment}>
              <div className="onboarding-grid">
                <label className="onboarding-field">
                  <span>START DATE</span>
                  <input type="date" value={startDate} onChange={(e) => { setStartDate(e.target.value); if (e.target.value > endDate) setEndDate(e.target.value); }} required />
                </label>
                <label className="onboarding-field">
                  <span>END DATE</span>
                  <input type="date" value={endDate} min={startDate} onChange={(e) => setEndDate(e.target.value)} required />
                </label>
                <label className="onboarding-field">
                  <span>START TIME</span>
                  <input type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} required />
                </label>
                <label className="onboarding-field">
                  <span>END TIME</span>
                  <input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} required />
                </label>
              </div>

              <div className="onboarding-grid">
                <label className="onboarding-field">
                  <span>ASSIGNMENT TYPE</span>
                  <select value={assignmentType} onChange={(e) => setAssignmentType(e.target.value as ShiftAssignmentType)}>
                    <option value="project">Project / Job (Customer-Facing)</option>
                    <option value="service_call">Service Call (Customer-Facing)</option>
                    <option value="shop">Internal — Shop</option>
                    <option value="warehouse">Internal — Warehouse</option>
                    <option value="training">Internal — Training</option>
                    <option value="office">Internal — Office</option>
                    <option value="pto">Internal — PTO / Leave</option>
                    <option value="tentative">Tentative Hold (Unpublished)</option>
                  </select>
                </label>
                <label className="onboarding-field">
                  <span>STATUS</span>
                  <select value={confirmationStatus} onChange={(e) => setConfirmationStatus(e.target.value as typeof confirmationStatus)}>
                    <option value="confirmed">Published (Confirmed)</option>
                    <option value="tentative">Draft / Tentative</option>
                  </select>
                </label>
              </div>

              {assignmentType === "project" && (
                <label className="onboarding-field">
                  <span>JOB / PROJECT</span>
                  <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                    <option value="">Select project…</option>
                    {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
                  </select>
                </label>
              )}

              {assignmentType === "service_call" && (
                <label className="onboarding-field">
                  <span>SERVICE TICKET</span>
                  <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
                    <option value="">Select ticket…</option>
                    {serviceCalls.map((s) => <option key={s.id} value={s.id}>{s.ticket_number} — {s.title}</option>)}
                  </select>
                </label>
              )}

              <div className="onboarding-field">
                <span>ASSIGNED CREW ({selectedUserIds.length} SELECTED)</span>
                <div className="service-chip-grid">
                  {employees.map((emp) => {
                    const checked = selectedUserIds.includes(emp.user_id);
                    return (
                      <button
                        key={emp.user_id}
                        type="button"
                        className={`service-chip${checked ? " is-selected" : ""}`}
                        onClick={() => toggleTech(emp.user_id)}
                      >
                        {emp.display_name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {!isInternalAssignmentType(assignmentType) && (
                <>
                  {locations.length > 0 && (
                    <label className="onboarding-field">
                      <span>SAVED PHYSICAL SITE / LOCATION</span>
                      <select
                        value={shiftLocationId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setShiftLocationId(nextId);
                          const loc = locations.find((l) => l.id === nextId);
                          if (loc) {
                            setShiftAddress([loc.address, loc.city, loc.state, loc.postal_code].filter(Boolean).join(", "));
                            if (loc.site_contact_name) setShiftPocName(loc.site_contact_name);
                            if (loc.site_contact_phone) setShiftPocPhone(loc.site_contact_phone);
                            if (loc.site_contact_email) setShiftPocEmail(loc.site_contact_email);
                            if (loc.site_notes) setShiftAccess(loc.site_notes);
                          }
                        }}
                      >
                        <option value="">Select saved site or enter address below…</option>
                        {locations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.location_code ? `${l.location_code} — ` : ""}{l.label} ({l.city || l.address})
                          </option>
                        ))}
                      </select>
                    </label>
                  )}

                  <label className="onboarding-field">
                    <span>PHYSICAL SERVICE ADDRESS *</span>
                    <input value={shiftAddress} onChange={(e) => setShiftAddress(e.target.value)} placeholder="712 Thompson St, Homer, GA 30547" />
                  </label>

                  <div className="onboarding-grid">
                    <label className="onboarding-field">
                      <span>ONSITE POINT OF CONTACT *</span>
                      <input value={shiftPocName} onChange={(e) => setShiftPocName(e.target.value)} placeholder="Site supervisor name" />
                    </label>
                    <label className="onboarding-field">
                      <span>POC PHONE (PREFERRED) *</span>
                      <input type="tel" value={shiftPocPhone} onChange={(e) => setShiftPocPhone(e.target.value)} placeholder="706-555-0142" />
                    </label>
                    <label className="onboarding-field">
                      <span>POC EMAIL (PHONE OR EMAIL)</span>
                      <input type="email" value={shiftPocEmail} onChange={(e) => setShiftPocEmail(e.target.value)} placeholder="poc@site.com" />
                    </label>
                    <label className="onboarding-field">
                      <span>ACCESS INSTRUCTIONS</span>
                      <input value={shiftAccess} onChange={(e) => setShiftAccess(e.target.value)} placeholder="Check in at front office" />
                    </label>
                  </div>
                </>
              )}

              <label className="onboarding-field">
                <span>SHIFT TITLE / SITE LABEL (OPTIONAL)</span>
                <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. GTS - Israeli Consulate" />
              </label>

              <label className="onboarding-field">
                <span>SCOPE OF WORK / WORK INSTRUCTIONS {!isInternalAssignmentType(assignmentType) ? "(REQUIRED UNLESS TASKS BELOW)" : ""}</span>
                <textarea rows={2} value={shiftScope} onChange={(e) => setShiftScope(e.target.value)} placeholder="Describe the exact work expected from the crew on site…" />
              </label>

              <label className="onboarding-field">
                <span>CREW NOTE (OPTIONAL)</span>
                <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Meet site supervisor at 7:00 AM, check in at front desk…" />
              </label>

              <label className="onboarding-field">
                <span>SHIFT TASKS CHECKLIST (ONE TASK PER LINE; PASTE FROM NOTES)</span>
                <textarea
                  rows={4}
                  value={createTasksRaw}
                  onChange={(e) => setCreateTasksRaw(e.target.value)}
                  placeholder={"Pull cable C17 to DMARC Location\nTest & Label all cables\nGenerate Asbuilt, return to office\nMount 98\" TV in main conference room"}
                />
                {parsedDrawerTasks.length > 0 && (
                  <small style={{ color: "var(--muted)", fontSize: 11.5 }}>
                    {parsedDrawerTasks.length} shared crew task(s) will be attached to each scheduled day.
                  </small>
                )}
              </label>

              <div className={`readiness-gate-box${drawerReadiness.ready ? " is-ready" : " is-blocked"}`} role="status">
                <strong>
                  {drawerReadiness.ready
                    ? confirmationStatus === "confirmed"
                      ? "Ready to publish:"
                      : "Tentative draft (unpublished):"
                    : "Complete the required job information before publishing."}
                </strong>
                <ul>
                  {drawerReadiness.checks.map((chk) => (
                    <li key={chk.key} className={chk.ok ? "is-ok" : "is-missing"}>
                      {chk.ok ? "✓" : "○"} {chk.label}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="pipeline-row-actions">
                <button type="submit" className="inline-primary" disabled={busy || !drawerReadiness.ready}>
                  {busy ? "Publishing…" : confirmationStatus === "confirmed" ? "Publish & Notify Crew" : "Save Tentative Draft"}
                </button>
                <button type="button" className="secondary-inline-btn" onClick={requestCloseAssignDrawer}>Cancel</button>
              </div>
            </form>
          </aside>
        </div>,
        document.body,
      )}

      {undoBanner && (
        <div
          role="status"
          style={{
            position: "fixed",
            bottom: "20px",
            right: "20px",
            zIndex: 75,
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "12px 16px",
            borderRadius: "8px",
            background: "var(--surface)",
            border: "1px solid var(--border-strong, var(--border))",
            boxShadow: "0 12px 32px rgba(0,0,0,0.22)",
          }}
        >
          <span style={{ fontSize: "0.88rem" }}>{undoBanner.label}</span>
          <button type="button" className="inline-primary" onClick={() => void undoBanner.run()}>
            Undo
          </button>
          <button type="button" className="secondary-inline-btn" onClick={() => setUndoBanner(null)} aria-label="Dismiss undo">
            ✕
          </button>
        </div>
      )}

      {activeShift && (
        <ShiftDetailsDrawer
          organizationId={organizationId}
          shift={activeShift}
          allShifts={shifts as InteractiveShiftRow[]}
          shiftTasks={shiftTasks}
          employees={employees}
          leaveRequests={leaveRequests}
          onClose={() => setActiveShift(null)}
          onRefresh={refreshSchedule}
          onUndoAvailable={(undoLabel, run) => setUndoBanner({ label: undoLabel, run })}
        />
      )}
    </div>
  );
}
