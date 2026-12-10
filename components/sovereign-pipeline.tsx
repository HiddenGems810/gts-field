"use client";

import { FormEvent, useState } from "react";
import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type CustomerRow = {
  id: string;
  name: string;
  contact_name: string;
  contact_email: string;
  billing_address: string;
  payment_terms: string;
  tax_exempt: boolean;
};

type EstimateRow = {
  id: string;
  customer_id: string;
  estimate_number: string;
  site_name: string;
  site_location: string;
  scope: string;
  site_plan_required: boolean;
  status: string;
  tax_rate_bps: number;
  created_at: string;
};

type ProjectRow = {
  id: string;
  customer_id: string;
  estimate_id: string | null;
  work_order_id: string | null;
  project_code: string;
  status: string;
  contract_base_cents: number;
  tax_rate_bps: number;
  operational_approved_at: string | null;
  billing_reviewed_at: string | null;
  created_at: string;
};

type InvoiceRow = {
  id: string;
  project_id: string;
  customer_id: string;
  invoice_number: string;
  milestone_id: string;
  status: string;
  subtotal_cents: number;
  tax_cents: number;
  total_cents: number;
  paid_cents: number;
  balance_cents: number;
  due_on: string;
  issued_at: string | null;
};

type FieldRecordSummary = {
  id: string;
  work_order_id: string;
  phase: string;
  submitted_at: string | null;
  reviewed_at: string | null;
  closed_at: string | null;
};

type TeamMember = { user_id: string; role: string; display_name: string };

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
}

function defaultDueDate(daysOut: number): string {
  const date = new Date(Date.now() + daysOut * 86_400_000);
  return date.toISOString().slice(0, 10);
}

