"use client";

import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import AddressAutocomplete from "./AddressAutocomplete";

export type ServiceCallRow = {
  id: string;
  customer_id: string;
  ticket_number: string;
  title: string;
  description: string;
  severity: string;
  site_address: string;
  assigned_to: string | null;
  scheduled_for: string | null;
  is_warranty: boolean;
  billable: boolean;
  return_visit_required: boolean;
  status: string;
  created_at: string;
};

type CustomerOption = { id: string; name: string; billing_address: string };
type TechOption = { user_id: string; display_name: string };

const FRIENDLY_STATUS: Record<string, string> = {
  received: "Received",
  pending_scheduling: "Pending Scheduling",
  scheduled: "Scheduled",
  in_progress: "In Progress",
  pending_materials: "Pending Materials",
  return_visit: "Return Visit Needed",
  completed: "Work Completed",
  ready_for_billing: "Ready for Billing",
  billed_closed: "Billed / Closed",
  open: "Open",
  dispatched: "Dispatched",
  resolved: "Resolved",
};

export default function ServiceCallsPanel({
  organizationId,
  customers,
  technicians,
  initialCalls,
  onChanged,
}: {
  organizationId: string;
  customers: CustomerOption[];
  technicians: TechOption[];
  initialCalls: ServiceCallRow[];
  onChanged?: () => Promise<void> | void;
}) {
  const [calls, setCalls] = useState<ServiceCallRow[]>(initialCalls);
  const [showForm, setShowForm] = useState(initialCalls.length === 0);
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  async function refreshCalls() {
    const supabase = createSupabaseBrowserClient();
    const { data } = await supabase
      .from("gts_os_service_requests")
      .select("id,customer_id,ticket_number,title,description,severity,site_address,assigned_to,scheduled_for,is_warranty,billable,return_visit_required,status,created_at")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false });
    if (data) setCalls(data as ServiceCallRow[]);
    if (onChanged) await onChanged();
  }

  async function handleCreateCall(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId) {
      setError("Choose a customer first.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_create_service_call", {
        target_organization_id: organizationId,
        target_customer_id: customerId,
        target_title: String(form.get("title") || "").trim(),
        target_description: String(form.get("description") || "").trim(),
        target_severity: String(form.get("severity") || "routine"),
        target_site_address: String(form.get("site_address") || "").trim(),
        target_assigned_to: String(form.get("assigned_to") || "") || null,
        target_scheduled_for: String(form.get("scheduled_for") || "") || null,
        target_is_warranty: form.get("is_warranty") === "on",
        target_billable: form.get("is_warranty") !== "on",
      });
      if (rpcErr) throw rpcErr;
      await refreshCalls();
      const res = data as { ticket_number?: string };
      setNotice(`Service ticket ${res?.ticket_number ?? ""} created.`);
      setShowForm(false);
      formEl.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create service ticket.");
    } finally {
      setBusy(false);
    }
  }

  async function updateStatus(callId: string, nextStatus: string) {
    setBusy(true);
    setError("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updErr } = await supabase
        .from("gts_os_service_requests")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", callId);
      if (updErr) throw updErr;
      await refreshCalls();
      setNotice(`Service ticket updated to ${FRIENDLY_STATUS[nextStatus] ?? nextStatus}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update service ticket.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-stack">
      <header className="hub-hero">
        <div>
          <span className="team-kicker">INDEPENDENT SERVICE CALLS</span>
          <h1>Service Tickets</h1>
          <p>Dispatch troubleshooting, maintenance, and warranty calls independently from full installation projects.</p>
        </div>
        <button type="button" className="inline-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Close Form" : "+ New Service Call"}
        </button>
      </header>

      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {notice && <div className="team-success-note" role="status">{notice}</div>}

      {showForm && (
        <form className="onboarding-form pipeline-card" onSubmit={handleCreateCall}>
          <span className="team-kicker">CREATE SERVICE TICKET</span>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>CUSTOMER</span>
              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)} required>
                <option value="">Choose customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <label className="onboarding-field">
              <span>PRIORITY</span>
              <select name="severity" defaultValue="routine">
                <option value="routine">Routine</option>
                <option value="priority">Priority</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>ISSUE SUMMARY</span>
              <input name="title" required minLength={2} maxLength={160} placeholder="Door controller offline at rear entry" />
            </label>
            <label className="onboarding-field">
              <span>SITE ADDRESS (MAPS SEARCH)</span>
              <AddressAutocomplete name="site_address" maxLength={240} placeholder="Search school, business, or street address..." />
            </label>
            <label className="onboarding-field">
              <span>ASSIGN TECHNICIAN (OPTIONAL)</span>
              <select name="assigned_to" defaultValue="">
                <option value="">Assign later</option>
                {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
              </select>
            </label>
            <label className="onboarding-field">
              <span>SCHEDULE DATE (OPTIONAL)</span>
              <input name="scheduled_for" type="date" />
            </label>
            <label className="onboarding-field field-wide">
              <span>REPORTED ISSUE DETAILS</span>
              <textarea name="description" required maxLength={5000} rows={4} style={{ minHeight: "110px", resize: "vertical" }} placeholder="Describe what the customer reported and any site access instructions." />
            </label>
          </div>
          <label className="site-plan-required-toggle">
            <input type="checkbox" name="is_warranty" />
            <span>Warranty service call (non-billable)</span>
          </label>
          <button className="inline-primary" type="submit" disabled={busy || !customerId}>
            Create service ticket <span>→</span>
          </button>
        </form>
      )}

      <div className="manager-order-list">
        {calls.map((call) => {
          const cust = customers.find((c) => c.id === call.customer_id);
          const tech = technicians.find((t) => t.user_id === call.assigned_to);
          return (
            <div className="pipeline-row pipeline-row-stack" key={call.id}>
              <div className="pipeline-row-head">
                <div>
                  <strong>{call.ticket_number} · {call.title || call.description.slice(0, 60)}</strong>
                  <small>
                    {cust?.name ?? "Customer"} · {call.severity.toUpperCase()} · {call.is_warranty ? "Warranty" : "Billable"}
                    {tech ? ` · Tech: ${tech.display_name}` : " · Unassigned"}
                    {call.scheduled_for ? ` · ${call.scheduled_for}` : ""}
                  </small>
                </div>
                <span className="step-count">{FRIENDLY_STATUS[call.status] ?? call.status}</span>
              </div>
              <div className="pipeline-row-actions">
                {call.status !== "in_progress" && call.status !== "completed" && call.status !== "billed_closed" && (
                  <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void updateStatus(call.id, "in_progress")}>
                    Start Work
                  </button>
                )}
                {call.status !== "completed" && call.status !== "ready_for_billing" && call.status !== "billed_closed" && (
                  <button type="button" className="inline-primary" disabled={busy} onClick={() => void updateStatus(call.id, "completed")}>
                    Mark Completed →
                  </button>
                )}
                {call.status === "completed" && (
                  <button type="button" className="inline-primary" disabled={busy} onClick={() => void updateStatus(call.id, call.is_warranty ? "billed_closed" : "ready_for_billing")}>
                    {call.is_warranty ? "Close Warranty Call →" : "Send to Billing →"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {calls.length === 0 && !showForm && (
          <div className="team-empty">
            <strong>No service tickets yet.</strong>
            <p>Click “+ New Service Call” to log and dispatch a customer service ticket.</p>
          </div>
        )}
      </div>
    </div>
  );
}
