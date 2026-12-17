"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { formatUsdCents as money, parseDollarsToCents } from "@/lib/format";
import { buildCsvDocument } from "@/lib/omega-finance";

export type ExpenseRow = {
  id: string;
  project_id: string;
  category: string;
  vendor: string;
  description: string;
  amount_cents: number;
  incurred_on: string;
  invoice_ref?: string | null;
  due_date?: string | null;
  payment_status?: string | null;
  amount_paid_cents?: number | null;
  paid_at?: string | null;
  receipt_object_path?: string | null;
  receipt_file_name?: string | null;
};

export type ServiceAgreementRow = {
  id: string;
  customer_id: string;
  title: string;
  cadence: string;
  next_service_date: string;
  annual_value_cents: number;
  status: string;
};

export type InventoryItemRow = {
  id: string;
  sku: string;
  name: string;
  category: string;
  qty_on_hand: number;
  reorder_point: number;
  unit_cost_cents: number;
  warehouse_location: string;
};

type InvoiceOption = {
  id: string;
  project_id: string;
  invoice_number: string;
  status: string;
  total_cents: number;
  paid_cents: number;
  balance_cents: number;
  due_on: string;
};

type ProjectOption = { id: string; project_code: string; proposal_title: string; contract_base_cents: number };
type CustomerOption = { id: string; name: string };

type ContributingPo = {
  id: string;
  po_number: string;
  vendor_name: string;
  status: string;
  total_cents: number;
  effective_received_cents: number;
  invoiced_cents: number;
  pending_reconciliation_cents: number;
  open_commitment_cents: number;
};

type ContributingExpense = {
  id: string;
  vendor: string;
  invoice_ref: string;
  purchase_order_id: string | null;
  category: string;
  description: string;
  amount_cents: number;
  amount_paid_cents: number;
  payment_status: string;
  incurred_on: string;
};

type FinancialSummaryResult = {
  project_id: string;
  project_code: string;
  original_contract_cents: number;
  approved_change_orders_cents: number;
  revised_contract_cents: number;
  invoiced_cents: number;
  collected_cents: number;
  ar_balance_cents: number;
  unbilled_contract_cents: number;
  labor_cost_cents: number;
  received_pending_reconciliation_cents?: number;
  reconciled_po_invoice_cents?: number;
  other_expenses_cents?: number;
  expense_cost_cents: number;
  total_recognized_cost_cents?: number;
  committed_po_cents: number;
  est_remaining_cents: number;
  actual_cost_cents: number;
  projected_final_cost_cents: number;
  projected_profit_cents: number;
  projected_margin_pct: number;
  supplier_liabilities_cents?: number;
  cost_data_recorded: boolean;
  is_provisional?: boolean;
  cost_completeness_flags?: string[];
  contributing_pos?: ContributingPo[];
  contributing_expenses?: ContributingExpense[];
};