export default function SovereignPipeline({
  organizationId,
  email,
  displayName,
  role,
  canManageBilling,
  canManageProjects,
  initialCustomers,
  initialEstimates,
  initialProjects,
  initialInvoices,
  fieldRecords,
  team,
}: {
  organizationId: string;
  email: string;
  displayName: string;
  role: string;
  canManageBilling: boolean;
  canManageProjects: boolean;
  initialCustomers: CustomerRow[];
  initialEstimates: EstimateRow[];
  initialProjects: ProjectRow[];
  initialInvoices: InvoiceRow[];
  fieldRecords: FieldRecordSummary[];
  team: TeamMember[];
}) {
  const [customers, setCustomers] = useState(initialCustomers);
  const [estimates, setEstimates] = useState(initialEstimates);
  const [projects, setProjects] = useState(initialProjects);
  const [invoices, setInvoices] = useState(initialInvoices);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [assignTechByEstimate, setAssignTechByEstimate] = useState<Record<string, string>>({});

  const technicians = team.filter((member) => member.role === "technician");

  async function handleCreateCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const supabase = createSupabaseBrowserClient();
      const payload = {
        organization_id: organizationId,
        name: String(form.get("name") || "").trim(),
        contact_name: String(form.get("contact_name") || "").trim(),
        contact_email: String(form.get("contact_email") || "").trim(),
        billing_address: String(form.get("billing_address") || "").trim(),
        payment_terms: String(form.get("payment_terms") || "Net 30"),
        tax_exempt: form.get("tax_exempt") === "on",
      };
      const { data, error } = await supabase.from("gts_os_customers").insert(payload).select("*").single();
      if (error || !data) throw error ?? new Error("Customer could not be saved.");
      setCustomers((current) => [data as CustomerRow, ...current]);
      setStatusMessage(`Customer "${payload.name}" saved to GTS database.`);
      formElement.reset();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateEstimate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const supabase = createSupabaseBrowserClient();
      const customerId = String(form.get("customer_id") || "");
      const estimateNumber = String(form.get("estimate_number") || "").trim().toUpperCase();
      const amountDollars = Number(form.get("amount_dollars") || "0");
      const amountCents = Math.round(amountDollars * 100);
      if (!customerId || amountCents <= 0) {
        setErrorMessage("Select a customer and enter a positive estimate amount.");
        return;
      }
      const { data: est, error: estError } = await supabase
        .from("gts_os_estimates")
        .insert({
          organization_id: organizationId,
          customer_id: customerId,
          estimate_number: estimateNumber,
          site_name: String(form.get("site_name") || "").trim(),
          site_location: String(form.get("site_location") || "").trim(),
          scope: String(form.get("scope") || "").trim(),
          site_plan_required: form.get("site_plan_required") === "on",
          status: "approved",
          tax_rate_bps: 700,
        })
        .select("*")
        .single();
      if (estError || !est) throw estError ?? new Error("Estimate could not be created.");

      const { error: lineError } = await supabase.from("gts_os_estimate_lines").insert({
        organization_id: organizationId,
        estimate_id: (est as EstimateRow).id,
        category: "hardware",
        description: String(form.get("scope") || "Security system installation").trim(),
        quantity: 1,
        unit_price_cents: amountCents,
        cost_unit_cents: 0,
        taxable: true,
      });
      if (lineError) throw lineError;

      setEstimates((current) => [est as EstimateRow, ...current]);
      setStatusMessage(`Estimate ${estimateNumber} saved (${formatMoney(amountCents)}). Ready to convert to project.`);
      formElement.reset();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not create estimate.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertEstimate(estimate: EstimateRow) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const workOrderCode = estimate.estimate_number.replace(/^EST-?/i, "WO-");
      const assignedTo = assignTechByEstimate[estimate.id] || null;
      const { data, error } = await supabase.rpc("gts_os_convert_estimate_to_project", {
        target_organization_id: organizationId,
        target_estimate_id: estimate.id,
        work_order_code: workOrderCode,
        assigned_to: assignedTo,
        scheduled_for: null,
      });
      if (error) throw error;
      const { data: refreshedProjects } = await supabase
        .from("gts_os_projects")
        .select("id,customer_id,estimate_id,work_order_id,project_code,status,contract_base_cents,tax_rate_bps,operational_approved_at,billing_reviewed_at,created_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false });
      if (refreshedProjects) setProjects(refreshedProjects as ProjectRow[]);
      setEstimates((current) => current.map((item) => (item.id === estimate.id ? { ...item, status: "converted" } : item)));
      const result = data as { project_code?: string; idempotent_replay?: boolean };
      setStatusMessage(
        result?.idempotent_replay
          ? `Project ${result.project_code} already existed (idempotent replay).`
          : `Project ${result?.project_code ?? workOrderCode} and linked Field Work Order created atomically.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Estimate conversion failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseInvoice(project: ProjectRow, milestoneId: "deposit-50" | "final-50") {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const halfCents = milestoneId === "deposit-50"
        ? Math.floor(project.contract_base_cents / 2)
        : project.contract_base_cents - Math.floor(project.contract_base_cents / 2);
      const suffix = milestoneId === "deposit-50" ? "DEP" : "FIN";
      const invoiceNumber = `INV-${project.project_code}-${suffix}`;
      const idempotencyKey = `${project.id}:${milestoneId}`;
      const { data, error } = await supabase.rpc("gts_os_release_milestone_invoice", {
        target_organization_id: organizationId,
        target_project_id: project.id,
        target_milestone_id: milestoneId,
        target_invoice_number: invoiceNumber,
        target_idempotency_key: idempotencyKey,
        target_subtotal_cents: halfCents,
        target_due_on: defaultDueDate(milestoneId === "deposit-50" ? 15 : 30),
      });
      if (error) throw error;
      const { data: refreshedInvoices } = await supabase
        .from("gts_os_invoices")
        .select("id,project_id,customer_id,invoice_number,milestone_id,status,subtotal_cents,tax_cents,total_cents,paid_cents,balance_cents,due_on,issued_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: false });
      if (refreshedInvoices) setInvoices(refreshedInvoices as InvoiceRow[]);
      const result = data as { invoice_number?: string; total_cents?: number; idempotent_replay?: boolean };
      setStatusMessage(
        result?.idempotent_replay
          ? `Invoice ${result.invoice_number} was already issued (duplicate blocked).`
          : `Invoice ${result?.invoice_number} released for ${formatMoney(result?.total_cents ?? halfCents)}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Billing release blocked by database policy.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="team-shell">
      <header className="team-header">
        <a className="team-brand" href="/workspace">
          <img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" />
        </a>
        <div className="team-header-center">
          <span>GEORGIA TECHNOLOGY SYSTEMS</span>
          <strong>COMMERCIAL PIPELINE &amp; BILLING</strong>
        </div>
        <div className="team-user">
          <ThemeToggle />
          <a className="team-os-link" href="/workspace">Field Workspace <ArrowIcon /></a>
          <span className="team-user-copy">
            <strong>{displayName}</strong>
            <small>{role.replaceAll("_", " ")}</small>
          </span>
        </div>
      </header>

      <section className="pipeline-shell">
        <header className="onboarding-title">
          <span className="team-kicker">AUTHENTICATED DATABASE WORKFLOW · QUICKBOOKS REMAINS ACCOUNTING AUTHORITY</span>
          <h1>Customer to Billing Review.</h1>
          <p>Every customer, estimate, linked field assignment, and milestone invoice below writes directly to Supabase with server-enforced operational and billing gates.</p>
        </header>

        {errorMessage && <div className="team-error" role="alert"><span>{errorMessage}</span></div>}
        {statusMessage && <div className="team-success-note" role="status">{statusMessage}</div>}

        <div className="pipeline-grid">
          {canManageProjects && (
            <form className="onboarding-form pipeline-card" onSubmit={handleCreateCustomer}>
              <span className="team-kicker">01 · NEW CUSTOMER</span>
              <div className="form-grid">
                <label className="onboarding-field"><span>COMPANY NAME</span><input name="name" required minLength={2} maxLength={200} placeholder="Peachtree Logistics" /></label>
                <label className="onboarding-field"><span>PRIMARY CONTACT</span><input name="contact_name" required maxLength={120} placeholder="Dana Cole" /></label>
                <label className="onboarding-field"><span>CONTACT EMAIL</span><input name="contact_email" type="email" required maxLength={200} placeholder="dana@company.com" /></label>
                <label className="onboarding-field"><span>PAYMENT TERMS</span><select name="payment_terms" defaultValue="Net 30"><option value="Due on receipt">Due on receipt</option><option value="Net 15">Net 15</option><option value="Net 30">Net 30</option></select></label>
                <label className="onboarding-field field-wide"><span>BILLING ADDRESS</span><input name="billing_address" required maxLength={240} placeholder="100 Peachtree St, Atlanta, GA" /></label>
              </div>
              <label className="site-plan-required-toggle"><input type="checkbox" name="tax_exempt" /><span>Tax-exempt customer</span></label>
              <button className="inline-primary" type="submit" disabled={busy}>Save customer <span>→</span></button>
            </form>
          )}

          {canManageProjects && (
            <form className="onboarding-form pipeline-card" onSubmit={handleCreateEstimate}>
              <span className="team-kicker">02 · NEW ESTIMATE</span>
              <div className="form-grid">
                <label className="onboarding-field">
                  <span>CUSTOMER</span>
                  <select name="customer_id" required defaultValue="">
                    <option value="">Select customer…</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
                <label className="onboarding-field"><span>ESTIMATE NUMBER</span><input name="estimate_number" required minLength={2} maxLength={40} placeholder="EST-2026-1050" /></label>
                <label className="onboarding-field"><span>SITE NAME</span><input name="site_name" required maxLength={160} placeholder="North Warehouse" /></label>
                <label className="onboarding-field"><span>CONTRACT AMOUNT (USD)</span><input name="amount_dollars" type="number" step="0.01" min="1" required placeholder="4800.00" /></label>
                <label className="onboarding-field field-wide"><span>SITE ADDRESS</span><input name="site_location" required maxLength={240} placeholder="100 Peachtree St, Atlanta, GA" /></label>
                <label className="onboarding-field field-wide"><span>INSTALLATION SCOPE</span><textarea name="scope" required maxLength={500} placeholder="8-camera perimeter installation and NVR commissioning" /></label>
              </div>
              <label className="site-plan-required-toggle"><input type="checkbox" name="site_plan_required" /><span>Require approved site plan before technician starts</span></label>
              <button className="inline-primary" type="submit" disabled={busy || customers.length === 0}>Save estimate <span>→</span></button>
            </form>
          )}
        </div>

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">03 · ESTIMATES READY TO CONVERT</span>
            <span className="step-count">{estimates.length} TOTAL</span>
          </div>
          <div className="manager-order-list">
            {estimates.map((est) => {
              const cust = customers.find((c) => c.id === est.customer_id);
              return (
                <div className="pipeline-row" key={est.id}>
                  <div>
                    <strong>{est.estimate_number} · {est.site_name}</strong>
                    <small>{cust?.name ?? "Customer"} · {est.site_location} · Status: {est.status.toUpperCase()}</small>
                  </div>
                  {est.status !== "converted" && canManageProjects ? (
                    <div className="pipeline-row-actions">
                      <select
                        aria-label={`Assign technician for ${est.estimate_number}`}
                        value={assignTechByEstimate[est.id] ?? ""}
                        onChange={(e) => setAssignTechByEstimate((prev) => ({ ...prev, [est.id]: e.target.value }))}
                      >
                        <option value="">Unassigned</option>
                        {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
                      </select>
                      <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleConvertEstimate(est)}>
                        Convert to Project &amp; Work Order <span>→</span>
                      </button>
                    </div>
                  ) : (
                    <span className="step-count">{est.status.toUpperCase()}</span>
                  )}
                </div>
              );
            })}
            {estimates.length === 0 && <div className="team-empty"><strong>No estimates yet.</strong><p>Create a customer and estimate above to start the authenticated pipeline.</p></div>}
          </div>
        </section>

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">04 · PROJECTS &amp; BILLING REVIEW</span>
            <span className="step-count">{projects.length} PROJECT{projects.length === 1 ? "" : "S"}</span>
          </div>
          <div className="manager-order-list">
            {projects.map((proj) => {
              const cust = customers.find((c) => c.id === proj.customer_id);
              const linkedRecord = fieldRecords.find((r) => r.work_order_id === proj.work_order_id);
              const projectInvoices = invoices.filter((inv) => inv.project_id === proj.id && inv.status !== "void");
              const depositIssued = projectInvoices.some((inv) => inv.milestone_id === "deposit-50");
              const finalIssued = projectInvoices.some((inv) => inv.milestone_id === "final-50");
              const opsApproved = Boolean(proj.operational_approved_at || linkedRecord?.phase === "approved" || linkedRecord?.phase === "closed");

              return (
                <div className="pipeline-row" key={proj.id}>
                  <div>
                    <strong>{proj.project_code} · {cust?.name ?? "Customer"}</strong>
                    <small>
                      Contract: {formatMoney(proj.contract_base_cents)} · Field: {linkedRecord ? linkedRecord.phase.toUpperCase() : "NOT STARTED"} · Operational Gate: {opsApproved ? "APPROVED" : "AWAITING PM APPROVAL"}
                    </small>
                  </div>
                  {canManageBilling && (
                    <div className="pipeline-row-actions">
                      <button
                        type="button"
                        className="secondary-inline-btn"
                        disabled={busy || depositIssued}
                        onClick={() => void handleReleaseInvoice(proj, "deposit-50")}
                      >
                        {depositIssued ? "Deposit Issued" : "Release 50% Deposit"}
                      </button>
                      <button
                        type="button"
                        className="inline-primary"
                        disabled={busy || finalIssued || !opsApproved}
                        title={opsApproved ? "Release final completion invoice" : "Requires PM operational approval in GTS Field"}
                        onClick={() => void handleReleaseInvoice(proj, "final-50")}
                      >
                        {finalIssued ? "Final Issued" : opsApproved ? "Release Final Invoice →" : "Final Locked (Needs PM Approval)"}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {projects.length === 0 && <div className="team-empty"><strong>No active projects yet.</strong><p>Convert an estimate above to create a project and linked Field Work Order.</p></div>}
          </div>
        </section>

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">05 · ISSUED INVOICES (INTEGER-CENT LEDGER)</span>
            <span className="step-count">{invoices.length} INVOICE{invoices.length === 1 ? "" : "S"}</span>
          </div>
          <div className="manager-order-list">
            {invoices.map((inv) => (
              <div className="pipeline-row" key={inv.id}>
                <div>
                  <strong>{inv.invoice_number} · {inv.milestone_id}</strong>
                  <small>Subtotal: {formatMoney(inv.subtotal_cents)} · Tax: {formatMoney(inv.tax_cents)} · Total: {formatMoney(inv.total_cents)} · Due: {inv.due_on}</small>
                </div>
                <span className="step-count">{inv.status.toUpperCase()}</span>
              </div>
            ))}
            {invoices.length === 0 && <div className="team-empty"><strong>No invoices released yet.</strong><p>Release a deposit or operationally approved final invoice above.</p></div>}
          </div>
        </section>

        <div className="team-page-footer">
          <span>GTS SOVEREIGN <i>·</i> AUTHENTICATED PIPELINE</span>
          <span>{email}</span>
        </div>
      </section>
    </main>
  );
}
