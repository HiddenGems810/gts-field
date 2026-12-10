"use client";

import ArrowIcon from "@/components/arrow-icon";
import { useState, type FormEvent } from "react";
import type { FieldRecord } from "@/lib/domain/types";
import {
  computeProjectJobCosting,
  exportJournalPreviewCsv,
  formatUsdFromCents,
  generateGlJournalPreview,
} from "@/lib/os/finance-engine";
import type {
  ExpenseRecord,
  GtsOsWorkspace,
  InvoiceRecord,
  OsRole,
  PaymentRecord,
} from "@/lib/os/types";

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
  onDecideChangeOrder: (
    changeOrderId: string,
    decision: "approve" | "reject",
  ) => Promise<void>;
  onRecordExpense: (input: {
    projectId: string;
    vendor: string;
    category: ExpenseRecord["category"];
    description: string;
    amountUsd: number;
    receiptRef: string;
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
  onDecideChangeOrder,
  onRecordExpense,
}: Props) {
  const [selectedProjectId, setSelectedProjectId] = useState(
    workspace.projects.find((p) => p.code === "DEMO-1039")?.id ?? workspace.projects[0]?.id ?? "",
  );
  const [includeCos, setIncludeCos] = useState(true);
  const [financeMessage, setFinanceMessage] = useState("");
  const [financeError, setFinanceError] = useState("");

  const [paymentTargetInvId, setPaymentTargetInvId] = useState<string | null>(null);
  const [printInvoice, setPrintInvoice] = useState<InvoiceRecord | null>(null);
  const [paymentAmountUsd, setPaymentAmountUsd] = useState("500");
  const [paymentMethod, setPaymentMethod] = useState<PaymentRecord["method"]>("ach");
  const [paymentRef, setPaymentRef] = useState("");

  const [coTitle, setCoTitle] = useState("");
  const [coReason, setCoReason] = useState("");
  const [coAmountUsd, setCoAmountUsd] = useState("950");
  const [coCostUsd, setCoCostUsd] = useState("380");
  const [coApproveNow, setCoApproveNow] = useState(false);

  const [expVendor, setExpVendor] = useState("");
  const [expCategory, setExpCategory] = useState<ExpenseRecord["category"]>("hardware");
  const [expDesc, setExpDesc] = useState("");
  const [expAmountUsd, setExpAmountUsd] = useState("420");
  const [expRef, setExpRef] = useState("");

  const canBill = activeRole === "admin" || activeRole === "billing_manager";
  const canApproveCo =
    activeRole === "admin" || activeRole === "billing_manager" || activeRole === "project_manager";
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
        approveImmediately: coApproveNow,
      });
      setCoTitle("");
      setCoReason("");
      setFinanceMessage(
        coApproveNow
          ? `Approved change order added to ${selectedProject.code}.`
          : `Change order submitted for ${selectedProject.code} (awaiting approval).`,
      );
    } catch (err) {
      setFinanceError(err instanceof Error ? err.message : "Could not add change order.");
    }
  }

  async function handleAddExpense(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFinanceError("");
    setFinanceMessage("");
    if (!selectedProject) return;
    try {
      await onRecordExpense({
        projectId: selectedProject.id,
        vendor: expVendor,
        category: expCategory,
        description: expDesc,
        amountUsd: Number(expAmountUsd),
        receiptRef: expRef,
      });
      setExpVendor("");
      setExpDesc("");
      setExpRef("");
      setFinanceMessage(`Recorded expense against ${selectedProject.code} job costing.`);
    } catch (err) {
      setFinanceError(err instanceof Error ? err.message : "Could not log expense.");
    }
  }

  const projectChangeOrders = selectedProject
    ? workspace.changeOrders.filter((c) => c.projectId === selectedProject.id)
    : [];
  const projectExpenses = selectedProject
    ? workspace.expenses.filter((ex) => ex.projectId === selectedProject.id)
    : [];

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS FINANCE · BILLING GATE &amp; ACCOUNTING CONTROL</span>
          <h2>Billing review gates, milestone invoices, AR &amp; job costing.</h2>
          <p>
            Project manager approval and financial billing review stay strictly separated.
            General Ledger posting remains held until CPA sign-off.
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
                  Boolean(projectHasOpsApproval(selectedProject, rec)) || false;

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
                        <span>RECORDED COST / PROVISIONAL MARGIN</span>
                        <strong>
                          {costing.recordedDirectCostCents === null
                            ? "Awaiting approved costs"
                            : formatUsdFromCents(costing.recordedDirectCostCents)}
                          {costing.estimatedContractMarginPercent !== null &&
                            ` (${costing.estimatedContractMarginPercent}% of contract)`}
                        </strong>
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
              <span>CHANGE ORDERS ON {selectedProject?.code}</span>
              <h3>Pending &amp; Approved Scope Additions ({projectChangeOrders.length})</h3>
            </div>
          </header>

          {projectChangeOrders.length > 0 && (
            <div className="os-card-list" style={{ marginBottom: 14 }}>
              {projectChangeOrders.map((co) => (
                <div key={co.id} className="os-pipeline-row">
                  <div>
                    <span className="os-code">{co.number}</span>{" "}
                    <strong>{co.title}</strong> ({formatUsdFromCents(co.amountCents)})
                    <small className="os-muted">{co.reason}</small>
                  </div>
                  <div className="os-btn-group">
                    <span className={`os-badge is-${co.status}`}>{co.status.replace(/_/g, " ")}</span>
                    {co.status === "pending_approval" && canApproveCo && (
                      <>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onDecideChangeOrder(co.id, "approve")}
                        >
                          Approve CO
                        </button>
                        <button
                          type="button"
                          className="os-ghost-btn"
                          onClick={() => void onDecideChangeOrder(co.id, "reject")}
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
            <label className="os-checkbox-row">
              <input
                type="checkbox"
                checked={coApproveNow}
                onChange={(e) => setCoApproveNow(e.target.checked)}
              />
              <span>Customer sign-off already received (approve immediately; uncheck to send for Customer Portal review)</span>
            </label>
            <button type="submit" className="os-ghost-btn" disabled={busy || !canApproveCo}>
              {coApproveNow ? "Approve & Attach Change Order →" : "Create Pending Change Order →"}
            </button>
          </form>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>MATERIAL &amp; VENDOR JOB COSTING</span>
              <h3>Expenses on {selectedProject?.code} ({projectExpenses.length})</h3>
            </div>
          </header>

          {projectExpenses.length > 0 && (
            <div className="os-card-list" style={{ marginBottom: 14 }}>
              {projectExpenses.map((ex) => (
                <div key={ex.id} className="os-pipeline-row">
                  <div>
                    <strong>{ex.vendor}</strong> · <span className="os-code">{ex.category}</span>
                    <small className="os-muted">{ex.description} · Ref {ex.receiptRef}</small>
                  </div>
                  <strong>{formatUsdFromCents(ex.amountCents)}</strong>
                </div>
              ))}
            </div>
          )}

          <form className="os-form" onSubmit={handleAddExpense}>
            <div className="os-form-grid">
              <label>
                <span>Vendor / Supplier</span>
                <input
                  placeholder="Graybar Electrical"
                  value={expVendor}
                  onChange={(e) => setExpVendor(e.target.value)}
                />
              </label>
              <label>
                <span>Category</span>
                <select
                  value={expCategory}
                  onChange={(e) => setExpCategory(e.target.value as ExpenseRecord["category"])}
                >
                  <option value="hardware">Hardware / Mounts</option>
                  <option value="cabling">Conduit / Cat6A Cabling</option>
                  <option value="subcontract">Subcontractor</option>
                  <option value="permit">Municipal Permit</option>
                  <option value="other">Other Field Material</option>
                </select>
              </label>
              <label>
                <span>Description</span>
                <input
                  placeholder="200ft 3/4in rigid conduit & NEMA fittings"
                  value={expDesc}
                  onChange={(e) => setExpDesc(e.target.value)}
                />
              </label>
              <label>
                <span>Amount (USD) &amp; Receipt Ref</span>
                <div className="os-btn-group">
                  <input
                    type="number"
                    min={1}
                    value={expAmountUsd}
                    onChange={(e) => setExpAmountUsd(e.target.value)}
                  />
                  <input
                    placeholder="PO-GB-551"
                    value={expRef}
                    onChange={(e) => setExpRef(e.target.value)}
                  />
                </div>
              </label>
            </div>
            <button type="submit" className="os-ghost-btn" disabled={busy || !canBill}>
              + Log Material Expense into Project Job Costing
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
                  {inv.lines.length > 0 && (
                    <div className="os-inv-lines">
                      {inv.lines.map((line) => (
                        <small key={line.id} className="os-muted" style={{ display: "block" }}>
                          • {line.description}: {formatUsdFromCents(line.amountCents)}
                        </small>
                      ))}
                    </div>
                  )}
                  {inv.operationalApprovedRef && (
                    <small className="os-lime">Ops Sign-off Ref: {inv.operationalApprovedRef}</small>
                  )}
                  <div className="os-entity-actions">
                    <button
                      type="button"
                      className="os-ghost-btn"
                      onClick={() => setPrintInvoice(inv)}
                    >
                      View / Print Invoice PDF <ArrowIcon />
                    </button>
                    {inv.balanceCents > 0 && canBill && (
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
                    )}
                  </div>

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
                            <option value="sandbox_card_token">Card Settlement Reference</option>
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

      {printInvoice && (() => {
        const customer = workspace.customers.find((c) => c.id === printInvoice.customerId);
        const project = workspace.projects.find((p) => p.id === printInvoice.projectId);
        return (
          <div
            className="os-invoice-modal"
            role="dialog"
            aria-modal="true"
            aria-label={`Printable Invoice ${printInvoice.invoiceNumber}`}
          >
            <div className="os-invoice-paper">
              <div className="os-invoice-modal-bar os-no-print">
                <span>PRINT-READY CLIENT INVOICE · {printInvoice.invoiceNumber}</span>
                <div className="os-btn-group">
                  <button
                    type="button"
                    className="os-primary-btn"
                    onClick={() => window.print()}
                  >
                    Print / Save Invoice PDF <ArrowIcon />
                  </button>
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => setPrintInvoice(null)}
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="os-invoice-header">
                <div>
                  <img
                    src="/brand/gts-field-wordmark.png"
                    alt="Georgia Technology Systems"
                    className="os-invoice-wordmark"
                  />
                  <p>Georgia Technology Systems · Commercial Surveillance &amp; Field Engineering</p>
                </div>
                <div className="os-invoice-title-block">
                  <span>CLIENT TAX INVOICE</span>
                  <strong>{printInvoice.invoiceNumber}</strong>
                  <small>Status: {printInvoice.status.toUpperCase()} · Due {printInvoice.dueOn}</small>
                </div>
              </div>

              <div className="os-invoice-facts">
                <div>
                  <span>BILL TO</span>
                  <strong>{customer?.name ?? "Customer Account"}</strong>
                  <p>{customer?.contactName} · {customer?.contactEmail}</p>
                  <p>{customer?.billingAddress}</p>
                </div>
                <div>
                  <span>PROJECT &amp; GOVERNANCE</span>
                  <strong>{project?.code} — {project?.siteName}</strong>
                  <p>Milestone: {printInvoice.milestoneLabel}</p>
                  <p>Terms: {customer?.paymentTerms ?? "Net 30"}</p>
                  {printInvoice.operationalApprovedRef && (
                    <p>Ops Approval Ref: {printInvoice.operationalApprovedRef}</p>
                  )}
                  <p>Billing Reviewed: {printInvoice.billingApprovedBy ?? "Verified"}</p>
                </div>
              </div>

              <table className="os-invoice-table">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th>Qty</th>
                    <th>Unit Price</th>
                    <th>Taxable</th>
                    <th>Line Total</th>
                  </tr>
                </thead>
                <tbody>
                  {printInvoice.lines.map((line) => (
                    <tr key={line.id}>
                      <td>{line.description}</td>
                      <td>{line.quantity}</td>
                      <td>{formatUsdFromCents(line.unitPriceCents)}</td>
                      <td>{line.taxable ? "Yes" : "No"}</td>
                      <td>{formatUsdFromCents(line.amountCents)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="os-invoice-totals">
                <div><span>Subtotal</span><strong>{formatUsdFromCents(printInvoice.subtotalCents)}</strong></div>
                <div><span>Sales Tax</span><strong>{formatUsdFromCents(printInvoice.taxCents)}</strong></div>
                <div><span>Invoice Total</span><strong>{formatUsdFromCents(printInvoice.totalCents)}</strong></div>
                <div><span>Paid to Date</span><strong>{formatUsdFromCents(printInvoice.paidCents)}</strong></div>
                <div className="is-balance"><span>Balance Due</span><strong>{formatUsdFromCents(printInvoice.balanceCents)}</strong></div>
              </div>

              <footer className="os-invoice-foot">
                <span>Remit ACH / Check referencing {printInvoice.invoiceNumber}</span>
                <span>Idempotency Key: {printInvoice.idempotencyKey}</span>
              </footer>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

function projectHasOpsApproval(
  project: GtsOsWorkspace["projects"][number],
  rec: FieldRecord | undefined,
): boolean {
  return (
    Boolean(project.operationalApprovedAt) ||
    rec?.phase === "approved" ||
    rec?.phase === "closed"
  );
}
