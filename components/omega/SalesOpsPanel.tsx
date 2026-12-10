"use client";

import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export type OpportunityRow = {
  id: string;
  customer_id: string;
  title: string;
  description: string;
  estimated_value_cents: number;
  anticipated_award_date: string | null;
  follow_up_date: string | null;
  status: string;
  created_at: string;
};

export type ProjectMilestoneRow = {
  id: string;
  project_id: string;
  sort_order: number;
  code: string;
  label: string;
  completed: boolean;
  completed_by_name: string;
  completed_at: string | null;
};

export type PurchaseOrderRow = {
  id: string;
  project_id: string;
  vendor_name: string;
  po_number: string;
  description: string;
  total_cents: number;
  order_date: string;
  expected_delivery_date: string | null;
  status: string;
};

export type MaterialRequestRow = {
  id: string;
  project_id: string | null;
  requested_by_name: string;
  item_description: string;
  quantity: number;
  needed_by: string | null;
  status: string;
};

export type ChangeOrderRow = {
  id: string;
  project_id: string;
  co_number: string;
  title: string;
  reason: string;
  amount_cents: number;
  status: string;
  approved_by: string | null;
};

export type CommunicationRow = {
  id: string;
  customer_id: string | null;
  project_id: string | null;
  channel: string;
  recipient_email: string;
  subject: string;
  body: string;
  created_at: string;
};

type CustomerOption = { id: string; name: string; contact_email?: string };
type ProjectOption = { id: string; project_code: string; proposal_title: string; customer_id: string };

const OPP_STAGES = [
  { id: "new_opportunity", label: "New Opportunity" },
  { id: "estimating", label: "Estimating" },
  { id: "proposal_submitted", label: "Proposal Submitted" },
  { id: "pending_approval", label: "Pending Approval" },
  { id: "awarded", label: "Awarded" },
  { id: "converted", label: "Converted" },
  { id: "on_hold", label: "On Hold" },
  { id: "declined", label: "Declined" },
];

