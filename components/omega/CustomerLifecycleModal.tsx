"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { CUSTOMER_CLASSIFICATIONS, normalizeBusinessClassification } from "@/lib/customer-classifications";
import { formatUsdCents as money } from "@/lib/format";
import { evaluateCustomerReadiness } from "@/lib/operational-readiness";
import type { CustomerLocationRow } from "./CustomerProfilePanel";

export type CustomerLifecycleRecord = {
  id: string;
  name: string;
  contact_name: string;
  contact_email: string;
  billing_address: string;
  payment_terms: string;
  tax_exempt: boolean;
  account_tier?: string;
  business_classification?: string;
  master_agreement_ref?: string;
  status?: "active" | "archived" | "merged" | string;
  archived_at?: string | null;
  archive_reason?: string | null;
  merged_into_customer_id?: string | null;
  version?: number;
};

export type CustomerImpactSummary = {
  customer_id: string;
  status: string;
  version: number;
  locations: number;
  contacts: number;
  proposals: number;
  accepted_proposals: number;
  projects: number;
  active_projects: number;
  service_requests: number;
  open_service_requests: number;
  invoices: number;
  open_invoices: number;
  outstanding_cents: number;
  payments: number;
  opportunities: number;
  installed_assets: number;
  communications: number;
  service_agreements: number;
  portal_users: number;
  child_customers: number;
  active_shifts: number;
  total_dependencies: number;
  can_delete: boolean;
  has_active_operations: boolean;
};

export type CustomerLifecycleMode = "edit" | "archive" | "restore" | "delete" | "merge";

