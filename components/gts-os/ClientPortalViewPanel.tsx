"use client";

import { useState, type FormEvent } from "react";
import type { FieldRecord, WorkOrder } from "@/lib/domain/types";
import {
  toClientPortalView,
  verifyClientPayloadIsolation,
} from "@/lib/os/client-projector";
import { formatUsdFromCents } from "@/lib/os/finance-engine";
import type { GtsOsWorkspace, ServiceRequestRecord } from "@/lib/os/types";

type Props = {
  workspace: GtsOsWorkspace;
  workOrders: WorkOrder[];
  records: FieldRecord[];
  busy: boolean;
  onCreateServiceRequest: (input: {
    customerId: string;
    projectId: string;
    subject: string;
    severity: ServiceRequestRecord["severity"];
    description: string;
  }) => Promise<void>;
  onDecideChangeOrder: (
    changeOrderId: string,
    decision: "approve" | "reject",
  ) => Promise<void>;
};

export default function ClientPortalViewPanel({
  workspace,
  workOrders,
  records,
  busy,
  onCreateServiceRequest,
  onDecideChangeOrder,
}: Props) {
  const [customerId, setCustomerId] = useState(workspace.customers[0]?.id ?? "");
  const [subject, setSubject] = useState("");
  const [severity, setSeverity] = useState<ServiceRequestRecord["severity"]>("routine");
  const [description, setDescription] = useState("");
  const [selectedProjId, setSelectedProjId] = useState("");
  const [feedback, setFeedback] = useState("");

  const view = toClientPortalView(workspace, workOrders, records, customerId);
  const audit = view ? verifyClientPayloadIsolation(view) : { isolated: true, leakedKeys: [] };

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!view) return;
    if (!subject.trim() || !description.trim()) {
      setFeedback("Provide a request subject and description before submitting.");
      return;
    }
    const projectId = selectedProjId || view.projects[0]?.id || "general-inquiry";
    await onCreateServiceRequest({
      customerId: view.customer.id,
      projectId,
      subject,
      severity,
      description,
    });
    setSubject("");
    setDescription("");
    setFeedback("Service request logged cleanly for GTS dispatch.");
  }

  if (!view) {
    return <p className="os-empty-note">Select a customer account to preview the Client Portal.</p>;
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS CLIENT · ZERO-TRUST SANDBOX PORTAL</span>
          <h2>{view.customer.name} — Customer Account Hub.</h2>
          <p>
            Customer-safe projection showing approved scope, change orders awaiting customer sign-off,
            invoices, service requests, commissioned serial warranties, and sealed completion digests.
          </p>
        </div>
        <div className="os-portal-controls">
          <label className="os-inline-select">
            <span className="os-muted">Preview As Customer</span>
            <select value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              {workspace.customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <span
            className={`os-badge ${audit.isolated ? "is-approved" : "is-correction"}`}
            data-testid="client-isolation-badge"
          >
            {audit.isolated
              ? "ZERO-TRUST DTO VERIFIED: 0 INTERNAL COST KEYS LEAKED"
              : `LEAK DETECTED: ${audit.leakedKeys.join(", ")}`}
          </span>
        </div>
      </section>

      {feedback && <p className="os-notice-banner">{feedback}</p>}

      <section className="os-kpi-grid">
        <article className="os-kpi-card">
          <div className="os-kpi-head">
            <span>Active Projects</span>
            <em className="os-truth-tag is-verified">PORTAL</em>
          </div>
          <strong>{view.summary.activeProjectCount}</strong>
          <p>Primary Contact: {view.customer.contactName}</p>
        </article>
        <article className="os-kpi-card">
          <div className="os-kpi-head">
            <span>Open Invoice Balance</span>
            <em className="os-truth-tag is-verified">{view.customer.paymentTerms}</em>
          </div>
          <strong>{formatUsdFromCents(view.summary.openBalanceCents)}</strong>
          <p>Billing Address: {view.customer.billingAddress}</p>
        </article>
        <article className="os-kpi-card">
          <div className="os-kpi-head">
            <span>Active Hardware Warranties</span>
            <em className="os-truth-tag is-verified">SERIAL TRACKED</em>
          </div>
          <strong>{view.summary.activeWarrantyCount}</strong>
          <p>Commissioned surveillance devices covered on active sites.</p>
        </article>
        <article className="os-kpi-card">
          <div className="os-kpi-head">
            <span>Open Service Requests</span>
            <em className="os-truth-tag is-verified">SUPPORT</em>
          </div>
          <strong>{view.summary.openServiceRequestCount}</strong>
          <p>Tracked directly with GTS Dispatch &amp; Project Management.</p>
        </article>
      </section>

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>CUSTOMER PROJECTS &amp; COMPLETION PACKAGES</span>
              <h3>Authorized Scope &amp; Documents</h3>
            </div>
          </header>

          <div className="os-card-list">
            {view.projects.map((p) => (
              <article key={p.id} className="os-entity-card">
                <div className="os-entity-top">
                  <span className="os-code">{p.code}</span>
                  <span className="os-badge is-submitted">{p.customerStageLabel}</span>
                </div>
                <h4>{p.siteName}</h4>
                <p className="os-muted">
                  {p.siteLocation} · Authorized Contract{" "}
                  <strong>{formatUsdFromCents(p.authorizedTotalCents)}</strong> · Remaining AR{" "}
                  <strong>{formatUsdFromCents(p.remainingBalanceCents)}</strong>
                </p>
                <p className="os-scope-line">{p.scope}</p>
                <small className="os-muted">
                  Approved Drawing: <b>{p.approvedSitePlanRevision ?? "None required"}</b>
                  {p.closeoutDocumentId
                    ? ` · Sealed Package ${p.closeoutDocumentId} (${p.closeoutDigest})`
                    : " · Closeout certificate pending completion"}
                </small>
              </article>
            ))}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>CHANGE ORDER AUTHORIZATIONS</span>
              <h3>Scope Revisions ({view.changeOrders.length})</h3>
            </div>
          </header>

          {view.changeOrders.length === 0 ? (
            <p className="os-muted">No change orders on this customer account.</p>
          ) : (
            <div className="os-card-list">
              {view.changeOrders.map((co) => (
                <div key={co.id} className="os-pipeline-row">
                  <div>
                    <span className="os-code">{co.number}</span>{" "}
                    <strong>{co.title}</strong> ({formatUsdFromCents(co.customerAmountCents)})
                    <small className="os-muted">
                      {co.projectCode} · {co.reason}
                    </small>
                  </div>
                  <div className="os-btn-group">
                    <span className={`os-badge is-${co.status}`}>{co.status.replace(/_/g, " ")}</span>
                    {co.status === "pending_approval" && (
                      <>
                        <button
                          type="button"
                          className="os-primary-btn"
                          disabled={busy}
                          onClick={async () => {
                            await onDecideChangeOrder(co.id, "approve");
                            setFeedback(`Customer approved ${co.number}.`);
                          }}
                        >
                          Approve CO
                        </button>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          disabled={busy}
                          onClick={async () => {
                            await onDecideChangeOrder(co.id, "reject");
                            setFeedback(`Declined ${co.number}.`);
                          }}
                        >
                          Decline
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>WARRANTY REGISTRY</span>
              <h3>Commissioned Serial Records ({view.warranties.length})</h3>
            </div>
          </header>

          {view.warranties.length === 0 ? (
            <p className="os-muted">No commissioned warranty certificates issued for this customer yet.</p>
          ) : (
            <div className="os-table-scroll">
              <table className="os-table">
                <thead>
                  <tr>
                    <th>Device</th>
                    <th>Serial Number</th>
                    <th>Installed</th>
                    <th>Warranty Until</th>
                  </tr>
                </thead>
                <tbody>
                  {view.warranties.map((w) => (
                    <tr key={w.id}>
                      <td>
                        <span className="os-code">{w.deviceCode}</span>
                        <small>{w.deviceModel} ({w.zone})</small>
                      </td>
                      <td className="os-code">{w.serialNumber}</td>
                      <td>{w.installedOn}</td>
                      <td className="os-lime">{w.warrantyExpiresOn}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>CUSTOMER BILLING &amp; ESTIMATES</span>
              <h3>Issued Invoices &amp; Quotes</h3>
            </div>
          </header>

          <div className="os-card-list">
            {view.invoices.map((inv) => (
              <div key={inv.id} className="os-pipeline-row">
                <div>
                  <span className="os-code">{inv.invoiceNumber}</span>{" "}
                  <strong>{inv.milestoneLabel}</strong>
                  <small className="os-muted">
                    {inv.projectCode} · Due {inv.dueOn} · Total {formatUsdFromCents(inv.totalCents)}
                  </small>
                </div>
                <div className="os-btn-group">
                  <span className={`os-badge is-${inv.status}`}>{inv.status}</span>
                  <strong>Bal: {formatUsdFromCents(inv.balanceCents)}</strong>
                </div>
              </div>
            ))}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>WARRANTY SERVICE OR NEW WORK INQUIRY</span>
              <h3>Submit Customer Service Request</h3>
            </div>
          </header>

          <form className="os-form" onSubmit={handleSubmit}>
            <div className="os-form-grid">
              <label>
                <span>Site / Project</span>
                <select
                  value={selectedProjId || view.projects[0]?.id || "general-inquiry"}
                  onChange={(e) => setSelectedProjId(e.target.value)}
                >
                  {view.projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.siteName}
                    </option>
                  ))}
                  <option value="general-inquiry">New Installation / General Account Inquiry</option>
                </select>
              </label>
              <label>
                <span>Severity</span>
                <select
                  value={severity}
                  onChange={(e) =>
                    setSeverity(e.target.value as ServiceRequestRecord["severity"])
                  }
                >
                  <option value="routine">Routine</option>
                  <option value="priority">Priority</option>
                  <option value="urgent">Urgent / Warranty</option>
                </select>
              </label>
            </div>
            <label>
              <span>Subject</span>
              <input
                placeholder="Warranty check on CAM-01 weather seal or new site quote"
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
              />
            </label>
            <label>
              <span>Details</span>
              <input
                placeholder="Describe affected camera serial, gate, or access requirement"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <button type="submit" className="os-primary-btn" disabled={busy}>
              Submit Customer Service Request →
            </button>
          </form>

          {view.serviceRequests.length > 0 && (
            <div className="os-card-list" style={{ marginTop: 14 }}>
              {view.serviceRequests.map((sr) => (
                <div key={sr.id} className="os-pipeline-row">
                  <div>
                    <strong>{sr.subject}</strong>
                    <small className="os-muted">{sr.description}</small>
                  </div>
                  <span className={`os-badge is-${sr.status}`}>{sr.status}</span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
