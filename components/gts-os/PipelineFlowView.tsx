"use client";

import { useState, type FormEvent } from "react";
import type { FieldRecord, WorkOrderPriority } from "@/lib/domain/types";
import {
  computeEstimateTotals,
  formatUsdFromCents,
} from "@/lib/os/finance-engine";
import { DEFAULT_SERVICE_TEMPLATES, validateProposalPdfFile } from "@/lib/proposals";
import type { CustomerRecord, GtsOsWorkspace, OsRole } from "@/lib/os/types";

type Props = {
  workspace: GtsOsWorkspace;
  recordsByOrderId: Record<string, FieldRecord>;
  activeRole: OsRole;
  busy: boolean;
  onCreateCustomer: (input: {
    name: string;
    contactName: string;
    contactEmail: string;
    billingAddress: string;
    paymentTerms: CustomerRecord["paymentTerms"];
    taxExempt: boolean;
  }) => Promise<CustomerRecord>;
  onCreateEstimate: (input: {
    customerId: string;
    siteName: string;
    siteLocation: string;
    scope: string;
    priority: WorkOrderPriority;
    sitePlanRequired: boolean;
    entryMode: "pdf_upload" | "manual";
    serviceCategory: string;
    contractSubtotalUsd: number;
    proposalFileName?: string;
    cameraQty?: number;
    unitCameraPriceUsd?: number;
    laborHours?: number;
  }) => Promise<void>;
  onDeclineEstimate: (estimateId: string) => Promise<void>;
  onConvertEstimate: (
    estimateId: string,
    customerApproverName: string,
    assignedLeadId: string,
    scheduledDate: string,
  ) => Promise<void>;
  onOpenProjectInField: (workOrderId: string) => void;
  onJumpToModule: (moduleId: "finance" | "operations" | "client") => void;
};

const PIPELINE_STAGES = [
  "01 Customer",
  "02 Estimate",
  "03 Project + WO",
  "04 Crew Schedule",
  "05 Field Execution",
  "06 Operational QC",
  "07 Billing Review",
  "08 Invoice + AR",
];

