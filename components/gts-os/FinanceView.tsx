"use client";

import { useState, type FormEvent } from "react";
import type { FieldRecord } from "@/lib/domain/types";
import {
  computeProjectJobCosting,
  exportJournalPreviewCsv,
  formatUsdFromCents,
  generateGlJournalPreview,
} from "@/lib/os/finance-engine";
import type { GtsOsWorkspace, OsRole, PaymentRecord } from "@/lib/os/types";

type Props = {
  workspace: GtsOsWorkspace;
  recordsByOrderId: Record<string, FieldRecord>;
  activeRole: OsRole;
  busy: boolean;
  onReleaseBillingReview: (projectId: string) => Promise<void>;
  onPrepareMilestoneInvoice: (
    projectId: string,
    milestoneId: string,
    includeApprovedCos: boolean,
  ) => Promise<void>;
  onRecordPayment: (
    invoiceId: string,
    amountCents: number,
    method: PaymentRecord["method"],
    reference: string,
  ) => Promise<void>;
  onCreateChangeOrder: (input: {
    projectId: string;
    title: string;
    reason: string;
    amountUsd: number;
    costUsd: number;
    approveImmediately: boolean;
  }) => Promise<void>;
};

export default function FinanceView({
  workspace,
  recordsByOrderId,
  activeRole,
  busy,
  onReleaseBillingReview,
  onPrepareMilestoneInvoice,
  onRecordPayment,
  onCreateChangeOrder,
}: Props) {
  const [selectedProjectId, setSelectedProjectId] = useState(
    workspace.projects.find((p) => p.code === "DEMO-1039")?.id ?? workspace.projects[0]?.id ?? "",
  );
  const [includeCos, setIncludeCos] = useState(true);
  const [financeMessage, setFinanceMessage] = useState("");
  const [financeError, setFinanceError] = useState("");

  const [paymentTargetInvId, setPaymentTargetInvId] = useState<string | null>(null);
  const [paymentAmountUsd, setPaymentAmountUsd] = useState("500");
  const [paymentMethod, setPaymentMethod] = useState<PaymentRecord["method"]>("ach");
  const [paymentRef, setPaymentRef] = useState("");

  const [coTitle, setCoTitle] = useState("");
  const [coReason, setCoReason] = useState("");
  const [coAmountUsd, setCoAmountUsd] = useState("950");
  const [coCostUsd, setCoCostUsd] = useState("380");

  const canBill = activeRole === "admin" || activeRole === "billing_manager";
  const journalRows = generateGlJournalPreview(workspace);
  const selectedProject = workspace.projects.find((p) => p.id === selectedProjectId) ?? workspace.projects[0];

  function downloadGlCsv() {
    const csv = exportJournalPreviewCsv(workspace);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gts-gl-journal-preview-${workspace.updatedAt.slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleAddCo(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFinanceError("");
    setFinanceMessage("");
    if (!selectedProject) return;
    try {
      await onCreateChangeOrder({
        projectId: selectedProject.id,
        title: coTitle,
        reason: coReason,
        amountUsd: Number(coAmountUsd),
        costUsd: Number(coCostUsd),
        approveImmediately: true,
      });
      setCoTitle("");
      setCoReason("");
      setFinanceMessage(`Approved change order added to ${selectedProject.code}.`);
    } catch (err) {
      setFinanceError(err instanceof Error ? err.message : "Could not add change order.");
    }
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS FINANCE · TRANSACTIONAL BILLING VS FORMAL ACCOUNTING</span>
          <h2>Billing review gates, milestone invoices, AR &amp; job costing.</h2>
          <p>
            Operational PM approval and Financial Billing Review are strictly separated. Formal
            double-entry GL posting stays locked (<code>formalGlProductionEnabled = false</code>) until
            accountant verification.
          </p>
        </div>
        <button type="button" className="os-ghost-btn" onClick={downloadGlCsv}>
          Export Accounting Journal Preview CSV ↓
        </button>
      </section>

      {financeError && <p className="os-error-banner">{financeError}</p>}
      {financeMessage && <p className="os-notice-banner">{financeMessage}</p>}

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>SEPARATED BILLING GATE</span>
              <h3>Milestone Invoicing &amp; Operational Locks</h3>
            </div>
            <label className="os-inline-select">
              <span className="os-muted">Project</span>
              <select
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
              >
                {workspace.projects
                  .filter((p) => p.status !== "cancelled")
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.code} — {p.siteName}
                    </option>
                  ))}
              </select>
            </label>
          </header>

          {selectedProject && (
            <>
              {(() => {
                const rec = recordsByOrderId[selectedProject.workOrderId];
                const costing = computeProjectJobCosting(workspace, selectedProject);
                const opsApproved =
                  Boolean(selectedProject.operationalApprovedAt) ||
                  rec?.phase === "approved" ||
                  rec?.phase === "closed";

                return (
                  <div className="os-billing-box">
                    <div className="os-gate-strip">
                      <div>
                        <span>FIELD / PM APPROVAL GATE</span>
                        <strong className={opsApproved ? "os-lime" : "os-danger"}>
                          {opsApproved
                            ? `Verified (${rec?.phase ?? "approved"})`
                            : `Locked (${rec?.phase ?? "work"} — tech work cannot bypass PM gate)`}
                        </strong>
                      </div>
                      <div>
                        <span>BILLING REVIEW GATE</span>
                        <strong className={selectedProject.billingReviewedAt ? "os-lime" : ""}>
                          {selectedProject.billingReviewedAt
                            ? `Released by ${selectedProject.billingReviewedBy}`
                            : "Awaiting Billing Review"}
                        </strong>
                      </div>
                      <div>
                        <span>CONTRACT AUTHORIZED</span>
                        <strong>{formatUsdFromCents(costing.authorizedTotalCents)}</strong>
                      </div>
                    </div>

                    {!selectedProject.billingReviewedAt && (
                      <div className="os-entity-actions">
                        <button
                          type="button"
                          className="os-primary-btn"
                          disabled={busy || !canBill}
                          onClick={async () => {
                            setFinanceError("");
                            setFinanceMessage("");
                            try {
                              await onReleaseBillingReview(selectedProject.id);
                              setFinanceMessage(`Billing review released on ${selectedProject.code}.`);
                            } catch (err) {
                              setFinanceError(err instanceof Error ? err.message : "Gate blocked.");
                            }
                          }}
                        >
                          {canBill
                            ? "Release Separate Billing Review →"
                            : "Switch role to Billing Manager or Admin"}
                        </button>
                      </div>
                    )}

                    <label className="os-checkbox-row">
                      <input
                        type="checkbox"
                        checked={includeCos}
                        onChange={(e) => setIncludeCos(e.target.checked)}
                      />
                      <span>Include unbilled approved Change Orders on next milestone invoice</span>
                    </label>

                    <div className="os-card-list">
                      {selectedProject.milestones.map((ms) => (
                        <div key={ms.id} className="os-pipeline-row">
                          <div>
                            <strong>{ms.label}</strong>
                            <small className="os-muted">
                              Trigger: <b>{ms.trigger.replace(/_/g, " ")}</b> · Base Share:{" "}
                              <b>
                                {formatUsdFromCents(
                                  Math.round((selectedProject.contractBaseCents * ms.percent) / 100),
                                )}
                              </b>
                            </small>
                          </div>
                          {ms.status === "invoiced" ? (
                            <span className="os-tag-ok">Invoiced ✓</span>
                          ) : (
                            <button
                              type="button"
                              className="os-primary-btn"
                              disabled={busy || !canBill}
                              onClick={async () => {
                                setFinanceError("");
                                setFinanceMessage("");
                                try {
                                  await onPrepareMilestoneInvoice(
                                    selectedProject.id,
                                    ms.id,
                                    includeCos,
                                  );
                                  setFinanceMessage(`Prepared & issued invoice for ${ms.label}.`);
                                } catch (err) {
                                  setFinanceError(err instanceof Error ? err.message : "Invoice blocked.");
                                }
                              }}
                            >
                              Prepare &amp; Issue Invoice →
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </>
          )}

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>APPROVED CHANGE ORDER ENTRY</span>
              <h3>Add Change Order to {selectedProject?.code}</h3>
            </div>
          </header>

          <form className="os-form" onSubmit={handleAddCo}>
            <div className="os-form-grid">
              <label>
                <span>Change Order Title</span>
                <input
                  placeholder="Add perimeter deterrence horn/strobe"
                  value={coTitle}
                  onChange={(e) => setCoTitle(e.target.value)}
                />
              </label>
              <label>
                <span>Justification / Customer Request</span>
                <input
                  placeholder="Requested during site walkthrough"
                  value={coReason}
                  onChange={(e) => setCoReason(e.target.value)}
                />
              </label>
              <label>
                <span>Contract Addition (USD)</span>
                <input
                  type="number"
                  min={1}
                  value={coAmountUsd}
                  onChange={(e) => setCoAmountUsd(e.target.value)}
                />
              </label>
              <label>
                <span>Internal Direct Cost (USD)</span>
                <input
                  type="number"
                  min={0}
                  value={coCostUsd}
                  onChange={(e) => setCoCostUsd(e.target.value)}
                />
              </label>
            </div>
            <button type="submit" className="os-ghost-btn" disabled={busy || !canBill}>
              Approve &amp; Attach Change Order →
            </button>
          </form>
        </section>

        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>ACCOUNTS RECEIVABLE &amp; RECONCILIATION</span>
              <h3>Invoices &amp; Partial Payments ({workspace.invoices.length})</h3>
            </div>
            <span className="os-mono-count">IDEMPOTENT GUARD ACTIVE</span>
          </header>

          <div className="os-card-list">
            {workspace.invoices.map((inv) => {
              const customer = workspace.customers.find((c) => c.id === inv.customerId);
              const project = workspace.projects.find((p) => p.id === inv.projectId);
              const payingThis = paymentTargetInvId === inv.id;

              return (
                <article key={inv.id} className="os-entity-card">
                  <div className="os-entity-top">
                    <div>
                      <span className="os-code">{inv.invoiceNumber}</span>{" "}
                      <span className={`os-badge is-${inv.status}`}>{inv.status}</span>
                    </div>
                    <strong>
                      Balance: {formatUsdFromCents(inv.balanceCents)}{" "}
                      <small className="os-muted">/ {formatUsdFromCents(inv.totalCents)}</small>
                    </strong>
                  </div>
                  <p className="os-muted">
                    {customer?.name} · {project?.code} · {inv.milestoneLabel} · Due {inv.dueOn}
                  </p>
                  {inv.operationalApprovedRef && (
                    <small className="os-lime">Ops Sign-off Ref: {inv.operationalApprovedRef}</small>
                  )}
                  {inv.balanceCents > 0 && canBill && (
                    <div className="os-entity-actions">
                      <button
                        type="button"
                        className="os-ghost-btn"
                        onClick={() => {
                          setPaymentTargetInvId(payingThis ? null : inv.id);
                          setPaymentAmountUsd((inv.balanceCents / 100).toFixed(2));
                          setPaymentRef(`ACH-${inv.invoiceNumber}`);
                        }}
                      >
                        {payingThis ? "Close payment" : "Record Partial / Full Payment →"}
                      </button>
                    </div>
                  )}

                  {payingThis && (
                    <div className="os-inline-drawer">
                      <div className="os-form-grid">
                        <label>
                          <span>Amount (USD)</span>
                          <input
                            type="number"
                            step="0.01"
                            value={paymentAmountUsd}
                            onChange={(e) => setPaymentAmountUsd(e.target.value)}
                          />
                        </label>
                        <label>
                          <span>Method</span>
                          <select
                            value={paymentMethod}
                            onChange={(e) => setPaymentMethod(e.target.value as PaymentRecord["method"])}
                          >
                            <option value="ach">ACH Settlement</option>
                            <option value="check">Check</option>
                            <option value="wire">Wire</option>
                            <option value="sandbox_card_token">Sandbox PSP Token</option>
                          </select>
                        </label>
                        <label>
                          <span>Reference</span>
                          <input value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} />
                        </label>
                      </div>
                      <button
                        type="button"
                        className="os-primary-btn"
                        disabled={busy}
                        onClick={async () => {
                          setFinanceError("");
                          try {
                            await onRecordPayment(
                              inv.id,
                              Math.round(Number(paymentAmountUsd) * 100),
                              paymentMethod,
                              paymentRef,
                            );
                            setPaymentTargetInvId(null);
                            setFinanceMessage(`Reconciled payment on ${inv.invoiceNumber}.`);
                          } catch (err) {
                            setFinanceError(err instanceof Error ? err.message : "Payment failed.");
                          }
                        }}
                      >
                        Post Payment &amp; Update AR Balance →
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>GL ARCHITECTURAL PREVIEW (CPA LOCKED)</span>
              <h3>Chart-of-Accounts Journal Stream ({journalRows.length} entries)</h3>
            </div>
            <span className="os-badge is-warning">READ-ONLY PREVIEW</span>
          </header>

          <div className="os-table-scroll">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Acct</th>
                  <th>Project</th>
                  <th>Debit</th>
                  <th>Credit</th>
                </tr>
              </thead>
              <tbody>
                {journalRows.slice(0, 8).map((row) => (
                  <tr key={row.id}>
                    <td>{row.date}</td>
                    <td>
                      <span className="os-code">{row.accountCode}</span>
                      <small>{row.accountName}</small>
                    </td>
                    <td>{row.projectCode}</td>
                    <td className="os-num">
                      {row.debitCents > 0 ? formatUsdFromCents(row.debitCents) : "—"}
                    </td>
                    <td className="os-num">
                      {row.creditCents > 0 ? formatUsdFromCents(row.creditCents) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
