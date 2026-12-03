"use client";

import { useState, type FormEvent } from "react";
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
  onScheduleShift: (input: {
    employeeId: string;
    projectId: string;
    date: string;
    startTime: string;
    endTime: string;
    zoneLabel: string;
  }) => Promise<void>;
  onCalloutReassign: (input: {
    shiftId: string;
    replacementEmployeeId: string;
    calloutReason: string;
  }) => Promise<void>;
  onDecideLeave: (leaveId: string, decision: "approved" | "denied") => Promise<void>;
  onUpdateServiceRequest: (requestId: string, status: "dispatched" | "resolved") => Promise<void>;
};

export default function OperationsView({
  workspace,
  activeRole,
  busy,
  onClockIn,
  onToggleBreak,
  onClockOut,
  onReviewTimeEntry,
  onScheduleShift,
  onCalloutReassign,
  onDecideLeave,
  onUpdateServiceRequest,
}: Props) {
  const techs = workspace.employees.filter((e) => e.active);
  const fieldTechs = techs.filter((e) => e.role === "technician");

  const [selectedEmpId, setSelectedEmpId] = useState(
    fieldTechs[0]?.id ?? techs[0]?.id ?? "",
  );
  const [selectedProjId, setSelectedProjId] = useState(
    workspace.projects.find((p) => p.status !== "cancelled")?.id ?? "",
  );
  const [clockNote, setClockNote] = useState("Camera installation & conduit verification");
  const [reviewNote, setReviewNote] = useState("");
  const [opMessage, setOpMessage] = useState("");
  const [opError, setOpError] = useState("");

  // Dispatch scheduler state
  const [shiftEmpId, setShiftEmpId] = useState(fieldTechs[0]?.id ?? "");
  const [shiftProjId, setShiftProjId] = useState(
    workspace.projects.find((p) => p.status !== "cancelled")?.id ?? "",
  );
  const [shiftDate, setShiftDate] = useState("2026-12-05");
  const [shiftStart, setShiftStart] = useState("08:00");
  const [shiftEnd, setShiftEnd] = useState("16:00");
  const [shiftZone, setShiftZone] = useState("Perimeter & Head-End Commissioning");

  // Emergency callout reassignment state
  const [calloutShiftId, setCalloutShiftId] = useState<string | null>(null);
  const [replacementEmpId, setReplacementEmpId] = useState(fieldTechs[1]?.id ?? fieldTechs[0]?.id ?? "");
  const [calloutReason, setCalloutReason] = useState("Unexpected medical call-out at 06:30");

  const conflicts = detectScheduleConflicts(workspace);
  const activePunch = workspace.timeEntries.find(
    (t) => t.employeeId === selectedEmpId && (t.status === "active" || t.status === "on_break"),
  );

  const canClock = activeRole === "admin" || activeRole === "technician";
  const canManageOps = activeRole === "admin" || activeRole === "project_manager";
  const canViewCompensation =
    activeRole === "admin" || activeRole === "project_manager" || activeRole === "billing_manager";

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

  async function handleAddShift(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setOpError("");
    setOpMessage("");
    try {
      await onScheduleShift({
        employeeId: shiftEmpId,
        projectId: shiftProjId,
        date: shiftDate,
        startTime: shiftStart,
        endTime: shiftEnd,
        zoneLabel: shiftZone,
      });
      setOpMessage("Shift scheduled cleanly and checked for overlap conflicts.");
    } catch (err) {
      setOpError(err instanceof Error ? err.message : "Could not schedule shift.");
    }
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS OPERATIONS · WORKFORCE, DISPATCH &amp; CALL-OUT RECOVERY</span>
          <h2>Directory, dispatch, certifications &amp; job-linked timekeeping.</h2>
          <p>
            Shifts, emergency callout reassignments, and timesheets link directly to active projects.
            Location policy is <strong>{workspace.settings.locationPolicy.replace(/_/g, " ")}</strong>;
            compensation visibility is restricted for Technician roles.
          </p>
        </div>
        {canViewCompensation && (
          <button type="button" className="os-ghost-btn" onClick={downloadPayrollCsv}>
            Export Approved Payroll CSV (No Live ACH) ↓
          </button>
        )}
      </section>

      {opError && <p className="os-error-banner">{opError}</p>}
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
                    setOpError("");
                    setOpMessage("");
                    try {
                      await onClockIn(selectedEmpId, selectedProjId, clockNote);
                      setOpMessage("Clock-in persisted to IndexedDB with privacy policy applied.");
                    } catch (err) {
                      setOpError(err instanceof Error ? err.message : "Clock-in rejected");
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
                    {entry.date} · {entry.computedMinutes} min · Break {entry.breakMinutes}m
                    {canViewCompensation ? ` · Labor ${formatUsdFromCents(entry.laborCostCents)}` : ""}
                    {` · ${entry.locationSummary}`}
                  </p>
                  {entry.note && <p className="os-scope-line">{entry.note}</p>}
                  {entry.supervisorNote && (
                    <p className="os-error-banner">Correction Note: {entry.supervisorNote}</p>
                  )}
                  {entry.status === "submitted" && canManageOps && (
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
                          disabled={busy}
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
                          disabled={busy}
                          onClick={async () => {
                            try {
                              await onReviewTimeEntry(
                                entry.id,
                                "correction_requested",
                                reviewNote || "Verify break deduction and job code.",
                              );
                            } catch (err) {
                              setOpError(err instanceof Error ? err.message : "Error");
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
                  <th>{canViewCompensation ? "Role & Rate (Internal)" : "Role"}</th>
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
                      {canViewCompensation && (
                        <small>{formatUsdFromCents(emp.loadedHourlyCostCents)}/hr loaded</small>
                      )}
                    </td>
                    <td>
                      {emp.certifications.length === 0 ? (
                        <small>Support role</small>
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
              <span>CREW DISPATCH &amp; CALL-OUT RECOVERY</span>
              <h3>Scheduled Assignments ({workspace.shifts.length})</h3>
            </div>
          </header>

          {canManageOps && (
            <form className="os-inline-drawer os-form" onSubmit={handleAddShift} style={{ marginBottom: 14 }}>
              <div className="os-form-grid">
                <label>
                  <span>Technician</span>
                  <select value={shiftEmpId} onChange={(e) => setShiftEmpId(e.target.value)}>
                    {fieldTechs.map((emp) => (
                      <option key={emp.id} value={emp.id}>
                        {emp.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Project / Work Order</span>
                  <select value={shiftProjId} onChange={(e) => setShiftProjId(e.target.value)}>
                    {workspace.projects
                      .filter((p) => p.status !== "cancelled")
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} — {p.siteName}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  <span>Date</span>
                  <input type="date" value={shiftDate} onChange={(e) => setShiftDate(e.target.value)} />
                </label>
                <label>
                  <span>Start – End</span>
                  <div className="os-btn-group">
                    <input type="time" value={shiftStart} onChange={(e) => setShiftStart(e.target.value)} />
                    <input type="time" value={shiftEnd} onChange={(e) => setShiftEnd(e.target.value)} />
                  </div>
                </label>
              </div>
              <label>
                <span>Scope / Zone Assignment</span>
                <input value={shiftZone} onChange={(e) => setShiftZone(e.target.value)} />
              </label>
              <button type="submit" className="os-ghost-btn" disabled={busy}>
                + Schedule Technician Shift
              </button>
            </form>
          )}

          <div className="os-card-list">
            {workspace.shifts.map((shift) => {
              const emp = workspace.employees.find((e) => e.id === shift.employeeId);
              const reassigningThis = calloutShiftId === shift.id;
              return (
                <div key={shift.id} className="os-entity-card">
                  <div className="os-entity-top">
                    <div>
                      <span className="os-code">{shift.workOrderCode}</span>{" "}
                      <strong>{emp?.name ?? shift.employeeId}</strong>
                    </div>
                    <span className={`os-badge is-${shift.status}`}>{shift.status.replace(/_/g, " ")}</span>
                  </div>
                  <p className="os-muted">
                    {shift.date} · {shift.startTime}–{shift.endTime} · {shift.zoneLabel}
                  </p>
                  {shift.calloutReason && (
                    <small className="os-danger">Call-out logged: {shift.calloutReason}</small>
                  )}
                  {canManageOps && (shift.status === "scheduled" || shift.status === "in_progress") && (
                    <div className="os-entity-actions">
                      <button
                        type="button"
                        className="os-ghost-btn"
                        onClick={() => {
                          setCalloutShiftId(reassigningThis ? null : shift.id);
                          const alt = fieldTechs.find((t) => t.id !== shift.employeeId);
                          if (alt) setReplacementEmpId(alt.id);
                        }}
                      >
                        {reassigningThis ? "Cancel Call-Out" : "Report Call-Out & Reassign Cover ↻"}
                      </button>
                    </div>
                  )}

                  {reassigningThis && (
                    <div className="os-inline-drawer os-form">
                      <div className="os-form-grid">
                        <label>
                          <span>Cover Technician</span>
                          <select
                            value={replacementEmpId}
                            onChange={(e) => setReplacementEmpId(e.target.value)}
                          >
                            {fieldTechs
                              .filter((e) => e.id !== shift.employeeId)
                              .map((empOption) => (
                                <option key={empOption.id} value={empOption.id}>
                                  {empOption.name}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          <span>Call-Out Reason</span>
                          <input
                            value={calloutReason}
                            onChange={(e) => setCalloutReason(e.target.value)}
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        className="os-primary-btn"
                        disabled={busy}
                        onClick={async () => {
                          setOpError("");
                          try {
                            await onCalloutReassign({
                              shiftId: shift.id,
                              replacementEmployeeId: replacementEmpId,
                              calloutReason,
                            });
                            setCalloutShiftId(null);
                            setOpMessage(
                              `Reassigned ${shift.workOrderCode} shift & updated active Field Work Order lead.`,
                            );
                          } catch (err) {
                            setOpError(err instanceof Error ? err.message : "Could not reassign shift.");
                          }
                        }}
                      >
                        Confirm Reassignment &amp; Sync Field Lead →
                      </button>
                    </div>
                  )}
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
                    {lv.status === "pending" && canManageOps && (
                      <>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onDecideLeave(lv.id, "approved")}
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onDecideLeave(lv.id, "denied")}
                        >
                          Deny
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}

            {workspace.serviceRequests.length > 0 && canManageOps && (
              <>
                <header className="os-panel-head" style={{ marginTop: 10 }}>
                  <div>
                    <span>CUSTOMER SERVICE REQUESTS</span>
                    <h3>Warranty &amp; Support Triage ({workspace.serviceRequests.length})</h3>
                  </div>
                </header>
                {workspace.serviceRequests.map((sr) => (
                  <div key={sr.id} className="os-pipeline-row">
                    <div>
                      <strong>{sr.subject}</strong>
                      <small className="os-muted">{sr.severity.toUpperCase()} · {sr.description}</small>
                    </div>
                    <div className="os-btn-group">
                      <span className={`os-badge is-${sr.status}`}>{sr.status}</span>
                      {sr.status === "open" && (
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onUpdateServiceRequest(sr.id, "dispatched")}
                        >
                          Dispatch
                        </button>
                      )}
                      {sr.status !== "resolved" && (
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onUpdateServiceRequest(sr.id, "resolved")}
                        >
                          Resolve
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </>
            )}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>CREW DISPATCH ALERTS</span>
              <h3>Shift, Call-Out &amp; Service Log</h3>
            </div>
            <span className="os-mono-count">CONNECTEAM REPLACEMENT</span>
          </header>

          <div className="os-card-list">
            {workspace.auditEvents
              .filter((e) => e.domain === "operations")
              .slice(0, 5)
              .map((evt) => (
                <div key={evt.id} className="os-pipeline-row">
                  <div>
                    <span className="os-code">{evt.action.replace(/_/g, " ").toUpperCase()}</span>{" "}
                    <strong>{evt.actorName}</strong>
                    <small className="os-muted">{evt.summary}</small>
                  </div>
                </div>
              ))}
          </div>
        </section>
      </div>
    </div>
  );
}
