"use client";

import { useState } from "react";
import { formatUsdFromCents } from "@/lib/os/finance-engine";
import {
  detectScheduleConflicts,
  exportApprovedPayrollCsv,
} from "@/lib/os/operations-engine";
import type { GtsOsWorkspace, OsRole } from "@/lib/os/types";

type Props = {
  workspace: GtsOsWorkspace;
  activeRole: OsRole;
  busy: boolean;
  onClockIn: (employeeId: string, projectId: string, note: string) => Promise<void>;
  onToggleBreak: (entryId: string) => Promise<void>;
  onClockOut: (entryId: string, durationMin?: number) => Promise<void>;
  onReviewTimeEntry: (
    entryId: string,
    decision: "approved" | "correction_requested",
    note: string,
  ) => Promise<void>;
  onDecideLeave: (leaveId: string, decision: "approved" | "denied") => Promise<void>;
};

export default function OperationsView({
  workspace,
  activeRole,
  busy,
  onClockIn,
  onToggleBreak,
  onClockOut,
  onReviewTimeEntry,
  onDecideLeave,
}: Props) {
  const techs = workspace.employees.filter((e) => e.active);
  const [selectedEmpId, setSelectedEmpId] = useState(
    techs.find((e) => e.role === "technician")?.id ?? techs[0]?.id ?? "",
  );
  const [selectedProjId, setSelectedProjId] = useState(
    workspace.projects.find((p) => p.status !== "cancelled")?.id ?? "",
  );
  const [clockNote, setClockNote] = useState("Camera installation & conduit verification");
  const [reviewNote, setReviewNote] = useState("");
  const [opMessage, setOpMessage] = useState("");

  const conflicts = detectScheduleConflicts(workspace);
  const activePunch = workspace.timeEntries.find(
    (t) => t.employeeId === selectedEmpId && (t.status === "active" || t.status === "on_break"),
  );
  const canClock = activeRole === "admin" || activeRole === "technician";
  const canApproveTimesheets = activeRole === "admin" || activeRole === "project_manager";

  function downloadPayrollCsv() {
    const csv = exportApprovedPayrollCsv(workspace);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gts-payroll-preview-${workspace.updatedAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS OPERATIONS · REPLACING CONNECTEAM HUBS</span>
          <h2>Directory, dispatch, certifications &amp; job-linked timekeeping.</h2>
          <p>
            Time punches link straight to active work orders and job costing. Location policy is{" "}
            <strong>{workspace.settings.locationPolicy.replace(/_/g, " ")}</strong>; live ACH
            payroll disbursement stays disabled by policy.
          </p>
        </div>
        <button type="button" className="os-ghost-btn" onClick={downloadPayrollCsv}>
          Export Approved Payroll CSV (No Live ACH) ↓
        </button>
      </section>

      {opMessage && <p className="os-notice-banner">{opMessage}</p>}

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>MOBILE TIME CLOCK</span>
              <h3>Shift Punch &amp; Break Tracker</h3>
            </div>
            <span className="os-mono-count">PRIVACY POLICY ENFORCED</span>
          </header>

          <div className="os-form">
            <div className="os-form-grid">
              <label>
                <span>Crew Member</span>
                <select value={selectedEmpId} onChange={(e) => setSelectedEmpId(e.target.value)}>
                  {techs.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} · {emp.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>Assigned Project</span>
                <select value={selectedProjId} onChange={(e) => setSelectedProjId(e.target.value)}>
                  {workspace.projects
                    .filter((p) => p.status !== "cancelled")
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.code} — {p.siteName}
                      </option>
                    ))}
                </select>
              </label>
            </div>

            {activePunch ? (
              <div className="os-punch-live">
                <div>
                  <span className="os-code">{activePunch.workOrderCode}</span>
                  <strong>
                    {activePunch.status === "on_break" ? "ON BREAK" : "CLOCKED IN"} ·{" "}
                    {activePunch.locationSummary}
                  </strong>
                  <small>Break logged: {activePunch.breakMinutes} min</small>
                </div>
                <div className="os-btn-group">
                  <button
                    type="button"
                    className="os-ghost-btn"
                    disabled={busy || !canClock}
                    onClick={async () => {
                      await onToggleBreak(activePunch.id);
                    }}
                  >
                    {activePunch.status === "on_break" ? "End Break" : "Start Break"}
                  </button>
                  <button
                    type="button"
                    className="os-primary-btn"
                    disabled={busy || !canClock}
                    onClick={async () => {
                      await onClockOut(activePunch.id, 120);
                      setOpMessage("Shift clocked out and queued for PM timesheet approval.");
                    }}
                  >
                    Clock Out &amp; Submit (2h sample shift)
                  </button>
                </div>
              </div>
            ) : (
              <>
                <label>
                  <span>Shift Task Note</span>
                  <input value={clockNote} onChange={(e) => setClockNote(e.target.value)} />
                </label>
                <button
                  type="button"
                  className="os-primary-btn"
                  disabled={busy || !canClock}
                  onClick={async () => {
                    setOpMessage("");
                    try {
                      await onClockIn(selectedEmpId, selectedProjId, clockNote);
                      setOpMessage("Clock-in persisted to IndexedDB with privacy policy applied.");
                    } catch (err) {
                      setOpMessage(err instanceof Error ? err.message : "Clock-in rejected");
                    }
                  }}
                >
                  {canClock ? "Clock In to Project →" : "Switch role to Technician or Admin to punch in"}
                </button>
              </>
            )}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>TIMESHEET APPROVAL QUEUE</span>
              <h3>Submitted &amp; Historical Punches ({workspace.timeEntries.length})</h3>
            </div>
          </header>

          <div className="os-card-list">
            {workspace.timeEntries.map((entry) => {
              const emp = workspace.employees.find((e) => e.id === entry.employeeId);
              return (
                <article key={entry.id} className="os-entity-card">
                  <div className="os-entity-top">
                    <div>
                      <strong>{emp?.name ?? entry.employeeId}</strong> ·{" "}
                      <span className="os-code">{entry.workOrderCode}</span>
                    </div>
                    <span className={`os-badge is-${entry.status}`}>{entry.status}</span>
                  </div>
                  <p className="os-muted">
                    {entry.date} · {entry.computedMinutes} min · Break {entry.breakMinutes}m · Labor{" "}
                    {formatUsdFromCents(entry.laborCostCents)} · {entry.locationSummary}
                  </p>
                  {entry.note && <p className="os-scope-line">{entry.note}</p>}
                  {entry.supervisorNote && (
                    <p className="os-error-banner">Correction Note: {entry.supervisorNote}</p>
                  )}
                  {entry.status === "submitted" && (
                    <div className="os-inline-drawer">
                      <input
                        placeholder="Correction note (only needed if rejecting)"
                        value={reviewNote}
                        onChange={(e) => setReviewNote(e.target.value)}
                      />
                      <div className="os-btn-group">
                        <button
                          type="button"
                          className="os-primary-btn"
                          disabled={busy || !canApproveTimesheets}
                          onClick={async () => {
                            await onReviewTimeEntry(entry.id, "approved", "");
                            setOpMessage(`Approved ${emp?.name} hours into project job costing.`);
                          }}
                        >
                          Approve Time →
                        </button>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          disabled={busy || !canApproveTimesheets}
                          onClick={async () => {
                            try {
                              await onReviewTimeEntry(
                                entry.id,
                                "correction_requested",
                                reviewNote || "Verify break deduction and job code.",
                              );
                            } catch (err) {
                              setOpMessage(err instanceof Error ? err.message : "Error");
                            }
                          }}
                        >
                          Request Correction
                        </button>
                      </div>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>CREW ROSTER &amp; COMPLIANCE</span>
              <h3>Directory, Certifications &amp; Conflicts</h3>
            </div>
            <span className="os-mono-count">{conflicts.length} CONFLICTS</span>
          </header>

          {conflicts.length > 0 && (
            <div className="os-alert-list">
              {conflicts.map((c) => (
                <div key={c.id} className="os-alert-row is-critical">
                  <div>
                    <strong>{c.severity === "overlap" ? "Schedule Conflict" : "Expired Certification"}</strong>
                    <p>{c.summary}</p>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="os-table-scroll">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th>Role &amp; Rate (Internal)</th>
                  <th>Certifications</th>
                  <th>GPS Consent</th>
                </tr>
              </thead>
              <tbody>
                {workspace.employees.map((emp) => (
                  <tr key={emp.id}>
                    <td>
                      <strong>{emp.name}</strong>
                      <small>{emp.title}</small>
                    </td>
                    <td>
                      <span className="os-code">{emp.role}</span>
                      <small>{formatUsdFromCents(emp.loadedHourlyCostCents)}/hr loaded</small>
                    </td>
                    <td>
                      {emp.certifications.length === 0 ? (
                        <small>Admin role</small>
                      ) : (
                        emp.certifications.map((cert) => (
                          <div key={cert.id} className="os-cert-line">
                            <span>{cert.name}</span>
                            <small className={cert.expiresOn < "2026-12-03" ? "os-danger" : ""}>
                              exp {cert.expiresOn}
                            </small>
                          </div>
                        ))
                      )}
                    </td>
                    <td>{emp.locationConsentGranted ? "Granted" : "Opted out"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>DISPATCH &amp; LEAVE REQUESTS</span>
              <h3>Scheduled Assignments &amp; Time Off</h3>
            </div>
          </header>

          <div className="os-card-list">
            {workspace.shifts.map((shift) => {
              const emp = workspace.employees.find((e) => e.id === shift.employeeId);
              return (
                <div key={shift.id} className="os-pipeline-row">
                  <div>
                    <span className="os-code">{shift.workOrderCode}</span>{" "}
                    <strong>{emp?.name ?? shift.employeeId}</strong>
                    <small className="os-muted">
                      {shift.date} · {shift.startTime}–{shift.endTime} · {shift.zoneLabel}
                    </small>
                  </div>
                  <span className={`os-badge is-${shift.status}`}>{shift.status}</span>
                </div>
              );
            })}

            {workspace.leaveRequests.map((lv) => {
              const emp = workspace.employees.find((e) => e.id === lv.employeeId);
              return (
                <div key={lv.id} className="os-pipeline-row">
                  <div>
                    <strong>{emp?.name ?? lv.employeeId} — Time Off</strong>
                    <small className="os-muted">
                      {lv.startDate} to {lv.endDate} · {lv.reason}
                    </small>
                  </div>
                  <div className="os-btn-group">
                    <span className={`os-badge is-${lv.status}`}>{lv.status}</span>
                    {lv.status === "pending" && canApproveTimesheets && (
                      <>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => onDecideLeave(lv.id, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => onDecideLeave(lv.id, "denied")}
                        >
                          Deny
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
