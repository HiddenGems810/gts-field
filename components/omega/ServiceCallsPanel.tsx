"use client";

import { FormEvent, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { evaluateServiceTicketReadiness, resolveContactHierarchy } from "@/lib/operational-readiness";
import { parseMultilineTaskPaste } from "@/lib/shift-tasks";
import AddressAutocomplete from "./AddressAutocomplete";
import type { CustomerLocationRow } from "./CustomerProfilePanel";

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
  poc_name?: string;
  poc_phone?: string;
  poc_email?: string;
  access_instructions?: string;
  tasks?: string[];
};

type CustomerOption = {
  id: string;
  name: string;
  billing_address: string;
  contact_name?: string;
  contact_phone?: string;
  contact_email?: string;
};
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
  locations = [],
  technicians,
  initialCalls,
  onChanged,
}: {
  organizationId: string;
  customers: CustomerOption[];
  locations?: CustomerLocationRow[];
  technicians: TechOption[];
  initialCalls: ServiceCallRow[];
  onChanged?: () => Promise<void> | void;
}) {
  const [calls, setCalls] = useState<ServiceCallRow[]>(initialCalls);
  const [showForm, setShowForm] = useState(initialCalls.length === 0);
  const [customerId, setCustomerId] = useState(customers[0]?.id ?? "");
  const [locationId, setLocationId] = useState("");
  const [siteAddress, setSiteAddress] = useState("");
  const [pocName, setPocName] = useState("");
  const [pocPhone, setPocPhone] = useState("");
  const [pocEmail, setPocEmail] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [tasksRaw, setTasksRaw] = useState("");
  const [severity, setSeverity] = useState<"routine" | "priority" | "urgent">("routine");
  const [accessInstructions, setAccessInstructions] = useState("");
  const [assignedTo, setAssignedTo] = useState("");
  const [scheduledFor, setScheduledFor] = useState("");
  const [isWarranty, setIsWarranty] = useState(false);

  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  // Inline edit state for existing / "Information Needed" tickets
  const [editingCallId, setEditingCallId] = useState<string | null>(null);
  const [editLocationId, setEditLocationId] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editPocName, setEditPocName] = useState("");
  const [editPocPhone, setEditPocPhone] = useState("");
  const [editPocEmail, setEditPocEmail] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editTasksRaw, setEditTasksRaw] = useState("");
  const [editSeverity, setEditSeverity] = useState<"routine" | "priority" | "urgent">("routine");
  const [editAccess, setEditAccess] = useState("");
  const [editAssignedTo, setEditAssignedTo] = useState("");
  const [editScheduledFor, setEditScheduledFor] = useState("");

  const customerLocations = useMemo(
    () => locations.filter((l) => l.customer_id === customerId && l.active),
    [locations, customerId],
  );

  const selectedCustomer = customers.find((c) => c.id === customerId) ?? null;
  const selectedLocation = customerLocations.find((l) => l.id === locationId) ?? null;

  const resolvedPoc = useMemo(
    () =>
      resolveContactHierarchy({
        explicit: { name: pocName, phone: pocPhone, email: pocEmail },
        location: selectedLocation
          ? {
              name: selectedLocation.site_contact_name,
              phone: selectedLocation.site_contact_phone,
              email: selectedLocation.site_contact_email,
            }
          : null,
        customer: selectedCustomer
          ? {
              name: selectedCustomer.contact_name,
              phone: selectedCustomer.contact_phone,
              email: selectedCustomer.contact_email,
            }
          : null,
      }),
    [pocName, pocPhone, pocEmail, selectedLocation, selectedCustomer],
  );

  const parsedTasks = useMemo(() => parseMultilineTaskPaste(tasksRaw), [tasksRaw]);

  const readiness = useMemo(
    () =>
      evaluateServiceTicketReadiness({
        customerId,
        siteAddress,
        title,
        pocName: pocName.trim(),
        pocPhone: pocPhone.trim(),
        pocEmail: pocEmail.trim(),
        description,
        tasks: parsedTasks,
      }),
    [customerId, siteAddress, title, pocName, pocPhone, pocEmail, description, parsedTasks],
  );

  function handleCustomerChange(nextCustomerId: string) {
    setCustomerId(nextCustomerId);
    // Reset incompatible site & contact overrides when customer changes (REQ-CL-13A)
    setLocationId("");
    setSiteAddress("");
    setPocName("");
    setPocPhone("");
    setPocEmail("");
    setAccessInstructions("");
  }

  function handleLocationChange(nextLocId: string) {
    setLocationId(nextLocId);
    const loc = customerLocations.find((l) => l.id === nextLocId);
    if (!loc) return;
    const formatted = [loc.address, loc.city, loc.state, loc.postal_code].filter(Boolean).join(", ");
    setSiteAddress(formatted);
    if (loc.site_contact_name) setPocName(loc.site_contact_name);
    if (loc.site_contact_phone) setPocPhone(loc.site_contact_phone);
    if (loc.site_contact_email) setPocEmail(loc.site_contact_email);
    if (loc.site_notes) setAccessInstructions(loc.site_notes);
  }

  function applyCustomerContact() {
    if (!selectedCustomer) return;
    if (selectedCustomer.contact_name) setPocName(selectedCustomer.contact_name);
    if (selectedCustomer.contact_phone) setPocPhone(selectedCustomer.contact_phone);
    if (selectedCustomer.contact_email) setPocEmail(selectedCustomer.contact_email);
  }

  async function refreshCalls() {
    const supabase = createSupabaseBrowserClient();
    const { data } = await supabase
      .from("gts_os_service_requests")
      .select("*")
      .eq("organization_id", organizationId)
      .order("created_at", { ascending: false });
    if (data) setCalls(data as ServiceCallRow[]);
    if (onChanged) await onChanged();
  }

  function startEditingCall(call: ServiceCallRow) {
    setEditingCallId(call.id);
    setEditLocationId("");
    setEditAddress(call.site_address ?? "");
    setEditPocName(call.poc_name ?? "");
    setEditPocPhone(call.poc_phone ?? "");
    setEditPocEmail(call.poc_email ?? "");
    setEditTitle(call.title ?? "");
    setEditDescription(call.description ?? "");
    setEditTasksRaw(Array.isArray(call.tasks) ? call.tasks.join("\n") : "");
    setEditSeverity(call.severity === "urgent" || call.severity === "priority" ? call.severity : "routine");
    setEditAccess(call.access_instructions ?? "");
    setEditAssignedTo(call.assigned_to ?? "");
    setEditScheduledFor(call.scheduled_for ?? "");
    setError("");
    setNotice("");
  }

  async function handleSaveEditCall(event: FormEvent, call: ServiceCallRow) {
    event.preventDefault();
    const editTasks = parseMultilineTaskPaste(editTasksRaw);
    const check = evaluateServiceTicketReadiness({
      customerId: call.customer_id,
      siteAddress: editAddress,
      title: editTitle,
      pocName: editPocName,
      pocPhone: editPocPhone,
      pocEmail: editPocEmail,
      description: editDescription,
      tasks: editTasks,
    });
    if (!check.ready) {
      setError(`Complete the required job information before saving: ${check.missing.join(", ")}.`);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error: updErr } = await supabase
        .from("gts_os_service_requests")
        .update({
          title: editTitle.trim(),
          subject: editTitle.trim(),
          description: editDescription.trim(),
          severity: editSeverity,
          site_address: editAddress.trim(),
          location_id: editLocationId || null,
          poc_name: editPocName.trim(),
          poc_phone: editPocPhone.trim(),
          poc_email: editPocEmail.trim(),
          access_instructions: editAccess.trim(),
          tasks: editTasks,
          assigned_to: editAssignedTo || null,
          scheduled_for: editScheduledFor || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", call.id)
        .eq("organization_id", organizationId);
      if (updErr) throw updErr;
      await refreshCalls();
      setEditingCallId(null);
      setNotice(`Service ticket ${call.ticket_number} updated with complete dispatch information.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update service ticket.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateCall(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!readiness.ready) {
      setError(`Complete the required job information before creating this ticket: ${readiness.missing.join(", ")}.`);
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error: rpcErr } = await supabase.rpc("gts_os_create_service_call", {
        target_organization_id: organizationId,
        target_customer_id: customerId,
        target_title: title.trim(),
        target_description: description.trim(),
        target_severity: severity,
        target_site_address: siteAddress.trim(),
        target_location_id: locationId || null,
        target_assigned_to: assignedTo || null,
        target_scheduled_for: scheduledFor || null,
        target_is_warranty: isWarranty,
        target_billable: !isWarranty,
        target_poc_name: pocName.trim(),
        target_poc_phone: pocPhone.trim(),
        target_poc_email: pocEmail.trim(),
        target_access_instructions: accessInstructions.trim(),
        target_internal_notes: "",
        target_tasks: parsedTasks.length > 0 ? parsedTasks : null,
      });
      if (rpcErr) throw rpcErr;
      await refreshCalls();
      const res = data as { ticket_number?: string };
      setNotice(`Service ticket ${res?.ticket_number ?? ""} created with verified dispatch details.`);
      setShowForm(false);
      setTitle("");
      setDescription("");
      setTasksRaw("");
      setAccessInstructions("");
      setAssignedTo("");
      setScheduledFor("");
      setIsWarranty(false);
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
          <p>Every active service ticket requires a physical address, onsite point of contact, and clear scope or tasks before dispatch.</p>
        </div>
        <button type="button" className="inline-primary" onClick={() => setShowForm((v) => !v)}>
          {showForm ? "Close Form" : "+ New Service Call"}
        </button>
      </header>

      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {notice && <div className="team-success-note" role="status">{notice}</div>}

      {showForm && (
        <form className="onboarding-form pipeline-card" onSubmit={handleCreateCall}>
          <span className="team-kicker">1. CUSTOMER &amp; PHYSICAL LOCATION</span>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>CUSTOMER *</span>
              <select value={customerId} onChange={(e) => handleCustomerChange(e.target.value)} required>
                <option value="">Choose customer…</option>
                {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {customerLocations.length > 0 && (
              <label className="onboarding-field">
                <span>SAVED SITE LOCATION</span>
                <select value={locationId} onChange={(e) => handleLocationChange(e.target.value)}>
                  <option value="">Enter address manually below…</option>
                  {customerLocations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.location_code ? `${l.location_code} — ` : ""}{l.label} ({l.city || l.address})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="onboarding-field field-wide">
              <span>PHYSICAL SERVICE ADDRESS (MAPS SEARCH OR MANUAL) *</span>
              <AddressAutocomplete
                name="site_address"
                value={siteAddress}
                onChangeValue={setSiteAddress}
                savedLocations={customerLocations.map((l) => ({
                  id: l.id,
                  label: l.label,
                  address: [l.address, l.city, l.state, l.postal_code].filter(Boolean).join(", "),
                }))}
                maxLength={240}
                placeholder="Search school, business, or type street address..."
              />
            </label>
          </div>

          <div className="step-panel-heading">
            <span className="team-kicker">2. ONSITE POINT OF CONTACT (DOES NOT OVERWRITE MASTER CUSTOMER)</span>
            {selectedCustomer?.contact_name && (
              <button type="button" className="secondary-inline-btn" onClick={applyCustomerContact}>
                Use Account Contact ({selectedCustomer.contact_name})
              </button>
            )}
          </div>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>POINT OF CONTACT NAME *</span>
              <input value={pocName} onChange={(e) => setPocName(e.target.value)} placeholder="Onsite supervisor or facility contact" required />
            </label>
            <label className="onboarding-field">
              <span>CONTACT PHONE (PREFERRED) *</span>
              <input type="tel" value={pocPhone} onChange={(e) => setPocPhone(e.target.value)} placeholder="706-555-0142" />
            </label>
            <label className="onboarding-field">
              <span>CONTACT EMAIL (PHONE OR EMAIL REQUIRED)</span>
              <input type="email" value={pocEmail} onChange={(e) => setPocEmail(e.target.value)} placeholder="contact@site.com" />
            </label>
          </div>
          {resolvedPoc.source === "location" && (
            <small className="form-hint">Inherited from saved location contact — edit above to override for this ticket only.</small>
          )}

          <span className="team-kicker">3. ISSUE SUMMARY, SCOPE &amp; ACTIONABLE TASKS</span>
          <div className="form-grid">
            <label className="onboarding-field field-wide">
              <span>ISSUE SUMMARY / SERVICE TITLE *</span>
              <input value={title} onChange={(e) => setTitle(e.target.value)} required minLength={3} maxLength={160} placeholder="Door controller offline at rear entry" />
            </label>
            <label className="onboarding-field field-wide">
              <span>SCOPE OF WORK / REPORTED ISSUE (REQUIRED UNLESS TASKS ARE LISTED BELOW)</span>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={5000} rows={3} placeholder="Describe what the technician needs to troubleshoot, repair, or verify." />
            </label>
            <label className="onboarding-field field-wide">
              <span>ACTIONABLE TASKS CHECKLIST (ONE TASK PER LINE — PASTE FROM NOTES)</span>
              <textarea value={tasksRaw} onChange={(e) => setTasksRaw(e.target.value)} rows={3} placeholder={"Test reader voltage at access panel\nReplace faulty proximity reader\nVerify badge unlock with site POC"} />
            </label>
          </div>

          <span className="team-kicker">4. PRIORITY, ACCESS &amp; OPTIONAL DISPATCH</span>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>PRIORITY</span>
              <select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)}>
                <option value="routine">Routine</option>
                <option value="priority">Priority</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>SITE ACCESS INSTRUCTIONS</span>
              <input value={accessInstructions} onChange={(e) => setAccessInstructions(e.target.value)} placeholder="Check in at front office with photo ID" />
            </label>
            <label className="onboarding-field">
              <span>ASSIGN TECHNICIAN (OPTIONAL)</span>
              <select value={assignedTo} onChange={(e) => setAssignedTo(e.target.value)}>
                <option value="">Pending scheduling (assign later)</option>
                {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
              </select>
            </label>
            <label className="onboarding-field">
              <span>SCHEDULE DATE (OPTIONAL)</span>
              <input type="date" value={scheduledFor} onChange={(e) => setScheduledFor(e.target.value)} />
            </label>
          </div>

          <label className="site-plan-required-toggle">
            <input type="checkbox" checked={isWarranty} onChange={(e) => setIsWarranty(e.target.checked)} />
            <span>Warranty service call (non-billable)</span>
          </label>

          {!readiness.ready && (
            <div className="readiness-gate-box is-blocked" role="status">
              <strong>Complete the required job information before creating this ticket:</strong>
              <ul>
                {readiness.missing.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}

          <button className="inline-primary" type="submit" disabled={busy || !readiness.ready}>
            Create Service Ticket <span>→</span>
          </button>
        </form>
      )}

      <div className="manager-order-list">
        {calls.map((call) => {
          const cust = customers.find((c) => c.id === call.customer_id);
          const tech = technicians.find((t) => t.user_id === call.assigned_to);
          const needsInfo = !call.site_address || !call.poc_name;
          return (
            <div className="pipeline-row pipeline-row-stack" key={call.id}>
              <div className="pipeline-row-head">
                <div>
                  <strong>{call.ticket_number} · {call.title || call.description.slice(0, 60)}</strong>
                  <small>
                    {cust?.name ?? "Customer"} · {call.severity.toUpperCase()} · {call.is_warranty ? "Warranty" : "Billable"}
                    {tech ? ` · Tech: ${tech.display_name}` : " · Pending Scheduling"}
                    {call.scheduled_for ? ` · ${call.scheduled_for}` : ""}
                  </small>
                  {(call.site_address || call.poc_name) && (
                    <small>
                      {call.site_address ? `Site: ${call.site_address}` : ""}
                      {call.poc_name ? ` · POC: ${call.poc_name}${call.poc_phone ? ` (${call.poc_phone})` : ""}` : ""}
                    </small>
                  )}
                </div>
                <div className="pipeline-row-actions">
                  {needsInfo && <span className="portal-status portal-status--amber">Information Needed</span>}
                  <span className="step-count">{FRIENDLY_STATUS[call.status] ?? call.status}</span>
                </div>
              </div>
              <div className="pipeline-row-actions">
                <button
                  type="button"
                  className={needsInfo ? "inline-primary" : "secondary-inline-btn"}
                  disabled={busy}
                  onClick={() => (editingCallId === call.id ? setEditingCallId(null) : startEditingCall(call))}
                >
                  {editingCallId === call.id ? "Close Editor" : needsInfo ? "Complete Missing Info" : "Edit Ticket"}
                </button>
                {!["in_progress", "completed", "ready_for_billing", "billed_closed", "resolved"].includes(call.status) && (
                  <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void updateStatus(call.id, "in_progress")}>
                    Start Work
                  </button>
                )}
                {!["completed", "ready_for_billing", "billed_closed", "resolved"].includes(call.status) && (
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

              {editingCallId === call.id && (() => {
                const callLocs = locations.filter((l) => l.customer_id === call.customer_id && l.active);
                const editTasks = parseMultilineTaskPaste(editTasksRaw);
                const editCheck = evaluateServiceTicketReadiness({
                  customerId: call.customer_id,
                  siteAddress: editAddress,
                  title: editTitle,
                  pocName: editPocName,
                  pocPhone: editPocPhone,
                  pocEmail: editPocEmail,
                  description: editDescription,
                  tasks: editTasks,
                });
                return (
                  <form className="onboarding-form" style={{ marginTop: 12, paddingTop: 14, borderTop: "1px solid var(--line)" }} onSubmit={(e) => void handleSaveEditCall(e, call)}>
                    <div className="step-panel-heading">
                      <span className="team-kicker">EDIT TICKET · {call.ticket_number}</span>
                      {cust?.contact_name && (
                        <button
                          type="button"
                          className="secondary-inline-btn"
                          onClick={() => {
                            if (cust.contact_name) setEditPocName(cust.contact_name);
                            if (cust.contact_phone) setEditPocPhone(cust.contact_phone);
                            if (cust.contact_email) setEditPocEmail(cust.contact_email);
                          }}
                        >
                          Use Account Contact ({cust.contact_name})
                        </button>
                      )}
                    </div>
                    <div className="form-grid">
                      {callLocs.length > 0 && (
                        <label className="onboarding-field field-wide">
                          <span>SAVED SITE LOCATION</span>
                          <select
                            value={editLocationId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              setEditLocationId(nextId);
                              const loc = callLocs.find((l) => l.id === nextId);
                              if (loc) {
                                setEditAddress([loc.address, loc.city, loc.state, loc.postal_code].filter(Boolean).join(", "));
                                if (loc.site_contact_name) setEditPocName(loc.site_contact_name);
                                if (loc.site_contact_phone) setEditPocPhone(loc.site_contact_phone);
                                if (loc.site_contact_email) setEditPocEmail(loc.site_contact_email);
                                if (loc.site_notes) setEditAccess(loc.site_notes);
                              }
                            }}
                          >
                            <option value="">Choose saved site or enter address below…</option>
                            {callLocs.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.location_code ? `${l.location_code} — ` : ""}{l.label} ({l.city || l.address})
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <label className="onboarding-field field-wide">
                        <span>PHYSICAL SERVICE ADDRESS *</span>
                        <AddressAutocomplete
                          name={`edit_address_${call.id}`}
                          value={editAddress}
                          onChangeValue={setEditAddress}
                          savedLocations={callLocs.map((l) => ({
                            id: l.id,
                            label: l.label,
                            address: [l.address, l.city, l.state, l.postal_code].filter(Boolean).join(", "),
                          }))}
                          maxLength={240}
                          placeholder="Search or enter physical service address..."
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>POINT OF CONTACT NAME *</span>
                        <input value={editPocName} onChange={(e) => setEditPocName(e.target.value)} placeholder="Onsite supervisor or facility contact" required />
                      </label>
                      <label className="onboarding-field">
                        <span>CONTACT PHONE (PREFERRED) *</span>
                        <input type="tel" value={editPocPhone} onChange={(e) => setEditPocPhone(e.target.value)} placeholder="706-555-0142" />
                      </label>
                      <label className="onboarding-field">
                        <span>CONTACT EMAIL (PHONE OR EMAIL)</span>
                        <input type="email" value={editPocEmail} onChange={(e) => setEditPocEmail(e.target.value)} placeholder="contact@site.com" />
                      </label>
                      <label className="onboarding-field">
                        <span>PRIORITY</span>
                        <select value={editSeverity} onChange={(e) => setEditSeverity(e.target.value as typeof editSeverity)}>
                          <option value="routine">Routine</option>
                          <option value="priority">Priority</option>
                          <option value="urgent">Urgent</option>
                        </select>
                      </label>
                      <label className="onboarding-field field-wide">
                        <span>ISSUE SUMMARY *</span>
                        <input value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required minLength={3} maxLength={160} />
                      </label>
                      <label className="onboarding-field field-wide">
                        <span>SCOPE OF WORK / ISSUE DETAILS</span>
                        <textarea value={editDescription} onChange={(e) => setEditDescription(e.target.value)} rows={3} maxLength={5000} />
                      </label>
                      <label className="onboarding-field field-wide">
                        <span>ACTIONABLE TASKS (ONE PER LINE)</span>
                        <textarea value={editTasksRaw} onChange={(e) => setEditTasksRaw(e.target.value)} rows={3} placeholder="One task per line..." />
                      </label>
                      <label className="onboarding-field">
                        <span>SITE ACCESS INSTRUCTIONS</span>
                        <input value={editAccess} onChange={(e) => setEditAccess(e.target.value)} placeholder="Check in at front office" />
                      </label>
                      <label className="onboarding-field">
                        <span>ASSIGN TECHNICIAN</span>
                        <select value={editAssignedTo} onChange={(e) => setEditAssignedTo(e.target.value)}>
                          <option value="">Pending scheduling</option>
                          {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
                        </select>
                      </label>
                      <label className="onboarding-field">
                        <span>SCHEDULE DATE</span>
                        <input type="date" value={editScheduledFor} onChange={(e) => setEditScheduledFor(e.target.value)} />
                      </label>
                    </div>
                    {!editCheck.ready && (
                      <div className="readiness-gate-box is-blocked" role="status">
                        <strong>Still needed before saving:</strong>
                        <ul>
                          {editCheck.missing.map((m) => <li key={m}>{m}</li>)}
                        </ul>
                      </div>
                    )}
                    <div className="pipeline-row-actions">
                      <button type="submit" className="inline-primary" disabled={busy || !editCheck.ready}>
                        {busy ? "Saving…" : "Save Ticket Details"}
                      </button>
                      <button type="button" className="secondary-inline-btn" onClick={() => setEditingCallId(null)}>
                        Cancel
                      </button>
                    </div>
                  </form>
                );
              })()}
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