function money(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

export default function SalesOpsPanel({
  organizationId,
  displayName,
  customers,
  projects,
  initialOpportunities,
  initialMilestones,
  initialPurchaseOrders,
  initialMaterialRequests,
  initialChangeOrders,
  initialCommunications,
}: {
  organizationId: string;
  displayName: string;
  customers: CustomerOption[];
  projects: ProjectOption[];
  initialOpportunities: OpportunityRow[];
  initialMilestones: ProjectMilestoneRow[];
  initialPurchaseOrders: PurchaseOrderRow[];
  initialMaterialRequests: MaterialRequestRow[];
  initialChangeOrders: ChangeOrderRow[];
  initialCommunications: CommunicationRow[];
}) {
  const [subTab, setSubTab] = useState<"opportunities" | "milestones" | "purchasing" | "change_orders" | "comms">("opportunities");
  const [opportunities, setOpportunities] = useState<OpportunityRow[]>(initialOpportunities);
  const [milestones, setMilestones] = useState<ProjectMilestoneRow[]>(initialMilestones);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRow[]>(initialPurchaseOrders);
  const [materialRequests, setMaterialRequests] = useState<MaterialRequestRow[]>(initialMaterialRequests);
  const [changeOrders, setChangeOrders] = useState<ChangeOrderRow[]>(initialChangeOrders);
  const [communications, setCommunications] = useState<CommunicationRow[]>(initialCommunications);

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Opportunity form
  const [oppCustomerId, setOppCustomerId] = useState(customers[0]?.id ?? "");
  const [oppTitle, setOppTitle] = useState("");
  const [oppValueDollars, setOppValueDollars] = useState("");
  const [oppAwardDate, setOppAwardDate] = useState("");

  // Selected project for milestones / POs / COs
  const [selectedProjectId, setSelectedProjectId] = useState(projects[0]?.id ?? "");

  // PO form
  const [poVendor, setPoVendor] = useState("");
  const [poNumber, setPoNumber] = useState(`PO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`);
  const [poDesc, setPoDesc] = useState("");
  const [poTotalDollars, setPoTotalDollars] = useState("");

  // Material request form
  const [matItem, setMatItem] = useState("");
  const [matQty, setMatQty] = useState("1");

  // Change order form
  const [coNumber, setCoNumber] = useState(`CO-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
  const [coTitle, setCoTitle] = useState("");
  const [coAmountDollars, setCoAmountDollars] = useState("");

  // Communications form
  const [commCustomerId, setCommCustomerId] = useState(customers[0]?.id ?? "");
  const [commChannel, setCommChannel] = useState<"email_log" | "phone" | "site_visit" | "portal_note">("email_log");
  const [commSubject, setCommSubject] = useState("");
  const [commBody, setCommBody] = useState("");

  async function handleCreateOpportunity(e: FormEvent) {
    e.preventDefault();
    if (!oppCustomerId || !oppTitle.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cents = Math.max(0, Math.round((Number.parseFloat(oppValueDollars) || 0) * 100));
      const { data, error } = await supabase
        .from("gts_os_opportunities")
        .insert({
          organization_id: organizationId,
          customer_id: oppCustomerId,
          title: oppTitle.trim(),
          estimated_value_cents: cents,
          anticipated_award_date: oppAwardDate || null,
          status: "new_opportunity",
        })
        .select("id,customer_id,title,description,estimated_value_cents,anticipated_award_date,follow_up_date,status,created_at")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not save opportunity.");
      setOpportunities((prev) => [data as OpportunityRow, ...prev]);
      setOppTitle("");
      setOppValueDollars("");
      setOppAwardDate("");
      setStatusMsg("Opportunity added to sales pipeline.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not save opportunity.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateOppStage(oppId: string, nextStatus: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase
        .from("gts_os_opportunities")
        .update({ status: nextStatus, updated_at: new Date().toISOString() })
        .eq("id", oppId);
      if (error) throw new Error(error.message);
      setOpportunities((prev) => prev.map((o) => (o.id === oppId ? { ...o, status: nextStatus } : o)));
      setStatusMsg("Opportunity stage updated.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update opportunity.");
    } finally {
      setBusy(false);
    }
  }

  async function handleInitMilestones(projectId: string) {
    if (!projectId) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_ensure_project_milestones", {
        target_organization_id: organizationId,
        target_project_id: projectId,
      });
      if (error) throw new Error(error.message);
      const { data, error: fetchErr } = await supabase
        .from("gts_os_project_milestones")
        .select("id,project_id,sort_order,code,label,completed,completed_by_name,completed_at")
        .eq("project_id", projectId)
        .order("sort_order", { ascending: true });
      if (fetchErr) throw new Error(fetchErr.message);
      setMilestones((prev) => [
        ...prev.filter((m) => m.project_id !== projectId),
        ...((data ?? []) as ProjectMilestoneRow[]),
      ]);
      setStatusMsg("19-item project checklist loaded.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load project milestones.");
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleMilestone(ms: ProjectMilestoneRow) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const nextCompleted = !ms.completed;
      const nowIso = nextCompleted ? new Date().toISOString() : null;
      const { error } = await supabase
        .from("gts_os_project_milestones")
        .update({
          completed: nextCompleted,
          completed_by_name: nextCompleted ? displayName : "",
          completed_at: nowIso,
        })
        .eq("id", ms.id);
      if (error) throw new Error(error.message);
      setMilestones((prev) =>
        prev.map((m) =>
          m.id === ms.id
            ? { ...m, completed: nextCompleted, completed_by_name: nextCompleted ? displayName : "", completed_at: nowIso }
            : m
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update milestone.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreatePO(e: FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !poVendor.trim() || !poNumber.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cents = Math.round((Number.parseFloat(poTotalDollars) || 0) * 100);
      if (cents <= 0) throw new Error("Enter a purchase order amount greater than $0.");
      const { data, error } = await supabase
        .from("gts_os_purchase_orders")
        .insert({
          organization_id: organizationId,
          project_id: selectedProjectId,
          vendor_name: poVendor.trim(),
          po_number: poNumber.trim(),
          description: poDesc.trim(),
          total_cents: cents,
          status: "ordered",
        })
        .select("id,project_id,vendor_name,po_number,description,total_cents,order_date,expected_delivery_date,status")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not create purchase order.");
      setPurchaseOrders((prev) => [data as PurchaseOrderRow, ...prev]);
      setPoVendor("");
      setPoDesc("");
      setPoTotalDollars("");
      setPoNumber(`PO-${new Date().getFullYear()}-${Math.floor(1000 + Math.random() * 9000)}`);
      setStatusMsg(`Purchase order ${data.po_number} recorded.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create purchase order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdatePOStatus(poId: string, nextStatus: string) {
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.from("gts_os_purchase_orders").update({ status: nextStatus }).eq("id", poId);
      if (error) throw new Error(error.message);
      setPurchaseOrders((prev) => prev.map((p) => (p.id === poId ? { ...p, status: nextStatus } : p)));
      setStatusMsg(`PO marked as ${nextStatus.replaceAll("_", " ")}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update PO status.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateMaterialRequest(e: FormEvent) {
    e.preventDefault();
    if (!matItem.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase
        .from("gts_os_material_requests")
        .insert({
          organization_id: organizationId,
          project_id: selectedProjectId || null,
          requested_by_name: displayName,
          item_description: matItem.trim(),
          quantity: Math.max(1, Number.parseFloat(matQty) || 1),
          status: "requested",
        })
        .select("id,project_id,requested_by_name,item_description,quantity,needed_by,status")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not submit material request.");
      setMaterialRequests((prev) => [data as MaterialRequestRow, ...prev]);
      setMatItem("");
      setMatQty("1");
      setStatusMsg("Material request logged.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not submit material request.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateChangeOrder(e: FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !coTitle.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cents = Math.round((Number.parseFloat(coAmountDollars) || 0) * 100);
      if (cents === 0) throw new Error("Enter a non-zero change order amount.");
      const { data, error } = await supabase
        .from("gts_os_change_orders")
        .insert({
          organization_id: organizationId,
          project_id: selectedProjectId,
          co_number: coNumber.trim(),
          title: coTitle.trim(),
          reason: coTitle.trim(),
          amount_cents: cents,
          status: "pending_approval",
        })
        .select("id,project_id,co_number,title,reason,amount_cents,status,approved_by")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not create change order.");
      setChangeOrders((prev) => [data as ChangeOrderRow, ...prev]);
      setCoTitle("");
      setCoAmountDollars("");
      setCoNumber(`CO-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 900)}`);
      setStatusMsg(`Change order ${data.co_number} created.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create change order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveChangeOrder(co: ChangeOrderRow) {
    const approver = window.prompt(`Who approved ${co.co_number} for the customer?`);
    if (!approver || approver.trim().length < 2) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_approve_change_order", {
        target_organization_id: organizationId,
        target_change_order_id: co.id,
        target_approved_by_customer: approver.trim(),
      });
      if (error) throw new Error(error.message);
      setChangeOrders((prev) =>
        prev.map((c) => (c.id === co.id ? { ...c, status: "approved", approved_by: approver.trim() } : c))
      );
      setStatusMsg(`Change order ${co.co_number} approved and added to revised contract total.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not approve change order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleLogCommunication(e: FormEvent) {
    e.preventDefault();
    if (!commSubject.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cust = customers.find((c) => c.id === commCustomerId);
      const { data, error } = await supabase
        .from("gts_os_communications")
        .insert({
          organization_id: organizationId,
          customer_id: commCustomerId || null,
          project_id: selectedProjectId || null,
          channel: commChannel,
          recipient_email: cust?.contact_email ?? "",
          subject: commSubject.trim(),
          body: commBody.trim(),
        })
        .select("id,customer_id,project_id,channel,recipient_email,subject,body,created_at")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not log communication.");
      setCommunications((prev) => [data as CommunicationRow, ...prev]);
      setCommSubject("");
      setCommBody("");
      setStatusMsg("Customer communication logged.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not log communication.");
    } finally {
      setBusy(false);
    }
  }

  const projectMilestones = milestones
    .filter((m) => m.project_id === selectedProjectId)
    .sort((a, b) => a.sort_order - b.sort_order);
  const completedCount = projectMilestones.filter((m) => m.completed).length;

  return (
    <div className="hub-stack">
      <header className="hub-section-head">
        <div>
          <span className="team-kicker">SALES, PURCHASING & PROJECT OPS</span>
          <h1>Opportunities, Milestones & POs</h1>
          <p>Track sales leads, check off the 19-point job lifecycle, manage purchase orders, and record approved change orders.</p>
        </div>
      </header>

      {errorMsg && <div className="team-error" role="alert"><span>{errorMsg}</span></div>}
      {statusMsg && <div className="team-success-note" role="status">{statusMsg}</div>}

      <div className="omega-subtabs" role="tablist" aria-label="Sales and Operations views">
        <button type="button" role="tab" aria-selected={subTab === "opportunities"} className={`hub-nav-btn${subTab === "opportunities" ? " is-active" : ""}`} onClick={() => setSubTab("opportunities")}>
          Sales Pipeline <em>{opportunities.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={subTab === "milestones"} className={`hub-nav-btn${subTab === "milestones" ? " is-active" : ""}`} onClick={() => setSubTab("milestones")}>
          19-Point Milestones
        </button>
        <button type="button" role="tab" aria-selected={subTab === "purchasing"} className={`hub-nav-btn${subTab === "purchasing" ? " is-active" : ""}`} onClick={() => setSubTab("purchasing")}>
          Purchasing & POs <em>{purchaseOrders.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={subTab === "change_orders"} className={`hub-nav-btn${subTab === "change_orders" ? " is-active" : ""}`} onClick={() => setSubTab("change_orders")}>
          Change Orders <em>{changeOrders.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={subTab === "comms"} className={`hub-nav-btn${subTab === "comms" ? " is-active" : ""}`} onClick={() => setSubTab("comms")}>
          Client Log <em>{communications.length}</em>
        </button>
      </div>

      {subTab === "opportunities" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleCreateOpportunity}>
            <div className="step-panel-heading">
              <span className="team-kicker">NEW OPPORTUNITY</span>
            </div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>CUSTOMER</span>
                <select value={oppCustomerId} onChange={(e) => setOppCustomerId(e.target.value)} required>
                  <option value="">Select customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>OPPORTUNITY TITLE</span>
                <input value={oppTitle} onChange={(e) => setOppTitle(e.target.value)} placeholder="e.g. Building B Structured Cabling" required />
              </label>
              <label className="onboarding-field">
                <span>ESTIMATED VALUE ($)</span>
                <input type="number" step="0.01" min="0" value={oppValueDollars} onChange={(e) => setOppValueDollars(e.target.value)} placeholder="25000" />
              </label>
              <label className="onboarding-field">
                <span>ANTICIPATED AWARD DATE</span>
                <input type="date" value={oppAwardDate} onChange={(e) => setOppAwardDate(e.target.value)} />
              </label>
            </div>
            <button type="submit" className="inline-primary" disabled={busy || !oppCustomerId}>Add Opportunity</button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {opportunities.map((opp) => {
                const cust = customers.find((c) => c.id === opp.customer_id);
                return (
                  <div className="pipeline-row" key={opp.id}>
                    <div>
                      <strong>{opp.title}</strong>
                      <small>{cust?.name ?? "Customer"} · Est. {money(opp.estimated_value_cents)}{opp.anticipated_award_date ? ` · Target ${opp.anticipated_award_date}` : ""}</small>
                    </div>
                    <select
                      aria-label={`Stage for ${opp.title}`}
                      value={opp.status}
                      disabled={busy}
                      onChange={(e) => void handleUpdateOppStage(opp.id, e.target.value)}
                    >
                      {OPP_STAGES.map((st) => <option key={st.id} value={st.id}>{st.label}</option>)}
                    </select>
                  </div>
                );
              })}
              {opportunities.length === 0 && (
                <div className="team-empty">
                  <strong>No sales opportunities yet.</strong>
                  <p>Log an upcoming customer bid above to track it from estimating through award.</p>
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {subTab === "milestones" && (
        <div className="hub-stack">
          <div className="onboarding-grid">
            <label className="onboarding-field">
              <span>SELECT PROJECT</span>
              <select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)}>
                <option value="">Choose a project…</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
              </select>
            </label>
            <div className="onboarding-field" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="inline-primary" disabled={busy || !selectedProjectId} onClick={() => void handleInitMilestones(selectedProjectId)}>
                {projectMilestones.length > 0 ? "Refresh 19-Point Checklist" : "Initialize 19-Point Checklist"}
              </button>
            </div>
          </div>

          {projectMilestones.length > 0 && (
            <section className="pipeline-section">
              <div className="step-panel-heading">
                <span className="team-kicker">PROJECT LIFECYCLE MILESTONES</span>
                <span className="step-count">{completedCount} / {projectMilestones.length} COMPLETE</span>
              </div>
              <div className="manager-order-list">
                {projectMilestones.map((ms) => (
                  <label className="pipeline-row" key={ms.id} style={{ cursor: "pointer" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <input type="checkbox" checked={ms.completed} disabled={busy} onChange={() => void handleToggleMilestone(ms)} />
                      <div>
                        <strong>{ms.sort_order}. {ms.label}</strong>
                        {ms.completed && (
                          <small>Completed by {ms.completed_by_name || "Manager"}{ms.completed_at ? ` · ${new Date(ms.completed_at).toLocaleDateString()}` : ""}</small>
                        )}
                      </div>
                    </div>
                    <span className="step-count">{ms.completed ? "DONE" : "OPEN"}</span>
                  </label>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {subTab === "purchasing" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleCreatePO}>
            <div className="step-panel-heading"><span className="team-kicker">CREATE PURCHASE ORDER</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>PROJECT</span>
                <select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)} required>
                  <option value="">Select project…</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>VENDOR / SUPPLIER</span>
                <input value={poVendor} onChange={(e) => setPoVendor(e.target.value)} placeholder="e.g. ADI Global / Anixter" required />
              </label>
              <label className="onboarding-field">
                <span>PO NUMBER</span>
                <input value={poNumber} onChange={(e) => setPoNumber(e.target.value)} required />
              </label>
              <label className="onboarding-field">
                <span>TOTAL ($)</span>
                <input type="number" step="0.01" min="0.01" value={poTotalDollars} onChange={(e) => setPoTotalDollars(e.target.value)} placeholder="4850.00" required />
              </label>
            </div>
            <label className="onboarding-field">
              <span>ITEMS / DESCRIPTION</span>
              <input value={poDesc} onChange={(e) => setPoDesc(e.target.value)} placeholder="Switches, Cat6A plenum spools, patch panels" />
            </label>
            <button type="submit" className="inline-primary" disabled={busy || !selectedProjectId}>Record Purchase Order</button>
          </form>

          <form className="pipeline-form" onSubmit={handleCreateMaterialRequest}>
            <div className="step-panel-heading"><span className="team-kicker">LOG MATERIAL REQUEST</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>MATERIAL NEEDED</span>
                <input value={matItem} onChange={(e) => setMatItem(e.target.value)} placeholder="e.g. 2x 24-port PoE+ Switches" required />
              </label>
              <label className="onboarding-field">
                <span>QTY</span>
                <input type="number" min="1" step="1" value={matQty} onChange={(e) => setMatQty(e.target.value)} />
              </label>
            </div>
            <button type="submit" className="secondary-inline-btn" disabled={busy}>Submit Request</button>
          </form>

          <section className="pipeline-section">
            <div className="step-panel-heading"><span className="team-kicker">PURCHASE ORDERS</span></div>
            <div className="manager-order-list">
              {purchaseOrders.map((po) => (
                <div className="pipeline-row" key={po.id}>
                  <div>
                    <strong>{po.po_number} · {po.vendor_name}</strong>
                    <small>{money(po.total_cents)} · {po.description || "Materials"} · Ordered {po.order_date}</small>
                  </div>
                  <select aria-label={`Status for ${po.po_number}`} value={po.status} disabled={busy} onChange={(e) => void handleUpdatePOStatus(po.id, e.target.value)}>
                    <option value="ordered">Ordered</option>
                    <option value="partially_received">Partially Received</option>
                    <option value="received">Received</option>
                    <option value="backordered">Backordered</option>
                    <option value="canceled">Canceled</option>
                  </select>
                </div>
              ))}
              {materialRequests.map((mr) => (
                <div className="pipeline-row" key={mr.id}>
                  <div>
                    <strong>Request: {mr.item_description} (Qty {mr.quantity})</strong>
                    <small>Requested by {mr.requested_by_name || "Team"}</small>
                  </div>
                  <span className="step-count">{mr.status.toUpperCase()}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}

      {subTab === "change_orders" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleCreateChangeOrder}>
            <div className="step-panel-heading"><span className="team-kicker">NEW CHANGE ORDER</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>PROJECT</span>
                <select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)} required>
                  <option value="">Select project…</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>CO NUMBER</span>
                <input value={coNumber} onChange={(e) => setCoNumber(e.target.value)} required />
              </label>
              <label className="onboarding-field">
                <span>SCOPE CHANGE</span>
                <input value={coTitle} onChange={(e) => setCoTitle(e.target.value)} placeholder="Add 4 additional data drops in Suite 200" required />
              </label>
              <label className="onboarding-field">
                <span>AMOUNT ($)</span>
                <input type="number" step="0.01" value={coAmountDollars} onChange={(e) => setCoAmountDollars(e.target.value)} placeholder="5000.00" required />
              </label>
            </div>
            <button type="submit" className="inline-primary" disabled={busy || !selectedProjectId}>Create Change Order</button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {changeOrders.map((co) => (
                <div className="pipeline-row" key={co.id}>
                  <div>
                    <strong>{co.co_number} · {co.title}</strong>
                    <small>
                      {money(co.amount_cents)} · {co.status.toUpperCase()}
                      {co.approved_by ? ` · Approved by ${co.approved_by}` : ""}
                    </small>
                  </div>
                  {co.status !== "approved" ? (
                    <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleApproveChangeOrder(co)}>
                      Record Approval
                    </button>
                  ) : (
                    <span className="step-count">APPROVED</span>
                  )}
                </div>
              ))}
              {changeOrders.length === 0 && (
                <div className="team-empty"><strong>No change orders recorded.</strong></div>
              )}
            </div>
          </section>
        </div>
      )}

      {subTab === "comms" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleLogCommunication}>
            <div className="step-panel-heading"><span className="team-kicker">LOG CUSTOMER COMMUNICATION</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>CUSTOMER</span>
                <select value={commCustomerId} onChange={(e) => setCommCustomerId(e.target.value)}>
                  <option value="">General…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>CHANNEL</span>
                <select value={commChannel} onChange={(e) => setCommChannel(e.target.value as typeof commChannel)}>
                  <option value="email_log">Email Record</option>
                  <option value="phone">Phone Call</option>
                  <option value="site_visit">Site Walkthrough</option>
                  <option value="portal_note">Portal Note</option>
                </select>
              </label>
              <label className="onboarding-field">
                <span>SUBJECT</span>
                <input value={commSubject} onChange={(e) => setCommSubject(e.target.value)} placeholder="Confirmed Monday 8 AM site access" required />
              </label>
            </div>
            <label className="onboarding-field">
              <span>NOTES</span>
              <textarea rows={2} value={commBody} onChange={(e) => setCommBody(e.target.value)} placeholder="Summary of conversation or client decision…" />
            </label>
            <button type="submit" className="inline-primary" disabled={busy}>Save Communication</button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {communications.map((c) => (
                <div className="pipeline-row" key={c.id}>
                  <div>
                    <strong>{c.subject}</strong>
                    <small>{c.channel.replaceAll("_", " ")} · {new Date(c.created_at).toLocaleDateString()}{c.body ? ` · ${c.body}` : ""}</small>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
