"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { formatUsdCents as money } from "@/lib/format";
import { evaluateCustomerReadiness } from "@/lib/operational-readiness";
import { parseBulkLocationsCsv } from "@/lib/omega-scheduling";
import {
  CUSTOMER_CLASSIFICATIONS,
  computeClassificationCounts,
  getClassificationLabel,
  normalizeBusinessClassification,
  type CustomerBusinessClassification,
} from "@/lib/customer-classifications";
import CustomerLifecycleModal, { type CustomerLifecycleMode, type CustomerLifecycleRecord } from "./CustomerLifecycleModal";

export type CustomerLocationRow = {
  id: string;
  customer_id: string;
  location_code: string;
  label: string;
  address: string;
  city: string;
  state: string;
  postal_code: string;
  billing_entity_name: string;
  billing_exception_notes: string;
  site_contact_name: string;
  site_contact_phone: string;
  site_contact_email: string;
  site_notes: string;
  is_primary: boolean;
  active: boolean;
};

type CustomerRecord = CustomerLifecycleRecord;

type ProposalSummary = {
  id: string;
  customer_id: string;
  estimate_number: string;
  title: string;
  status: string;
  total_cents: number;
  primary_location_id?: string | null;
  location_ids?: string[];
};

type ProjectSummary = {
  id: string;
  customer_id: string;
  project_code: string;
  proposal_title: string;
  status: string;
  contract_base_cents: number;
  primary_location_id?: string | null;
  location_ids?: string[];
};

type ServiceSummary = {
  id: string;
  customer_id: string;
  ticket_number: string;
  title: string;
  status: string;
  location_id?: string | null;
};

type InvoiceSummary = {
  id: string;
  customer_id: string;
  project_id: string;
  invoice_number: string;
  status: string;
  total_cents: number;
  paid_cents: number;
  balance_cents: number;
  due_on: string;
};

type AccountSummaryRpc = {
  scope: "account" | "location";
  location_count: number;
  proposal_count: number;
  project_count: number;
  service_call_count: number;
  revised_contract_cents: number;
  invoiced_cents: number;
  collected_cents: number;
  ar_balance_cents: number;
  actual_cost_cents: number;
  cost_data_recorded: boolean;
};

