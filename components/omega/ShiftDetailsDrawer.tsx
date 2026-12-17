"use client";

import { FormEvent, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  computeBulkDuplicatePreview,
  expandDuplicateDates,
  shiftDateByDays,
  shiftDurationHours,
} from "@/lib/omega-scheduling";
import { summarizeShiftTasks, type ShiftTaskRow } from "@/lib/shift-tasks";
import ShiftTaskChecklist from "./ShiftTaskChecklist";

export type InteractiveShiftRow = {
  id: string;
  user_id: string;
  project_id: string | null;
  work_order_code: string | null;
  shift_date: string;
  start_time: string;
  end_time: string;
  assignment_type: string;
  confirmation_status: string;
  status: string;
  crew_label?: string | null;
  notes?: string | null;
  assignment_group_id?: string | null;
};

type EmployeeOption = {
  user_id: string;
  display_name: string;
  title?: string;
};

type LeaveOption = {
  user_id?: string | null;
  start_date: string;
  end_date: string;
  status: string;
};

type Props = {
  organizationId: string;
  shift: InteractiveShiftRow;
  allShifts: InteractiveShiftRow[];
  shiftTasks?: ShiftTaskRow[];
  employees: EmployeeOption[];
  leaveRequests: LeaveOption[];
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onUndoAvailable?: (label: string, undoFn: () => Promise<void>) => void;
};

