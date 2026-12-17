"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import TimesheetRevisionPanel from "./TimesheetRevisionPanel";
import ShiftTaskChecklist from "./ShiftTaskChecklist";
import { formatCompletedTasksForDailyReport, type ShiftTaskRow } from "@/lib/shift-tasks";
import { openDailyReportPdf } from "@/lib/daily-report-pdf";

type WorkOrderOption = { id: string; code: string; site_name: string };

type TimeEntryRow = {
  id: string;
  entry_type: string;
  job_reference: string;
  work_date: string;
  clock_in_at: string;
  clock_out_at: string | null;
  computed_minutes: number;
  status: string;
};

type DailyReportRow = {
  id: string;
  technician_name: string;
  job_reference: string;
  work_date: string;
  work_summary: string;
  hours_worked: number;
  issues_concerns: string;
  materials_needed: string;
  signature_name: string;
  submitted_at: string;
};

type MyShiftRow = {
  id: string;
  work_order_code: string;
  shift_date: string;
  start_time: string;
  end_time: string;
  assignment_type: string;
  confirmation_status: string;
  status?: string;
  assignment_group_id?: string | null;
  customer_name?: string;
  site_name?: string;
  site_address?: string;
  poc_name?: string;
  poc_phone?: string;
  poc_email?: string;
  scope_summary?: string;
  access_instructions?: string;
  priority?: string;
};

type MyLeaveRow = {
  id: string;
  start_date: string;
  end_date: string;
  reason: string;
  status: string;
};

export type TechPortalTab = "jobs" | "schedule" | "clock" | "report" | "timeoff";