export default function FinanceReportsPanel({
  organizationId,
  projects,
  customers,
  invoices,
  onInvoiceUpdated,
  initialExpenses,
  initialAgreements,
  initialInventory,
}: {
  organizationId: string;
  projects: ProjectOption[];
  customers: CustomerOption[];
  invoices: InvoiceOption[];
  onInvoiceUpdated: (invoiceId: string, paidCents: number, balanceCents: number, status: string) => void;
  initialExpenses: ExpenseRow[];
  initialAgreements: ServiceAgreementRow[];
  initialInventory: InventoryItemRow[];
}) {
  const [subTab, setSubTab] = useState<"payments" | "expenses" | "profitability" | "agreements">("payments");
  const [expenses, setExpenses] = useState<ExpenseRow[]>(initialExpenses);
  const [agreements, setAgreements] = useState<ServiceAgreementRow[]>(initialAgreements);
  const [inventory, setInventory] = useState<InventoryItemRow[]>(initialInventory);
  const [summary, setSummary] = useState<FinancialSummaryResult | null>(null);
  const [summaryProjectId, setSummaryProjectId] = useState(projects[0]?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const summaryReqRef = useRef(0);

  const loadProfitability = useCallback(async (projectId: string) => {
    if (!projectId) {
      setSummary(null);
      return;
    }
    const reqId = ++summaryReqRef.current;
    setBusy(true);
    setErrorMsg(null);
    try {
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_project_financial_summary", {
        target_organization_id: organizationId,
        target_project_id: projectId,
      });
      if (reqId !== summaryReqRef.current) return;
      if (error || !data) throw new Error(error?.message || "Could not load project profitability.");
      setSummary(data as FinancialSummaryResult);
    } catch (err) {
      if (reqId !== summaryReqRef.current) return;
      setErrorMsg(err instanceof Error ? err.message : "Could not load project profitability.");
    } finally {
      if (reqId === summaryReqRef.current) setBusy(false);
    }
  }, [organizationId]);

  useEffect(() => {
    if (subTab !== "profitability" || !summaryProjectId) return;
    let active = true;
    const reqId = ++summaryReqRef.current;
    void (async () => {
      setBusy(true);
      setErrorMsg(null);
      try {
        const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_project_financial_summary", {
          target_organization_id: organizationId,
          target_project_id: summaryProjectId,
        });
        if (!active || reqId !== summaryReqRef.current) return;
        if (error || !data) throw new Error(error?.message || "Could not load project profitability.");
        setSummary(data as FinancialSummaryResult);
      } catch (err) {
        if (!active || reqId !== summaryReqRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not load project profitability.");
      } finally {
        if (active && reqId === summaryReqRef.current) setBusy(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [subTab, summaryProjectId, organizationId]);

  // Payment form
  const openInvoices = invoices.filter((inv) => inv.status !== "paid" && inv.status !== "void" && inv.balance_cents > 0);
  const [payInvoiceId, setPayInvoiceId] = useState(openInvoices[0]?.id ?? "");
  const [payAmountDollars, setPayAmountDollars] = useState("");
  const [payMethod, setPayMethod] = useState<"ach" | "check" | "wire">("ach");
  const [payRef, setPayRef] = useState("");

  // Expense form
  const [expProjectId, setExpProjectId] = useState(projects[0]?.id ?? "");
  const [expCategory, setExpCategory] = useState("materials");
  const [expVendor, setExpVendor] = useState("");
  const [expDesc, setExpDesc] = useState("");
  const [expAmountDollars, setExpAmountDollars] = useState("");
  const [expInvoiceRef, setExpInvoiceRef] = useState("");
  const [expDueDate, setExpDueDate] = useState("");
  const [expPaymentStatus, setExpPaymentStatus] = useState<"outstanding" | "paid">("outstanding");
  const [expReceiptFile, setExpReceiptFile] = useState<File | null>(null);

  // PM Agreement form
  const [agrCustomerId, setAgrCustomerId] = useState(customers[0]?.id ?? "");
  const [agrTitle, setAgrTitle] = useState("");
  const [agrCadence, setAgrCadence] = useState<"monthly" | "quarterly" | "semiannual" | "annual">("quarterly");
  const [agrNextDate, setAgrNextDate] = useState(() => new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10));
  const [agrAnnualDollars, setAgrAnnualDollars] = useState("");

  // Inventory form
  const [invSku, setInvSku] = useState("");
  const [invName, setInvName] = useState("");
  const [invQty, setInvQty] = useState("0");

  async function handleRecordPayment(e: FormEvent) {
    e.preventDefault();
    if (!payInvoiceId) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const cents = parseDollarsToCents(payAmountDollars);
      if (cents <= 0) throw new Error("Enter a payment amount greater than $0.");
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.rpc("gts_os_record_payment", {
        target_organization_id: organizationId,
        target_invoice_id: payInvoiceId,
        target_amount_cents: cents,
        target_method: payMethod,
        target_reference: payRef.trim() || `${payMethod.toUpperCase()}-PMT`,
      });
      if (error || !data) throw new Error(error?.message || "Payment could not be recorded.");
      const res = data as { invoice_id: string; paid_cents: number; balance_cents: number; status: string };
      onInvoiceUpdated(res.invoice_id, res.paid_cents, res.balance_cents, res.status);
      setPayAmountDollars("");
      setPayRef("");
      setStatusMsg(`Payment recorded (${money(cents)}). Invoice status is now ${res.status.toUpperCase()}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Payment failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddExpense(e: FormEvent) {
    e.preventDefault();
    if (!expProjectId || !expVendor.trim() || !expDesc.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const cents = parseDollarsToCents(expAmountDollars);
      if (cents <= 0) throw new Error("Enter an expense amount greater than $0.");
      const supabase = createSupabaseBrowserClient();
      let receiptPath: string | null = null;
      let receiptName: string | null = null;
      if (expReceiptFile) {
        const safeName = expReceiptFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        receiptPath = `${organizationId}/${expProjectId}/${Date.now()}-${safeName}`;
        receiptName = expReceiptFile.name;
        const { error: upErr } = await supabase.storage
          .from("gts-expense-receipts")
          .upload(receiptPath, expReceiptFile, { contentType: expReceiptFile.type || "application/pdf", upsert: false });
        if (upErr) throw new Error(upErr.message);
      }
      const today = new Date().toISOString().slice(0, 10);
      const { data, error } = await supabase
        .from("gts_os_expenses")
        .insert({
          organization_id: organizationId,
          project_id: expProjectId,
          category: expCategory,
          vendor: expVendor.trim(),
          description: expDesc.trim(),
          amount_cents: cents,
          incurred_on: today,
          invoice_ref: expInvoiceRef.trim(),
          due_date: expDueDate || null,
          payment_status: expPaymentStatus,
          amount_paid_cents: expPaymentStatus === "paid" ? cents : 0,
          paid_at: expPaymentStatus === "paid" ? today : null,
          receipt_object_path: receiptPath,
          receipt_file_name: receiptName,
        })
        .select("id,project_id,category,vendor,description,amount_cents,incurred_on,invoice_ref,due_date,payment_status,amount_paid_cents,paid_at,receipt_object_path,receipt_file_name")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not record expense.");
      setExpenses((prev) => [data as ExpenseRow, ...prev]);
      setExpVendor("");
      setExpDesc("");
      setExpAmountDollars("");
      setExpInvoiceRef("");
      setExpDueDate("");
      setExpPaymentStatus("outstanding");
      setExpReceiptFile(null);
      setStatusMsg(
        receiptName
          ? `Expense (${money(cents)}, ${expPaymentStatus}) & receipt "${receiptName}" saved.`
          : `Expense (${money(cents)}, ${expPaymentStatus}) added to project job costing.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not record expense.");
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkExpensePaid(ex: ExpenseRow) {
    const remaining = Math.max(0, ex.amount_cents - (ex.amount_paid_cents ?? 0));
    if (remaining <= 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.rpc("gts_os_record_expense_payment", {
        target_organization_id: organizationId,
        target_expense_id: ex.id,
        target_payment_cents: remaining,
        target_paid_at: new Date().toISOString().slice(0, 10),
        target_payment_reference: ex.invoice_ref || "MARKED-PAID",
      });
      if (error) throw new Error(error.message);
      const res = data as { amount_paid_cents: number; payment_status: string };
      setExpenses((prev) =>
        prev.map((row) =>
          row.id === ex.id
            ? { ...row, amount_paid_cents: res.amount_paid_cents, payment_status: res.payment_status, paid_at: new Date().toISOString().slice(0, 10) }
            : row,
        ),
      );
      setStatusMsg(`Recorded payment of ${money(remaining)} for ${ex.vendor} (total expense unchanged — no double counting).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not mark expense as paid.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewReceipt(ex: ExpenseRow) {
    if (!ex.receipt_object_path) return;
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.storage
        .from("gts-expense-receipts")
        .createSignedUrl(ex.receipt_object_path, 300);
      if (error || !data?.signedUrl) throw new Error(error?.message || "Could not open receipt.");
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not open receipt.");
    }
  }

  function handleExportCsv() {
    const csv = buildCsvDocument(
      ["Project Code", "Title", "Contract ($)", "Invoiced ($)", "Collected ($)", "AR Balance ($)"],
      projects.map((p) => {
        const pInvs = invoices.filter((i) => i.project_id === p.id && i.status !== "void");
        const inv = pInvs.reduce((s, i) => s + i.total_cents, 0);
        const paid = pInvs.reduce((s, i) => s + i.paid_cents, 0);
        return [
          p.project_code,
          p.proposal_title,
          (p.contract_base_cents / 100).toFixed(2),
          (inv / 100).toFixed(2),
          (paid / 100).toFixed(2),
          ((inv - paid) / 100).toFixed(2),
        ];
      })
    );
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `GTS-Executive-Financial-Summary-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatusMsg("Executive financial CSV downloaded (formula-injection protected).");
  }

  async function handleAddAgreement(e: FormEvent) {
    e.preventDefault();
    if (!agrCustomerId || !agrTitle.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cents = parseDollarsToCents(agrAnnualDollars);
      const { data, error } = await supabase
        .from("gts_os_service_agreements")
        .insert({
          organization_id: organizationId,
          customer_id: agrCustomerId,
          title: agrTitle.trim(),
          cadence: agrCadence,
          next_service_date: agrNextDate,
          annual_value_cents: cents,
        })
        .select("id,customer_id,title,cadence,next_service_date,annual_value_cents,status")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not create service agreement.");
      setAgreements((prev) => [data as ServiceAgreementRow, ...prev]);
      setAgrTitle("");
      setAgrAnnualDollars("");
      setStatusMsg("Preventive maintenance agreement saved.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create service agreement.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddInventory(e: FormEvent) {
    e.preventDefault();
    if (!invSku.trim() || !invName.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase
        .from("gts_os_inventory_items")
        .insert({
          organization_id: organizationId,
          sku: invSku.trim(),
          name: invName.trim(),
          qty_on_hand: Math.max(0, Number.parseInt(invQty, 10) || 0),
        })
        .select("id,sku,name,category,qty_on_hand,reorder_point,unit_cost_cents,warehouse_location")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not add inventory item.");
      setInventory((prev) => [data as InventoryItemRow, ...prev]);
      setInvSku("");
      setInvName("");
      setInvQty("0");
      setStatusMsg("Inventory item recorded.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add inventory item.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-stack">
      <header className="hub-section-head">
        <div>
          <span className="team-kicker">EXECUTIVE FINANCE, JOB COSTING & MAINTENANCE</span>
          <h1>Payments, Job Costing & Reports</h1>
          <p>Record customer payments, track project expenses, inspect verified job profitability, and export executive CSVs. QuickBooks remains your accounting authority.</p>
        </div>
        <button type="button" className="secondary-inline-btn" onClick={handleExportCsv}>
          Export Executive CSV
        </button>
      </header>

      {errorMsg && <div className="team-error" role="alert"><span>{errorMsg}</span></div>}
      {statusMsg && <div className="team-success-note" role="status">{statusMsg}</div>}

      <div className="omega-subtabs" role="tablist" aria-label="Finance and Reports views">
        <button type="button" role="tab" aria-selected={subTab === "payments"} className={`hub-nav-btn${subTab === "payments" ? " is-active" : ""}`} onClick={() => setSubTab("payments")}>
          Record Payment <em>{openInvoices.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={subTab === "expenses"} className={`hub-nav-btn${subTab === "expenses" ? " is-active" : ""}`} onClick={() => setSubTab("expenses")}>
          Job Expenses <em>{expenses.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={subTab === "profitability"} className={`hub-nav-btn${subTab === "profitability" ? " is-active" : ""}`} onClick={() => setSubTab("profitability")}>
          Profitability
        </button>
        <button type="button" role="tab" aria-selected={subTab === "agreements"} className={`hub-nav-btn${subTab === "agreements" ? " is-active" : ""}`} onClick={() => setSubTab("agreements")}>
          PM & Inventory
        </button>
      </div>

      {subTab === "payments" && (
        <form className="pipeline-form" onSubmit={handleRecordPayment}>
          <div className="step-panel-heading"><span className="team-kicker">RECORD CUSTOMER PAYMENT (AR)</span></div>
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>OPEN INVOICE</span>
              <select value={payInvoiceId} onChange={(e) => setPayInvoiceId(e.target.value)} required>
                <option value="">Select open invoice…</option>
                {openInvoices.map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoice_number} — Balance {money(inv.balance_cents)} (Due {inv.due_on})
                  </option>
                ))}
              </select>
            </label>
            <label className="onboarding-field">
              <span>AMOUNT RECEIVED ($)</span>
              <input type="number" step="0.01" min="0.01" value={payAmountDollars} onChange={(e) => setPayAmountDollars(e.target.value)} placeholder="5000.00" required />
            </label>
            <label className="onboarding-field">
              <span>METHOD</span>
              <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}>
                <option value="ach">ACH Bank Transfer</option>
                <option value="check">Check</option>
                <option value="wire">Wire</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>REFERENCE / CHECK #</span>
              <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="CHK-4910" />
            </label>
          </div>
          <button type="submit" className="inline-primary" disabled={busy || !payInvoiceId}>Record Payment</button>
        </form>
      )}

      {subTab === "expenses" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleAddExpense}>
            <div className="step-panel-heading"><span className="team-kicker">LOG PROJECT EXPENSE</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>PROJECT</span>
                <select value={expProjectId} onChange={(e) => setExpProjectId(e.target.value)} required>
                  <option value="">Select project…</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>CATEGORY</span>
                <select value={expCategory} onChange={(e) => setExpCategory(e.target.value)}>
                  <option value="materials">Materials</option>
                  <option value="hardware">Hardware</option>
                  <option value="cabling">Cabling</option>
                  <option value="subcontract">Subcontractor</option>
                  <option value="rental">Lift / Equipment Rental</option>
                  <option value="shipping">Shipping</option>
                  <option value="travel">Travel</option>
                  <option value="permit">Permits</option>
                  <option value="misc">Miscellaneous</option>
                </select>
              </label>
              <label className="onboarding-field">
                <span>VENDOR</span>
                <input value={expVendor} onChange={(e) => setExpVendor(e.target.value)} placeholder="Sunbelt Rentals" required />
              </label>
              <label className="onboarding-field">
                <span>AMOUNT ($)</span>
                <input type="number" step="0.01" min="0.01" value={expAmountDollars} onChange={(e) => setExpAmountDollars(e.target.value)} placeholder="640.00" required />
              </label>
              <label className="onboarding-field">
                <span>SUPPLIER INVOICE / RECEIPT #</span>
                <input value={expInvoiceRef} onChange={(e) => setExpInvoiceRef(e.target.value)} placeholder="INV-88210" />
              </label>
              <label className="onboarding-field">
                <span>DUE DATE</span>
                <input type="date" value={expDueDate} onChange={(e) => setExpDueDate(e.target.value)} />
              </label>
              <label className="onboarding-field">
                <span>PAYMENT STATUS</span>
                <select value={expPaymentStatus} onChange={(e) => setExpPaymentStatus(e.target.value as "outstanding" | "paid")}>
                  <option value="outstanding">Outstanding (Unpaid)</option>
                  <option value="paid">Paid</option>
                </select>
              </label>
              <label className="onboarding-field">
                <span>ATTACH RECEIPT / INVOICE (PDF OR PHOTO)</span>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png,image/webp"
                  onChange={(e) => setExpReceiptFile(e.currentTarget.files?.[0] ?? null)}
                />
              </label>
            </div>
            <label className="onboarding-field">
              <span>DESCRIPTION</span>
              <input value={expDesc} onChange={(e) => setExpDesc(e.target.value)} placeholder="Scissor lift rental — 2 days" required />
            </label>
            <button type="submit" className="inline-primary" disabled={busy || !expProjectId}>Save Project Expense</button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {expenses.map((ex) => {
                const paid = ex.amount_paid_cents ?? 0;
                const balance = Math.max(0, ex.amount_cents - paid);
                const todayIso = new Date().toISOString().slice(0, 10);
                const isOverdue = balance > 0 && Boolean(ex.due_date && ex.due_date < todayIso);
                const statusLabel = isOverdue ? "OVERDUE" : (ex.payment_status || "outstanding").toUpperCase();
                return (
                  <div className="pipeline-row" key={ex.id}>
                    <div>
                      <strong>
                        {ex.vendor} · {ex.description}
                        {ex.invoice_ref ? ` (${ex.invoice_ref})` : ""}
                      </strong>
                      <small>
                        {ex.category.toUpperCase()} · {ex.incurred_on}
                        {ex.due_date ? ` · Due ${ex.due_date}` : ""} · {statusLabel}
                        {balance > 0 ? ` · Balance ${money(balance)}` : " · Settled"}
                      </small>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
                      <span className="step-count">{money(ex.amount_cents)}</span>
                      {ex.receipt_object_path && (
                        <button type="button" className="secondary-inline-btn" onClick={() => void handlePreviewReceipt(ex)}>
                          Receipt ↗
                        </button>
                      )}
                      {balance > 0 && (
                        <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleMarkExpensePaid(ex)}>
                          Mark Paid
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      )}

      {subTab === "profitability" && (
        <div className="hub-stack">
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>SELECT PROJECT</span>
              <select value={summaryProjectId} onChange={(e) => setSummaryProjectId(e.target.value)}>
                <option value="">Choose a project…</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
              </select>
            </label>
            <div className="onboarding-field" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="inline-primary" disabled={busy || !summaryProjectId} onClick={() => void loadProfitability(summaryProjectId)}>
                {busy ? "Refreshing…" : "Refresh Profitability"}
              </button>
            </div>
          </div>

          {summary && summary.project_id === summaryProjectId && (
            <section className="pipeline-section" style={{ display: "grid", gap: 16 }}>
              <div className="step-panel-heading">
                <span className="team-kicker">LIVE JOB COST LEDGER · {summary.project_code}</span>
                <span className="step-count">
                  {summary.cost_data_recorded
                    ? `${summary.projected_margin_pct}% ${summary.is_provisional ? "PROVISIONAL" : "FINAL"} MARGIN`
                    : "COSTS NOT YET RECORDED"}
                </span>
              </div>

              {!summary.cost_data_recorded && (
                <div className="team-conflict-backup">
                  <span>No labor, expense, received PO, or committed PO costs are logged for this job yet. GTS OS will never display an artificial 100% profit margin.</span>
                </div>
              )}

              {summary.cost_data_recorded && summary.is_provisional && (summary.cost_completeness_flags?.length ?? 0) > 0 && (
                <div className="workflow-activation-hint" role="status">
                  <strong>Provisional Margin Notice:</strong>{" "}
                  {(summary.cost_completeness_flags ?? [])
                    .map((flag) =>
                      flag === "pending_supplier_invoices"
                        ? "Received PO materials pending supplier invoice reconciliation"
                        : flag === "open_po_commitments"
                          ? "Open PO commitments not yet received"
                          : flag === "no_labor_recorded"
                            ? "No approved technician labor recorded yet"
                            : flag,
                    )
                    .join(" · ")}
                </div>
              )}

              <div style={{ display: "grid", gap: 12 }}>
                <div>
                  <span className="team-kicker" style={{ display: "block", marginBottom: 6 }}>CONTRACT</span>
                  <div className="omega-kpi-strip">
                    <div className="omega-kpi"><span>ORIGINAL CONTRACT</span><strong>{money(summary.original_contract_cents)}</strong></div>
                    <div className="omega-kpi"><span>APPROVED CHANGE ORDERS</span><strong>{money(summary.approved_change_orders_cents)}</strong></div>
                    <div className="omega-kpi"><span>REVISED CONTRACT</span><strong>{money(summary.revised_contract_cents)}</strong></div>
                  </div>
                </div>

                <div>
                  <span className="team-kicker" style={{ display: "block", marginBottom: 6 }}>ACTUAL &amp; RECOGNIZED JOB COSTS</span>
                  <div className="omega-kpi-strip">
                    <div className="omega-kpi"><span>APPROVED LABOR</span><strong>{money(summary.labor_cost_cents)}</strong></div>
                    <div className="omega-kpi"><span>RECEIVED POs (PENDING INVOICE)</span><strong>{money(summary.received_pending_reconciliation_cents ?? 0)}</strong></div>
                    <div className="omega-kpi"><span>RECONCILED PO INVOICES</span><strong>{money(summary.reconciled_po_invoice_cents ?? 0)}</strong></div>
                    <div className="omega-kpi"><span>OTHER EXPENSES</span><strong>{money(summary.other_expenses_cents ?? summary.expense_cost_cents)}</strong></div>
                    <div className="omega-kpi"><span>TOTAL RECOGNIZED COST</span><strong>{money(summary.total_recognized_cost_cents ?? summary.actual_cost_cents)}</strong></div>
                  </div>
                </div>

                <div>
                  <span className="team-kicker" style={{ display: "block", marginBottom: 6 }}>FUTURE COSTS &amp; PROFITABILITY</span>
                  <div className="omega-kpi-strip">
                    <div className="omega-kpi"><span>OPEN PO COMMITMENTS</span><strong>{money(summary.committed_po_cents)}</strong></div>
                    <div className="omega-kpi"><span>EST. REMAINING COST</span><strong>{money(summary.est_remaining_cents)}</strong></div>
                    <div className="omega-kpi"><span>PROJECTED FINAL COST</span><strong>{money(summary.projected_final_cost_cents)}</strong></div>
                    <div className="omega-kpi">
                      <span>PROJECTED GROSS PROFIT</span>
                      <strong>{summary.cost_data_recorded ? money(summary.projected_profit_cents) : "Pending costs"}</strong>
                    </div>
                  </div>
                </div>

                <div>
                  <span className="team-kicker" style={{ display: "block", marginBottom: 6 }}>CASH FLOW &amp; LIABILITIES (DISTINCT FROM JOB COST)</span>
                  <div className="omega-kpi-strip">
                    <div className="omega-kpi"><span>CUSTOMER INVOICED</span><strong>{money(summary.invoiced_cents)}</strong></div>
                    <div className="omega-kpi"><span>CUSTOMER COLLECTED</span><strong>{money(summary.collected_cents)}</strong></div>
                    <div className="omega-kpi"><span>ACCOUNTS RECEIVABLE</span><strong>{money(summary.ar_balance_cents)}</strong></div>
                    <div className="omega-kpi"><span>SUPPLIER LIABILITIES</span><strong>{money(summary.supplier_liabilities_cents ?? 0)}</strong></div>
                  </div>
                </div>
              </div>

              {((summary.contributing_pos?.length ?? 0) > 0 || (summary.contributing_expenses?.length ?? 0) > 0) && (
                <details className="pipeline-advanced">
                  <summary>
                    Drill-down: Contributing Purchase Orders ({summary.contributing_pos?.length ?? 0}) &amp; Expenses ({summary.contributing_expenses?.length ?? 0})
                  </summary>
                  <div className="manager-order-list" style={{ marginTop: 10 }}>
                    {(summary.contributing_pos ?? []).map((po) => (
                      <div className="pipeline-row" key={po.id}>
                        <div>
                          <strong>PO {po.po_number} · {po.vendor_name}</strong>
                          <small>
                            Status: {po.status.toUpperCase()} · PO Total {money(po.total_cents)} · Received {money(po.effective_received_cents)} · Invoiced {money(po.invoiced_cents)}
                          </small>
                        </div>
                        <span className="step-count">
                          {po.pending_reconciliation_cents > 0
                            ? `${money(po.pending_reconciliation_cents)} PENDING INV`
                            : po.open_commitment_cents > 0
                              ? `${money(po.open_commitment_cents)} COMMITTED`
                              : "RECONCILED"}
                        </span>
                      </div>
                    ))}
                    {(summary.contributing_expenses ?? []).map((ex) => (
                      <div className="pipeline-row" key={ex.id}>
                        <div>
                          <strong>{ex.vendor} · {ex.description}{ex.invoice_ref ? ` (${ex.invoice_ref})` : ""}</strong>
                          <small>
                            {ex.purchase_order_id ? "Linked to PO" : "Standalone Expense"} · {ex.incurred_on} · {ex.payment_status.toUpperCase()} (Paid {money(ex.amount_paid_cents)})
                          </small>
                        </div>
                        <span className="step-count">{money(ex.amount_cents)}</span>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}
        </div>
      )}

      {subTab === "agreements" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleAddAgreement}>
            <div className="step-panel-heading"><span className="team-kicker">PREVENTIVE MAINTENANCE AGREEMENT</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>CUSTOMER</span>
                <select value={agrCustomerId} onChange={(e) => setAgrCustomerId(e.target.value)} required>
                  <option value="">Select customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>AGREEMENT TITLE</span>
                <input value={agrTitle} onChange={(e) => setAgrTitle(e.target.value)} placeholder="Quarterly Campus Health Check" required />
              </label>
              <label className="onboarding-field">
                <span>CADENCE</span>
                <select value={agrCadence} onChange={(e) => setAgrCadence(e.target.value as typeof agrCadence)}>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="semiannual">Semiannual</option>
                  <option value="annual">Annual</option>
                </select>
              </label>
              <label className="onboarding-field">
                <span>NEXT VISIT</span>
                <input type="date" value={agrNextDate} onChange={(e) => setAgrNextDate(e.target.value)} required />
              </label>
              <label className="onboarding-field">
                <span>ANNUAL VALUE ($)</span>
                <input type="number" step="0.01" min="0" value={agrAnnualDollars} onChange={(e) => setAgrAnnualDollars(e.target.value)} placeholder="4800" />
              </label>
            </div>
            <button type="submit" className="inline-primary" disabled={busy || !agrCustomerId}>Save PM Agreement</button>
          </form>

          <form className="pipeline-form" onSubmit={handleAddInventory}>
            <div className="step-panel-heading"><span className="team-kicker">SHOP INVENTORY ITEM</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>SKU</span>
                <input value={invSku} onChange={(e) => setInvSku(e.target.value)} placeholder="CAT6A-PLN-1000" required />
              </label>
              <label className="onboarding-field">
                <span>ITEM NAME</span>
                <input value={invName} onChange={(e) => setInvName(e.target.value)} placeholder="Cat6A Plenum 1000ft Box" required />
              </label>
              <label className="onboarding-field">
                <span>QTY ON HAND</span>
                <input type="number" min="0" value={invQty} onChange={(e) => setInvQty(e.target.value)} />
              </label>
            </div>
            <button type="submit" className="secondary-inline-btn" disabled={busy}>Add Inventory Item</button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {agreements.map((a) => (
                <div className="pipeline-row" key={a.id}>
                  <div>
                    <strong>PM: {a.title}</strong>
                    <small>{a.cadence} · Next visit {a.next_service_date} · {money(a.annual_value_cents)}/yr</small>
                  </div>
                  <span className="step-count">{a.status.toUpperCase()}</span>
                </div>
              ))}
              {inventory.map((i) => (
                <div className="pipeline-row" key={i.id}>
                  <div>
                    <strong>{i.sku} · {i.name}</strong>
                    <small>{i.warehouse_location}</small>
                  </div>
                  <span className="step-count">{i.qty_on_hand} ON HAND</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
