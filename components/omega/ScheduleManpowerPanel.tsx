"use client";

import { FormEvent, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  computeProjectedManpower,
  enumerateWeekdays,
  getMondayOfWeek,
  shiftDateByDays,
  type AvailabilityBlockRecord,
  type LeaveRequestRecord,
  type SchedulableEmployee,
  type ScheduleShiftRecord,
} from "@/lib/omega-scheduling";

type ProjectOption = { id: string; project_code: string; proposal_title: string };
type ServiceOption = { id: string; ticket_number: string; title: string };

export default function ScheduleManpowerPanel({
  organizationId,
  employees,
  projects,
  serviceCalls,
  initialShifts,
  initialLeaveRequests,
  initialAvailability,
  onDataChanged,
}: {
  organizationId: string;
  employees: SchedulableEmployee[];
  projects: ProjectOption[];
  serviceCalls: ServiceOption[];
  initialShifts: ScheduleShiftRecord[];
  initialLeaveRequests: LeaveRequestRecord[];
  initialAvailability: AvailabilityBlockRecord[];
  onDataChanged?: () => Promise<void> | void;
}) {
  const [weekStart, setWeekStart] = useState(() => getMondayOfWeek(new Date().toISOString().slice(0, 10)));
  const [shifts, setShifts] = useState<ScheduleShiftRecord[]>(initialShifts);
  const [leaveRequests, setLeaveRequests] = useState<LeaveRequestRecord[]>(initialLeaveRequests);
  const [showComposer, setShowComposer] = useState(false);
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>(() =>
    employees.length > 0 ? [employees[0].user_id] : [],
  );
  const [assignmentType, setAssignmentType] = useState<"project" | "service_call" | "shop" | "tentative">("project");
  const [confirmationStatus, setConfirmationStatus] = useState<"confirmed" | "tentative">("confirmed");
  const [projectId, setProjectId] = useState(projects[0]?.id ?? "");
  const [serviceId, setServiceId] = useState(serviceCalls[0]?.id ?? "");
  const [startDate, setStartDate] = useState(weekStart);
  const [endDate, setEndDate] = useState(weekStart);
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("16:00");
  const [label, setLabel] = useState("");
  const [crewLabel, setCrewLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const weekDays = useMemo(() => enumerateWeekdays(weekStart, 5), [weekStart]);

  const manpower = useMemo(
    () => computeProjectedManpower(employees, weekDays, shifts, leaveRequests, initialAvailability),
    [employees, weekDays, shifts, leaveRequests, initialAvailability],
  );

  const pendingLeaves = leaveRequests.filter((l) => l.status === "pending");

  async function refreshSchedule() {
    const supabase = createSupabaseBrowserClient();
    const [sQ, lQ, eQ] = await Promise.all([
      supabase
        .from("gts_os_shifts")
        .select("id,employee_id,project_id,service_request_id,work_order_code,shift_date,start_time,end_time,status,assignment_type,confirmation_status,crew_label,notes")
        .eq("organization_id", organizationId)
        .order("shift_date", { ascending: true }),
      supabase
        .from("gts_os_leave_requests")
        .select("id,employee_id,start_date,end_date,reason,status")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false }),
      supabase
        .from("gts_os_employees")
        .select("id,user_id")
        .eq("organization_id", organizationId),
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
    if (onDataChanged) await onDataChanged();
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
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_schedule_assignment", {
        target_organization_id: organizationId,
        target_user_ids: selectedUserIds,
        target_start_date: startDate,
        target_end_date: endDate,
        target_start_time: startTime,
        target_end_time: endTime,
        target_assignment_type: assignmentType,
        target_confirmation_status: assignmentType === "tentative" ? "tentative" : confirmationStatus,
        target_project_id: assignmentType === "project" && projectId ? projectId : null,
        target_service_request_id: assignmentType === "service_call" && serviceId ? serviceId : null,
        target_label: label.trim(),
        target_crew_label: crewLabel.trim(),
        target_notes: "",
      });
      if (rpcErr) throw rpcErr;
      await refreshSchedule();
      const res = data as { created_count?: number; conflicts?: Array<{ date: string; reason: string }> };
      const conflictNote =
        res?.conflicts && res.conflicts.length > 0
          ? ` (${res.conflicts.length} day(s) skipped due to approved time off)`
          : "";
      setNotice(`Scheduled ${res?.created_count ?? 0} assignment(s) and notified assigned staff.${conflictNote}`);
      setShowComposer(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not schedule assignment.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReviewLeave(requestId: string, decision: "approved" | "denied") {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_review_time_off", {
        target_organization_id: organizationId,
        target_request_id: requestId,
        target_decision: decision,
      });
      if (rpcErr) throw rpcErr;
      await refreshSchedule();
      const res = data as { conflicting_shifts?: number };
      const warn =
        decision === "approved" && (res?.conflicting_shifts ?? 0) > 0
          ? ` Warning: ${res.conflicting_shifts} existing shift(s) collide with this approved PTO.`
          : "";
      setNotice(`Time-off request ${decision}.${warn}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update time-off request.");
    } finally {
      setBusy(false);
    }
  }

  function formatDayHeader(iso: string) {
    const d = new Date(`${iso}T12:00:00Z`);
    return d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  }

  return (
    <div className="hub-stack">
      <header className="hub-hero">
        <div>
          <span className="team-kicker">MASTER SCHEDULE &amp; MANPOWER FORECAST</span>
          <h1>Company Schedule</h1>
          <p>Plan crews weeks ahead, see available manpower hours at a glance, and approve time-off requests without double-booking.</p>
        </div>
        <button type="button" className="inline-primary" onClick={() => setShowComposer((v) => !v)}>
          {showComposer ? "Close Scheduler" : "+ Schedule Crew / Job"}
        </button>
      </header>

      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {notice && <div className="team-success-note" role="status">{notice}</div>}

      {/* Projected Manpower Summary Strip (Section 4.2) */}
      <div className="omega-kpi-strip" role="region" aria-label="Projected weekly manpower">
        <div><span>CAPACITY</span><strong>{manpower.totalCapacityHours} hrs</strong></div>
        <div><span>CONFIRMED</span><strong>{manpower.confirmedHours} hrs</strong></div>
        <div><span>TENTATIVE</span><strong>{manpower.tentativeHours} hrs</strong></div>
        <div><span>APPROVED PTO</span><strong>{manpower.approvedTimeOffHours} hrs</strong></div>
        <div><span>UNALLOCATED</span><strong>{manpower.unallocatedHours} hrs</strong></div>
        <div><span>UTILIZATION</span><strong>{manpower.projectedUtilizationPct}%</strong></div>
      </div>

      {manpower.conflicts.length > 0 && (
        <div className="team-error" role="alert">
          <span>
            <strong>{manpower.conflicts.length} scheduling conflict{manpower.conflicts.length === 1 ? "" : "s"} detected:</strong>{" "}
            {manpower.conflicts.map((c) => `${c.employeeName} (${c.date}: ${c.reason})`).join(" · ")}
          </span>
        </div>
      )}

      {showComposer && (
        <form className="onboarding-form pipeline-card" onSubmit={handleCreateAssignment}>
          <span className="team-kicker">SCHEDULE ASSIGNMENT (SINGLE, MULTI-DAY OR CREW)</span>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>ASSIGNMENT TYPE</span>
              <select
                value={assignmentType}
                onChange={(e) => setAssignmentType(e.target.value as typeof assignmentType)}
              >
                <option value="project">Project Installation</option>
                <option value="service_call">Service Call</option>
                <option value="tentative">Tentative Hold (Upcoming Job)</option>
                <option value="shop">Shop / Non-Project</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>STATUS</span>
              <select
                value={confirmationStatus}
                onChange={(e) => setConfirmationStatus(e.target.value as "confirmed" | "tentative")}
              >
                <option value="confirmed">Confirmed</option>
                <option value="tentative">Tentative</option>
              </select>
            </label>
            {assignmentType === "project" && (
              <label className="onboarding-field">
                <span>PROJECT</span>
                <select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                  <option value="">Custom / unassigned project label</option>
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.project_code} · {p.proposal_title || p.project_code}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {assignmentType === "service_call" && (
              <label className="onboarding-field">
                <span>SERVICE TICKET</span>
                <select value={serviceId} onChange={(e) => setServiceId(e.target.value)}>
                  <option value="">Choose service call…</option>
                  {serviceCalls.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.ticket_number} · {s.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="onboarding-field">
              <span>SHORT LABEL (OPTIONAL)</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Job A / North Campus" />
            </label>
            <label className="onboarding-field">
              <span>START DATE</span>
              <input type="date" required value={startDate} onChange={(e) => { setStartDate(e.target.value); if (endDate < e.target.value) setEndDate(e.target.value); }} />
            </label>
            <label className="onboarding-field">
              <span>END DATE</span>
              <input type="date" required min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            </label>
            <label className="onboarding-field">
              <span>START TIME</span>
              <input type="time" required value={startTime} onChange={(e) => setStartTime(e.target.value)} />
            </label>
            <label className="onboarding-field">
              <span>END TIME</span>
              <input type="time" required value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </label>
            <label className="onboarding-field">
              <span>CREW NAME (OPTIONAL)</span>
              <input value={crewLabel} onChange={(e) => setCrewLabel(e.target.value)} placeholder="Crew Alpha" />
            </label>
          </div>
          <fieldset className="service-category-fieldset">
            <legend>SELECT TECHNICIANS / CREW ({selectedUserIds.length} SELECTED)</legend>
            <div className="service-category-grid">
              {employees.map((emp) => (
                <label key={emp.user_id} className={`service-chip${selectedUserIds.includes(emp.user_id) ? " is-selected" : ""}`}>
                  <input
                    type="checkbox"
                    checked={selectedUserIds.includes(emp.user_id)}
                    onChange={() => toggleTech(emp.user_id)}
                  />
                  <span>
                    <strong>{emp.display_name}</strong>
                    <small>{emp.role.replaceAll("_", " ")}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <button className="inline-primary" type="submit" disabled={busy || selectedUserIds.length === 0}>
            Save schedule &amp; notify crew <span>→</span>
          </button>
        </form>
      )}

      {/* Week Navigation */}
      <div className="pipeline-row-actions">
        <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(shiftDateByDays(weekStart, -7))}>
          ← Previous Week
        </button>
        <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(getMondayOfWeek(new Date().toISOString().slice(0, 10)))}>
          This Week
        </button>
        <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(shiftDateByDays(weekStart, 7))}>
          Next Week →
        </button>
        <button type="button" className="secondary-inline-btn" onClick={() => setWeekStart(shiftDateByDays(weekStart, 28))}>
          +1 Month →
        </button>
      </div>

      {/* Master Weekly Grid */}
      <div className="omega-schedule-wrap">
        <table className="omega-schedule-table">
          <thead>
            <tr>
              <th>Employee</th>
              {weekDays.map((day) => (
                <th key={day}>{formatDayHeader(day)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {employees.map((emp) => (
              <tr key={emp.user_id}>
                <td>
                  <strong>{emp.display_name}</strong>
                  <small>{emp.role.replaceAll("_", " ")}</small>
                </td>
                {weekDays.map((day) => {
                  const onPto = leaveRequests.some(
                    (lr) =>
                      lr.status === "approved" &&
                      (lr.user_id === emp.user_id || (emp.employee_id && lr.employee_id === emp.employee_id)) &&
                      day >= lr.start_date &&
                      day <= lr.end_date,
                  );
                  const dayShifts = shifts.filter(
                    (s) =>
                      s.shift_date === day &&
                      s.status !== "called_out" &&
                      (s.user_id === emp.user_id || (emp.employee_id && s.employee_id === emp.employee_id)),
                  );
                  if (onPto) {
                    return <td key={day}><span className="sched-pill is-pto">PTO</span></td>;
                  }
                  if (dayShifts.length === 0) {
                    return <td key={day}><span className="sched-pill is-open">Open</span></td>;
                  }
                  return (
                    <td key={day}>
                      <div className="sched-cell-stack">
                        {dayShifts.map((s) => {
                          const cls =
                            s.confirmation_status === "tentative" || s.assignment_type === "tentative"
                              ? "is-tentative"
                              : s.assignment_type === "service_call"
                                ? "is-service"
                                : "is-project";
                          return (
                            <span key={s.id} className={`sched-pill ${cls}`} title={`${s.start_time}–${s.end_time}`}>
                              {s.work_order_code}
                            </span>
                          );
                        })}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th>Available Techs</th>
              {weekDays.map((day) => (
                <td key={day}><strong>{manpower.availableByDay[day] ?? 0}</strong></td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>

      {/* Time-Off Approval Queue */}
      <section className="pipeline-section">
        <div className="step-panel-heading">
          <span className="team-kicker">TIME-OFF REQUESTS</span>
          <span className="step-count">{pendingLeaves.length} PENDING</span>
        </div>
        <div className="manager-order-list">
          {leaveRequests.map((req) => {
            const emp = employees.find((e) => e.user_id === req.user_id || (e.employee_id && e.employee_id === req.employee_id));
            return (
              <div className="pipeline-row" key={req.id}>
                <div>
                  <strong>{emp?.display_name ?? "Employee"} · {req.start_date} to {req.end_date}</strong>
                  <small>{req.reason || "Time-off request"}</small>
                </div>
                <div className="pipeline-row-actions">
                  <span className="step-count">{req.status.toUpperCase()}</span>
                  {req.status === "pending" && (
                    <>
                      <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleReviewLeave(req.id, "approved")}>
                        Approve
                      </button>
                      <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void handleReviewLeave(req.id, "denied")}>
                        Deny
                      </button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
          {leaveRequests.length === 0 && (
            <div className="team-empty">
              <strong>No time-off requests yet.</strong>
              <p>Approved time off automatically appears on the Master Schedule and updates manpower availability.</p>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
