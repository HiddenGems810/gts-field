"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type RevisionRow = {
  id: string;
  time_entry_id: string;
  user_id: string;
  status: "pending" | "approved" | "denied" | "withdrawn";
  original_clock_in: string;
  original_clock_out: string | null;
  original_break_minutes: number;
  requested_clock_in: string;
  requested_clock_out: string;
  requested_break_minutes: number;
  reason: string;
  review_notes: string;
  created_at: string;
};

type TimeEntryRow = {
  id: string;
  clock_in_at: string;
  clock_out_at: string | null;
  break_minutes: number;
  job_reference: string | null;
};

type Props = {
  organizationId: string;
  mode: "technician" | "admin";
};

function fmtTime(iso: string | null) {
  if (!iso) return "Open";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function toLocalInput(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function TimesheetRevisionPanel({ organizationId, mode }: Props) {
  const [revisions, setRevisions] = useState<RevisionRow[]>([]);
  const [entries, setEntries] = useState<TimeEntryRow[]>([]);
  const [selectedEntryId, setSelectedEntryId] = useState("");
  const [reqIn, setReqIn] = useState("");
  const [reqOut, setReqOut] = useState("");
  const [reqBreak, setReqBreak] = useState("0");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    const supabase = createSupabaseBrowserClient();
    const { data: revData } = await supabase
      .from("gts_os_timesheet_revisions")
      .select("id,time_entry_id,user_id,status,original_clock_in,original_clock_out,original_break_minutes,requested_clock_in,requested_clock_out,requested_break_minutes,reason,review_notes,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false })
      .limit(30);
    setRevisions((revData ?? []) as RevisionRow[]);

    if (mode === "technician") {
      const { data: teData } = await supabase
        .from("gts_os_time_entries")
        .select("id,clock_in_at,clock_out_at,break_minutes,job_reference")
        .eq("organization_id", organizationId)
        .order("clock_in_at", { ascending: false })
        .limit(15);
      setEntries((teData ?? []) as TimeEntryRow[]);
    }
  }, [organizationId, mode]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supabase = createSupabaseBrowserClient();
      const { data: revData } = await supabase
        .from("gts_os_timesheet_revisions")
        .select("id,time_entry_id,user_id,status,original_clock_in,original_clock_out,original_break_minutes,requested_clock_in,requested_clock_out,requested_break_minutes,reason,review_notes,created_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false })
        .limit(30);
      if (cancelled) return;
      setRevisions((revData ?? []) as RevisionRow[]);

      if (mode === "technician") {
        const { data: teData } = await supabase
          .from("gts_os_time_entries")
          .select("id,clock_in_at,clock_out_at,break_minutes,job_reference")
          .eq("organization_id", organizationId)
          .order("clock_in_at", { ascending: false })
          .limit(15);
        if (!cancelled) setEntries((teData ?? []) as TimeEntryRow[]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [organizationId, mode]);

  async function handleSubmitRevision(e: FormEvent) {
    e.preventDefault();
    if (!selectedEntryId || !reqIn || !reqOut || reason.trim().length < 3) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_request_timesheet_revision", {
        target_organization_id: organizationId,
        target_time_entry_id: selectedEntryId,
        target_requested_clock_in: new Date(reqIn).toISOString(),
        target_requested_clock_out: new Date(reqOut).toISOString(),
        target_requested_break_minutes: Math.max(0, Number.parseInt(reqBreak, 10) || 0),
        target_reason: reason.trim(),
      });
      if (error) throw new Error(error.message);
      setSelectedEntryId("");
      setReason("");
      setMsg("Timesheet revision request submitted for Admin approval.");
      await load();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not submit revision request.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(revisionId: string, decision: "approved" | "denied") {
    const notes = window.prompt(decision === "denied" ? "Reason for denying this revision:" : "Optional approval note:") ?? "";
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_review_timesheet_revision", {
        target_organization_id: organizationId,
        target_revision_id: revisionId,
        target_decision: decision,
        target_review_notes: notes,
      });
      if (error) throw new Error(error.message);
      setMsg(decision === "approved" ? "Revision approved — timesheet and job labor totals updated." : "Revision request denied.");
      await load();
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not review revision request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="pipeline-section" style={{ marginTop: "20px" }}>
      <div className="step-panel-heading">
        <span className="team-kicker">
          {mode === "technician" ? "REQUEST TIMESHEET REVISION" : "PENDING TIMESHEET REVISION APPROVALS"}
        </span>
      </div>
      {err && <p className="form-message" role="alert">{err}</p>}
      {msg && <p className="form-message" role="status">{msg}</p>}

      {mode === "technician" && (
        <form className="pipeline-form" onSubmit={handleSubmitRevision}>
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>SELECT TIME ENTRY</span>
              <select
                value={selectedEntryId}
                onChange={(e) => {
                  const id = e.target.value;
                  setSelectedEntryId(id);
                  const found = entries.find((x) => x.id === id);
                  if (found) {
                    setReqIn(toLocalInput(found.clock_in_at));
                    setReqOut(toLocalInput(found.clock_out_at ?? new Date().toISOString()));
                    setReqBreak(String(found.break_minutes ?? 0));
                  }
                }}
                required
              >
                <option value="">Choose a recorded shift…</option>
                {entries.map((en) => (
                  <option key={en.id} value={en.id}>
                    {fmtTime(en.clock_in_at)} → {fmtTime(en.clock_out_at)} {en.job_reference ? `(${en.job_reference})` : ""}
                  </option>
                ))}
              </select>
            </label>
            <label className="onboarding-field">
              <span>CORRECTED BREAK (MINUTES)</span>
              <input type="number" min="0" max="480" value={reqBreak} onChange={(e) => setReqBreak(e.target.value)} />
            </label>
            <label className="onboarding-field">
              <span>CORRECTED CLOCK IN</span>
              <input type="datetime-local" value={reqIn} onChange={(e) => setReqIn(e.target.value)} required />
            </label>
            <label className="onboarding-field">
              <span>CORRECTED CLOCK OUT</span>
              <input type="datetime-local" value={reqOut} onChange={(e) => setReqOut(e.target.value)} required />
            </label>
          </div>
          <label className="onboarding-field">
            <span>REASON FOR REVISION</span>
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Forgot to clock out after site walkthrough" required minLength={3} maxLength={500} />
          </label>
          <button type="submit" className="inline-primary" disabled={busy || !selectedEntryId}>
            Submit Revision for Admin Approval
          </button>
        </form>
      )}

      <div className="manager-order-list" style={{ marginTop: "12px" }}>
        {revisions.map((r) => (
          <div className="pipeline-row" key={r.id}>
            <div>
              <strong>
                {r.status.toUpperCase()} · {fmtTime(r.requested_clock_in)} → {fmtTime(r.requested_clock_out)}
              </strong>
              <small>
                Original: {fmtTime(r.original_clock_in)} → {fmtTime(r.original_clock_out)} · Reason: {r.reason}
                {r.review_notes ? ` · Note: ${r.review_notes}` : ""}
              </small>
            </div>
            {mode === "admin" && r.status === "pending" && (
              <div style={{ display: "flex", gap: "8px" }}>
                <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleReview(r.id, "approved")}>
                  Approve
                </button>
                <button type="button" className="review-return" disabled={busy} onClick={() => void handleReview(r.id, "denied")}>
                  Deny
                </button>
              </div>
            )}
          </div>
        ))}
        {revisions.length === 0 && (
          <div className="team-empty">
            <strong>No timesheet revision requests.</strong>
            <p>{mode === "technician" ? "Select a shift above if you need an admin to adjust your recorded hours." : "Technician time correction requests will appear here for approval."}</p>
          </div>
        )}
      </div>
    </section>
  );
}