export default function ShiftDetailsDrawer({
  organizationId,
  shift,
  allShifts,
  shiftTasks = [],
  employees,
  leaveRequests,
  onClose,
  onRefresh,
  onUndoAvailable,
}: Props) {
  const [tab, setTab] = useState<"edit" | "tasks" | "crew" | "duplicate">("edit");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const effectiveGroupId = shift.assignment_group_id || shift.id;
  const groupTasks = useMemo(
    () => shiftTasks.filter((t) => t.assignment_group_id === effectiveGroupId && !t.is_archived),
    [shiftTasks, effectiveGroupId],
  );
  const taskProgress = useMemo(() => summarizeShiftTasks(groupTasks), [groupTasks]);
  const isShiftLocked = ["cancelled", "called_out", "completed"].includes(shift.status);

  // Crew siblings: prefer authoritative assignment_group_id when present, falling back to shared date/time/job
  const crewSiblings = useMemo(
    () =>
      allShifts.filter((s) => {
        if (s.status === "called_out" || s.status === "cancelled") return false;
        if (shift.assignment_group_id && s.assignment_group_id) {
          return s.assignment_group_id === shift.assignment_group_id && s.shift_date === shift.shift_date;
        }
        return (
          s.shift_date === shift.shift_date &&
          s.start_time === shift.start_time &&
          s.end_time === shift.end_time &&
          (s.project_id ?? "") === (shift.project_id ?? "") &&
          (s.work_order_code ?? "") === (shift.work_order_code ?? "")
        );
      }),
    [allShifts, shift],
  );
  const crewUserIds = useMemo(() => Array.from(new Set(crewSiblings.map((s) => s.user_id))), [crewSiblings]);

  // Edit form state
  const [editDate, setEditDate] = useState(shift.shift_date);
  const [editStart, setEditStart] = useState(shift.start_time.slice(0, 5));
  const [editEnd, setEditEnd] = useState(shift.end_time.slice(0, 5));
  const [editConfirm, setEditConfirm] = useState(shift.confirmation_status || "confirmed");
  const [editLabel, setEditLabel] = useState(shift.work_order_code || "");
  const [editScope, setEditScope] = useState<"single" | "crew">("single");

  // Crew management state
  const [crewSearch, setCrewSearch] = useState("");
  const [selectedAddUsers, setSelectedAddUsers] = useState<string[]>([]);

  // Bulk duplicate state
  const [dupMode, setDupMode] = useState<"next_day" | "next_week" | "range" | "repeat_weeks">("range");
  const [dupRangeStart, setDupRangeStart] = useState(shiftDateByDays(shift.shift_date, 1));
  const [dupRangeEnd, setDupRangeEnd] = useState(shiftDateByDays(shift.shift_date, 5));
  const [dupWeekdaysOnly, setDupWeekdaysOnly] = useState(true);
  const [dupRepeatWeeks, setDupRepeatWeeks] = useState(2);
  const [dupScope, setDupScope] = useState<"single" | "crew">(crewUserIds.length > 1 ? "crew" : "single");

  const dupTargetDates = useMemo(
    () =>
      expandDuplicateDates({
        mode: dupMode,
        sourceDate: shift.shift_date,
        rangeStart: dupRangeStart,
        rangeEnd: dupRangeEnd,
        weekdaysOnly: dupWeekdaysOnly,
        repeatWeeks: dupRepeatWeeks,
      }),
    [dupMode, shift.shift_date, dupRangeStart, dupRangeEnd, dupWeekdaysOnly, dupRepeatWeeks],
  );

  const dupUserIds = useMemo(
    () => (dupScope === "crew" ? crewUserIds : [shift.user_id]),
    [dupScope, crewUserIds, shift.user_id],
  );
  const dupPreview = useMemo(
    () =>
      computeBulkDuplicatePreview({
        startTime: shift.start_time,
        endTime: shift.end_time,
        userIds: dupUserIds,
        targetDates: dupTargetDates,
        existingShifts: allShifts,
        approvedLeaves: leaveRequests,
      }),
    [shift.start_time, shift.end_time, dupUserIds, dupTargetDates, allShifts, leaveRequests],
  );

  const ownerName = employees.find((e) => e.user_id === shift.user_id)?.display_name ?? "Technician";
  const hours = shiftDurationHours(editStart, editEnd);

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (hours <= 0) {
      setErr("End time must be after start time.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const targetIds = editScope === "crew" ? crewSiblings.map((s) => s.id) : [shift.id];
      for (const tid of targetIds) {
        const { error } = await supabase.rpc("gts_os_update_shift_assignment", {
          target_organization_id: organizationId,
          target_shift_id: tid,
          target_shift_date: editDate,
          target_start_time: editStart,
          target_end_time: editEnd,
          target_confirmation_status: editConfirm,
          target_work_order_code: editLabel.trim() || shift.work_order_code,
        });
        if (error) throw new Error(error.message);
      }
      await onRefresh();
      setMsg(editScope === "crew" ? `Updated ${targetIds.length} crew assignments.` : "Shift updated.");
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not save shift changes.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddCrewMembers() {
    if (selectedAddUsers.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_schedule_assignment_v2", {
        target_organization_id: organizationId,
        target_user_ids: selectedAddUsers,
        target_start_date: shift.shift_date,
        target_end_date: shift.shift_date,
        target_start_time: shift.start_time.slice(0, 5),
        target_end_time: shift.end_time.slice(0, 5),
        target_assignment_type: shift.assignment_type || "project",
        target_confirmation_status: shift.confirmation_status || "confirmed",
        target_project_id: shift.project_id,
        target_label: shift.work_order_code || "Crew Assignment",
        target_assignment_group_id: effectiveGroupId,
      });
      if (error) throw new Error(error.message);
      setSelectedAddUsers([]);
      await onRefresh();
      setMsg(`Added ${selectedAddUsers.length} technician(s) to this shift.`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not add crew members.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveShift(targetId: string, label: string) {
    setBusy(true);
    setErr(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const prevRow = allShifts.find((s) => s.id === targetId);
      const { error } = await supabase.rpc("gts_os_cancel_shift_assignment", {
        target_organization_id: organizationId,
        target_shift_id: targetId,
        target_scope: "single",
        target_reason: `Removed ${label} from shift via Shift Details Drawer`,
      });
      if (error) throw new Error(error.message);
      await onRefresh();
      if (prevRow && onUndoAvailable) {
        onUndoAvailable(`Canceled shift for ${label} (task history preserved)`, async () => {
          const sb = createSupabaseBrowserClient();
          await sb.rpc("gts_os_schedule_assignment_v2", {
            target_organization_id: organizationId,
            target_user_ids: [prevRow.user_id],
            target_start_date: prevRow.shift_date,
            target_end_date: prevRow.shift_date,
            target_start_time: prevRow.start_time.slice(0, 5),
            target_end_time: prevRow.end_time.slice(0, 5),
            target_assignment_type: prevRow.assignment_type || "project",
            target_confirmation_status: prevRow.confirmation_status || "confirmed",
            target_project_id: prevRow.project_id,
            target_label: prevRow.work_order_code || "Restored Shift",
            target_assignment_group_id: prevRow.assignment_group_id || prevRow.id,
          });
          await onRefresh();
        });
      }
      if (targetId === shift.id) onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not remove shift.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitDuplicate(e: FormEvent) {
    e.preventDefault();
    if (dupTargetDates.length === 0 || dupUserIds.length === 0) return;
    setBusy(true);
    setErr(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_bulk_duplicate_shifts", {
        target_organization_id: organizationId,
        target_source_shift_id: shift.id,
        target_dates: dupTargetDates,
        target_user_ids: dupUserIds,
        target_confirmation_status: "tentative",
      });
      if (error) throw new Error(error.message);
      await onRefresh();
      setMsg(`Created ${dupPreview.assignmentsToCreate} duplicated assignment(s) (+${dupPreview.totalLaborHours}h).`);
      onClose();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not duplicate shifts.");
    } finally {
      setBusy(false);
    }
  }

  const availableToAdd = employees.filter(
    (e) =>
      !crewUserIds.includes(e.user_id) &&
      e.display_name.toLowerCase().includes(crewSearch.trim().toLowerCase()),
  );

  const drawerNode = (
    <div
      className="shift-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Shift Details and Management"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <aside className="shift-drawer-panel">
        <div className="shift-drawer-head">
          <div>
            <span className="team-kicker">SHIFT DETAILS · {shift.shift_date}</span>
            <h2>{shift.work_order_code || shift.assignment_type}</h2>
            <p>
              {ownerName} · {shift.start_time.slice(0, 5)}–{shift.end_time.slice(0, 5)} ({shiftDurationHours(shift.start_time, shift.end_time)}h) · {crewUserIds.length} assigned
            </p>
          </div>
          <button type="button" className="secondary-inline-btn" onClick={onClose} aria-label="Close shift details">
            ✕
          </button>
        </div>

        <div className="shift-drawer-tabs" role="tablist">
          <button type="button" role="tab" aria-selected={tab === "edit"} className={`shift-drawer-tab${tab === "edit" ? " is-active" : ""}`} onClick={() => setTab("edit")}>
            Edit Shift
          </button>
          <button type="button" role="tab" aria-selected={tab === "tasks"} className={`shift-drawer-tab${tab === "tasks" ? " is-active" : ""}`} onClick={() => setTab("tasks")}>
            Tasks{taskProgress.total > 0 ? ` (${taskProgress.compact})` : ""}
          </button>
          <button type="button" role="tab" aria-selected={tab === "crew"} className={`shift-drawer-tab${tab === "crew" ? " is-active" : ""}`} onClick={() => setTab("crew")}>
            Crew ({crewUserIds.length})
          </button>
          <button type="button" role="tab" aria-selected={tab === "duplicate"} className={`shift-drawer-tab${tab === "duplicate" ? " is-active" : ""}`} onClick={() => setTab("duplicate")}>
            Duplicate Shift
          </button>
        </div>

        {err && <p className="form-message" role="alert">{err}</p>}
        {msg && <p className="form-message" role="status">{msg}</p>}

        {tab === "tasks" && (
          <ShiftTaskChecklist
            mode="manager"
            organizationId={organizationId}
            assignmentGroupId={effectiveGroupId}
            initialTasks={groupTasks}
            locked={isShiftLocked}
            onTasksChanged={() => {
              void onRefresh();
            }}
          />
        )}

        {tab === "edit" && (
          <form className="hub-stack" onSubmit={handleSaveEdit}>
            {crewSiblings.length > 1 && (
              <div className="shift-drawer-seg">
                <button type="button" className={`shift-drawer-seg-btn${editScope === "single" ? " is-active" : ""}`} onClick={() => setEditScope("single")}>
                  Edit {ownerName} only
                </button>
                <button type="button" className={`shift-drawer-seg-btn${editScope === "crew" ? " is-active" : ""}`} onClick={() => setEditScope("crew")}>
                  Edit entire crew ({crewSiblings.length})
                </button>
              </div>
            )}
            <label className="onboarding-field">
              <span>JOB / SHIFT LABEL</span>
              <input value={editLabel} onChange={(e) => setEditLabel(e.target.value)} maxLength={120} />
            </label>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>DATE</span>
                <input type="date" value={editDate} onChange={(e) => setEditDate(e.target.value)} required />
              </label>
              <label className="onboarding-field">
                <span>STATUS</span>
                <select value={editConfirm} onChange={(e) => setEditConfirm(e.target.value)}>
                  <option value="confirmed">Confirmed</option>
                  <option value="tentative">Tentative</option>
                </select>
              </label>
              <label className="onboarding-field">
                <span>START TIME</span>
                <input type="time" value={editStart} onChange={(e) => setEditStart(e.target.value)} required />
              </label>
              <label className="onboarding-field">
                <span>END TIME</span>
                <input type="time" value={editEnd} onChange={(e) => setEditEnd(e.target.value)} required />
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
              <button type="submit" className="inline-primary" disabled={busy}>
                Save Changes ({hours}h)
              </button>
              <button type="button" className="review-return" disabled={busy} onClick={() => void handleRemoveShift(shift.id, ownerName)}>
                Remove Shift
              </button>
            </div>
          </form>
        )}

        {tab === "crew" && (
          <div className="hub-stack">
            <span className="team-kicker">ASSIGNED TECHNICIANS ({crewSiblings.length})</span>
            <div className="manager-order-list">
              {crewSiblings.map((memberShift) => {
                const name = employees.find((e) => e.user_id === memberShift.user_id)?.display_name ?? "Technician";
                return (
                  <div className="pipeline-row" key={memberShift.id}>
                    <div>
                      <strong>{name}</strong>
                      <small>{memberShift.confirmation_status.toUpperCase()}</small>
                    </div>
                    <button
                      type="button"
                      className="review-return"
                      disabled={busy}
                      onClick={() => void handleRemoveShift(memberShift.id, name)}
                    >
                      Remove
                    </button>
                  </div>
                );
              })}
            </div>

            <span className="team-kicker" style={{ marginTop: "8px" }}>ADD TECHNICIANS TO THIS SHIFT</span>
            <input
              value={crewSearch}
              onChange={(e) => setCrewSearch(e.target.value)}
              placeholder="Search technicians..."
              style={{ padding: "8px 10px", border: "1px solid var(--border)", borderRadius: "6px" }}
            />
            <div style={{ display: "flex", flexDirection: "column", gap: "6px", maxHeight: "180px", overflowY: "auto" }}>
              {availableToAdd.map((emp) => {
                const checked = selectedAddUsers.includes(emp.user_id);
                const onPto = leaveRequests.some(
                  (l) => l.user_id === emp.user_id && l.status === "approved" && shift.shift_date >= l.start_date && shift.shift_date <= l.end_date,
                );
                return (
                  <label key={emp.user_id} style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "0.88rem" }}>
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedAddUsers((prev) =>
                          checked ? prev.filter((id) => id !== emp.user_id) : [...prev, emp.user_id],
                        )
                      }
                    />
                    <span>{emp.display_name}</span>
                    {onPto && <small style={{ color: "var(--danger, #dc2626)" }}>(Approved PTO)</small>}
                  </label>
                );
              })}
            </div>
            <button
              type="button"
              className="inline-primary"
              disabled={busy || selectedAddUsers.length === 0}
              onClick={() => void handleAddCrewMembers()}
            >
              Add {selectedAddUsers.length} Technician{selectedAddUsers.length === 1 ? "" : "s"} to Shift
            </button>
          </div>
        )}

        {tab === "duplicate" && (
          <form className="hub-stack" onSubmit={handleCommitDuplicate}>
            <div className="shift-drawer-seg">
              <button type="button" className={`shift-drawer-seg-btn${dupScope === "single" ? " is-active" : ""}`} onClick={() => setDupScope("single")}>
                {ownerName} only
              </button>
              <button type="button" className={`shift-drawer-seg-btn${dupScope === "crew" ? " is-active" : ""}`} onClick={() => setDupScope("crew")}>
                Entire crew ({crewUserIds.length})
              </button>
            </div>

            <label className="onboarding-field">
              <span>DUPLICATION PATTERN</span>
              <select value={dupMode} onChange={(e) => setDupMode(e.target.value as typeof dupMode)}>
                <option value="next_day">Copy to Next Day (+1 day)</option>
                <option value="next_week">Copy to Next Week (+7 days)</option>
                <option value="range">Copy Across Date Range (e.g., 5 days)</option>
                <option value="repeat_weeks">Repeat Weekly (same weekday)</option>
              </select>
            </label>

            {dupMode === "range" && (
              <div className="onboarding-grid">
                <label className="onboarding-field">
                  <span>START DATE</span>
                  <input type="date" value={dupRangeStart} onChange={(e) => setDupRangeStart(e.target.value)} required />
                </label>
                <label className="onboarding-field">
                  <span>END DATE</span>
                  <input type="date" value={dupRangeEnd} onChange={(e) => setDupRangeEnd(e.target.value)} required />
                </label>
                <label className="site-plan-required-toggle" style={{ gridColumn: "1 / -1" }}>
                  <input type="checkbox" checked={dupWeekdaysOnly} onChange={(e) => setDupWeekdaysOnly(e.target.checked)} />
                  <span>Weekdays only (skip Sat/Sun)</span>
                </label>
              </div>
            )}

            {dupMode === "repeat_weeks" && (
              <label className="onboarding-field">
                <span>NUMBER OF WEEKS TO REPEAT</span>
                <input type="number" min={1} max={12} value={dupRepeatWeeks} onChange={(e) => setDupRepeatWeeks(Number(e.target.value) || 1)} />
              </label>
            )}

            <div style={{ padding: "12px", borderRadius: "8px", border: "1px solid var(--border)", background: "var(--surface-muted, rgba(0,0,0,0.03))" }}>
              <strong style={{ display: "block", fontSize: "0.88rem" }}>Duplication Preview (Draft / Tentative)</strong>
              <small style={{ display: "block", marginTop: "4px", color: "var(--muted)" }}>
                Creating <strong>{dupPreview.assignmentsToCreate}</strong> assignment(s) ·{" "}
                <strong>{dupPreview.technicianCount}</strong> tech(s) × <strong>{dupPreview.operationalDays}</strong> day(s) ={" "}
                <strong>+{dupPreview.totalLaborHours} labor hours</strong>
              </small>
              <small style={{ display: "block", marginTop: "2px", color: "var(--muted)" }}>
                Dates: {dupPreview.dateRangeLabel}
                {dupPreview.conflictCount > 0 ? ` · ⚠ ${dupPreview.conflictCount} potential conflict(s) detected` : " · Zero conflicts detected"}
              </small>
            </div>

            <button type="submit" className="inline-primary" disabled={busy || dupPreview.assignmentsToCreate === 0}>
              Create {dupPreview.assignmentsToCreate} Duplicated Shift{dupPreview.assignmentsToCreate === 1 ? "" : "s"} →
            </button>
          </form>
        )}
      </aside>
    </div>
  );

  if (typeof document === "undefined") return drawerNode;
  return createPortal(drawerNode, document.body);
}