export default function CustomerLifecycleModal({
  organizationId,
  mode,
  customer,
  allCustomers,
  allLocations,
  onSwitchMode,
  onClose,
  onCompleted,
}: {
  organizationId: string;
  mode: CustomerLifecycleMode;
  customer: CustomerLifecycleRecord;
  allCustomers: CustomerLifecycleRecord[];
  allLocations: CustomerLocationRow[];
  onSwitchMode: (next: CustomerLifecycleMode) => void;
  onClose: () => void;
  onCompleted: (message: string, deletedCustomerId?: string) => Promise<void> | void;
}) {
  const [impact, setImpact] = useState<CustomerImpactSummary | null>(null);
  const [loadingImpact, setLoadingImpact] = useState(mode !== "edit" && mode !== "restore");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Edit form state
  const [editName, setEditName] = useState(customer.name);
  const [editTier, setEditTier] = useState(customer.account_tier || "standard");
  const [editClassification, setEditClassification] = useState(
    normalizeBusinessClassification(customer.business_classification),
  );
  const [editContact, setEditContact] = useState(customer.contact_name);
  const [editEmail, setEditEmail] = useState(customer.contact_email);
  const [editAddress, setEditAddress] = useState(customer.billing_address);
  const [editTerms, setEditTerms] = useState(customer.payment_terms || "Net 30");
  const [editTaxExempt, setEditTaxExempt] = useState(Boolean(customer.tax_exempt));
  const [editAgreementRef, setEditAgreementRef] = useState(customer.master_agreement_ref || "");

  // Archive state
  const [archiveReason, setArchiveReason] = useState("");
  const [confirmActiveArchive, setConfirmActiveArchive] = useState(false);

  // Delete state
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  // Merge state (REQ-CL-09A: inline master creation + customer-to-location conversion)
  const [createdMasters, setCreatedMasters] = useState<CustomerLifecycleRecord[]>([]);
  const activeMasterCandidates = useMemo(() => {
    const mergedList = [...createdMasters, ...allCustomers];
    const seen = new Set<string>();
    return mergedList.filter((c) => {
      if (c.id === customer.id || (c.status ?? "active") !== "active") return false;
      if (seen.has(c.id)) return false;
      seen.add(c.id);
      return true;
    });
  }, [allCustomers, createdMasters, customer.id]);

  const [destCustomerId, setDestCustomerId] = useState(activeMasterCandidates[0]?.id ?? "");
  const [showCreateMaster, setShowCreateMaster] = useState(false);
  const [newMasterName, setNewMasterName] = useState("");
  const [newMasterClassification, setNewMasterClassification] = useState(
    normalizeBusinessClassification(customer.business_classification),
  );
  const [newMasterContact, setNewMasterContact] = useState(customer.contact_name || "");
  const [newMasterPhone, setNewMasterPhone] = useState("");
  const [newMasterEmail, setNewMasterEmail] = useState(customer.contact_email || "");
  const [newMasterBillingAddress, setNewMasterBillingAddress] = useState(customer.billing_address || "");
  const [creatingMaster, setCreatingMaster] = useState(false);

  const [locationResolution, setLocationResolution] = useState<Record<string, string>>({});
  const [reassignFinancials, setReassignFinancials] = useState(false);
  const [confirmMerge, setConfirmMerge] = useState(false);

  const sourceLocations = useMemo(
    () => allLocations.filter((l) => l.customer_id === customer.id && l.active),
    [allLocations, customer.id],
  );
  const destLocations = useMemo(
    () => allLocations.filter((l) => l.customer_id === destCustomerId && l.active),
    [allLocations, destCustomerId],
  );

  // Customer-to-location conversion state (auto-enabled when source has 0 physical locations)
  const [convertToLocation, setConvertToLocation] = useState(sourceLocations.length === 0);
  const [convLabel, setConvLabel] = useState(customer.name);
  const [convCode, setConvCode] = useState("");
  const [convAddress, setConvAddress] = useState("");
  const [convCity, setConvCity] = useState("");
  const [convState, setConvState] = useState("GA");
  const [convZip, setConvZip] = useState("");
  const [convContactName, setConvContactName] = useState(customer.contact_name || "");
  const [convContactEmail, setConvContactEmail] = useState(customer.contact_email || "");

  useEffect(() => {
    if (mode === "edit" || mode === "restore") return;
    let alive = true;
    void (async () => {
      setLoadingImpact(true);
      setError(null);
      const res = await createSupabaseBrowserClient().rpc("gts_os_customer_lifecycle_impact", {
        target_organization_id: organizationId,
        target_customer_id: customer.id,
      });
      if (!alive) return;
      if (res.error) {
        setError(res.error.message);
      } else if (res.data) {
        setImpact(res.data as CustomerImpactSummary);
      }
      setLoadingImpact(false);
    })();
    return () => {
      alive = false;
    };
  }, [organizationId, customer.id, mode]);

  async function handleEditSubmit(e: FormEvent) {
    e.preventDefault();
    if (editName.trim().length < 2) {
      setError("Company name must be at least 2 characters.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: rpcErr } = await createSupabaseBrowserClient().rpc("gts_os_update_customer", {
        target_organization_id: organizationId,
        target_customer_id: customer.id,
        target_name: editName.trim(),
        target_contact_name: editContact.trim(),
        target_contact_email: editEmail.trim(),
        target_billing_address: editAddress.trim(),
        target_payment_terms: editTerms,
        target_tax_exempt: editTaxExempt,
        target_account_tier: editTier,
        target_master_agreement_ref: editAgreementRef.trim(),
        target_expected_version: customer.version ?? null,
        target_business_classification: editClassification,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onCompleted(`Updated customer "${editName.trim()}". Historical contracts and invoices remain intact.`);
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not update customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleArchiveSubmit(e: FormEvent) {
    e.preventDefault();
    if (impact?.has_active_operations && !confirmActiveArchive) {
      setError("Confirm that you have reviewed the active operational impact before archiving.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: rpcErr } = await createSupabaseBrowserClient().rpc("gts_os_archive_customer", {
        target_organization_id: organizationId,
        target_customer_id: customer.id,
        target_reason: archiveReason.trim(),
        allow_with_active_ops: Boolean(confirmActiveArchive),
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onCompleted(`Archived "${customer.name}". All historical projects, proposals, invoices, and documents remain preserved.`);
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not archive customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRestoreSubmit() {
    setBusy(true);
    setError(null);
    try {
      const { error: rpcErr } = await createSupabaseBrowserClient().rpc("gts_os_restore_customer", {
        target_organization_id: organizationId,
        target_customer_id: customer.id,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onCompleted(`Restored "${customer.name}" to Active Customers.`);
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not restore customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteSubmit(e: FormEvent) {
    e.preventDefault();
    if (!impact?.can_delete) {
      setError("This customer has linked records and cannot be permanently deleted. Archive or merge it instead.");
      return;
    }
    if (deleteConfirmText.trim().toLowerCase() !== customer.name.trim().toLowerCase()) {
      setError(`Type "${customer.name}" exactly to confirm permanent deletion.`);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: rpcErr } = await createSupabaseBrowserClient().rpc("gts_os_delete_unused_customer", {
        target_organization_id: organizationId,
        target_customer_id: customer.id,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      await onCompleted(`Permanently deleted unused customer record "${customer.name}".`, customer.id);
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not delete customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateInlineMaster() {
    const check = evaluateCustomerReadiness({
      name: newMasterName,
      contactName: newMasterContact,
      contactPhone: newMasterPhone,
      contactEmail: newMasterEmail,
    });
    if (!check.ready) {
      setError(`Complete required master account details: ${check.missing.join(", ")}.`);
      return;
    }
    setCreatingMaster(true);
    setError(null);
    try {
      const { data, error: insErr } = await createSupabaseBrowserClient()
        .from("gts_os_customers")
        .insert({
          organization_id: organizationId,
          name: newMasterName.trim(),
          account_tier: "regional",
          business_classification: newMasterClassification,
          contact_name: newMasterContact.trim(),
          contact_phone: newMasterPhone.trim(),
          contact_email: newMasterEmail.trim(),
          billing_address: newMasterBillingAddress.trim(),
          payment_terms: customer.payment_terms || "Net 30",
        })
        .select("id,name,contact_name,contact_email,billing_address,payment_terms,tax_exempt,account_tier,business_classification,master_agreement_ref,status,version")
        .single();
      if (insErr || !data) throw new Error(insErr?.message ?? "Could not create master customer account.");
      const created = data as CustomerLifecycleRecord;
      setCreatedMasters((prev) => [created, ...prev]);
      setDestCustomerId(created.id);
      setLocationResolution({});
      setShowCreateMaster(false);
      setNewMasterName("");
      setNewMasterPhone("");
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not create master account.");
    } finally {
      setCreatingMaster(false);
    }
  }

  async function handleMergeSubmit(e: FormEvent) {
    e.preventDefault();
    if (!destCustomerId) {
      setError("Select or create an active destination master customer account.");
      return;
    }
    if (convertToLocation && convAddress.trim().length < 3) {
      setError("Enter the verified physical site address before converting this customer into a location.");
      return;
    }
    if (!confirmMerge) {
      setError("Confirm the restructuring preview before consolidating.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const destCustomer = activeMasterCandidates.find((c) => c.id === destCustomerId);
      const idempotencyKey = `merge-${customer.id}-${destCustomerId}-v${customer.version ?? 1}-dv${destCustomer?.version ?? 1}`;
      const cleanMap: Record<string, string> = {};
      for (const [srcLocId, dstLocId] of Object.entries(locationResolution)) {
        if (dstLocId) cleanMap[srcLocId] = dstLocId;
      }
      const convertPayload = convertToLocation
        ? {
            enabled: true,
            label: convLabel.trim() || customer.name,
            location_code: convCode.trim(),
            address: convAddress.trim(),
            city: convCity.trim(),
            state: convState.trim(),
            postal_code: convZip.trim(),
            site_contact_name: convContactName.trim(),
            site_contact_email: convContactEmail.trim(),
          }
        : null;

      const { data, error: rpcErr } = await createSupabaseBrowserClient().rpc("gts_os_merge_customers", {
        target_organization_id: organizationId,
        target_source_customer_id: customer.id,
        target_destination_customer_id: destCustomerId,
        target_idempotency_key: idempotencyKey,
        target_location_resolution: cleanMap,
        target_reassign_financials: reassignFinancials,
        target_expected_source_version: customer.version ?? null,
        target_expected_destination_version: destCustomer?.version ?? null,
        target_convert_source_to_location: convertPayload,
      });
      if (rpcErr) throw new Error(rpcErr.message);
      const res = (data ?? {}) as {
        status?: string;
        portal_review_required?: boolean;
        converted_location_id?: string | null;
        summary?: {
          destination_name?: string;
          locations_moved?: number;
          locations_merged?: number;
          projects_moved?: number;
          proposals_moved?: number;
          service_calls_moved?: number;
          blocked_invoices?: number;
        };
      };
      const s = res.summary ?? {};
      const portalNote = res.portal_review_required
        ? " Client Portal user permissions were NOT silently transferred — review external access explicitly."
        : "";
      const finNote =
        (s.blocked_invoices ?? 0) > 0
          ? ` ${s.blocked_invoices} historical invoice(s) kept on preserved merged record for legal billing integrity.`
          : "";
      const locNote = res.converted_location_id ? ` Converted "${convLabel.trim() || customer.name}" into a physical site location.` : "";
      await onCompleted(
        `Consolidated "${customer.name}" into "${s.destination_name ?? destCustomer?.name ?? "master account"}" (${s.locations_moved ?? 0} location(s), ${s.projects_moved ?? 0} project(s), ${s.proposals_moved ?? 0} proposal(s), ${s.service_calls_moved ?? 0} service call(s)).${locNote}${finNote}${portalNote}`,
      );
      onClose();
    } catch (ex) {
      setError(ex instanceof Error ? ex.message : "Could not consolidate customer accounts.");
    } finally {
      setBusy(false);
    }
  }

  const titleByMode: Record<CustomerLifecycleMode, string> = {
    edit: "Edit Customer Account",
    archive: "Archive Customer Account",
    restore: "Restore Archived Customer",
    delete: "Delete Unused Customer",
    merge: "Consolidate into Master Account",
  };

  const modalContent = (
    <div
      className="shift-drawer-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={titleByMode[mode]}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <aside className="shift-drawer-panel" style={{ maxWidth: 580 }}>
        <header className="shift-drawer-head">
          <div>
            <span className="team-kicker">CUSTOMER LIFECYCLE · {customer.name}</span>
            <h2 style={{ margin: "4px 0 0", fontSize: "1.15rem" }}>{titleByMode[mode]}</h2>
          </div>
          <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>
            Close
          </button>
        </header>

        <div className="shift-drawer-body" style={{ display: "grid", gap: 16 }}>
          {error && <div className="team-error" role="alert"><span>{error}</span></div>}

          {loadingImpact && (
            <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
              Checking server-side operational, document, and financial dependencies…
            </p>
          )}

          {/* === EDIT CUSTOMER === */}
          {mode === "edit" && (
            <form onSubmit={handleEditSubmit} className="hub-stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Updates account metadata while preserving the authoritative customer ID and all historical accepted contracts and invoices.
              </p>
              <label className="onboarding-field">
                <span>COMPANY / ACCOUNT NAME</span>
                <input value={editName} onChange={(e) => setEditName(e.target.value)} required />
              </label>
              <div className="onboarding-grid">
                <label className="onboarding-field">
                  <span>BUSINESS CLASSIFICATION</span>
                  <select
                    value={editClassification}
                    onChange={(e) => setEditClassification(normalizeBusinessClassification(e.target.value))}
                  >
                    {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                      <option key={opt.code} value={opt.code}>{opt.singular}</option>
                    ))}
                  </select>
                </label>
                <label className="onboarding-field">
                  <span>ACCOUNT STRUCTURE</span>
                  <select value={editTier} onChange={(e) => setEditTier(e.target.value)}>
                    <option value="standard">Standard (Single Location)</option>
                    <option value="regional">Regional Multi-Site</option>
                    <option value="national">National Account (60+ Locations)</option>
                  </select>
                </label>
              </div>
              <label className="onboarding-field">
                <span>PAYMENT TERMS</span>
                <select value={editTerms} onChange={(e) => setEditTerms(e.target.value)}>
                  <option value="Due on receipt">Due on receipt</option>
                  <option value="Net 15">Net 15</option>
                  <option value="Net 30">Net 30</option>
                </select>
              </label>
              <div className="onboarding-grid">
                <label className="onboarding-field">
                  <span>PRIMARY CONTACT</span>
                  <input value={editContact} onChange={(e) => setEditContact(e.target.value)} />
                </label>
                <label className="onboarding-field">
                  <span>CONTACT EMAIL</span>
                  <input type="email" value={editEmail} onChange={(e) => setEditEmail(e.target.value)} />
                </label>
              </div>
              <label className="onboarding-field">
                <span>CORPORATE BILLING ADDRESS</span>
                <input value={editAddress} onChange={(e) => setEditAddress(e.target.value)} />
              </label>
              <label className="onboarding-field">
                <span>MASTER SERVICE AGREEMENT REF (OPTIONAL)</span>
                <input value={editAgreementRef} onChange={(e) => setEditAgreementRef(e.target.value)} placeholder="e.g. MSA-2026-BANKS" />
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={editTaxExempt} onChange={(e) => setEditTaxExempt(e.target.checked)} style={{ width: 18, height: 18 }} />
                <span>Tax-exempt organization (applies to new proposals only; does not alter issued invoices)</span>
              </label>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>Cancel</button>
                <button type="submit" className="inline-primary" disabled={busy} style={{ width: "auto" }}>
                  {busy ? "Saving…" : "Save Customer Changes"}
                </button>
              </div>
            </form>
          )}

          {/* === ARCHIVE CUSTOMER === */}
          {mode === "archive" && !loadingImpact && impact && (
            <form onSubmit={handleArchiveSubmit} className="hub-stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Archiving removes <strong>{customer.name}</strong> from active customer selectors while preserving all locations, proposals, projects, invoices, payments, documents, and audit history. An administrator can restore it at any time.
              </p>
              <div className="pipeline-subcard" style={{ display: "grid", gap: 8 }}>
                <span className="team-kicker">DEPENDENCY IMPACT SUMMARY</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, fontSize: 12.5 }}>
                  <span>Locations: <strong>{impact.locations}</strong></span>
                  <span>Proposals: <strong>{impact.proposals}</strong></span>
                  <span>Active Projects: <strong>{impact.active_projects}</strong> / {impact.projects}</span>
                  <span>Open Service Calls: <strong>{impact.open_service_requests}</strong> / {impact.service_requests}</span>
                  <span>Upcoming Shifts: <strong>{impact.active_shifts}</strong></span>
                  <span>Open AR Balance: <strong>{money(impact.outstanding_cents)}</strong> ({impact.open_invoices} inv)</span>
                </div>
              </div>
              {impact.has_active_operations && (
                <div className="team-error" role="status" style={{ display: "grid", gap: 8 }}>
                  <strong>Active operations or unpaid invoices detected.</strong>
                  <span>Archiving will NOT cancel assignments, invalidate contracts, or remove financial obligations.</span>
                  <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                    <input type="checkbox" checked={confirmActiveArchive} onChange={(e) => setConfirmActiveArchive(e.target.checked)} style={{ width: 18, height: 18 }} />
                    <span>I have reviewed the impact summary and confirm archiving this account.</span>
                  </label>
                </div>
              )}
              <label className="onboarding-field">
                <span>ARCHIVE REASON (OPTIONAL)</span>
                <input value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} placeholder="e.g. Consolidated into master account or inactive client" />
              </label>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>Cancel</button>
                <button type="submit" className="inline-primary" disabled={busy || (impact.has_active_operations && !confirmActiveArchive)} style={{ width: "auto" }}>
                  {busy ? "Archiving…" : "Archive Customer"}
                </button>
              </div>
            </form>
          )}

          {/* === RESTORE CUSTOMER === */}
          {mode === "restore" && (
            <div className="hub-stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Restore <strong>{customer.name}</strong> to Active Customers so teams can select it for new proposals, projects, and service calls again.
              </p>
              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>Cancel</button>
                <button type="button" className="inline-primary" onClick={handleRestoreSubmit} disabled={busy} style={{ width: "auto" }}>
                  {busy ? "Restoring…" : "Restore to Active"}
                </button>
              </div>
            </div>
          )}

          {/* === DELETE UNUSED CUSTOMER === */}
          {mode === "delete" && !loadingImpact && impact && (
            <form onSubmit={handleDeleteSubmit} className="hub-stack" style={{ gap: 14 }}>
              {!impact.can_delete ? (
                <>
                  <div className="team-error" role="alert" style={{ display: "grid", gap: 6 }}>
                    <strong>Permanent deletion blocked ({impact.total_dependencies} protected dependency record(s))</strong>
                    <span>
                      Customers with locations ({impact.locations}), proposals ({impact.proposals}), projects ({impact.projects}), service calls ({impact.service_requests}), invoices ({impact.invoices}), payments ({impact.payments}), contacts ({impact.contacts}), or portal users ({impact.portal_users}) cannot be permanently deleted.
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                    Choose <strong>Consolidate into Master Account</strong> to move sites and jobs under a parent customer (e.g., reorganizing separate county sites under one master account), or <strong>Archive Customer</strong> to hide it while retaining full history.
                  </p>
                  <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                    <button type="button" className="secondary-inline-btn" onClick={() => onSwitchMode("archive")} style={{ width: "auto" }}>
                      Archive Instead
                    </button>
                    <button type="button" className="inline-primary" onClick={() => onSwitchMode("merge")} style={{ width: "auto" }}>
                      Consolidate into Master Account →
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="team-error" role="status" style={{ display: "grid", gap: 6 }}>
                    <strong>Permanent Action — Unused Customer Verified (0 linked records)</strong>
                    <span>
                      This permanently removes the unused customer record and writes a non-PII deletion audit entry. This action cannot be undone.
                    </span>
                  </div>
                  <label className="onboarding-field">
                    <span>TYPE &ldquo;{customer.name}&rdquo; TO CONFIRM PERMANENT DELETION</span>
                    <input
                      value={deleteConfirmText}
                      onChange={(e) => setDeleteConfirmText(e.target.value)}
                      placeholder={customer.name}
                      required
                    />
                  </label>
                  <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                    <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>Cancel</button>
                    <button
                      type="submit"
                      className="secondary-inline-btn"
                      disabled={busy || deleteConfirmText.trim().toLowerCase() !== customer.name.trim().toLowerCase()}
                      style={{
                        width: "auto",
                        borderColor: "#d96452",
                        color: "#e57373",
                      }}
                    >
                      {busy ? "Deleting…" : "Permanently Delete Unused Customer"}
                    </button>
                  </div>
                </>
              )}
            </form>
          )}

          {/* === MERGE / CONSOLIDATE INTO MASTER ACCOUNT === */}
          {mode === "merge" && !loadingImpact && impact && (
            <form onSubmit={handleMergeSubmit} className="hub-stack" style={{ gap: 14 }}>
              <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
                Consolidate <strong>{customer.name}</strong> into an existing active Master Customer Account. The source account is preserved as a traceable <strong>Merged</strong> historical record rather than deleted.
              </p>

              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <span className="team-kicker" style={{ margin: 0 }}>1. DESTINATION MASTER CUSTOMER ACCOUNT</span>
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    onClick={() => setShowCreateMaster((v) => !v)}
                    style={{ width: "auto", minHeight: 32, padding: "4px 10px", fontSize: 12 }}
                  >
                    {showCreateMaster ? "Cancel New Master" : "+ Create New Master Account"}
                  </button>
                </div>

                {showCreateMaster ? (
                  <div className="pipeline-subcard" style={{ display: "grid", gap: 10 }}>
                    <span className="team-kicker">NEW MASTER CUSTOMER ACCOUNT</span>
                    <div className="onboarding-grid">
                      <label className="onboarding-field">
                        <span>MASTER ACCOUNT NAME</span>
                        <input
                          value={newMasterName}
                          onChange={(e) => setNewMasterName(e.target.value)}
                          placeholder="e.g. Banks County Board of Education"
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>BUSINESS CLASSIFICATION</span>
                        <select
                          value={newMasterClassification}
                          onChange={(e) => setNewMasterClassification(normalizeBusinessClassification(e.target.value))}
                        >
                          {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>{opt.singular}</option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="onboarding-grid">
                      <label className="onboarding-field">
                        <span>PRIMARY CONTACT *</span>
                        <input value={newMasterContact} onChange={(e) => setNewMasterContact(e.target.value)} placeholder="District / Corporate Contact" />
                      </label>
                      <label className="onboarding-field">
                        <span>CONTACT PHONE (PHONE OR EMAIL) *</span>
                        <input type="tel" value={newMasterPhone} onChange={(e) => setNewMasterPhone(e.target.value)} placeholder="706-555-0142" />
                      </label>
                      <label className="onboarding-field">
                        <span>CONTACT EMAIL (PHONE OR EMAIL) *</span>
                        <input type="email" value={newMasterEmail} onChange={(e) => setNewMasterEmail(e.target.value)} placeholder="ap@organization.gov" />
                      </label>
                    </div>
                    <label className="onboarding-field">
                      <span>CORPORATE BILLING ADDRESS</span>
                      <input value={newMasterBillingAddress} onChange={(e) => setNewMasterBillingAddress(e.target.value)} placeholder="Corporate headquarters / billing address" />
                    </label>
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button
                        type="button"
                        className="inline-primary"
                        disabled={creatingMaster || newMasterName.trim().length < 2}
                        onClick={handleCreateInlineMaster}
                        style={{ width: "auto" }}
                      >
                        {creatingMaster ? "Creating Master…" : "Create & Select Master Account"}
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="onboarding-field">
                    <select value={destCustomerId} onChange={(e) => { setDestCustomerId(e.target.value); setLocationResolution({}); }} required>
                      {activeMasterCandidates.length === 0 && <option value="">No other active customer accounts — click &ldquo;+ Create New Master Account&rdquo;</option>}
                      {activeMasterCandidates.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({(c.account_tier || "standard").toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </div>

              {/* REQ-CL-09A: Convert standalone site customer into a physical location under the master */}
              <div className="pipeline-subcard" style={{ display: "grid", gap: 10 }}>
                <label style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={convertToLocation}
                    onChange={(e) => setConvertToLocation(e.target.checked)}
                    style={{ width: 18, height: 18, marginTop: 2 }}
                  />
                  <span>
                    <strong>Convert &ldquo;{customer.name}&rdquo; into a physical site location under the Master Account</strong>
                    <span style={{ display: "block", fontSize: 12, color: "var(--muted)", marginTop: 2 }}>
                      {sourceLocations.length === 0
                        ? "Recommended: this customer has no physical location records yet. Converting it creates a site under the master account and links its proposals, projects, and service calls."
                        : "Optional: create an additional physical location under the master account for any unlocated proposals or projects."}
                    </span>
                  </span>
                </label>

                {convertToLocation && (
                  <div style={{ display: "grid", gap: 10, paddingTop: 6, borderTop: "1px solid var(--line)" }}>
                    <div className="onboarding-grid">
                      <label className="onboarding-field">
                        <span>PHYSICAL SITE NAME</span>
                        <input value={convLabel} onChange={(e) => setConvLabel(e.target.value)} required placeholder="e.g. Banks County Middle School" />
                      </label>
                      <label className="onboarding-field">
                        <span>SITE CODE (OPTIONAL)</span>
                        <input value={convCode} onChange={(e) => setConvCode(e.target.value)} placeholder="e.g. BC-MS" />
                      </label>
                    </div>
                    <label className="onboarding-field">
                      <span>PHYSICAL SITE STREET ADDRESS (REQUIRED)</span>
                      <input
                        value={convAddress}
                        onChange={(e) => setConvAddress(e.target.value)}
                        required
                        placeholder="Enter verified physical job site address (do not assume billing address)"
                      />
                      {customer.billing_address && (
                        <small style={{ color: "var(--muted)" }}>
                          Source billing address on file: {customer.billing_address} — verify physical street address separately.
                        </small>
                      )}
                    </label>
                    <div className="onboarding-grid">
                      <label className="onboarding-field">
                        <span>CITY</span>
                        <input value={convCity} onChange={(e) => setConvCity(e.target.value)} placeholder="Homer" />
                      </label>
                      <label className="onboarding-field">
                        <span>STATE / ZIP</span>
                        <div style={{ display: "grid", gridTemplateColumns: "80px 1fr", gap: 8 }}>
                          <input value={convState} onChange={(e) => setConvState(e.target.value)} placeholder="GA" />
                          <input value={convZip} onChange={(e) => setConvZip(e.target.value)} placeholder="30547" />
                        </div>
                      </label>
                    </div>
                    <div className="onboarding-grid">
                      <label className="onboarding-field">
                        <span>SITE CONTACT</span>
                        <input value={convContactName} onChange={(e) => setConvContactName(e.target.value)} placeholder="On-site contact name" />
                      </label>
                      <label className="onboarding-field">
                        <span>SITE CONTACT EMAIL</span>
                        <input type="email" value={convContactEmail} onChange={(e) => setConvContactEmail(e.target.value)} placeholder="site@organization.gov" />
                      </label>
                    </div>
                  </div>
                )}
              </div>

              <div className="pipeline-subcard" style={{ display: "grid", gap: 8 }}>
                <span className="team-kicker">CONSOLIDATION PREVIEW · WHAT MOVES VS. WHAT REMAINS</span>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 8, fontSize: 12.5 }}>
                  <span>Moves — Physical Locations: <strong>{impact.locations}</strong></span>
                  <span>Moves — Contacts: <strong>{impact.contacts}</strong></span>
                  <span>Moves — Service Calls: <strong>{impact.service_requests}</strong></span>
                  <span>Moves — Draft Proposals: <strong>{Math.max(0, impact.proposals - impact.accepted_proposals)}</strong></span>
                  <span>{reassignFinancials ? "Moves" : "Remains on Source"} — Accepted Proposals: <strong>{impact.accepted_proposals}</strong></span>
                  <span>{reassignFinancials ? "Moves" : "Follows Proposal"} — Projects: <strong>{impact.projects}</strong></span>
                  <span>Remains on Source (Legal Audit) — Invoices: <strong>{impact.invoices}</strong></span>
                  <span>Remains on Source (Legal Audit) — Payments: <strong>{impact.payments}</strong></span>
                </div>
              </div>

              {sourceLocations.length > 0 && (
                <div className="pipeline-subcard" style={{ display: "grid", gap: 10 }}>
                  <span className="team-kicker">PHYSICAL LOCATION MAPPING & DUPLICATE RESOLUTION</span>
                  {sourceLocations.map((loc) => (
                    <label key={loc.id} className="onboarding-field" style={{ gap: 4 }}>
                      <span>{loc.label} · {loc.address}</span>
                      <select
                        value={locationResolution[loc.id] ?? ""}
                        onChange={(e) => setLocationResolution((prev) => ({ ...prev, [loc.id]: e.target.value }))}
                      >
                        <option value="">Move as new physical location under destination master</option>
                        {destLocations.map((dl) => (
                          <option key={dl.id} value={dl.id}>
                            Merge as duplicate into: {dl.location_code ? `${dl.location_code} — ` : ""}{dl.label} ({dl.address})
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              )}

              {(impact.accepted_proposals > 0 || impact.invoices > 0 || impact.payments > 0) && (
                <div className="pipeline-subcard" style={{ display: "grid", gap: 8 }}>
                  <span className="team-kicker">CONTRACTUAL & LEGAL BILLING PROTECTION</span>
                  <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                    Historical issued invoices ({impact.invoices}) and payments ({impact.payments}) remain attributed to the preserved merged source record to protect legal billing history.
                  </p>
                  {impact.accepted_proposals > 0 && (
                    <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5, cursor: "pointer" }}>
                      <input type="checkbox" checked={reassignFinancials} onChange={(e) => setReassignFinancials(e.target.checked)} style={{ width: 18, height: 18 }} />
                      <span>Same legal billing entity — also move {impact.accepted_proposals} accepted proposal(s) under the destination master account</span>
                    </label>
                  )}
                </div>
              )}

              {impact.portal_users > 0 && (
                <div className="team-error" role="status">
                  <strong>Client Portal Review Required:</strong> {impact.portal_users} active portal user(s) exist on this account. Portal permissions are NEVER silently transferred — review and re-authorize external access explicitly after restructuring.
                </div>
              )}

              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={confirmMerge} onChange={(e) => setConfirmMerge(e.target.checked)} style={{ width: 18, height: 18 }} />
                <span>I confirm this account restructuring and understand the source account will be archived as Merged.</span>
              </label>

              <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", paddingTop: 8, borderTop: "1px solid var(--line)" }}>
                <button type="button" className="secondary-inline-btn" onClick={onClose} disabled={busy} style={{ width: "auto" }}>Cancel</button>
                <button type="submit" className="inline-primary" disabled={busy || !destCustomerId || !confirmMerge} style={{ width: "auto" }}>
                  {busy ? "Consolidating…" : "Consolidate Account"}
                </button>
              </div>
            </form>
          )}
        </div>
      </aside>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(modalContent, document.body);
}