export default function PipelineFlowView({
  workspace,
  recordsByOrderId,
  activeRole,
  busy,
  onCreateCustomer,
  onCreateEstimate,
  onDeclineEstimate,
  onConvertEstimate,
  onOpenProjectInField,
  onJumpToModule,
}: Props) {
  const [customerId, setCustomerId] = useState(workspace.customers[0]?.id ?? "");
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [newCustName, setNewCustName] = useState("");
  const [newCustContact, setNewCustContact] = useState("");
  const [newCustEmail, setNewCustEmail] = useState("");
  const [newCustAddr, setNewCustAddr] = useState("");
  const [newCustTaxExempt, setNewCustTaxExempt] = useState(false);

  const [entryMode, setEntryMode] = useState<"pdf_upload" | "manual">("pdf_upload");
  const [serviceCategory, setServiceCategory] = useState("general_service");
  const [contractSubtotalUsd, setContractSubtotalUsd] = useState(4500);
  const [proposalFileName, setProposalFileName] = useState("");
  const [siteName, setSiteName] = useState("");
  const [siteLocation, setSiteLocation] = useState("");
  const [scope, setScope] = useState("");
  const [priority, setPriority] = useState<WorkOrderPriority>("routine");
  const [sitePlanRequired, setSitePlanRequired] = useState(false);
  const [cameraQty, setCameraQty] = useState(4);
  const [unitCameraPriceUsd, setUnitCameraPriceUsd] = useState(1150);
  const [laborHours, setLaborHours] = useState(16);
  const [formError, setFormError] = useState("");

  const [convertTargetId, setConvertTargetId] = useState<string | null>(null);
  const [approverName, setApproverName] = useState("Approved Representative");
  const [leadId, setLeadId] = useState(
    workspace.employees.find((e) => e.role === "technician")?.id ?? "emp-jordan",
  );
  const [scheduledDate, setScheduledDate] = useState("2026-12-05");

  const canManageEstimates =
    activeRole === "admin" || activeRole === "project_manager" || activeRole === "billing_manager";
  const canConvert = activeRole === "admin" || activeRole === "project_manager";

  async function handleAddCustomer(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");
    try {
      const created = await onCreateCustomer({
        name: newCustName,
        contactName: newCustContact,
        contactEmail: newCustEmail,
        billingAddress: newCustAddr,
        paymentTerms: "Net 30",
        taxExempt: newCustTaxExempt,
      });
      setCustomerId(created.id);
      setNewCustName("");
      setNewCustContact("");
      setNewCustEmail("");
      setNewCustAddr("");
      setShowNewCustomer(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not add customer.");
    }
  }

  async function handleCreate(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError("");
    if (!siteName.trim() || !siteLocation.trim()) {
      setFormError("Provide proposal title / project site and location.");
      return;
    }
    if (entryMode === "pdf_upload" && !proposalFileName) {
      setFormError("Attach a verified proposal PDF or switch to Create Proposal Manually.");
      return;
    }
    try {
      await onCreateEstimate({
        customerId,
        siteName,
        siteLocation,
        scope: scope.trim() || (proposalFileName ? `Per attached proposal PDF (${proposalFileName})` : "General technology services scope"),
        priority,
        sitePlanRequired,
        entryMode,
        serviceCategory,
        contractSubtotalUsd,
        proposalFileName: proposalFileName || undefined,
        cameraQty: serviceCategory === "video_surveillance" && entryMode === "manual" ? cameraQty : undefined,
        unitCameraPriceUsd: serviceCategory === "video_surveillance" && entryMode === "manual" ? unitCameraPriceUsd : undefined,
        laborHours: serviceCategory === "video_surveillance" && entryMode === "manual" ? laborHours : undefined,
      });
      setSiteName("");
      setSiteLocation("");
      setScope("");
      setProposalFileName("");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not register proposal.");
    }
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">COMMERCIAL PIPELINE · SINGLE-ENTRY HANDOFF</span>
          <h2>Customer → Proposal → Project → Delivery → Billing → Payment.</h2>
          <p>
            Upload an existing proposal PDF or register a service-agnostic proposal across any
            technology category, then convert accepted contracts into active Projects, Work Orders,
            and contractual billing milestones.
          </p>
        </div>
      </section>

      <div className="os-flow-strip" aria-label="Authoritative end-to-end pipeline stages">
        {PIPELINE_STAGES.map((stage) => (
          <div key={stage} className="os-flow-node">
            <span>{stage}</span>
          </div>
        ))}
      </div>

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>ESTIMATE-TO-PROJECT CONVERSION QUEUE</span>
              <h3>Active &amp; Historical Estimates ({workspace.estimates.length})</h3>
            </div>
            <span className="os-mono-count">30 / 40 / 30 MILESTONES</span>
          </header>

          <div className="os-card-list">
            {workspace.estimates.map((est) => {
              const customer = workspace.customers.find((c) => c.id === est.customerId);
              const totals = computeEstimateTotals(
                est.lines,
                est.taxRateBps,
                customer?.taxExempt ?? false,
              );
              const isExpanded = convertTargetId === est.id;
              return (
                <article key={est.id} className="os-entity-card">
                  <div className="os-entity-top">
                    <div>
                      <span className="os-code">{est.number}</span>{" "}
                      <span className={`os-badge is-${est.status}`}>{est.status}</span>
                    </div>
                    <strong>{formatUsdFromCents(totals.totalCents)}</strong>
                  </div>
                  <h4>{est.siteName}</h4>
                  <p className="os-muted">
                    {customer?.name ?? est.customerId} · {est.siteLocation}
                  </p>
                  <p className="os-scope-line">{est.scope}</p>

                  {est.status === "converted" && est.convertedProjectId ? (
                    <div className="os-entity-actions">
                      <span className="os-tag-ok">Converted → Project {est.convertedProjectId}</span>
                      <button
                        type="button"
                        className="os-ghost-btn"
                        onClick={() => {
                          const proj = workspace.projects.find((p) => p.id === est.convertedProjectId);
                          if (proj) onOpenProjectInField(proj.workOrderId);
                        }}
                      >
                        Open in GTS Field →
                      </button>
                    </div>
                  ) : est.status === "declined" ? (
                    <p className="os-muted">Archived declined proposal for audit history.</p>
                  ) : (
                    <div className="os-entity-actions">
                      <button
                        type="button"
                        className="os-primary-btn"
                        disabled={busy || !canConvert}
                        onClick={() => {
                          setConvertTargetId(isExpanded ? null : est.id);
                          setApproverName(customer?.contactName ?? "Authorized Approver");
                        }}
                      >
                        {canConvert
                          ? isExpanded
                            ? "Cancel conversion"
                            : "Approve & Convert to Project + WO →"
                          : "Switch role to PM or Admin to convert"}
                      </button>
                      {canManageEstimates && (
                        <button
                          type="button"
                          className="os-ghost-btn"
                          disabled={busy}
                          onClick={() => void onDeclineEstimate(est.id)}
                        >
                          Decline
                        </button>
                      )}
                    </div>
                  )}

                  {isExpanded && canConvert && (
                    <div className="os-inline-drawer">
                      <div className="os-form-grid">
                        <label>
                          <span>Customer Sign-Off Name</span>
                          <input
                            value={approverName}
                            onChange={(e) => setApproverName(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>Assigned Field Lead</span>
                          <select value={leadId} onChange={(e) => setLeadId(e.target.value)}>
                            {workspace.employees
                              .filter((emp) => emp.role === "technician" && emp.active)
                              .map((emp) => (
                                <option key={emp.id} value={emp.id}>
                                  {emp.name} ({emp.title})
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          <span>Target Field Date</span>
                          <input
                            type="date"
                            value={scheduledDate}
                            onChange={(e) => setScheduledDate(e.target.value)}
                          />
                        </label>
                      </div>
                      <button
                        type="button"
                        className="os-primary-btn"
                        disabled={busy}
                        onClick={async () => {
                          await onConvertEstimate(est.id, approverName, leadId, scheduledDate);
                          setConvertTargetId(null);
                        }}
                      >
                        Approve &amp; Create Project + Work Order
                      </button>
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
              <span>CUSTOMER ONBOARDING &amp; PROPOSAL</span>
              <h3>{entryMode === "pdf_upload" ? "Upload Existing Proposal (PDF)" : "Create Proposal Manually"}</h3>
            </div>
            {canManageEstimates && (
              <button
                type="button"
                className="os-ghost-btn"
                onClick={() => setShowNewCustomer((prev) => !prev)}
              >
                {showNewCustomer ? "Cancel New Customer" : "+ New Customer"}
              </button>
            )}
          </header>

          <div className="proposal-mode-tabs" role="tablist" aria-label="Proposal entry method" style={{ marginBottom: 14 }}>
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === "pdf_upload"}
              className={entryMode === "pdf_upload" ? "is-active" : ""}
              onClick={() => setEntryMode("pdf_upload")}
            >
              Upload Proposal PDF
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={entryMode === "manual"}
              className={entryMode === "manual" ? "is-active" : ""}
              onClick={() => setEntryMode("manual")}
            >
              Create Manually
            </button>
          </div>

          {showNewCustomer && canManageEstimates && (
            <form className="os-inline-drawer os-form" onSubmit={handleAddCustomer} style={{ marginBottom: 16 }}>
              <div className="os-form-grid">
                <label>
                  <span>Company / Municipality Name</span>
                  <input
                    placeholder="Fulton Regional Aviation Center"
                    value={newCustName}
                    onChange={(e) => setNewCustName(e.target.value)}
                  />
                </label>
                <label>
                  <span>Primary Contact</span>
                  <input
                    placeholder="Jordan Blake (Facilities)"
                    value={newCustContact}
                    onChange={(e) => setNewCustContact(e.target.value)}
                  />
                </label>
                <label>
                  <span>Billing Email</span>
                  <input
                    type="email"
                    placeholder="ap@fulton-demo.local"
                    value={newCustEmail}
                    onChange={(e) => setNewCustEmail(e.target.value)}
                  />
                </label>
                <label>
                  <span>Billing Address</span>
                  <input
                    placeholder="100 Hangar Way, Atlanta, GA"
                    value={newCustAddr}
                    onChange={(e) => setNewCustAddr(e.target.value)}
                  />
                </label>
              </div>
              <label className="os-checkbox-row">
                <input
                  type="checkbox"
                  checked={newCustTaxExempt}
                  onChange={(e) => setNewCustTaxExempt(e.target.checked)}
                />
                <span>Tax-exempt municipal / government entity</span>
              </label>
              <button type="submit" className="os-primary-btn" disabled={busy}>
                Save Customer Account →
              </button>
            </form>
          )}

          <form className="os-form" onSubmit={handleCreate}>
            <label>
              <span>Customer Account</span>
              <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                {workspace.customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.taxExempt ? "Tax Exempt" : "Taxable 7%"})
                  </option>
                ))}
              </select>
            </label>
            {entryMode === "pdf_upload" && (
              <label>
                <span>Proposal PDF Document (Validated %PDF-)</span>
                <input
                  type="file"
                  accept="application/pdf,.pdf"
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    if (!file) { setProposalFileName(""); return; }
                    const check = await validateProposalPdfFile(file);
                    if (!check.ok) {
                      setFormError(check.error);
                      setProposalFileName("");
                    } else {
                      setFormError("");
                      setProposalFileName(check.safeName);
                    }
                  }}
                />
                {proposalFileName && <small>Verified PDF attached: {proposalFileName}</small>}
              </label>
            )}
            <div className="os-form-grid">
              <label>
                <span>Service Category</span>
                <select value={serviceCategory} onChange={(e) => setServiceCategory(e.target.value)}>
                  {DEFAULT_SERVICE_TEMPLATES.map((tpl) => (
                    <option key={tpl.code} value={tpl.code}>{tpl.name}</option>
                  ))}
                </select>
              </label>
              <label>
                <span>Contract Subtotal (USD)</span>
                <input
                  type="number"
                  min={1}
                  step="0.01"
                  value={contractSubtotalUsd}
                  onChange={(e) => setContractSubtotalUsd(Number(e.target.value))}
                />
              </label>
            </div>
            <div className="os-form-grid">
              <label>
                <span>Proposal Title / Site Name</span>
                <input
                  placeholder="Headquarters Network & Office Refresh"
                  value={siteName}
                  onChange={(e) => setSiteName(e.target.value)}
                />
              </label>
              <label>
                <span>Project Location</span>
                <input
                  placeholder="Atlanta, Georgia"
                  value={siteLocation}
                  onChange={(e) => setSiteLocation(e.target.value)}
                />
              </label>
            </div>
            <label>
              <span>Scope Summary (Optional when PDF attached)</span>
              <input
                placeholder="Brief deliverable summary or reference to attached proposal"
                value={scope}
                onChange={(e) => setScope(e.target.value)}
              />
            </label>
            {serviceCategory === "video_surveillance" && entryMode === "manual" && (
              <div className="os-form-grid">
                <label>
                  <span>Camera Qty (Optional)</span>
                  <input
                    type="number"
                    min={0}
                    max={64}
                    value={cameraQty}
                    onChange={(e) => setCameraQty(Number(e.target.value))}
                  />
                </label>
                <label>
                  <span>Camera Unit Price (USD)</span>
                  <input
                    type="number"
                    min={0}
                    value={unitCameraPriceUsd}
                    onChange={(e) => setUnitCameraPriceUsd(Number(e.target.value))}
                  />
                </label>
                <label>
                  <span>Install Labor Hours</span>
                  <input
                    type="number"
                    min={0}
                    max={400}
                    value={laborHours}
                    onChange={(e) => setLaborHours(Number(e.target.value))}
                  />
                </label>
              </div>
            )}
            <div className="os-form-grid">
              <label>
                <span>Priority</span>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as WorkOrderPriority)}
                >
                  <option value="routine">Routine</option>
                  <option value="priority">Priority</option>
                  <option value="critical">Critical</option>
                </select>
              </label>
            </div>
            <label className="os-checkbox-row">
              <input
                type="checkbox"
                checked={sitePlanRequired}
                onChange={(e) => setSitePlanRequired(e.target.checked)}
              />
              <span>Require approved site drawing prior to sign-off</span>
            </label>

            {formError && <p className="os-error-banner">{formError}</p>}

            <button
              type="submit"
              className="os-primary-btn"
              disabled={busy || !canManageEstimates}
            >
              {canManageEstimates
                ? entryMode === "pdf_upload"
                  ? "Register Proposal PDF →"
                  : "Register Customer Proposal →"
                : "Proposals require Admin, PM, or Billing role"}
            </button>
          </form>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>CONNECTED WORKFLOW LEDGER</span>
              <h3>Live Project Pipeline ({workspace.projects.length})</h3>
            </div>
          </header>

          <div className="os-card-list">
            {workspace.projects.map((project) => {
              const rec = recordsByOrderId[project.workOrderId];
              const invoicedCount = project.milestones.filter((m) => m.status === "invoiced").length;
              return (
                <div key={project.id} className="os-pipeline-row">
                  <div>
                    <div className="os-entity-top">
                      <span className="os-code">{project.code}</span>
                      <span className="os-muted">{project.siteName}</span>
                    </div>
                    <small className="os-muted">
                      Field: <strong>{rec?.phase ?? "work"}</strong> · Ops Approved:{" "}
                      <strong>{project.operationalApprovedAt ? "Yes" : "Pending"}</strong> ·
                      Billing Review: <strong>{project.billingReviewedAt ? "Released" : "Gated"}</strong> ·
                      Milestones Billed: <strong>{invoicedCount}/{project.milestones.length}</strong>
                    </small>
                  </div>
                  <div className="os-btn-group">
                    <button
                      type="button"
                      className="os-ghost-btn"
                      onClick={() => onOpenProjectInField(project.workOrderId)}
                    >
                      Field →
                    </button>
                    <button
                      type="button"
                      className="os-ghost-btn"
                      onClick={() => onJumpToModule("finance")}
                    >
                      Billing
                    </button>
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