export default function TechnicianPortalTabs({
  activeTab,
  organizationId,
  userId,
  displayName,
  workOrders,
}: {
  activeTab: Exclude<TechPortalTab, "jobs">;
  organizationId: string;
  userId: string;
  displayName: string;
  workOrders: WorkOrderOption[];
}) {
  const [timeEntries, setTimeEntries] = useState<TimeEntryRow[]>([]);
  const [reports, setReports] = useState<DailyReportRow[]>([]);
  const [shifts, setShifts] = useState<MyShiftRow[]>([]);
  const [shiftTasks, setShiftTasks] = useState<ShiftTaskRow[]>([]);
  const [leaves, setLeaves] = useState<MyLeaveRow[]>([]);
  const [workSummary, setWorkSummary] = useState("");
  const [entryType, setEntryType] = useState<"project" | "service_call" | "shop">("project");
  const [selectedOrderId, setSelectedOrderId] = useState(workOrders[0]?.id ?? "");
  const [locationConsent, setLocationConsent] = useState(false);
  const [breakMinutes, setBreakMinutes] = useState("0");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  const loadPortalData = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const [teQ, drQ, shQ, lvQ, taskQ] = await Promise.all([
      supabase
        .from("gts_os_time_entries")
        .select("id,entry_type,job_reference,work_date,clock_in_at,clock_out_at,computed_minutes,status")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .order("clock_in_at", { ascending: false })
        .limit(15),
      supabase
        .from("gts_os_daily_reports")
        .select("id,technician_name,job_reference,work_date,work_summary,hours_worked,issues_concerns,materials_needed,signature_name,submitted_at")
        .eq("organization_id", organizationId)
        .eq("user_id", userId)
        .order("submitted_at", { ascending: false })
        .limit(15),
      supabase.rpc("gts_os_technician_dispatch_feed", {
        target_organization_id: organizationId,
      }),
      supabase
        .from("gts_os_leave_requests")
        .select("id,start_date,end_date,reason,status")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(15),
      supabase
        .from("gts_os_shift_tasks")
        .select("id,assignment_group_id,assigned_employee_id,description,sort_order,is_completed,completed_at,completed_by_user_id,completed_by_employee_id,completed_by_name,revision,is_archived,created_at,updated_at")
        .eq("organization_id", organizationId)
        .eq("is_archived", false)
        .order("sort_order", { ascending: true }),
    ]);
    if (teQ.data) setTimeEntries(teQ.data as TimeEntryRow[]);
    if (drQ.data) setReports(drQ.data as DailyReportRow[]);
    if (shQ.data && typeof shQ.data === "object" && "shifts" in (shQ.data as Record<string, unknown>)) {
      const feed = shQ.data as { shifts?: MyShiftRow[] };
      setShifts(Array.isArray(feed.shifts) ? feed.shifts : []);
    } else if (Array.isArray(shQ.data)) {
      setShifts(shQ.data as MyShiftRow[]);
    }
    if (lvQ.data) setLeaves(lvQ.data as MyLeaveRow[]);
    if (!taskQ.error && Array.isArray(taskQ.data)) setShiftTasks(taskQ.data as ShiftTaskRow[]);
  }, [organizationId, userId]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (!active) return;
      await loadPortalData();
    })();
    return () => {
      active = false;
    };
  }, [loadPortalData, activeTab]);

  const activeEntry = timeEntries.find((e) => !e.clock_out_at) ?? null;

  async function captureOptInCoords(): Promise<{ lat: number | null; lng: number | null }> {
    if (!locationConsent || typeof navigator === "undefined" || !navigator.geolocation) {
      return { lat: null, lng: null };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }),
        () => resolve({ lat: null, lng: null }),
        { enableHighAccuracy: false, timeout: 4000 },
      );
    });
  }

  async function handleClockIn() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const coords = await captureOptInCoords();
      const order = workOrders.find((o) => o.id === selectedOrderId);
      const jobRef = entryType === "shop" ? "SHOP" : order ? `${order.code} · ${order.site_name}` : "GENERAL";
      const supabase = createSupabaseBrowserClient();
      const { error: rpcErr } = await supabase.rpc("gts_os_clock_in", {
        target_organization_id: organizationId,
        target_entry_type: entryType,
        target_work_order_id: entryType === "project" && selectedOrderId ? selectedOrderId : null,
        target_job_reference: jobRef,
        target_lat: coords.lat,
        target_lng: coords.lng,
        target_location_consent: locationConsent,
      });
      if (rpcErr) throw rpcErr;
      await loadPortalData();
      setNotice(`Clocked in on ${jobRef}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clock in right now.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClockOut() {
    if (!activeEntry) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const coords = await captureOptInCoords();
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_clock_out", {
        target_organization_id: organizationId,
        target_time_entry_id: activeEntry.id,
        target_break_minutes: Math.max(0, Number(breakMinutes || "0")),
        target_lat: coords.lat,
        target_lng: coords.lng,
        target_location_consent: locationConsent,
      });
      if (rpcErr) throw rpcErr;
      await loadPortalData();
      const res = data as { computed_minutes?: number };
      setNotice(`Clocked out cleanly (${res?.computed_minutes ?? 0} minutes recorded).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not clock out right now.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitDailyReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    try {
      const orderId = String(form.get("work_order_id") || "");
      const order = workOrders.find((o) => o.id === orderId);
      const jobRef = String(form.get("job_reference") || "").trim() || (order ? `${order.code} · ${order.site_name}` : "");
      if (jobRef.length < 2) throw new Error("Choose a job or enter the job number.");
      const supabase = createSupabaseBrowserClient();
      const { error: insErr } = await supabase.from("gts_os_daily_reports").insert({
        organization_id: organizationId,
        user_id: userId,
        technician_name: displayName,
        work_order_id: orderId || null,
        job_reference: jobRef,
        work_date: String(form.get("work_date") || new Date().toISOString().slice(0, 10)),
        hours_worked: Number(form.get("hours_worked") || "8"),
        work_summary: String(form.get("work_summary") || "").trim(),
        issues_concerns: String(form.get("issues_concerns") || "").trim(),
        materials_needed: String(form.get("materials_needed") || "").trim(),
        signature_name: String(form.get("signature_name") || "").trim(),
      });
      if (insErr) throw insErr;
      await loadPortalData();
      setNotice("Signed Daily Job Report submitted and archived for management review.");
      setWorkSummary("");
      formEl.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit daily report.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitTimeOff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: rpcErr } = await supabase.rpc("gts_os_submit_time_off", {
        target_organization_id: organizationId,
        target_start_date: String(form.get("start_date")),
        target_end_date: String(form.get("end_date")),
        target_reason: String(form.get("reason") || "").trim(),
      });
      if (rpcErr) throw rpcErr;
      await loadPortalData();
      setNotice("Time-off request submitted to management.");
      formEl.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit time-off request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-stack" style={{ marginTop: 12 }}>
      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {notice && <div className="team-success-note" role="status">{notice}</div>}

      {activeTab === "clock" && (
        <div className="hub-stack">
          <div className="pipeline-card">
            <span className="team-kicker">TIMEKEEPING · CLOCK IN / OUT</span>
            {activeEntry ? (
              <div className="hub-stack" style={{ marginTop: 12 }}>
                <div className="team-success-note">
                  Currently clocked in on <strong>{activeEntry.job_reference}</strong> since{" "}
                  {new Date(activeEntry.clock_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
                </div>
                <label className="onboarding-field">
                  <span>UNPAID BREAK MINUTES (OPTIONAL)</span>
                  <input type="number" min="0" max="120" value={breakMinutes} onChange={(e) => setBreakMinutes(e.target.value)} />
                </label>
                <label className="site-plan-required-toggle">
                  <input type="checkbox" checked={locationConsent} onChange={(e) => setLocationConsent(e.target.checked)} />
                  <span>Include my current location at clock-out (strictly optional — never tracked outside work sessions)</span>
                </label>
                <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleClockOut()}>
                  Clock Out Now <span>→</span>
                </button>
              </div>
            ) : (
              <div className="hub-stack" style={{ marginTop: 12 }}>
                <div className="form-grid">
                  <label className="onboarding-field">
                    <span>WORK TYPE</span>
                    <select value={entryType} onChange={(e) => setEntryType(e.target.value as typeof entryType)}>
                      <option value="project">Assigned Project</option>
                      <option value="service_call">Service Call</option>
                      <option value="shop">Shop / Non-Project Labor</option>
                    </select>
                  </label>
                  {entryType === "project" && (
                    <label className="onboarding-field">
                      <span>JOB / WORK ORDER</span>
                      <select value={selectedOrderId} onChange={(e) => setSelectedOrderId(e.target.value)}>
                        <option value="">General project work</option>
                        {workOrders.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.site_name}</option>)}
                      </select>
                    </label>
                  )}
                </div>
                <label className="site-plan-required-toggle">
                  <input type="checkbox" checked={locationConsent} onChange={(e) => setLocationConsent(e.target.checked)} />
                  <span>Include my current location at clock-in (strictly optional — never tracked outside work sessions)</span>
                </label>
                <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleClockIn()}>
                  Clock In Now <span>→</span>
                </button>
              </div>
            )}
          </div>

          <div className="manager-order-list">
            {timeEntries.map((entry) => (
              <div className="pipeline-row" key={entry.id}>
                <div>
                  <strong>{entry.job_reference}</strong>
                  <small>
                    {entry.work_date} · In {new Date(entry.clock_in_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                    {entry.clock_out_at ? ` · Out ${new Date(entry.clock_out_at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} (${entry.computed_minutes} min)` : " · Active"}
                  </small>
                </div>
                <span className="step-count">{entry.status.toUpperCase()}</span>
              </div>
            ))}
          </div>
          <TimesheetRevisionPanel organizationId={organizationId} mode="technician" />
        </div>
      )}

      {activeTab === "report" && (
        <div className="hub-stack">
          <form className="onboarding-form pipeline-card" onSubmit={handleSubmitDailyReport}>
            <span className="team-kicker">DAILY JOB REPORT · ELECTRONIC SIGNATURE</span>
            <div className="form-grid">
              <label className="onboarding-field">
                <span>ASSIGNED JOB (OPTIONAL)</span>
                <select name="work_order_id" defaultValue={workOrders[0]?.id ?? ""}>
                  <option value="">Enter job # manually below</option>
                  {workOrders.map((o) => <option key={o.id} value={o.id}>{o.code} · {o.site_name}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>JOB / TICKET NUMBER</span>
                <input name="job_reference" placeholder="WO-2026-1048" />
              </label>
              <label className="onboarding-field">
                <span>DATE OF WORK</span>
                <input name="work_date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)} />
              </label>
              <label className="onboarding-field">
                <span>HOURS WORKED</span>
                <input name="hours_worked" type="number" step="0.25" min="0.25" max="24" required defaultValue="8" />
              </label>
              <label className="onboarding-field field-wide">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span>DESCRIPTION OF WORK PERFORMED</span>
                  {shiftTasks.some((t) => t.is_completed) && (
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto", padding: "0 10px", height: 28, minHeight: 28, fontSize: 11.5 }}
                      onClick={() => {
                        const summaryText = formatCompletedTasksForDailyReport(shiftTasks);
                        if (!summaryText) return;
                        setWorkSummary((prev) => (prev.trim() ? `${prev.trim()}\n\n${summaryText}` : summaryText));
                      }}
                    >
                      + Insert Completed Shift Tasks
                    </button>
                  )}
                </div>
                <textarea
                  name="work_summary"
                  required
                  minLength={5}
                  maxLength={3000}
                  value={workSummary}
                  onChange={(e) => setWorkSummary(e.target.value)}
                  placeholder="Summarize what you completed on site today."
                />
              </label>
              <label className="onboarding-field field-wide">
                <span>OUTSTANDING ISSUES OR CONCERNS (OPTIONAL)</span>
                <textarea name="issues_concerns" maxLength={1500} placeholder="Any blockers, site delays, or follow-up items." />
              </label>
              <label className="onboarding-field field-wide">
                <span>ADDITIONAL MATERIALS NEEDED (OPTIONAL — NOTIFIES PM)</span>
                <textarea name="materials_needed" maxLength={1500} placeholder="List any parts, cable, or hardware needed for tomorrow." />
              </label>
              <label className="onboarding-field field-wide">
                <span>ELECTRONIC SIGNATURE (TYPE YOUR FULL NAME)</span>
                <input name="signature_name" required minLength={2} maxLength={120} defaultValue={displayName} />
              </label>
            </div>
            <button className="inline-primary" type="submit" disabled={busy}>
              Sign &amp; Submit Daily Job Report <span>→</span>
            </button>
          </form>

          <div className="manager-order-list">
            {reports.map((rep) => (
              <div className="pipeline-row" key={rep.id}>
                <div>
                  <strong>{rep.job_reference} · {rep.work_date} ({rep.hours_worked} hrs)</strong>
                  <small>Signed by {rep.signature_name} · {rep.work_summary.slice(0, 90)}</small>
                </div>
                <button
                  type="button"
                  className="secondary-inline-btn"
                  onClick={() =>
                    openDailyReportPdf({
                      technicianName: rep.technician_name,
                      jobReference: rep.job_reference,
                      workDate: rep.work_date,
                      hoursWorked: Number(rep.hours_worked),
                      workSummary: rep.work_summary,
                      issuesConcerns: rep.issues_concerns,
                      materialsNeeded: rep.materials_needed,
                      signatureName: rep.signature_name,
                      submittedAt: rep.submitted_at,
                      origin: window.location.origin,
                    })
                  }
                >
                  Signed PDF ↓
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === "schedule" && (
        <div className="manager-order-list">
          {shifts.map((s) => {
            const groupId = s.assignment_group_id || s.id;
            const myShiftTasks = shiftTasks.filter((t) => t.assignment_group_id === groupId && !t.is_archived);
            const isLocked = ["cancelled", "called_out", "completed"].includes(s.status ?? "");
            const mapsHref = s.site_address
              ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.site_address)}`
              : null;
            return (
              <div className="pipeline-card tech-dispatch-card" key={s.id}>
                <div className="tech-dispatch-head">
                  <div>
                    <span className="team-kicker">
                      {s.customer_name || s.assignment_type.replaceAll("_", " ").toUpperCase()}
                      {s.priority && s.priority !== "routine" ? ` · ${s.priority.toUpperCase()}` : ""}
                    </span>
                    <strong className="tech-dispatch-title">
                      {s.shift_date} · {s.site_name || s.work_order_code}
                    </strong>
                    <div className="tech-dispatch-time">
                      {s.start_time} – {s.end_time} · {s.work_order_code}
                    </div>
                  </div>
                  <span className="step-count">
                    {isLocked ? (s.status || "LOCKED").toUpperCase() : "PUBLISHED"}
                  </span>
                </div>

                {(s.site_address || s.poc_name || s.scope_summary || s.access_instructions) && (
                  <div className="tech-dispatch-details">
                    {s.site_address && (
                      <div className="tech-dispatch-row">
                        <span className="tech-dispatch-label">SITE ADDRESS</span>
                        <strong>{s.site_address}</strong>
                      </div>
                    )}
                    {s.poc_name && (
                      <div className="tech-dispatch-row">
                        <span className="tech-dispatch-label">POINT OF CONTACT</span>
                        <strong>
                          {s.poc_name}
                          {s.poc_phone ? ` · ${s.poc_phone}` : ""}
                          {s.poc_email ? ` · ${s.poc_email}` : ""}
                        </strong>
                      </div>
                    )}
                    {s.scope_summary && (
                      <div className="tech-dispatch-row">
                        <span className="tech-dispatch-label">SCOPE OF WORK</span>
                        <p>{s.scope_summary}</p>
                      </div>
                    )}
                    {s.access_instructions && (
                      <div className="tech-dispatch-row">
                        <span className="tech-dispatch-label">SITE ACCESS</span>
                        <p>{s.access_instructions}</p>
                      </div>
                    )}
                  </div>
                )}

                {(mapsHref || s.poc_phone || s.poc_email) && (
                  <div className="pipeline-row-actions">
                    {mapsHref && (
                      <a className="secondary-inline-btn" href={mapsHref} target="_blank" rel="noopener noreferrer">
                        Open Directions ↗
                      </a>
                    )}
                    {s.poc_phone && (
                      <a className="secondary-inline-btn" href={`tel:${s.poc_phone.replace(/[^+\d]/g, "")}`}>
                        Call {s.poc_name || "POC"}
                      </a>
                    )}
                    {s.poc_email && (
                      <a className="secondary-inline-btn" href={`mailto:${s.poc_email}`}>
                        Email POC
                      </a>
                    )}
                  </div>
                )}

                {myShiftTasks.length > 0 && (
                  <ShiftTaskChecklist
                    mode="technician"
                    organizationId={organizationId}
                    assignmentGroupId={groupId}
                    initialTasks={myShiftTasks}
                    locked={isLocked}
                    currentUserId={userId}
                    onTasksChanged={(updated) => {
                      setShiftTasks((prev) => [
                        ...prev.filter((t) => t.assignment_group_id !== groupId),
                        ...updated,
                      ]);
                    }}
                  />
                )}
              </div>
            );
          })}
          {shifts.length === 0 && (
            <div className="team-empty">
              <strong>No published assignments yet.</strong>
              <p>When a project or service manager publishes a verified assignment for you, full site details and tasks will appear here automatically.</p>
            </div>
          )}
        </div>
      )}

      {activeTab === "timeoff" && (
        <div className="hub-stack">
          <form className="onboarding-form pipeline-card" onSubmit={handleSubmitTimeOff}>
            <span className="team-kicker">REQUEST TIME OFF</span>
            <div className="form-grid">
              <label className="onboarding-field">
                <span>START DATE</span>
                <input name="start_date" type="date" required />
              </label>
              <label className="onboarding-field">
                <span>END DATE</span>
                <input name="end_date" type="date" required />
              </label>
              <label className="onboarding-field field-wide">
                <span>NOTE (OPTIONAL)</span>
                <input name="reason" maxLength={240} placeholder="Vacation, appointment, or personal day" />
              </label>
            </div>
            <button className="inline-primary" type="submit" disabled={busy}>
              Submit Time-Off Request <span>→</span>
            </button>
          </form>

          <div className="manager-order-list">
            {leaves.map((lv) => (
              <div className="pipeline-row" key={lv.id}>
                <div>
                  <strong>{lv.start_date} to {lv.end_date}</strong>
                  <small>{lv.reason || "Time-off request"}</small>
                </div>
                <span className="step-count">{lv.status.toUpperCase()}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