export default function CustomerProfilePanel({
  organizationId,
  userRole = "admin",
  customers,
  initialLocations,
  proposals,
  projects,
  serviceCalls,
  invoices,
  onCustomerCreated,
  onLocationsChanged,
  onCustomersRefreshed,
}: {
  organizationId: string;
  userRole?: string;
  customers: CustomerRecord[];
  initialLocations: CustomerLocationRow[];
  proposals: ProposalSummary[];
  projects: ProjectSummary[];
  serviceCalls: ServiceSummary[];
  invoices: InvoiceSummary[];
  onCustomerCreated: (c: CustomerRecord) => void;
  onLocationsChanged: (locs: CustomerLocationRow[]) => void;
  onCustomersRefreshed?: () => Promise<void> | void;
}) {
  const [locations, setLocations] = useState<CustomerLocationRow[]>(initialLocations);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [customerSearch, setCustomerSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "archived" | "merged">("active");
  const [classificationFilter, setClassificationFilter] = useState<"all" | CustomerBusinessClassification>("all");
  const [selectedBulkIds, setSelectedBulkIds] = useState<string[]>([]);
  const [bulkMode, setBulkMode] = useState(false);
  const [bulkTargetClass, setBulkTargetClass] = useState<CustomerBusinessClassification>("end_user");
  const [showAddCustomer, setShowAddCustomer] = useState(false);
  const [lifecycleModal, setLifecycleModal] = useState<CustomerLifecycleMode | null>(null);

  const canAdminLifecycle = ["admin", "executive"].includes(userRole);
  const canEditCustomer = ["admin", "executive", "project_manager", "billing_manager", "account_manager"].includes(userRole);

  // Profile sub-state
  const [profileTab, setProfileTab] = useState<"overview" | "locations" | "proposals" | "projects" | "service" | "billing">("overview");
  const [filterLocationId, setFilterLocationId] = useState<string>("");
  const [locationSearch, setLocationSearch] = useState("");
  const [locationSort, setLocationSort] = useState<"code" | "label" | "city">("code");
  const [showAddLocation, setShowAddLocation] = useState(false);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkRaw, setBulkRaw] = useState("");
  const [summary, setSummary] = useState<AccountSummaryRpc | null>(null);

  // New customer form
  const [newName, setNewName] = useState("");
  const [newTier, setNewTier] = useState<"standard" | "regional" | "national">("standard");
  const [newClassification, setNewClassification] = useState<CustomerBusinessClassification>("uncategorized");
  const [newContact, setNewContact] = useState("");
  const [newPhone, setNewPhone] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [newAddress, setNewAddress] = useState("");
  const [newTerms, setNewTerms] = useState("Net 30");

  // Single location form
  const [locCode, setLocCode] = useState("");
  const [locLabel, setLocLabel] = useState("");
  const [locAddress, setLocAddress] = useState("");
  const [locCity, setLocCity] = useState("");
  const [locState, setLocState] = useState("GA");
  const [locZip, setLocZip] = useState("");
  const [locContactName, setLocContactName] = useState("");
  const [locContactPhone, setLocContactPhone] = useState("");
  const [locBillingEntity, setLocBillingEntity] = useState("");

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const selectedCustomer = customers.find((c) => c.id === selectedCustomerId) ?? null;

  const customerLocations = useMemo(() => {
    if (!selectedCustomerId) return [];
    return locations.filter((l) => l.customer_id === selectedCustomerId && l.active);
  }, [locations, selectedCustomerId]);

  const filteredSortedLocations = useMemo(() => {
    const q = locationSearch.trim().toLowerCase();
    const list = customerLocations.filter((l) => {
      if (!q) return true;
      return (
        l.label.toLowerCase().includes(q) ||
        l.location_code.toLowerCase().includes(q) ||
        l.address.toLowerCase().includes(q) ||
        l.city.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (locationSort === "city") return (a.city || "").localeCompare(b.city || "");
      if (locationSort === "label") return a.label.localeCompare(b.label);
      return (a.location_code || a.label).localeCompare(b.location_code || b.label);
    });
  }, [customerLocations, locationSearch, locationSort]);

  const bulkPreview = useMemo(
    () => parseBulkLocationsCsv(bulkRaw, customerLocations.map((l) => l.location_code)),
    [bulkRaw, customerLocations],
  );

  // Load authoritative account/location summary whenever customer or location filter changes
  useEffect(() => {
    if (!selectedCustomerId) return;
    let active = true;
    createSupabaseBrowserClient()
      .rpc("gts_os_customer_account_summary", {
        target_organization_id: organizationId,
        target_customer_id: selectedCustomerId,
        target_location_id: filterLocationId || null,
      })
      .then((res: { data: unknown; error: { message: string } | null }) => {
        if (active && res.data && !res.error) {
          setSummary(res.data as AccountSummaryRpc);
        }
      });
    return () => {
      active = false;
    };
  }, [organizationId, selectedCustomerId, filterLocationId, locations.length]);

  async function handleCreateCustomer(e: FormEvent) {
    e.preventDefault();
    const check = evaluateCustomerReadiness({
      name: newName,
      contactName: newContact,
      contactPhone: newPhone,
      contactEmail: newEmail,
    });
    if (!check.ready) {
      setErrorMsg(`Complete required customer details: ${check.missing.join(", ")}.`);
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { data, error } = await createSupabaseBrowserClient()
        .from("gts_os_customers")
        .insert({
          organization_id: organizationId,
          name: newName.trim(),
          account_tier: newTier,
          business_classification: newClassification,
          contact_name: newContact.trim(),
          contact_phone: newPhone.trim(),
          contact_email: newEmail.trim(),
          billing_address: newAddress.trim(),
          payment_terms: newTerms.trim() || "Net 30",
        })
        .select("id,name,contact_name,contact_email,billing_address,payment_terms,tax_exempt,account_tier,business_classification,master_agreement_ref,status,version")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not create customer.");
      onCustomerCreated(data as CustomerRecord);
      setNewName("");
      setNewClassification("uncategorized");
      setNewContact("");
      setNewPhone("");
      setNewEmail("");
      setNewAddress("");
      setShowAddCustomer(false);
      setSelectedCustomerId(data.id);
      setStatusMsg(`Customer "${data.name}" saved (${getClassificationLabel(data.business_classification, true)}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setBusy(false);
    }
  }

  async function handleAddLocation(e: FormEvent) {
    e.preventDefault();
    if (!selectedCustomerId || !locLabel.trim() || !locAddress.trim()) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { data, error } = await createSupabaseBrowserClient()
        .from("gts_os_customer_locations")
        .insert({
          organization_id: organizationId,
          customer_id: selectedCustomerId,
          location_code: locCode.trim(),
          label: locLabel.trim(),
          address: locAddress.trim(),
          city: locCity.trim(),
          state: locState.trim(),
          postal_code: locZip.trim(),
          site_contact_name: locContactName.trim(),
          site_contact_phone: locContactPhone.trim(),
          billing_entity_name: locBillingEntity.trim(),
        })
        .select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not add location.");
      const next = [data as CustomerLocationRow, ...locations];
      setLocations(next);
      onLocationsChanged(next);
      setLocCode("");
      setLocLabel("");
      setLocAddress("");
      setLocCity("");
      setLocZip("");
      setLocContactName("");
      setLocContactPhone("");
      setLocBillingEntity("");
      setShowAddLocation(false);
      setStatusMsg(`Location "${data.label}" added.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not add location.");
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkImport() {
    if (!selectedCustomerId) return;
    const validRows = bulkPreview.filter((r) => !r.error && !r.duplicate);
    if (validRows.length === 0) {
      setErrorMsg("No valid, non-duplicate locations ready to import.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.rpc("gts_os_bulk_import_locations", {
        target_organization_id: organizationId,
        target_customer_id: selectedCustomerId,
        target_locations: validRows,
      });
      if (error) throw new Error(error.message);
      const res = (data ?? {}) as { inserted_count?: number; skipped_count?: number };
      const { data: refreshed } = await supabase
        .from("gts_os_customer_locations")
        .select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active")
        .eq("organization_id", organizationId)
        .order("location_code", { ascending: true });
      if (Array.isArray(refreshed)) {
        setLocations(refreshed as CustomerLocationRow[]);
        onLocationsChanged(refreshed as CustomerLocationRow[]);
      }
      setBulkRaw("");
      setShowBulkImport(false);
      setStatusMsg(`Imported ${res.inserted_count ?? 0} location(s). Skipped ${res.skipped_count ?? 0} duplicate/invalid row(s).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Bulk import failed.");
    } finally {
      setBusy(false);
    }
  }

  const classificationCounts = useMemo(
    () => computeClassificationCounts(customers, statusFilter),
    [customers, statusFilter],
  );

  const visibleCustomers = useMemo(() => {
    const q = customerSearch.trim().toLowerCase();
    return customers.filter((c) => {
      const cStatus = (c.status ?? "active") as "active" | "archived" | "merged";
      if (cStatus !== statusFilter) return false;
      const cClass = normalizeBusinessClassification(c.business_classification);
      if (classificationFilter !== "all" && cClass !== classificationFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        c.contact_name.toLowerCase().includes(q) ||
        getClassificationLabel(c.business_classification, true).toLowerCase().includes(q) ||
        locations.some(
          (l) =>
            l.customer_id === c.id &&
            (l.label.toLowerCase().includes(q) ||
              l.location_code.toLowerCase().includes(q) ||
              l.city.toLowerCase().includes(q)),
        )
      );
    });
  }, [customers, locations, customerSearch, statusFilter, classificationFilter]);

  async function handleBulkClassify() {
    if (selectedBulkIds.length === 0) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_bulk_classify_customers", {
        target_organization_id: organizationId,
        target_customer_ids: selectedBulkIds,
        target_classification: bulkTargetClass,
      });
      if (error) throw new Error(error.message);
      const res = (data ?? {}) as { updated_count?: number };
      setSelectedBulkIds([]);
      setBulkMode(false);
      if (onCustomersRefreshed) await onCustomersRefreshed();
      setStatusMsg(
        `Classified ${res.updated_count ?? selectedBulkIds.length} customer account(s) as ${getClassificationLabel(bulkTargetClass)}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not bulk-classify customers.");
    } finally {
      setBusy(false);
    }
  }

  const activeCount = useMemo(() => customers.filter((c) => (c.status ?? "active") === "active").length, [customers]);
  const archivedCount = useMemo(() => customers.filter((c) => c.status === "archived").length, [customers]);
  const mergedCount = useMemo(() => customers.filter((c) => c.status === "merged").length, [customers]);

  async function refreshLocationsFromDb() {
    const { data: refreshed } = await createSupabaseBrowserClient()
      .from("gts_os_customer_locations")
      .select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active")
      .eq("organization_id", organizationId)
      .order("location_code", { ascending: true });
    if (Array.isArray(refreshed)) {
      setLocations(refreshed as CustomerLocationRow[]);
      onLocationsChanged(refreshed as CustomerLocationRow[]);
    }
  }

  // === MASTER CUSTOMER PROFILE VIEW ===
  if (selectedCustomer) {
    const custProposals = proposals.filter(
      (p) =>
        p.customer_id === selectedCustomer.id &&
        (!filterLocationId || p.primary_location_id === filterLocationId || (p.location_ids ?? []).includes(filterLocationId)),
    );
    const custProjects = projects.filter(
      (p) =>
        p.customer_id === selectedCustomer.id &&
        (!filterLocationId || p.primary_location_id === filterLocationId || (p.location_ids ?? []).includes(filterLocationId)),
    );
    const custService = serviceCalls.filter(
      (s) => s.customer_id === selectedCustomer.id && (!filterLocationId || s.location_id === filterLocationId),
    );
    const custInvoices = invoices.filter((i) => i.customer_id === selectedCustomer.id);

    return (
      <div className="hub-stack">
        <header className="hub-section-head">
          <div>
            <button type="button" className="secondary-inline-btn" style={{ width: "auto", marginBottom: 10 }} onClick={() => { setSelectedCustomerId(null); setFilterLocationId(""); }}>
              ← All Customers
            </button>
            <span className="team-kicker">
              {getClassificationLabel(selectedCustomer.business_classification, true).toUpperCase()} · {(selectedCustomer.account_tier || "standard").toUpperCase()} ACCOUNT · {customerLocations.length} LOCATION{customerLocations.length === 1 ? "" : "S"}
              {selectedCustomer.status && selectedCustomer.status !== "active" ? ` · ${selectedCustomer.status.toUpperCase()}` : ""}
            </span>
            <h1>{selectedCustomer.name}</h1>
            <p>{selectedCustomer.contact_name} · {selectedCustomer.contact_email} · {selectedCustomer.payment_terms}</p>
            {selectedCustomer.status === "merged" && selectedCustomer.merged_into_customer_id && (
              <p style={{ margin: "6px 0 0", fontSize: 12.5, color: "var(--muted)" }}>
                Consolidated into master account:{" "}
                <button
                  type="button"
                  className="secondary-inline-btn"
                  style={{ width: "auto", display: "inline-flex", padding: "2px 8px", height: "auto" }}
                  onClick={() => setSelectedCustomerId(selectedCustomer.merged_into_customer_id ?? null)}
                >
                  {customers.find((c) => c.id === selectedCustomer.merged_into_customer_id)?.name ?? "Open Master Account"} →
                </button>
              </p>
            )}
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
            {customerLocations.length > 0 && (
              <label className="onboarding-field" style={{ minWidth: 220 }}>
                <span>FILTER BY LOCATION</span>
                <select value={filterLocationId} onChange={(e) => setFilterLocationId(e.target.value)}>
                  <option value="">All Locations ({customerLocations.length})</option>
                  {customerLocations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.location_code ? `${l.location_code} — ` : ""}{l.label} ({l.city || l.address})
                    </option>
                  ))}
                </select>
              </label>
            )}
            <div className="pipeline-row-actions" role="group" aria-label="Customer account actions" style={{ flexWrap: "wrap", gap: 6 }}>
              {canEditCustomer && selectedCustomer.status !== "merged" && (
                <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setLifecycleModal("edit")}>
                  Edit Customer
                </button>
              )}
              {selectedCustomer.status !== "merged" && (
                <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setProfileTab("locations")}>
                  Manage Locations
                </button>
              )}
              {canAdminLifecycle && (selectedCustomer.status ?? "active") === "active" && (
                <>
                  <a
                    className="secondary-inline-btn"
                    style={{ width: "auto" }}
                    href={`/portal?customerId=${selectedCustomer.id}`}
                  >
                    Client Portal ↗
                  </a>
                  <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setLifecycleModal("merge")}>
                    Merge into Master
                  </button>
                  <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setLifecycleModal("archive")}>
                    Archive
                  </button>
                </>
              )}
              {canAdminLifecycle && selectedCustomer.status === "archived" && (
                <button type="button" className="inline-primary" style={{ width: "auto" }} onClick={() => setLifecycleModal("restore")}>
                  Restore Customer
                </button>
              )}
              {canAdminLifecycle && selectedCustomer.status !== "merged" && (
                <button
                  type="button"
                  className="secondary-inline-btn"
                  style={{ width: "auto", borderColor: "rgba(217, 100, 82, 0.55)", color: "#e57373" }}
                  onClick={() => setLifecycleModal("delete")}
                >
                  Delete Unused
                </button>
              )}
            </div>
          </div>
        </header>

        {lifecycleModal && (
          <CustomerLifecycleModal
            organizationId={organizationId}
            mode={lifecycleModal}
            customer={selectedCustomer}
            allCustomers={customers}
            allLocations={locations}
            onSwitchMode={(next) => setLifecycleModal(next)}
            onClose={() => setLifecycleModal(null)}
            onCompleted={async (message, deletedId) => {
              setStatusMsg(message);
              setErrorMsg(null);
              if (deletedId && deletedId === selectedCustomerId) {
                setSelectedCustomerId(null);
              }
              await refreshLocationsFromDb();
              if (onCustomersRefreshed) await onCustomersRefreshed();
            }}
          />
        )}

        {errorMsg && <div className="team-error" role="alert"><span>{errorMsg}</span></div>}
        {statusMsg && <div className="team-success-note" role="status">{statusMsg}</div>}

        <div className="omega-subtabs" role="tablist" aria-label="Customer profile sections">
          <button type="button" role="tab" aria-selected={profileTab === "overview"} className={`hub-nav-btn${profileTab === "overview" ? " is-active" : ""}`} onClick={() => setProfileTab("overview")}>Overview</button>
          <button type="button" role="tab" aria-selected={profileTab === "locations"} className={`hub-nav-btn${profileTab === "locations" ? " is-active" : ""}`} onClick={() => setProfileTab("locations")}>Locations <em>{customerLocations.length}</em></button>
          <button type="button" role="tab" aria-selected={profileTab === "proposals"} className={`hub-nav-btn${profileTab === "proposals" ? " is-active" : ""}`} onClick={() => setProfileTab("proposals")}>Proposals <em>{custProposals.length}</em></button>
          <button type="button" role="tab" aria-selected={profileTab === "projects"} className={`hub-nav-btn${profileTab === "projects" ? " is-active" : ""}`} onClick={() => setProfileTab("projects")}>Projects <em>{custProjects.length}</em></button>
          <button type="button" role="tab" aria-selected={profileTab === "service"} className={`hub-nav-btn${profileTab === "service" ? " is-active" : ""}`} onClick={() => setProfileTab("service")}>Service Calls <em>{custService.length}</em></button>
          <button type="button" role="tab" aria-selected={profileTab === "billing"} className={`hub-nav-btn${profileTab === "billing" ? " is-active" : ""}`} onClick={() => setProfileTab("billing")}>Billing <em>{custInvoices.length}</em></button>
        </div>

        {profileTab === "overview" && (
          <div className="hub-stack">
            <section className="omega-kpi-strip" aria-label="Customer financial summary">
              <div><span>LOCATIONS</span><strong>{summary?.location_count ?? customerLocations.length}</strong></div>
              <div><span>PROJECTS</span><strong>{summary?.project_count ?? custProjects.length}</strong></div>
              <div><span>SERVICE CALLS</span><strong>{summary?.service_call_count ?? custService.length}</strong></div>
              <div><span>CONTRACT VALUE</span><strong>{money(summary?.revised_contract_cents ?? 0)}</strong></div>
              <div><span>INVOICED</span><strong>{money(summary?.invoiced_cents ?? 0)}</strong></div>
              <div><span>AR BALANCE</span><strong>{money(summary?.ar_balance_cents ?? 0)}</strong></div>
            </section>
            <div className="pipeline-row">
              <div>
                <strong>Corporate Billing Address</strong>
                <small>{selectedCustomer.billing_address}</small>
              </div>
              <span className="step-count">{selectedCustomer.tax_exempt ? "TAX EXEMPT" : "TAXABLE"}</span>
            </div>
          </div>
        )}

        {profileTab === "locations" && (
          <div className="hub-stack">
            <div className="sched-toolbar">
              <div className="sched-week-nav">
                <input
                  type="search"
                  className="sched-search-input"
                  value={locationSearch}
                  onChange={(e) => setLocationSearch(e.target.value)}
                  placeholder="Search by code, store name, city or address…"
                />
                <select value={locationSort} onChange={(e) => setLocationSort(e.target.value as typeof locationSort)} className="sched-search-input" style={{ minWidth: 140 }}>
                  <option value="code">Sort by Code</option>
                  <option value="label">Sort by Name</option>
                  <option value="city">Sort by City</option>
                </select>
              </div>
              <div className="pipeline-row-actions">
                <button type="button" className="inline-primary" onClick={() => { setShowBulkImport(false); setShowAddLocation((v) => !v); }}>
                  {showAddLocation ? "Close Form" : "+ Add Location"}
                </button>
                <button type="button" className="secondary-inline-btn" onClick={() => { setShowAddLocation(false); setShowBulkImport((v) => !v); }}>
                  {showBulkImport ? "Close Bulk Import" : "Bulk Import (CSV)"}
                </button>
              </div>
            </div>

            {showAddLocation && (
              <form className="pipeline-form" onSubmit={handleAddLocation}>
                <div className="step-panel-heading"><span className="team-kicker">ADD PHYSICAL LOCATION</span></div>
                <div className="onboarding-grid">
                  <label className="onboarding-field"><span>SITE CODE (OPTIONAL)</span><input value={locCode} onChange={(e) => setLocCode(e.target.value)} placeholder="ATL-042" /></label>
                  <label className="onboarding-field"><span>LOCATION NAME</span><input value={locLabel} onChange={(e) => setLocLabel(e.target.value)} placeholder="Store #42 — Buckhead" required /></label>
                  <label className="onboarding-field"><span>STREET ADDRESS</span><input value={locAddress} onChange={(e) => setLocAddress(e.target.value)} placeholder="3500 Peachtree Rd NE" required /></label>
                  <label className="onboarding-field"><span>CITY</span><input value={locCity} onChange={(e) => setLocCity(e.target.value)} placeholder="Atlanta" /></label>
                  <label className="onboarding-field"><span>STATE</span><input value={locState} onChange={(e) => setLocState(e.target.value)} placeholder="GA" /></label>
                  <label className="onboarding-field"><span>ZIP</span><input value={locZip} onChange={(e) => setLocZip(e.target.value)} placeholder="30326" /></label>
                  <label className="onboarding-field"><span>SITE CONTACT</span><input value={locContactName} onChange={(e) => setLocContactName(e.target.value)} placeholder="Store Manager" /></label>
                  <label className="onboarding-field"><span>BILLING EXCEPTION ENTITY (OPTIONAL)</span><input value={locBillingEntity} onChange={(e) => setLocBillingEntity(e.target.value)} placeholder="Leave blank for corporate HQ billing" /></label>
                </div>
                <button type="submit" className="inline-primary" disabled={busy}>Save Location</button>
              </form>
            )}

            {showBulkImport && (
              <div className="pipeline-form">
                <div className="step-panel-heading">
                  <span className="team-kicker">BULK IMPORT LOCATIONS (CSV / PASTE — UP TO 500 SITES)</span>
                  <span className="step-count">{bulkPreview.filter((r) => !r.error && !r.duplicate).length} READY</span>
                </div>
                <p style={{ margin: 0, fontSize: 12.5, opacity: 0.8 }}>
                  Paste one site per line: <code>Code, Location Name, Street Address, City, State, Zip, Site Contact, Phone, Billing Entity</code>
                </p>
                <textarea
                  rows={5}
                  value={bulkRaw}
                  onChange={(e) => setBulkRaw(e.target.value)}
                  placeholder={"ATL-001, Store 001 Midtown, 100 Peachtree St, Atlanta, GA, 30303, Alex Smith, 404-555-0101,\nATL-002, Store 002 Buckhead, 3500 Peachtree Rd, Atlanta, GA, 30326, Dana Lee, 404-555-0102, Franchise LLC"}
                />
                {bulkPreview.length > 0 && (
                  <div className="manager-order-list" style={{ maxHeight: 200, overflowY: "auto" }}>
                    {bulkPreview.slice(0, 10).map((row, idx) => (
                      <div className="pipeline-row" key={`${row.location_code}-${idx}`}>
                        <div>
                          <strong>{row.location_code || "No code"} · {row.label || "(missing name)"}</strong>
                          <small>{row.address}, {row.city} {row.state}</small>
                        </div>
                        <span className="step-count">{row.error ? row.error.toUpperCase() : "READY"}</span>
                      </div>
                    ))}
                  </div>
                )}
                <button type="button" className="inline-primary" disabled={busy || bulkPreview.filter((r) => !r.error && !r.duplicate).length === 0} onClick={() => void handleBulkImport()}>
                  Import {bulkPreview.filter((r) => !r.error && !r.duplicate).length} Valid Location(s)
                </button>
              </div>
            )}

            <section className="pipeline-section">
              <div className="manager-order-list">
                {filteredSortedLocations.map((loc) => (
                  <div className="pipeline-row" key={loc.id}>
                    <div>
                      <strong>{loc.location_code ? `${loc.location_code} · ` : ""}{loc.label}</strong>
                      <small>
                        {loc.address}{loc.city ? `, ${loc.city}` : ""}{loc.state ? `, ${loc.state}` : ""} {loc.postal_code}
                        {loc.site_contact_name ? ` · Site Contact: ${loc.site_contact_name}` : ""}
                        {loc.billing_entity_name ? ` · Billing Exception: ${loc.billing_entity_name}` : ""}
                      </small>
                    </div>
                    <button type="button" className="secondary-inline-btn" onClick={() => { setFilterLocationId(loc.id); setProfileTab("overview"); }}>
                      Filter Site
                    </button>
                  </div>
                ))}
                {filteredSortedLocations.length === 0 && (
                  <div className="team-empty">
                    <strong>No physical locations recorded yet.</strong>
                    <p>Add a single site or bulk-import up to 500 sites for this national account.</p>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {profileTab === "proposals" && (
          <div className="manager-order-list">
            {custProposals.map((p) => (
              <div className="pipeline-row" key={p.id}>
                <div><strong>{p.estimate_number} · {p.title}</strong><small>{money(p.total_cents)}</small></div>
                <span className="step-count">{p.status.toUpperCase()}</span>
              </div>
            ))}
            {custProposals.length === 0 && <div className="team-empty"><strong>No proposals for this selection.</strong></div>}
          </div>
        )}

        {profileTab === "projects" && (
          <div className="manager-order-list">
            {custProjects.map((p) => (
              <div className="pipeline-row" key={p.id}>
                <div><strong>{p.project_code} · {p.proposal_title}</strong><small>Contract {money(p.contract_base_cents)}</small></div>
                <span className="step-count">{p.status.toUpperCase()}</span>
              </div>
            ))}
            {custProjects.length === 0 && <div className="team-empty"><strong>No projects for this selection.</strong></div>}
          </div>
        )}

        {profileTab === "service" && (
          <div className="manager-order-list">
            {custService.map((s) => (
              <div className="pipeline-row" key={s.id}>
                <div><strong>{s.ticket_number} · {s.title}</strong></div>
                <span className="step-count">{s.status.toUpperCase()}</span>
              </div>
            ))}
            {custService.length === 0 && <div className="team-empty"><strong>No service calls for this selection.</strong></div>}
          </div>
        )}

        {profileTab === "billing" && (
          <div className="manager-order-list">
            {custInvoices.map((i) => (
              <div className="pipeline-row" key={i.id}>
                <div><strong>{i.invoice_number}</strong><small>Total {money(i.total_cents)} · Paid {money(i.paid_cents)} · Due {i.due_on}</small></div>
                <span className="step-count">{i.status.toUpperCase()}</span>
              </div>
            ))}
            {custInvoices.length === 0 && <div className="team-empty"><strong>No invoices issued yet.</strong></div>}
          </div>
        )}
      </div>
    );
  }

  // === MASTER CUSTOMER DIRECTORY ===
  return (
    <div className="hub-stack">
      <header className="hub-section-head">
        <div>
          <span className="team-kicker">MASTER CUSTOMER ACCOUNTS &amp; LOCATIONS</span>
          <h1>Customers</h1>
          <p>Manage single-location clients and national multi-site accounts (60+ physical locations) under one unified profile.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
          {canAdminLifecycle && statusFilter !== "merged" && (
            <button
              type="button"
              className="secondary-inline-btn"
              style={{ width: "auto" }}
              onClick={() => {
                setBulkMode((v) => !v);
                setSelectedBulkIds([]);
              }}
            >
              {bulkMode ? "Done Classifying" : "Bulk Classify"}
            </button>
          )}
          <button type="button" className="inline-primary" onClick={() => setShowAddCustomer((v) => !v)}>
            {showAddCustomer ? "Close Form" : "+ Add Customer"}
          </button>
        </div>
      </header>

      {errorMsg && <div className="team-error" role="alert"><span>{errorMsg}</span></div>}
      {statusMsg && <div className="team-success-note" role="status">{statusMsg}</div>}

      {showAddCustomer && (
        <form className="pipeline-form" onSubmit={handleCreateCustomer}>
          <div className="step-panel-heading"><span className="team-kicker">NEW CUSTOMER ACCOUNT</span></div>
          <div className="onboarding-grid">
            <label className="onboarding-field"><span>COMPANY / ACCOUNT NAME</span><input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. National Retail Group" required /></label>
            <label className="onboarding-field">
              <span>BUSINESS CLASSIFICATION</span>
              <select value={newClassification} onChange={(e) => setNewClassification(normalizeBusinessClassification(e.target.value))}>
                {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                  <option key={opt.code} value={opt.code}>{opt.singular}</option>
                ))}
              </select>
            </label>
            <label className="onboarding-field">
              <span>ACCOUNT STRUCTURE</span>
              <select value={newTier} onChange={(e) => setNewTier(e.target.value as typeof newTier)}>
                <option value="standard">Standard (Single Location)</option>
                <option value="regional">Regional Account</option>
                <option value="national">National Multi-Location Account</option>
              </select>
            </label>
            <label className="onboarding-field"><span>PRIMARY CONTACT *</span><input value={newContact} onChange={(e) => setNewContact(e.target.value)} placeholder="Jordan Hayes" required /></label>
            <label className="onboarding-field"><span>PHONE (PHONE OR EMAIL REQUIRED) *</span><input type="tel" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} placeholder="706-555-0142" /></label>
            <label className="onboarding-field"><span>EMAIL (PHONE OR EMAIL REQUIRED) *</span><input type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="ap@company.com" /></label>
            <label className="onboarding-field"><span>BILLING ADDRESS</span><input value={newAddress} onChange={(e) => setNewAddress(e.target.value)} placeholder="500 Peachtree St, Atlanta GA" /></label>
            <label className="onboarding-field"><span>PAYMENT TERMS</span><input value={newTerms} onChange={(e) => setNewTerms(e.target.value)} placeholder="Net 30" /></label>
          </div>
          <button type="submit" className="inline-primary" disabled={busy}>Save Customer Account</button>
        </form>
      )}

      {/* REQ-CL-11: Business Classification Filter Strip with Live Counts */}
      <div className="omega-subtabs" role="tablist" aria-label="Customer business classification filter" style={{ flexWrap: "wrap", gap: 6, margin: 0 }}>
        <button
          type="button"
          role="tab"
          aria-selected={classificationFilter === "all"}
          className={`hub-nav-btn${classificationFilter === "all" ? " is-active" : ""}`}
          onClick={() => setClassificationFilter("all")}
        >
          All Customers <em>{classificationCounts.all}</em>
        </button>
        {CUSTOMER_CLASSIFICATIONS.map((opt) => (
          <button
            key={opt.code}
            type="button"
            role="tab"
            aria-selected={classificationFilter === opt.code}
            className={`hub-nav-btn${classificationFilter === opt.code ? " is-active" : ""}`}
            onClick={() => setClassificationFilter(opt.code)}
          >
            {opt.label} <em>{classificationCounts[opt.code]}</em>
          </button>
        ))}
      </div>

      {bulkMode && canAdminLifecycle && (
        <div className="pipeline-subcard" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
          <div style={{ fontSize: 13 }}>
            <strong>{selectedBulkIds.length}</strong> customer account{selectedBulkIds.length === 1 ? "" : "s"} selected
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
            <select
              aria-label="Target business classification"
              value={bulkTargetClass}
              onChange={(e) => setBulkTargetClass(normalizeBusinessClassification(e.target.value))}
              style={{ minHeight: 36 }}
            >
              {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>{opt.label}</option>
              ))}
            </select>
            <button
              type="button"
              className="inline-primary"
              disabled={busy || selectedBulkIds.length === 0}
              onClick={handleBulkClassify}
              style={{ width: "auto" }}
            >
              {busy ? "Applying…" : "Apply Classification"}
            </button>
          </div>
        </div>
      )}

      <div className="sched-toolbar" style={{ gap: 10 }}>
        <div className="omega-subtabs" role="tablist" aria-label="Customer lifecycle filter" style={{ margin: 0 }}>
          <button type="button" role="tab" aria-selected={statusFilter === "active"} className={`hub-nav-btn${statusFilter === "active" ? " is-active" : ""}`} onClick={() => { setStatusFilter("active"); setSelectedBulkIds([]); }}>
            Active <em>{activeCount}</em>
          </button>
          <button type="button" role="tab" aria-selected={statusFilter === "archived"} className={`hub-nav-btn${statusFilter === "archived" ? " is-active" : ""}`} onClick={() => { setStatusFilter("archived"); setSelectedBulkIds([]); }}>
            Archived <em>{archivedCount}</em>
          </button>
          <button type="button" role="tab" aria-selected={statusFilter === "merged"} className={`hub-nav-btn${statusFilter === "merged" ? " is-active" : ""}`} onClick={() => { setStatusFilter("merged"); setBulkMode(false); setSelectedBulkIds([]); }}>
            Merged <em>{mergedCount}</em>
          </button>
        </div>
        <input
          type="search"
          className="sched-search-input"
          value={customerSearch}
          onChange={(e) => setCustomerSearch(e.target.value)}
          placeholder="Search customer name, classification, contact, or location code/city…"
          aria-label="Search customers and locations"
        />
      </div>

      <section className="pipeline-section">
        <div className="manager-order-list">
          {visibleCustomers.map((c) => {
            const locCount = locations.filter((l) => l.customer_id === c.id && l.active).length;
            const classLabel = getClassificationLabel(c.business_classification, true);
            const isChecked = selectedBulkIds.includes(c.id);
            return (
              <div key={c.id} style={{ display: "flex", alignItems: "stretch", gap: 8 }}>
                {bulkMode && canAdminLifecycle && (
                  <label style={{ display: "flex", alignItems: "center", padding: "0 4px", cursor: "pointer" }}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${c.name} for bulk classification`}
                      checked={isChecked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedBulkIds((prev) => [...prev, c.id]);
                        } else {
                          setSelectedBulkIds((prev) => prev.filter((id) => id !== c.id));
                        }
                      }}
                      style={{ width: 18, height: 18 }}
                    />
                  </label>
                )}
                <button
                  type="button"
                  className="hub-attention-row"
                  style={{ flex: 1 }}
                  onClick={() => {
                    setSelectedCustomerId(c.id);
                    setFilterLocationId("");
                    setProfileTab("overview");
                  }}
                >
                  <div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <strong>{c.name}</strong>
                      <span className="step-count">{classLabel.toUpperCase()}</span>
                    </div>
                    <small>
                      {c.contact_name} · {c.payment_terms}
                      {locCount > 0 ? ` · ${locCount} physical location${locCount === 1 ? "" : "s"}` : ""}
                      {c.account_tier && c.account_tier !== "standard" ? ` · ${c.account_tier.toUpperCase()}` : ""}
                    </small>
                  </div>
                  <span>Open Profile →</span>
                </button>
              </div>
            );
          })}
          {visibleCustomers.length === 0 && (
            <div className="team-empty"><strong>No matching customers found.</strong></div>
          )}
        </div>
      </section>
    </div>
  );
}
