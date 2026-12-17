"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { formatUsdCents as formatMoney } from "@/lib/format";
import { evaluateCustomerReadiness } from "@/lib/operational-readiness";
import AuthenticatedHeader from "@/components/chrome/AuthenticatedHeader";
import type { NavDestination } from "@/lib/navigation";
import ScheduleManpowerPanel, { type TimeEntrySummaryRow } from "@/components/omega/ScheduleManpowerPanel";
import CustomerProfilePanel, { type CustomerLocationRow } from "@/components/omega/CustomerProfilePanel";
import CustomerAuthDocsSection, { type CustomerAuthDocRow } from "@/components/omega/CustomerAuthDocsSection";
import ServiceCallsPanel, { type ServiceCallRow } from "@/components/omega/ServiceCallsPanel";
import SalesOpsPanel, {
  type ChangeOrderRow,
  type CommunicationRow,
  type MaterialRequestRow,
  type OpportunityRow,
  type ProjectMilestoneRow,
  type PurchaseOrderRow,
} from "@/components/omega/SalesOpsPanel";
import FinanceReportsPanel, {
  type ExpenseRow,
  type InventoryItemRow,
  type ServiceAgreementRow,
} from "@/components/omega/FinanceReportsPanel";
import type {
  AvailabilityBlockRecord,
  LeaveRequestRecord,
  ScheduleShiftRecord,
} from "@/lib/omega-scheduling";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  CUSTOMER_CLASSIFICATIONS,
  filterCustomerLocations,
  formatLocationAddress,
} from "@/lib/customer-classifications";
import {
  ACCEPTANCE_SOURCES,
  buildMilestonesFromPreset,
  mergeWorkflowRequirements,
  REVENUE_CLASSIFICATIONS,
  validateProposalPdfFile,
  type ContractualMilestone,
  type ProposalEntryMode,
  type ProposalPricingMode,
  type ProposalTaxTreatment,
  type ServiceTemplate,
} from "@/lib/proposals";

import type { ShiftTaskRow } from "@/lib/shift-tasks";

type CustomerRow = {
  id: string;
  name: string;
  contact_name: string;
  contact_phone?: string;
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

type ProposalRow = {
  id: string;
  customer_id: string;
  estimate_number: string;
  title: string;
  site_name: string;
  site_location: string;
  scope: string;
  site_plan_required: boolean;
  status: string;
  entry_mode: ProposalEntryMode;
  service_categories: string[];
  revenue_classification: string;
  pricing_mode: ProposalPricingMode;
  subtotal_cents: number;
  tax_rate_bps: number;
  tax_cents: number;
  total_cents: number;
  tax_treatment: ProposalTaxTreatment;
  billing_terms: string;
  milestones: ContractualMilestone[];
  revision_number: number;
  accepted_document_id: string | null;
  approved_by_customer: string | null;
  acceptance_source: string | null;
  primary_location_id?: string | null;
  location_ids?: string[];
  created_at: string;
};

type ProposalDocRow = {
  id: string;
  estimate_id: string;
  revision_number: number;
  file_name: string;
  byte_size: number;
  sha256_hex: string;
  object_path: string;
  scan_status: string;
  is_accepted_revision: boolean;
  created_at: string;
};

type ProjectRow = {
  id: string;
  customer_id: string;
  estimate_id: string | null;
  work_order_id: string | null;
  project_code: string;
  proposal_title: string;
  service_categories: string[];
  revenue_classification: string;
  workflow_snapshot: {
    requires_devices?: boolean;
    requires_coverage_photos?: boolean;
    requires_site_plan?: boolean;
  } | null;
  accepted_document_id: string | null;
  status: string;
  contract_base_cents: number;
  tax_rate_bps: number;
  tax_treatment: string;
  tax_cents: number;
  milestones: ContractualMilestone[];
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

type TeamMember = { user_id: string; employee_id?: string | null; role: string; display_name: string };
type HubSection = "home" | "schedule" | "proposals" | "jobs" | "ops" | "service" | "customers" | "billing" | "finance";

type LineItemDraft = {
  id: string;
  description: string;
  category: string;
  quantity: string;
  unitPriceDollars: string;
};

type CustomMilestoneDraft = {
  id: string;
  label: string;
  amountDollars: string;
  requiresOpsApproval: boolean;
};

function defaultDueDate(daysOut: number): string {
  return new Date(Date.now() + daysOut * 86_400_000).toISOString().slice(0, 10);
}

function friendlyProposalStatus(status: string): string {
  const map: Record<string, string> = {
    draft: "Draft",
    submitted: "Sent to Client",
    sent: "Sent to Client",
    accepted: "Approved by Client",
    approved: "Approved by Client",
    converted: "Active Job",
    declined: "Declined",
    withdrawn: "Withdrawn",
    superseded: "Replaced",
  };
  return map[status] ?? status;
}

function friendlyJobStatus(project: ProjectRow, linkedRecord?: FieldRecordSummary): string {
  if (linkedRecord?.phase === "closed") return "Completed";
  if (linkedRecord?.phase === "approved") return "Approved · Ready for Closeout";
  if (linkedRecord?.phase === "submitted") return "Waiting for Review";
  if (linkedRecord?.phase === "changes-requested") return "Needs Corrections";
  if (linkedRecord?.phase === "work") return "In Progress";
  if (project.status === "invoiced") return "Invoiced";
  return "Scheduled";
}

function generateProposalRef(): string {
  const year = new Date().getFullYear();
  const suffix = String(Math.floor(1000 + Math.random() * 9000));
  return `PROP-${year}-${suffix}`;
}

export default function SovereignPipeline({
  organizationId,
  email,
  displayName,
  role,
  initialSection = "home",
  canManageBilling,
  canManageProjects,
  serviceTemplates,
  initialCustomers,
  initialProposals,
  initialDocuments,
  initialProjects,
  initialInvoices,
  initialShifts = [],
  initialLeaveRequests = [],
  initialAvailability = [],
  initialServiceCalls = [],
  initialOpportunities = [],
  initialMilestones = [],
  initialPurchaseOrders = [],
  initialMaterialRequests = [],
  initialChangeOrders = [],
  initialCommunications = [],
  initialExpenses = [],
  initialAgreements = [],
  initialInventory = [],
  initialTimeEntries = [],
  initialLocations = [],
  initialShiftTasks = [],
  initialCustomerAuthDocs = [],
  fieldRecords,
  team,
}: {
  organizationId: string;
  email: string;
  displayName: string;
  role: string;
  initialSection?: HubSection;
  canManageBilling: boolean;
  canManageProjects: boolean;
  serviceTemplates: ServiceTemplate[];
  initialCustomers: CustomerRow[];
  initialProposals: ProposalRow[];
  initialDocuments: ProposalDocRow[];
  initialProjects: ProjectRow[];
  initialInvoices: InvoiceRow[];
  initialShifts?: ScheduleShiftRecord[];
  initialLeaveRequests?: LeaveRequestRecord[];
  initialAvailability?: AvailabilityBlockRecord[];
  initialServiceCalls?: ServiceCallRow[];
  initialOpportunities?: OpportunityRow[];
  initialMilestones?: ProjectMilestoneRow[];
  initialPurchaseOrders?: PurchaseOrderRow[];
  initialMaterialRequests?: MaterialRequestRow[];
  initialChangeOrders?: ChangeOrderRow[];
  initialCommunications?: CommunicationRow[];
  initialExpenses?: ExpenseRow[];
  initialAgreements?: ServiceAgreementRow[];
  initialInventory?: InventoryItemRow[];
  initialTimeEntries?: TimeEntrySummaryRow[];
  initialLocations?: CustomerLocationRow[];
  initialShiftTasks?: ShiftTaskRow[];
  initialCustomerAuthDocs?: CustomerAuthDocRow[];
  fieldRecords: FieldRecordSummary[];
  team: TeamMember[];
}) {
  const [section, setSection] = useState<HubSection>(() => {
    if ((initialSection === "proposals" || initialSection === "customers" || initialSection === "schedule" || initialSection === "service" || initialSection === "ops") && !canManageProjects) return "home";
    if ((initialSection === "billing" || initialSection === "finance") && !canManageBilling) return "home";
    return initialSection;
  });
  const [searchQuery, setSearchQuery] = useState("");
  const [signedOut, setSignedOut] = useState(false);
  const [customers, setCustomers] = useState(initialCustomers);
  const activeCustomers = useMemo(
    () => customers.filter((c) => (c.status ?? "active") === "active"),
    [customers],
  );
  const [locations, setLocations] = useState<CustomerLocationRow[]>(initialLocations);
  const [proposals, setProposals] = useState(initialProposals);
  const [documents, setDocuments] = useState(initialDocuments);
  const [customerAuthDocs, setCustomerAuthDocs] = useState<CustomerAuthDocRow[]>(initialCustomerAuthDocs);
  const [projects, setProjects] = useState(initialProjects);
  const [invoices, setInvoices] = useState(initialInvoices);

  // Proposal composer state (PDF-first default, progressive disclosure for advanced options)
  const [showProposalForm, setShowProposalForm] = useState(initialProposals.length === 0);
  const [entryMode, setEntryMode] = useState<ProposalEntryMode>("pdf_upload");
  const [showNewCustomerInline, setShowNewCustomerInline] = useState(initialCustomers.length === 0);
  const [selectedCustomerId, setSelectedCustomerId] = useState(initialCustomers[0]?.id ?? "");
  // REQ-CL-12: Customer site location selection state
  const [selectedPrimaryLocationId, setSelectedPrimaryLocationId] = useState<string>(() => {
    const firstId = initialCustomers[0]?.id ?? "";
    const matching = initialLocations.filter((l) => l.customer_id === firstId && l.active);
    return matching.length === 1 ? matching[0].id : "";
  });
  const [selectedExtraLocationIds, setSelectedExtraLocationIds] = useState<string[]>([]);
  const [locationPickerSearch, setLocationPickerSearch] = useState("");
  const [siteLocationInput, setSiteLocationInput] = useState<string>(() => {
    const firstId = initialCustomers[0]?.id ?? "";
    const matching = initialLocations.filter((l) => l.customer_id === firstId && l.active);
    return matching.length === 1 ? formatLocationAddress(matching[0]) : "";
  });
  const [showAddLocationInline, setShowAddLocationInline] = useState(false);
  const [inlineLocCode, setInlineLocCode] = useState("");
  const [inlineLocLabel, setInlineLocLabel] = useState("");
  const [inlineLocAddress, setInlineLocAddress] = useState("");
  const [inlineLocCity, setInlineLocCity] = useState("");
  const [inlineLocState, setInlineLocState] = useState("GA");
  const [inlineLocZip, setInlineLocZip] = useState("");
  const [inlineLocContact, setInlineLocContact] = useState("");
  const [savingInlineLoc, setSavingInlineLoc] = useState(false);
  const [selectedCategories, setSelectedCategories] = useState<string[]>(["general_service"]);
  const [revenueClassification, setRevenueClassification] = useState("services");
  const [pricingMode, setPricingMode] = useState<ProposalPricingMode>("lump_sum");
  const [subtotalDollarsInput, setSubtotalDollarsInput] = useState("");
  const [taxTreatment, setTaxTreatment] = useState<ProposalTaxTreatment>("taxable");
  const [taxRatePercent, setTaxRatePercent] = useState("0");
  const [customTaxDollars, setCustomTaxDollars] = useState("0");
  const [billingPreset, setBillingPreset] = useState<"single" | "deposit_50_50" | "progress_30_40_30" | "custom">("single");
  const [initialStatus, setInitialStatus] = useState<"draft" | "submitted">("draft");
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfValidationNote, setPdfValidationNote] = useState("");
  const [uploadProgress, setUploadProgress] = useState("");
  const [pendingUploadProposal, setPendingUploadProposal] = useState<{
    id: string;
    estimateNumber: string;
    title: string;
  } | null>(null);
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([
    { id: "line-1", description: "", category: "services", quantity: "1", unitPriceDollars: "" },
  ]);
  const [customMilestones, setCustomMilestones] = useState<CustomMilestoneDraft[]>([
    { id: "kickoff", label: "Kickoff Deposit", amountDollars: "", requiresOpsApproval: false },
    { id: "completion", label: "Final Delivery", amountDollars: "", requiresOpsApproval: true },
  ]);

  // Proposal acceptance & job start state
  const [acceptTargetId, setAcceptTargetId] = useState<string | null>(null);
  const [approverName, setApproverName] = useState("");
  const [acceptanceSource, setAcceptanceSource] = useState<string>("signed_pdf");
  const [acceptanceRef, setAcceptanceRef] = useState("");
  const [acceptancePoFile, setAcceptancePoFile] = useState<File | null>(null);
  const [termsConfirmed, setTermsConfirmed] = useState(false);
  const [assignTechByProposal, setAssignTechByProposal] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const navigateSection = useCallback(
    (next: HubSection) => {
      if ((next === "proposals" || next === "customers" || next === "schedule" || next === "service" || next === "ops") && !canManageProjects) return;
      if ((next === "billing" || next === "finance") && !canManageBilling) return;
      setSection(next);
      setErrorMessage("");
      if (typeof window !== "undefined") {
        const nextUrl = next === "home" ? "/workspace/pipeline" : `/workspace/pipeline?section=${next}`;
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.pushState({ section: next }, "", nextUrl);
        }
      }
    },
    [canManageBilling, canManageProjects],
  );

  useEffect(() => {
    const onPopState = () => {
      const param = new URLSearchParams(window.location.search).get("section");
      const valid: HubSection[] = ["home", "schedule", "proposals", "jobs", "ops", "service", "customers", "billing", "finance"];
      const candidate = (valid.includes(param as HubSection) ? param : "home") as HubSection;
      if ((candidate === "proposals" || candidate === "customers" || candidate === "schedule" || candidate === "service" || candidate === "ops") && !canManageProjects) {
        setSection("home");
      } else if ((candidate === "billing" || candidate === "finance") && !canManageBilling) {
        setSection("home");
      } else {
        setSection(candidate);
      }
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [canManageBilling, canManageProjects]);

  const router = useRouter();
  async function handleSignOut() {
    setSignedOut(true);
    const { error } = await createSupabaseBrowserClient().auth.signOut();
    if (!error) {
      router.push("/login");
    } else {
      setSignedOut(false);
      setErrorMessage("Sign out could not finish. Refresh and retry.");
    }
  }

  const technicians = team.filter((member) => member.role === "technician");
  const workflowPreview = mergeWorkflowRequirements(selectedCategories, serviceTemplates);

  // Live financial preview so tax ($0.00 or configured rate/amount) is always visible upfront
  const previewSubtotalCents =
    pricingMode === "itemized"
      ? lineItems.reduce(
          (sum, item) => sum + Math.round(Number(item.quantity || "0") * Math.round(Number(item.unitPriceDollars || "0") * 100)),
          0,
        )
      : Math.round(Number(subtotalDollarsInput || "0") * 100);
  const previewTaxCents =
    taxTreatment === "tax_exempt"
      ? 0
      : taxTreatment === "custom"
        ? Math.round(Number(customTaxDollars || "0") * 100)
        : Math.round((previewSubtotalCents * Math.round(Number(taxRatePercent || "0") * 100)) / 10000);
  const previewTotalCents = Math.max(0, previewSubtotalCents + previewTaxCents);

  // Action-first homepage attention counters (plain English; drafts separated from sent proposals!)
  const draftProposals = proposals.filter((p) => p.status === "draft");
  const proposalsAwaitingClient = proposals.filter((p) => p.status === "submitted" || p.status === "sent");
  const proposalsReadyToStart = proposals.filter((p) => p.status === "accepted" || p.status === "approved");
  const jobsAwaitingReview = fieldRecords.filter((r) => r.phase === "submitted");
  const projectsReadyToBill = projects.filter((proj) => {
    const linked = fieldRecords.find((r) => r.work_order_id === proj.work_order_id);
    const opsApproved = Boolean(proj.operational_approved_at || linked?.phase === "approved" || linked?.phase === "closed");
    const billedIds = new Set(invoices.filter((i) => i.project_id === proj.id && i.status !== "void").map((i) => i.milestone_id));
    return (Array.isArray(proj.milestones) ? proj.milestones : []).some((ms) => !billedIds.has(ms.id) && (!ms.requires_ops_approval || opsApproved));
  });

  const navItems: NavDestination[] = [
    { id: "home", label: "Home", priority: 1 },
    ...(canManageProjects ? [{ id: "schedule", label: "Schedule", priority: 2, count: initialLeaveRequests.filter((l) => l.status === "pending").length || undefined }] : []),
    ...(canManageProjects ? [{ id: "proposals", label: "Proposals", priority: 3, count: proposals.length }] : []),
    { id: "jobs", label: "Jobs", priority: 4, count: projects.length },
    ...(canManageProjects ? [{ id: "customers", label: "Customers", priority: 5, count: customers.length }] : []),
    ...(canManageProjects ? [{ id: "service", label: "Service", priority: 6, count: initialServiceCalls.filter((s) => s.status !== "billed_closed" && s.status !== "resolved").length || undefined }] : []),
    ...(canManageBilling ? [{ id: "billing", label: "Billing", priority: 7, count: projectsReadyToBill.length || undefined }] : []),
    ...(canManageProjects ? [{ id: "ops", label: "Sales & Ops", priority: 8, count: initialOpportunities.length || undefined }] : []),
    ...(canManageBilling ? [{ id: "finance", label: "Finance", priority: 9 }] : []),
  ];

  const cleanSearch = searchQuery.trim().toLowerCase();
  const searchMatches = cleanSearch.length >= 2
    ? [
        ...customers
          .filter((c) => c.name.toLowerCase().includes(cleanSearch) || c.contact_name.toLowerCase().includes(cleanSearch))
          .map((c) => ({ key: `c-${c.id}`, label: c.name, meta: `Customer · ${c.contact_name}`, section: "customers" as HubSection })),
        ...proposals
          .filter((p) => (p.title || "").toLowerCase().includes(cleanSearch) || p.estimate_number.toLowerCase().includes(cleanSearch))
          .map((p) => ({ key: `p-${p.id}`, label: `${p.estimate_number} · ${p.title || p.site_name}`, meta: `Proposal · ${friendlyProposalStatus(p.status)}`, section: "proposals" as HubSection })),
        ...projects
          .filter((p) => p.project_code.toLowerCase().includes(cleanSearch) || (p.proposal_title || "").toLowerCase().includes(cleanSearch))
          .map((p) => ({ key: `pr-${p.id}`, label: `${p.project_code} · ${p.proposal_title || p.project_code}`, meta: "Project / Job", section: "jobs" as HubSection })),
        ...initialServiceCalls
          .filter((s) => s.ticket_number.toLowerCase().includes(cleanSearch) || (s.title || "").toLowerCase().includes(cleanSearch))
          .map((s) => ({ key: `sv-${s.id}`, label: `${s.ticket_number} · ${s.title}`, meta: `Service Call · ${s.status}`, section: "service" as HubSection })),
      ].slice(0, 8)
    : [];

  function toggleCategory(code: string) {
    setSelectedCategories((prev) => {
      const next = prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code];
      const safe = next.length > 0 ? next : ["general_service"];
      const req = mergeWorkflowRequirements(safe, serviceTemplates);
      setRevenueClassification(req.defaultRevenue);
      return safe;
    });
  }

  async function refreshCommercialData() {
    const supabase = createSupabaseBrowserClient();
    const [cQ, locQ, pQ, dQ, prQ, invQ] = await Promise.all([
      supabase.from("gts_os_customers").select("id,name,contact_name,contact_email,billing_address,payment_terms,tax_exempt,account_tier,business_classification,master_agreement_ref,status,archived_at,archive_reason,merged_into_customer_id,version").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("gts_os_customer_locations").select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active").eq("organization_id", organizationId).order("location_code", { ascending: true }),
      supabase.from("gts_os_estimates").select("id,customer_id,estimate_number,title,site_name,site_location,scope,site_plan_required,status,entry_mode,service_categories,revenue_classification,pricing_mode,subtotal_cents,tax_rate_bps,tax_cents,total_cents,tax_treatment,billing_terms,milestones,revision_number,accepted_document_id,approved_by_customer,acceptance_source,primary_location_id,location_ids,created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("gts_os_proposal_documents").select("id,estimate_id,revision_number,file_name,byte_size,sha256_hex,object_path,scan_status,is_accepted_revision,created_at").eq("organization_id", organizationId).order("revision_number", { ascending: false }),
      supabase.from("gts_os_projects").select("id,customer_id,estimate_id,work_order_id,project_code,proposal_title,service_categories,revenue_classification,workflow_snapshot,accepted_document_id,status,contract_base_cents,tax_rate_bps,tax_treatment,tax_cents,milestones,operational_approved_at,billing_reviewed_at,primary_location_id,location_ids,created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("gts_os_invoices").select("id,project_id,customer_id,invoice_number,milestone_id,status,subtotal_cents,tax_cents,total_cents,paid_cents,balance_cents,due_on,issued_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
    ]);
    if (cQ.data) setCustomers(cQ.data as CustomerRow[]);
    if (locQ.data) setLocations(locQ.data as CustomerLocationRow[]);
    if (pQ.data) setProposals(pQ.data as ProposalRow[]);
    if (dQ.data) setDocuments(dQ.data as ProposalDocRow[]);
    if (prQ.data) setProjects(prQ.data as ProjectRow[]);
    if (invQ.data) setInvoices(invQ.data as InvoiceRow[]);
  }

  async function handleCreateCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const nameVal = String(form.get("name") || "").trim();
    const contactNameVal = String(form.get("contact_name") || "").trim();
    const contactPhoneVal = String(form.get("contact_phone") || "").trim();
    const contactEmailVal = String(form.get("contact_email") || "").trim();
    const check = evaluateCustomerReadiness({
      name: nameVal,
      contactName: contactNameVal,
      contactPhone: contactPhoneVal,
      contactEmail: contactEmailVal,
    });
    if (!check.ready) {
      setErrorMessage(`Complete required customer details: ${check.missing.join(", ")}.`);
      return;
    }
    setBusy(true);
    try {
      const supabase = createSupabaseBrowserClient();
      const payload = {
        organization_id: organizationId,
        name: nameVal,
        business_classification: String(form.get("business_classification") || "uncategorized"),
        contact_name: contactNameVal,
        contact_phone: contactPhoneVal,
        contact_email: contactEmailVal,
        billing_address: String(form.get("billing_address") || "").trim(),
        payment_terms: String(form.get("payment_terms") || "Net 30"),
        tax_exempt: form.get("tax_exempt") === "on",
      };
      const { data, error } = await supabase.from("gts_os_customers").insert(payload).select("*").single();
      if (error || !data) throw error ?? new Error("Customer could not be saved.");
      const created = data as CustomerRow;
      setCustomers((current) => [created, ...current]);
      handleCustomerSelectionChange(created.id);
      if (created.tax_exempt) setTaxTreatment("tax_exempt");
      setShowNewCustomerInline(false);
      setStatusMessage(`Customer "${created.name}" saved.`);
      formElement.reset();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save customer.");
    } finally {
      setBusy(false);
    }
  }

  const activeLocationsForSelectedCustomer = useMemo(
    () => locations.filter((l) => l.customer_id === selectedCustomerId && l.active),
    [locations, selectedCustomerId],
  );

  const filteredLocationsForSelectedCustomer = useMemo(
    () => filterCustomerLocations(locations, selectedCustomerId, locationPickerSearch),
    [locations, selectedCustomerId, locationPickerSearch],
  );

  const selectedPrimaryLocation = useMemo(
    () => activeLocationsForSelectedCustomer.find((l) => l.id === selectedPrimaryLocationId) ?? null,
    [activeLocationsForSelectedCustomer, selectedPrimaryLocationId],
  );

  function handleCustomerSelectionChange(nextCustomerId: string) {
    setSelectedCustomerId(nextCustomerId);
    setLocationPickerSearch("");
    setSelectedExtraLocationIds([]);
    setShowAddLocationInline(false);
    const found = customers.find((c) => c.id === nextCustomerId);
    if (found?.tax_exempt) setTaxTreatment("tax_exempt");
    const custLocs = locations.filter((l) => l.customer_id === nextCustomerId && l.active);
    if (custLocs.length === 1) {
      setSelectedPrimaryLocationId(custLocs[0].id);
      setSiteLocationInput(formatLocationAddress(custLocs[0]));
    } else {
      setSelectedPrimaryLocationId("");
      setSiteLocationInput("");
    }
  }

  function handlePrimaryLocationSelect(nextLocId: string) {
    setSelectedPrimaryLocationId(nextLocId);
    setSelectedExtraLocationIds((prev) => prev.filter((id) => id !== nextLocId));
    const loc = activeLocationsForSelectedCustomer.find((l) => l.id === nextLocId);
    if (loc) {
      setSiteLocationInput(formatLocationAddress(loc));
    }
  }

  async function handleCreateInlineLocation() {
    if (!selectedCustomerId || inlineLocLabel.trim().length < 2 || inlineLocAddress.trim().length < 3) {
      setErrorMessage("Enter a site name and physical street address to add a site location.");
      return;
    }
    setSavingInlineLoc(true);
    setErrorMessage("");
    try {
      const { data, error } = await createSupabaseBrowserClient()
        .from("gts_os_customer_locations")
        .insert({
          organization_id: organizationId,
          customer_id: selectedCustomerId,
          location_code: inlineLocCode.trim(),
          label: inlineLocLabel.trim(),
          address: inlineLocAddress.trim(),
          city: inlineLocCity.trim(),
          state: inlineLocState.trim(),
          postal_code: inlineLocZip.trim(),
          site_contact_name: inlineLocContact.trim(),
        })
        .select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not add site location.");
      const created = data as CustomerLocationRow;
      setLocations((prev) => [created, ...prev]);
      setSelectedPrimaryLocationId(created.id);
      setSiteLocationInput(formatLocationAddress(created));
      setInlineLocCode("");
      setInlineLocLabel("");
      setInlineLocAddress("");
      setInlineLocCity("");
      setInlineLocZip("");
      setInlineLocContact("");
      setShowAddLocationInline(false);
      setStatusMessage(`Site location "${created.label}" added and selected for this proposal.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not add site location.");
    } finally {
      setSavingInlineLoc(false);
    }
  }

  async function handlePdfSelection(file: File | null) {
    setPdfFile(null);
    setPdfValidationNote("");
    if (!file) return;
    const check = await validateProposalPdfFile(file);
    if (!check.ok) {
      setErrorMessage(check.error);
      return;
    }
    setErrorMessage("");
    setPdfFile(file);
    setPdfValidationNote(`PDF verified · ${check.safeName} (${(file.size / 1024).toFixed(0)} KB)`);
  }

  async function uploadProposalPdfForEstimate(estimateId: string, file: File): Promise<void> {
    const validated = await validateProposalPdfFile(file);
    if (!validated.ok) throw new Error(validated.error);

    const supabase = createSupabaseBrowserClient();
    const objectPath = `${organizationId}/${estimateId}/${crypto.randomUUID()}-${validated.safeName}`;
    setUploadProgress("Uploading proposal PDF…");
    const { error: uploadError } = await supabase.storage
      .from("gts-proposals")
      .upload(objectPath, file, { contentType: "application/pdf", cacheControl: "3600", upsert: false });
    if (uploadError) throw new Error(`PDF upload failed: ${uploadError.message}`);

    setUploadProgress("Saving proposal document…");
    const { error: regError } = await supabase.rpc("gts_os_register_proposal_document", {
      target_organization_id: organizationId,
      target_estimate_id: estimateId,
      target_file_name: validated.safeName,
      target_byte_size: file.size,
      target_sha256_hex: validated.sha256Hex,
      target_object_path: objectPath,
    });
    if (regError) {
      await supabase.storage.from("gts-proposals").remove([objectPath]);
      throw new Error(`Could not save proposal document: ${regError.message}`);
    }
  }

  async function handleRegisterProposal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    setUploadProgress("");
    const formElement = event.currentTarget;
    const form = new FormData(formElement);

    try {
      if (!selectedCustomerId) throw new Error("Choose or add a customer first.");
      if (entryMode === "pdf_upload" && !pdfFile) {
        throw new Error("Attach a PDF proposal, or switch to Create Manually.");
      }

      const rawNum = String(form.get("estimate_number") || "").trim().toUpperCase();
      const estimateNumber = rawNum || generateProposalRef();
      const title = String(form.get("title") || "").trim();
      const siteLocation = String(form.get("site_location") || "").trim();
      const scope = String(form.get("scope") || "").trim();
      const internalNotes = String(form.get("internal_notes") || "").trim();
      const sitePlanRequired = form.get("site_plan_required") === "on";

      let subtotalCents = 0;
      const normalizedLines: Array<{
        description: string;
        category: string;
        quantity: number;
        unit_price_cents: number;
        taxable: boolean;
      }> = [];

      if (pricingMode === "itemized") {
        for (const line of lineItems) {
          const qty = Number(line.quantity);
          const unitCents = Math.round(Number(line.unitPriceDollars) * 100);
          if (!line.description.trim() || qty <= 0 || unitCents < 0) {
            throw new Error("Fill out each line item's description, quantity, and price.");
          }
          subtotalCents += Math.round(qty * unitCents);
          normalizedLines.push({
            description: line.description.trim(),
            category: line.category || revenueClassification,
            quantity: qty,
            unit_price_cents: unitCents,
            taxable: taxTreatment !== "tax_exempt",
          });
        }
      } else {
        subtotalCents = Math.round(Number(form.get("subtotal_dollars") || "0") * 100);
      }

      if (subtotalCents <= 0) throw new Error("Enter the proposal amount (greater than $0).");

      const taxRateBps = taxTreatment === "taxable" ? Math.round(Number(taxRatePercent || "0") * 100) : 0;
      const customTaxCents = taxTreatment === "custom" ? Math.round(Number(customTaxDollars || "0") * 100) : 0;

      let milestones: ContractualMilestone[] = [];
      let billingTermsLabel = "Single payment upon completion";
      if (billingPreset === "custom") {
        milestones = customMilestones.map((m) => ({
          id: m.id.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "-") || "milestone",
          label: m.label.trim(),
          amount_cents: Math.round(Number(m.amountDollars || "0") * 100),
          requires_ops_approval: m.requiresOpsApproval,
        }));
        if (milestones.some((m) => !m.label || m.amount_cents <= 0)) {
          throw new Error("Each payment milestone needs a name and amount.");
        }
        billingTermsLabel = `Custom schedule (${milestones.length} payments)`;
      } else {
        milestones = buildMilestonesFromPreset(billingPreset, subtotalCents);
        billingTermsLabel =
          billingPreset === "single"
            ? "Single payment upon completion"
            : billingPreset === "deposit_50_50"
              ? "50% Deposit / 50% Final Completion"
              : "30% Deposit / 40% Progress / 30% Final";
      }

      // If a previous attempt saved the proposal but the PDF upload was interrupted, resume attaching to that exact proposal (ZERO duplicates!)
      if (pendingUploadProposal) {
        if (!pdfFile) throw new Error("Choose a verified PDF file to finish attaching it to the saved proposal.");
        await uploadProposalPdfForEstimate(pendingUploadProposal.id, pdfFile);
        await refreshCommercialData();
        const finished = pendingUploadProposal;
        setPendingUploadProposal(null);
        setPdfFile(null);
        setPdfValidationNote("");
        setUploadProgress("");
        setSubtotalDollarsInput("");
        setShowProposalForm(false);
        setStatusMessage(`PDF attached to "${finished.title}" (${finished.estimateNumber}).`);
        formElement.reset();
        return;
      }

      const effectiveLocationIds = Array.from(
        new Set(
          [selectedPrimaryLocationId, ...selectedExtraLocationIds].filter(
            (id) => Boolean(id) && activeLocationsForSelectedCustomer.some((l) => l.id === id),
          ),
        ),
      );
      const effectivePrimaryLocationId =
        selectedPrimaryLocationId && activeLocationsForSelectedCustomer.some((l) => l.id === selectedPrimaryLocationId)
          ? selectedPrimaryLocationId
          : null;

      const supabase = createSupabaseBrowserClient();
      const { data: created, error: createErr } = await supabase.rpc("gts_os_create_proposal", {
        target_organization_id: organizationId,
        target_customer_id: selectedCustomerId,
        target_estimate_number: estimateNumber,
        target_title: title,
        target_site_name: selectedPrimaryLocation?.label || title,
        target_site_location: siteLocationInput.trim() || siteLocation,
        target_scope: scope,
        target_entry_mode: entryMode,
        target_service_categories: selectedCategories,
        target_revenue_classification: revenueClassification,
        target_pricing_mode: pricingMode,
        target_subtotal_cents: subtotalCents,
        target_tax_treatment: taxTreatment,
        target_tax_rate_bps: taxRateBps,
        target_tax_cents: customTaxCents,
        target_billing_terms: billingTermsLabel,
        target_milestones: milestones,
        target_line_items: normalizedLines,
        target_site_plan_required: sitePlanRequired,
        target_internal_notes: internalNotes,
        target_initial_status: initialStatus,
        target_primary_location_id: effectivePrimaryLocationId,
        target_location_ids: effectiveLocationIds,
      });
      if (createErr || !created) throw createErr ?? new Error("Proposal could not be saved.");

      const estId = (created as { estimate_id: string }).estimate_id;
      if (pdfFile) {
        try {
          await uploadProposalPdfForEstimate(estId, pdfFile);
        } catch (uploadErr) {
          await refreshCommercialData();
          setPendingUploadProposal({ id: estId, estimateNumber, title });
          setUploadProgress("");
          setErrorMessage(
            `Proposal "${title}" (${estimateNumber}) was saved, but uploading the PDF was interrupted (${uploadErr instanceof Error ? uploadErr.message : "network error"}). Click "Retry PDF Upload" below to finish attaching it — no duplicate proposal will be created.`,
          );
          return;
        }
      }

      await refreshCommercialData();
      setPendingUploadProposal(null);
      setPdfFile(null);
      setPdfValidationNote("");
      setUploadProgress("");
      setSubtotalDollarsInput("");
      setShowProposalForm(false);
      setStatusMessage(
        `Proposal "${title}" (${estimateNumber}) saved as ${friendlyProposalStatus(initialStatus)} (${formatMoney((created as { total_cents: number }).total_cents)}).`,
      );
      formElement.reset();
    } catch (err) {
      setUploadProgress("");
      setErrorMessage(err instanceof Error ? err.message : "Could not save proposal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadRevision(proposalId: string, file: File | null) {
    if (!file) return;
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      await uploadProposalPdfForEstimate(proposalId, file);
      await refreshCommercialData();
      setUploadProgress("");
      setStatusMessage("New PDF revision saved. Any previously approved version stays locked for your records.");
    } catch (err) {
      setUploadProgress("");
      setErrorMessage(err instanceof Error ? err.message : "Could not upload new PDF.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewDocument(doc: ProposalDocRow) {
    setErrorMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.storage.from("gts-proposals").createSignedUrl(doc.object_path, 300);
      if (error || !data?.signedUrl) throw error ?? new Error("Could not open PDF right now.");
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not open PDF.");
    }
  }

  async function handleRecordAcceptance(proposalId: string) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      // Upload and validate optional Client PO / Contract PDF BEFORE recording acceptance
      // so a failed upload never leaves an accepted proposal without its attachment.
      let uploadedPoPath: string | null = null;
      if (acceptancePoFile) {
        if (acceptancePoFile.size > 15 * 1024 * 1024) {
          throw new Error("Attached PO/Contract file exceeds the 15 MB limit.");
        }
        const safeName = acceptancePoFile.name.replace(/[^a-zA-Z0-9._-]/g, "_");
        uploadedPoPath = `${organizationId}/${proposalId}/${Date.now()}-${safeName}`;
        const { error: upErr } = await supabase.storage
          .from("gts-customer-auth-docs")
          .upload(uploadedPoPath, acceptancePoFile, { contentType: acceptancePoFile.type || "application/pdf", upsert: false });
        if (upErr) throw upErr;
      }

      const { error } = await supabase.rpc("gts_os_record_proposal_acceptance", {
        target_organization_id: organizationId,
        target_estimate_id: proposalId,
        target_accepted_by_customer: approverName,
        target_acceptance_source: acceptanceSource,
        target_acceptance_reference: acceptanceRef,
      });
      if (error) throw error;

      if (acceptancePoFile && uploadedPoPath) {
        const { error: docErr } = await supabase.from("gts_os_customer_auth_docs").insert({
          organization_id: organizationId,
          estimate_id: proposalId,
          doc_type: acceptanceSource === "purchase_order" ? "customer_po" : "signed_contract",
          po_number: acceptanceRef.trim(),
          object_path: uploadedPoPath,
          file_name: acceptancePoFile.name,
          byte_size: acceptancePoFile.size,
          is_accepted_record: true,
        });
        if (docErr) throw docErr;
      }
      await refreshCommercialData();
      setAcceptTargetId(null);
      setApproverName("");
      setAcceptanceRef("");
      setAcceptancePoFile(null);
      setTermsConfirmed(false);
      setStatusMessage(
        acceptancePoFile
          ? "Client approval and attached PO/Contract PDF saved securely. You can now start the project."
          : "Client approval saved and approved PDF locked. You can now start the project.",
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not save client approval.");
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusTransition(proposalId: string, nextStatus: "submitted" | "declined" | "withdrawn") {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_update_proposal_status", {
        target_organization_id: organizationId,
        target_estimate_id: proposalId,
        target_status: nextStatus,
      });
      if (error) throw error;
      await refreshCommercialData();
      setStatusMessage(`Proposal updated to ${friendlyProposalStatus(nextStatus)}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not update proposal.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertProposal(proposal: ProposalRow) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const workOrderCode = proposal.estimate_number.replace(/^(?:EST|PROP)-?/i, "WO-");
      const assignedTo = assignTechByProposal[proposal.id] || null;
      const { data, error } = await supabase.rpc("gts_os_convert_estimate_to_project", {
        target_organization_id: organizationId,
        target_estimate_id: proposal.id,
        work_order_code: workOrderCode,
        assigned_to: assignedTo,
        scheduled_for: null,
      });
      if (error) throw error;
      await refreshCommercialData();
      const result = data as { project_code?: string; idempotent_replay?: boolean };
      setStatusMessage(
        result?.idempotent_replay
          ? `Project ${result.project_code} is already active.`
          : `Project ${result?.project_code ?? workOrderCode} started and sent to Jobs.`,
      );
      navigateSection("jobs");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not start project.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseMilestone(project: ProjectRow, milestone: ContractualMilestone) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const cleanSuffix = milestone.id.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8) || "MS";
      const invoiceNumber = `INV-${project.project_code}-${cleanSuffix}`;
      const idempotencyKey = `${project.id}:${milestone.id}`;
      const { data, error } = await supabase.rpc("gts_os_release_milestone_invoice", {
        target_organization_id: organizationId,
        target_project_id: project.id,
        target_milestone_id: milestone.id,
        target_invoice_number: invoiceNumber,
        target_idempotency_key: idempotencyKey,
        target_subtotal_cents: milestone.amount_cents,
        target_due_on: defaultDueDate(milestone.requires_ops_approval ? 30 : 15),
      });
      if (error) throw error;
      await refreshCommercialData();
      const result = data as { invoice_number?: string; total_cents?: number; idempotent_replay?: boolean };
      setStatusMessage(
        result?.idempotent_replay
          ? `Invoice ${result.invoice_number} was already prepared.`
          : `Invoice ${result?.invoice_number} prepared for ${formatMoney(result?.total_cents ?? milestone.amount_cents)}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not prepare invoice yet.");
    } finally {
      setBusy(false);
    }
  }

  function openQuickUploadProposal() {
    setEntryMode("pdf_upload");
    setShowProposalForm(true);
    navigateSection("proposals");
  }

  if (signedOut) {
    return <main className="team-shell"><p className="team-loading">Closing your secure session…</p></main>;
  }

  return (
    <main className="team-shell">
      <AuthenticatedHeader
        brandHref="/workspace/pipeline"
        brandLabel="GTS"
        onBrandClick={() => navigateSection("home")}
        destinations={navItems}
        activeId={section}
        onSelectDestination={(id) => navigateSection(id as HubSection)}
        workspaceSwitch={{ label: "Field Jobs", href: "/workspace" }}
        displayName={displayName}
        email={email}
        role={role}
        onSignOut={handleSignOut}
      />

      <section
        id="gts-main-content"
        className={
          section === "schedule"
            ? "hub-shell hub-shell--wide-calendar"
            : section === "finance" || section === "billing"
              ? "hub-shell hub-shell--ledger"
              : "hub-shell hub-shell--standard"
        }
      >
        {errorMessage && <div className="team-error" role="alert"><span>{errorMessage}</span></div>}
        {statusMessage && <div className="team-success-note" role="status">{statusMessage}</div>}
        {uploadProgress && <div className="team-conflict-backup" role="status"><span>{uploadProgress}</span></div>}

        {/* === HOME: CALM ACTION-FIRST OVERVIEW === */}
        {section === "home" && (
          <div className="hub-stack">
            <header className="hub-hero">
              <div>
                <span className="team-kicker">GTS BUSINESS HUB</span>
                <h1>Welcome back, {displayName.split(" ")[0]}.</h1>
                <p>Pick an action below or handle the items waiting for your attention today.</p>
              </div>
              <label className="onboarding-field" style={{ minWidth: 260 }}>
                <span>QUICK SEARCH</span>
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Customer, proposal #, job # or ticket…"
                />
              </label>
            </header>

            {searchMatches.length > 0 && (
              <div className="hub-attention-list" role="region" aria-label="Search results">
                {searchMatches.map((m) => (
                  <button
                    key={m.key}
                    type="button"
                    className="hub-attention-row"
                    onClick={() => {
                      setSearchQuery("");
                      navigateSection(m.section);
                    }}
                  >
                    <div>
                      <strong>{m.label}</strong>
                      <small>{m.meta}</small>
                    </div>
                    <span>Open →</span>
                  </button>
                ))}
              </div>
            )}

            <div className="cmd-action-bar" role="region" aria-label="Operational actions">
              {canManageProjects && (
                <button type="button" className="inline-primary" onClick={openQuickUploadProposal}>
                  + Upload Proposal PDF
                </button>
              )}
              {canManageProjects && (
                <button type="button" className="secondary-inline-btn" onClick={() => navigateSection("schedule")}>
                  Master Schedule
                </button>
              )}
              {canManageProjects && (
                <button type="button" className="secondary-inline-btn" onClick={() => navigateSection("service")}>
                  Service Calls
                </button>
              )}
              {canManageProjects && (
                <button type="button" className="secondary-inline-btn" onClick={() => navigateSection("customers")}>
                  + Add Customer
                </button>
              )}
              <a className="secondary-inline-btn" href="/workspace">
                Field Jobs ↗
              </a>
              {canManageBilling && (
                <button type="button" className="secondary-inline-btn" onClick={() => navigateSection("billing")}>
                  Billing &amp; Invoices
                </button>
              )}
            </div>

            <div className="cmd-pulse-strip" role="region" aria-label="Live operational pulse">
              <div className="cmd-pulse-cell">
                <span>ACTIVE PROJECTS</span>
                <strong>{projects.length}</strong>
                <small>{jobsAwaitingReview.length} awaiting review</small>
              </div>
              <div className="cmd-pulse-cell">
                <span>APPROVED PROPOSALS</span>
                <strong>{proposalsReadyToStart.length}</strong>
                <small>{formatMoney(proposalsReadyToStart.reduce((sum, p) => sum + (p.total_cents || p.subtotal_cents || 0), 0))} ready to convert</small>
              </div>
              <div className="cmd-pulse-cell">
                <span>OPEN PIPELINE</span>
                <strong>{proposalsAwaitingClient.length + draftProposals.length}</strong>
                <small>{proposalsAwaitingClient.length} sent · {draftProposals.length} draft</small>
              </div>
              <div className="cmd-pulse-cell">
                <span>BILLING READY</span>
                <strong>{projectsReadyToBill.length}</strong>
                <small>{customers.length} customer account{customers.length === 1 ? "" : "s"}</small>
              </div>
            </div>

            <div className="cmd-grid">
              <section className="cmd-section">
                <div className="cmd-section-head">
                  <span className="team-kicker">REQUIRES ACTION TODAY</span>
                  <span className="step-count">LIVE QUEUE</span>
                </div>
                <div>
                  {jobsAwaitingReview.length > 0 && (
                    <a className="cmd-ledger-row" href="/workspace">
                      <div>
                        <strong>{jobsAwaitingReview.length} completed job{jobsAwaitingReview.length === 1 ? "" : "s"} waiting for review</strong>
                        <small>Inspect checklists, photos, and notes before approving.</small>
                      </div>
                      <span className="cmd-ledger-cta">Review →</span>
                    </a>
                  )}
                  {proposalsReadyToStart.length > 0 && canManageProjects && (
                    <button type="button" className="cmd-ledger-row" onClick={() => navigateSection("proposals")}>
                      <div>
                        <strong>{proposalsReadyToStart.length} approved proposal{proposalsReadyToStart.length === 1 ? "" : "s"} ready to start</strong>
                        <small>Assign a technician and convert into an active project.</small>
                      </div>
                      <span className="cmd-ledger-cta">Convert →</span>
                    </button>
                  )}
                  {projectsReadyToBill.length > 0 && canManageBilling && (
                    <button type="button" className="cmd-ledger-row" onClick={() => navigateSection("billing")}>
                      <div>
                        <strong>{projectsReadyToBill.length} project{projectsReadyToBill.length === 1 ? "" : "s"} ready to bill</strong>
                        <small>Prepare deposit or final completion invoices.</small>
                      </div>
                      <span className="cmd-ledger-cta">Billing →</span>
                    </button>
                  )}
                  {proposalsAwaitingClient.length > 0 && canManageProjects && (
                    <button type="button" className="cmd-ledger-row" onClick={() => navigateSection("proposals")}>
                      <div>
                        <strong>{proposalsAwaitingClient.length} sent proposal{proposalsAwaitingClient.length === 1 ? "" : "s"} awaiting client sign-off</strong>
                        <small>Record approval as soon as the client responds.</small>
                      </div>
                      <span className="cmd-ledger-cta">Open →</span>
                    </button>
                  )}
                  {draftProposals.length > 0 && canManageProjects && (
                    <button type="button" className="cmd-ledger-row" onClick={() => navigateSection("proposals")}>
                      <div>
                        <strong>{draftProposals.length} unfinished draft proposal{draftProposals.length === 1 ? "" : "s"}</strong>
                        <small>Confirm totals and mark as sent when ready.</small>
                      </div>
                      <span className="cmd-ledger-cta">Drafts →</span>
                    </button>
                  )}
                  {jobsAwaitingReview.length === 0 &&
                    proposalsReadyToStart.length === 0 &&
                    projectsReadyToBill.length === 0 &&
                    proposalsAwaitingClient.length === 0 &&
                    draftProposals.length === 0 && (
                      <div className="team-empty">
                        <strong>Queue clear.</strong>
                        <p>No pending approvals or exceptions require attention right now.</p>
                      </div>
                    )}
                </div>
              </section>

              <section className="cmd-section">
                <div className="cmd-section-head">
                  <span className="team-kicker">RECENT PROPOSALS &amp; PROJECTS</span>
                  <span className="step-count">{proposals.length} TOTAL</span>
                </div>
                <div>
                  {proposals.slice(0, 6).map((prop) => {
                    const cust = customers.find((c) => c.id === prop.customer_id);
                    return (
                      <button
                        key={prop.id}
                        type="button"
                        className="cmd-ledger-row"
                        onClick={() => navigateSection("proposals")}
                      >
                        <div>
                          <strong>{prop.title || prop.site_name}</strong>
                          <small>
                            {cust?.name ?? "Customer"} · {prop.estimate_number} · {friendlyProposalStatus(prop.status)}
                          </small>
                        </div>
                        <span className="cmd-ledger-amount">
                          {formatMoney(prop.total_cents || prop.subtotal_cents)}
                        </span>
                      </button>
                    );
                  })}
                  {proposals.length === 0 && (
                    <div className="team-empty">
                      <strong>No commercial records yet.</strong>
                      <p>Upload a proposal PDF above to initialize your pipeline.</p>
                    </div>
                  )}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* === SCHEDULE & MANPOWER FORECAST === */}
        {section === "schedule" && canManageProjects && (
          <ScheduleManpowerPanel
            organizationId={organizationId}
            employees={team}
            projects={projects.map((p) => ({ id: p.id, project_code: p.project_code, proposal_title: p.proposal_title }))}
            serviceCalls={initialServiceCalls.map((s) => ({ id: s.id, ticket_number: s.ticket_number, title: s.title }))}
            locations={locations}
            initialShifts={initialShifts}
            initialShiftTasks={initialShiftTasks}
            initialLeaveRequests={initialLeaveRequests}
            initialAvailability={initialAvailability}
            initialTimeEntries={initialTimeEntries}
          />
        )}

        {/* === INDEPENDENT SERVICE CALLS === */}
        {section === "service" && canManageProjects && (
          <ServiceCallsPanel
            organizationId={organizationId}
            customers={activeCustomers.map((c) => ({
              id: c.id,
              name: c.name,
              billing_address: c.billing_address,
              contact_name: c.contact_name,
              contact_phone: c.contact_phone,
              contact_email: c.contact_email,
            }))}
            locations={locations}
            technicians={technicians}
            initialCalls={initialServiceCalls}
          />
        )}

        {/* === PROPOSALS: PDF-FIRST WITH PROGRESSIVE DISCLOSURE === */}
        {section === "proposals" && canManageProjects && (
          <div className="hub-stack">
            <header className="hub-hero">
              <div>
                <span className="team-kicker">PROPOSALS</span>
                <h1>Client Proposals</h1>
                <p>Upload your existing proposal PDF or enter one manually. Only add extra options if the job needs them.</p>
              </div>
              <button
                type="button"
                className="inline-primary"
                onClick={() => {
                  setEntryMode("pdf_upload");
                  setShowProposalForm((v) => !v);
                }}
              >
                {showProposalForm ? "Close Form" : "+ Upload Proposal PDF"}
              </button>
            </header>

            {showProposalForm && (
              <section className="pipeline-card">
                <div className="step-panel-heading">
                  <span className="team-kicker">NEW PROPOSAL</span>
                  <div className="proposal-mode-tabs" role="tablist" aria-label="Proposal entry method">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={entryMode === "pdf_upload"}
                      className={entryMode === "pdf_upload" ? "is-active" : ""}
                      onClick={() => setEntryMode("pdf_upload")}
                    >
                      Upload Existing Proposal (PDF)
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
                </div>

                <div className="pipeline-customer-bar">
                  <label className="onboarding-field">
                    <span>1. CUSTOMER ACCOUNT</span>
                    <select
                      name="selected_customer"
                      value={selectedCustomerId}
                      onChange={(e) => handleCustomerSelectionChange(e.target.value)}
                    >
                      <option value="">Choose a customer…</option>
                      {activeCustomers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    onClick={() => setShowNewCustomerInline((v) => !v)}
                  >
                    {showNewCustomerInline ? "Cancel" : "+ New Customer"}
                  </button>
                </div>

                {showNewCustomerInline && (
                  <form className="onboarding-form pipeline-subcard" onSubmit={handleCreateCustomer}>
                    <span className="team-kicker">ADD NEW CUSTOMER</span>
                    <div className="form-grid">
                      <label className="onboarding-field"><span>COMPANY NAME</span><input name="name" required minLength={2} maxLength={200} placeholder="Acme Commercial Group" /></label>
                      <label className="onboarding-field">
                        <span>BUSINESS CLASSIFICATION</span>
                        <select name="business_classification" defaultValue="uncategorized">
                          {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                            <option key={opt.code} value={opt.code}>{opt.singular}</option>
                          ))}
                        </select>
                      </label>
                      <label className="onboarding-field"><span>CONTACT PERSON *</span><input name="contact_name" required maxLength={120} placeholder="Jordan Taylor" /></label>
                      <label className="onboarding-field"><span>PHONE (PHONE OR EMAIL REQUIRED) *</span><input name="contact_phone" type="tel" maxLength={40} placeholder="706-555-0142" /></label>
                      <label className="onboarding-field"><span>EMAIL (PHONE OR EMAIL REQUIRED) *</span><input name="contact_email" type="email" maxLength={200} placeholder="contact@company.com" /></label>
                      <label className="onboarding-field"><span>BILLING ADDRESS</span><input name="billing_address" maxLength={240} placeholder="Street address, city, state" /></label>
                    </div>
                    <label className="site-plan-required-toggle"><input type="checkbox" name="tax_exempt" /><span>Tax-exempt customer</span></label>
                    <button className="inline-primary" type="submit" disabled={busy}>Save customer <span>→</span></button>
                  </form>
                )}

                {/* REQ-CL-12: Contextual Site Location Selector (supports 60+ locations, search, inline add, multi-location) */}
                {selectedCustomerId && (
                  <div className="pipeline-subcard" style={{ display: "grid", gap: 10 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      <span className="team-kicker" style={{ margin: 0 }}>
                        2. SITE LOCATION ({activeLocationsForSelectedCustomer.length} SAVED FOR THIS CUSTOMER)
                      </span>
                      <button
                        type="button"
                        className="secondary-inline-btn"
                        style={{ width: "auto", minHeight: 32, padding: "4px 10px", fontSize: 12 }}
                        onClick={() => setShowAddLocationInline((v) => !v)}
                      >
                        {showAddLocationInline ? "Cancel New Site" : "+ Add Site Location"}
                      </button>
                    </div>

                    {showAddLocationInline ? (
                      <div style={{ display: "grid", gap: 10, paddingTop: 6, borderTop: "1px solid var(--line)" }}>
                        <div className="form-grid">
                          <label className="onboarding-field">
                            <span>SITE NAME</span>
                            <input value={inlineLocLabel} onChange={(e) => setInlineLocLabel(e.target.value)} placeholder="e.g. Banks County Middle School" />
                          </label>
                          <label className="onboarding-field">
                            <span>SITE CODE (OPTIONAL)</span>
                            <input value={inlineLocCode} onChange={(e) => setInlineLocCode(e.target.value)} placeholder="e.g. BC-MS" />
                          </label>
                          <label className="onboarding-field">
                            <span>PHYSICAL STREET ADDRESS</span>
                            <input value={inlineLocAddress} onChange={(e) => setInlineLocAddress(e.target.value)} placeholder="712 Thompson St" />
                          </label>
                          <label className="onboarding-field">
                            <span>CITY</span>
                            <input value={inlineLocCity} onChange={(e) => setInlineLocCity(e.target.value)} placeholder="Homer" />
                          </label>
                          <label className="onboarding-field">
                            <span>STATE / ZIP</span>
                            <div style={{ display: "grid", gridTemplateColumns: "72px 1fr", gap: 8 }}>
                              <input value={inlineLocState} onChange={(e) => setInlineLocState(e.target.value)} placeholder="GA" />
                              <input value={inlineLocZip} onChange={(e) => setInlineLocZip(e.target.value)} placeholder="30547" />
                            </div>
                          </label>
                          <label className="onboarding-field">
                            <span>SITE CONTACT (OPTIONAL)</span>
                            <input value={inlineLocContact} onChange={(e) => setInlineLocContact(e.target.value)} placeholder="Site coordinator" />
                          </label>
                        </div>
                        <div style={{ display: "flex", justifyContent: "flex-end" }}>
                          <button
                            type="button"
                            className="inline-primary"
                            disabled={savingInlineLoc || inlineLocLabel.trim().length < 2 || inlineLocAddress.trim().length < 3}
                            onClick={handleCreateInlineLocation}
                            style={{ width: "auto" }}
                          >
                            {savingInlineLoc ? "Saving Site…" : "Save & Select Site Location"}
                          </button>
                        </div>
                      </div>
                    ) : activeLocationsForSelectedCustomer.length > 0 ? (
                      <div style={{ display: "grid", gap: 8 }}>
                        {activeLocationsForSelectedCustomer.length > 6 && (
                          <input
                            type="search"
                            value={locationPickerSearch}
                            onChange={(e) => setLocationPickerSearch(e.target.value)}
                            placeholder="Filter customer locations by name, code, city, or address…"
                            aria-label="Search customer site locations"
                          />
                        )}
                        <label className="onboarding-field">
                          <span>PRIMARY PHYSICAL SITE</span>
                          <select
                            name="primary_location_id"
                            value={selectedPrimaryLocationId}
                            onChange={(e) => handlePrimaryLocationSelect(e.target.value)}
                          >
                            <option value="">Manual site address (no linked customer site)</option>
                            {filteredLocationsForSelectedCustomer.map((loc) => (
                              <option key={loc.id} value={loc.id}>
                                {loc.location_code ? `${loc.location_code} — ` : ""}
                                {loc.label} ({formatLocationAddress(loc) || loc.address})
                              </option>
                            ))}
                          </select>
                        </label>
                        {selectedPrimaryLocation && (
                          <p className="workflow-activation-hint" style={{ margin: 0 }}>
                            <strong>Selected Site:</strong> {selectedPrimaryLocation.label} · {formatLocationAddress(selectedPrimaryLocation)}
                            {selectedPrimaryLocation.site_contact_name ? ` · Site Contact: ${selectedPrimaryLocation.site_contact_name}` : ""}
                            {selectedPrimaryLocation.site_contact_phone ? ` (${selectedPrimaryLocation.site_contact_phone})` : ""}
                          </p>
                        )}
                        {activeLocationsForSelectedCustomer.length > 1 && (
                          <details>
                            <summary style={{ cursor: "pointer", fontSize: 12.5, color: "var(--muted)" }}>
                              Include additional site locations in this proposal ({selectedExtraLocationIds.length} extra selected)
                            </summary>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 6, marginTop: 8, maxHeight: 160, overflowY: "auto" }}>
                              {filteredLocationsForSelectedCustomer
                                .filter((loc) => loc.id !== selectedPrimaryLocationId)
                                .map((loc) => {
                                  const checked = selectedExtraLocationIds.includes(loc.id);
                                  return (
                                    <label key={loc.id} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12.5, cursor: "pointer" }}>
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={(e) => {
                                          if (e.target.checked) {
                                            setSelectedExtraLocationIds((prev) => [...prev, loc.id]);
                                          } else {
                                            setSelectedExtraLocationIds((prev) => prev.filter((id) => id !== loc.id));
                                          }
                                        }}
                                      />
                                      <span>{loc.location_code ? `${loc.location_code} · ` : ""}{loc.label}</span>
                                    </label>
                                  );
                                })}
                            </div>
                          </details>
                        )}
                      </div>
                    ) : (
                      <p style={{ margin: 0, fontSize: 12.5, color: "var(--muted)" }}>
                        No saved physical locations for this customer yet. Click <strong>+ Add Site Location</strong> above to save a reusable site, or enter a manual job site address below.
                      </p>
                    )}
                  </div>
                )}

                <form className="onboarding-form" onSubmit={handleRegisterProposal}>
                  {entryMode === "pdf_upload" && (
                    <div className="proposal-pdf-dropzone">
                      <label className="onboarding-field">
                        <span>3. UPLOAD PROPOSAL PDF</span>
                        <input
                          type="file"
                          accept="application/pdf,.pdf"
                          aria-label="Upload existing proposal PDF"
                          onChange={(e) => void handlePdfSelection(e.currentTarget.files?.[0] ?? null)}
                        />
                      </label>
                      {pdfValidationNote && <p className="proposal-pdf-verified" role="status">{pdfValidationNote}</p>}
                      <small>Stored privately for your team (up to 25 MB). No need to re-type line items from your PDF.</small>
                    </div>
                  )}

                  <div className="form-grid">
                    <label className="onboarding-field">
                      <span>{entryMode === "pdf_upload" ? "4. PROJECT / PROPOSAL NAME" : "3. PROJECT / PROPOSAL NAME"}</span>
                      <input name="title" required minLength={2} maxLength={160} placeholder="Office Wi-Fi & Network Upgrade" />
                    </label>
                    <label className="onboarding-field">
                      <span>PHYSICAL SITE ADDRESS</span>
                      <input
                        name="site_location"
                        required
                        maxLength={240}
                        value={siteLocationInput}
                        onChange={(e) => setSiteLocationInput(e.target.value)}
                        placeholder="Auto-filled from selected site or enter manually"
                      />
                    </label>
                    {pricingMode === "lump_sum" && (
                      <label className="onboarding-field">
                        <span>PROPOSAL AMOUNT (USD)</span>
                        <input
                          name="subtotal_dollars"
                          type="number"
                          step="0.01"
                          min="1"
                          required
                          value={subtotalDollarsInput}
                          onChange={(e) => setSubtotalDollarsInput(e.target.value)}
                          placeholder="4500.00"
                        />
                      </label>
                    )}
                    <label className="onboarding-field">
                      <span>STATUS</span>
                      <select value={initialStatus} onChange={(e) => setInitialStatus(e.target.value as "draft" | "submitted")}>
                        <option value="draft">Draft (internal)</option>
                        <option value="submitted">Sent to client</option>
                      </select>
                    </label>
                  </div>

                  {previewSubtotalCents > 0 && (
                    <p className="workflow-activation-hint" role="status">
                      <strong>Proposal Total Preview:</strong> Subtotal {formatMoney(previewSubtotalCents)} + Tax{" "}
                      {formatMoney(previewTaxCents)} ({taxTreatment === "tax_exempt" ? "Tax-Exempt" : taxTreatment === "custom" ? "Custom Tax" : `${taxRatePercent || "0"}%`}) ={" "}
                      <strong>{formatMoney(previewTotalCents)}</strong>. Open options below to adjust tax or payment schedule.
                    </p>
                  )}

                  {/* Progressive disclosure: keeps the form effortless for everyday uploads while preserving full enterprise power! */}
                  <details className="pipeline-advanced">
                    <summary>Customize service type, tax, payment schedule &amp; reference # (optional)</summary>
                    <div className="hub-stack" style={{ marginTop: 12 }}>
                      <div className="form-grid">
                        <label className="onboarding-field">
                          <span>PROPOSAL NUMBER (AUTO-GENERATED IF BLANK)</span>
                          <input name="estimate_number" maxLength={40} placeholder="PROP-2026-1050" />
                        </label>
                        <label className="onboarding-field">
                          <span>PAYMENT SCHEDULE</span>
                          <select value={billingPreset} onChange={(e) => setBillingPreset(e.target.value as typeof billingPreset)}>
                            <option value="single">Single payment upon completion</option>
                            <option value="deposit_50_50">50% Deposit / 50% Final</option>
                            <option value="progress_30_40_30">30% Deposit / 40% Progress / 30% Final</option>
                            <option value="custom">Custom payment milestones</option>
                          </select>
                        </label>
                        <label className="onboarding-field">
                          <span>TAX</span>
                          <select value={taxTreatment} onChange={(e) => setTaxTreatment(e.target.value as ProposalTaxTreatment)}>
                            <option value="taxable">Taxable (% rate)</option>
                            <option value="tax_exempt">Tax-Exempt ($0.00)</option>
                            <option value="custom">Exact Tax Amount ($)</option>
                          </select>
                        </label>
                        {taxTreatment === "taxable" && (
                          <label className="onboarding-field">
                            <span>TAX RATE (%)</span>
                            <input type="number" step="0.01" min="0" max="25" value={taxRatePercent} onChange={(e) => setTaxRatePercent(e.target.value)} />
                          </label>
                        )}
                        {taxTreatment === "custom" && (
                          <label className="onboarding-field">
                            <span>TAX AMOUNT (USD)</span>
                            <input type="number" step="0.01" min="0" value={customTaxDollars} onChange={(e) => setCustomTaxDollars(e.target.value)} />
                          </label>
                        )}
                        <label className="onboarding-field">
                          <span>PRICING STYLE</span>
                          <select value={pricingMode} onChange={(e) => setPricingMode(e.target.value as ProposalPricingMode)}>
                            <option value="lump_sum">Single Total Amount</option>
                            <option value="itemized">Itemized Line Items</option>
                          </select>
                        </label>
                        <label className="onboarding-field">
                          <span>REVENUE CATEGORY</span>
                          <select value={revenueClassification} onChange={(e) => setRevenueClassification(e.target.value)}>
                            {REVENUE_CLASSIFICATIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                          </select>
                        </label>
                      </div>

                      <fieldset className="service-category-fieldset">
                        <legend>SERVICE TYPE (OPTIONAL — DEFAULTS TO GENERAL SERVICES)</legend>
                        <div className="service-category-grid">
                          {serviceTemplates.map((tpl) => {
                            const checked = selectedCategories.includes(tpl.code);
                            return (
                              <label key={tpl.code} className={`service-chip${checked ? " is-selected" : ""}`}>
                                <input type="checkbox" checked={checked} onChange={() => toggleCategory(tpl.code)} />
                                <span>
                                  <strong>{tpl.name}</strong>
                                  <small>{tpl.description}</small>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                        <p className="workflow-activation-hint">
                          {workflowPreview.requiresDevices || workflowPreview.requiresCoveragePhotos
                            ? "This service type will ask technicians for equipment & photo verification."
                            : "Standard completion notes only — no camera or surveillance fields required."}
                        </p>
                      </fieldset>

                      {pricingMode === "itemized" && (
                        <div className="pipeline-subcard">
                          <span className="team-kicker">LINE ITEMS</span>
                          {lineItems.map((line, index) => (
                            <div className="form-grid" key={line.id}>
                              <label className="onboarding-field">
                                <span>DESCRIPTION</span>
                                <input
                                  value={line.description}
                                  onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, description: e.target.value } : item))}
                                  placeholder="Service or deliverable"
                                />
                              </label>
                              <label className="onboarding-field">
                                <span>QTY</span>
                                <input type="number" step="0.5" min="0.5" value={line.quantity} onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, quantity: e.target.value } : item))} />
                              </label>
                              <label className="onboarding-field">
                                <span>PRICE EACH ($)</span>
                                <input type="number" step="0.01" min="0" value={line.unitPriceDollars} onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, unitPriceDollars: e.target.value } : item))} />
                              </label>
                            </div>
                          ))}
                          <button type="button" className="secondary-inline-btn" onClick={() => setLineItems((prev) => [...prev, { id: `line-${prev.length + 1}`, description: "", category: revenueClassification, quantity: "1", unitPriceDollars: "" }])}>
                            + Add Line Item
                          </button>
                        </div>
                      )}

                      {billingPreset === "custom" && (
                        <div className="pipeline-subcard">
                          <span className="team-kicker">CUSTOM PAYMENT MILESTONES</span>
                          {customMilestones.map((ms, index) => (
                            <div className="form-grid" key={`${ms.id}-${index}`}>
                              <label className="onboarding-field">
                                <span>PAYMENT NAME</span>
                                <input value={ms.label} onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, label: e.target.value } : m))} />
                              </label>
                              <label className="onboarding-field">
                                <span>AMOUNT ($)</span>
                                <input type="number" step="0.01" min="1" value={ms.amountDollars} onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, amountDollars: e.target.value } : m))} />
                              </label>
                              <label className="site-plan-required-toggle">
                                <input type="checkbox" checked={ms.requiresOpsApproval} onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, requiresOpsApproval: e.target.checked } : m))} />
                                <span>Wait for manager job approval before billing</span>
                              </label>
                            </div>
                          ))}
                          <button type="button" className="secondary-inline-btn" onClick={() => setCustomMilestones((prev) => [...prev, { id: `payment-${prev.length + 1}`, label: "", amountDollars: "", requiresOpsApproval: false }])}>
                            + Add Payment
                          </button>
                        </div>
                      )}

                      <div className="form-grid">
                        <label className="onboarding-field field-wide">
                          <span>BRIEF SUMMARY (OPTIONAL)</span>
                          <textarea name="scope" maxLength={1000} placeholder="Short summary of work covered in the proposal" />
                        </label>
                        <label className="onboarding-field field-wide">
                          <span>INTERNAL TEAM NOTES (OPTIONAL)</span>
                          <textarea name="internal_notes" maxLength={1000} placeholder="Private notes for your team only" />
                        </label>
                        <label className="site-plan-required-toggle">
                          <input type="checkbox" name="site_plan_required" />
                          <span>Require an approved floorplan / drawing before work starts</span>
                        </label>
                      </div>
                    </div>
                  </details>

                  {pendingUploadProposal && (
                    <div className="team-conflict-backup" role="status">
                      <span>
                        Proposal <strong>{pendingUploadProposal.estimateNumber}</strong> is already saved — retrying will only attach your PDF (no duplicate proposal will be created).
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setPendingUploadProposal(null);
                          setErrorMessage("");
                        }}
                      >
                        Start a different proposal
                      </button>
                    </div>
                  )}

                  <button className="inline-primary" type="submit" disabled={busy || !selectedCustomerId}>
                    {pendingUploadProposal
                      ? "Retry PDF Upload →"
                      : entryMode === "pdf_upload"
                        ? "Save proposal & upload PDF →"
                        : "Save proposal →"}
                  </button>
                </form>
              </section>
            )}

            {proposals.length > 0 && (
              <div className="proposal-kpi-strip">
                <div className="omega-kpi">
                  <span>TOTAL PROPOSAL VALUE</span>
                  <strong>{formatMoney(proposals.reduce((sum, p) => sum + (p.total_cents || p.subtotal_cents || 0), 0))}</strong>
                </div>
                <div className="omega-kpi">
                  <span>APPROVED &amp; READY</span>
                  <strong>{proposals.filter((p) => p.status === "accepted" || p.status === "approved").length}</strong>
                </div>
                <div className="omega-kpi">
                  <span>AWAITING CLIENT</span>
                  <strong>{proposals.filter((p) => p.status === "submitted" || p.status === "sent").length}</strong>
                </div>
                <div className="omega-kpi">
                  <span>DRAFTS</span>
                  <strong>{proposals.filter((p) => p.status === "draft").length}</strong>
                </div>
              </div>
            )}

            <div className="proposal-card-list">
              {proposals.map((prop) => {
                const cust = customers.find((c) => c.id === prop.customer_id);
                const propDocs = documents.filter((d) => d.estimate_id === prop.id);
                const canAccept = prop.status === "draft" || prop.status === "submitted" || prop.status === "sent";
                const canConvert = prop.status === "accepted" || prop.status === "approved";
                const statusTone =
                  prop.status === "accepted" || prop.status === "approved" || prop.status === "converted"
                    ? "is-approved"
                    : prop.status === "submitted" || prop.status === "sent"
                      ? "is-pending"
                      : "is-draft";

                return (
                  <article className="proposal-card" key={prop.id}>
                    <div className="proposal-card-head">
                      <div className="proposal-card-identity">
                        <div className="proposal-card-title-row">
                          <h3>{prop.title || prop.site_name}</h3>
                          <span className={`proposal-status-pill ${statusTone}`}>
                            {friendlyProposalStatus(prop.status)}
                          </span>
                        </div>
                        <div className="proposal-card-meta">
                          <span>{cust?.name ?? "Customer"}</span>
                          {prop.primary_location_id && (() => {
                            const loc = locations.find((l) => l.id === prop.primary_location_id);
                            if (!loc) return null;
                            const extraCount = Math.max(0, (prop.location_ids?.length ?? 1) - 1);
                            return (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>
                                  Site: {loc.location_code ? `${loc.location_code} — ` : ""}{loc.label}
                                  {extraCount > 0 ? ` (+${extraCount} more)` : ""}
                                </span>
                              </>
                            );
                          })()}
                          <span aria-hidden="true">·</span>
                          <span className="proposal-ref-code">{prop.estimate_number}</span>
                          {prop.approved_by_customer && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>Approved by {prop.approved_by_customer}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <div className="proposal-card-value">
                        <strong>{formatMoney(prop.total_cents || prop.subtotal_cents)}</strong>
                        <small>{prop.billing_terms || "Standard terms"}</small>
                      </div>
                    </div>

                    {propDocs.length > 0 && (
                      <div className="proposal-doc-stack">
                        {propDocs.map((doc) => (
                          <div className="proposal-doc-strip" key={doc.id}>
                            <div className="proposal-doc-info">
                              <span className="proposal-pdf-badge">PDF</span>
                              <div className="proposal-doc-text">
                                <strong>{doc.file_name}</strong>
                                <small>
                                  Version {doc.revision_number}
                                  {doc.is_accepted_revision && <em className="proposal-locked-tag"> · Approved &amp; Locked</em>}
                                </small>
                              </div>
                            </div>
                            <button type="button" className="secondary-inline-btn" onClick={() => void handlePreviewDocument(doc)}>
                              View PDF ↗
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {prop.entry_mode === "pdf_upload" && propDocs.length === 0 && (
                      <div className="team-conflict-backup" role="status">
                        <span>PDF attachment is missing (upload may have been interrupted). Attach the PDF below before sending or approving.</span>
                      </div>
                    )}

                    {prop.status !== "declined" && prop.status !== "withdrawn" && prop.status !== "superseded" && (
                      <div className="proposal-action-bar">
                        <div className="proposal-action-primary">
                          {canAccept && (
                            <button
                              type="button"
                              className="inline-primary"
                              disabled={busy}
                              onClick={() => {
                                setAcceptTargetId(acceptTargetId === prop.id ? null : prop.id);
                                setApproverName(cust?.contact_name ?? "");
                                setTermsConfirmed(false);
                              }}
                            >
                              {acceptTargetId === prop.id ? "Cancel" : "Mark as Approved by Client →"}
                            </button>
                          )}

                          {canConvert && (
                            <>
                              <select
                                className="proposal-tech-select"
                                aria-label={`Assign technician for ${prop.estimate_number}`}
                                value={assignTechByProposal[prop.id] ?? ""}
                                onChange={(e) => setAssignTechByProposal((prev) => ({ ...prev, [prop.id]: e.target.value }))}
                              >
                                <option value="">Assign technician later</option>
                                {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
                              </select>
                              <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleConvertProposal(prop)}>
                                Start project →
                              </button>
                            </>
                          )}
                        </div>

                        <label className={prop.entry_mode === "pdf_upload" && propDocs.length === 0 ? "inline-primary" : "secondary-inline-btn"}>
                          {propDocs.length === 0 ? "Attach Missing PDF" : "Upload Newer PDF"}
                          <input
                            type="file"
                            accept="application/pdf,.pdf"
                            style={{ display: "none" }}
                            onChange={(e) => {
                              const f = e.currentTarget.files?.[0] ?? null;
                              e.currentTarget.value = "";
                              void handleUploadRevision(prop.id, f);
                            }}
                          />
                        </label>

                        {prop.status === "draft" && (
                          <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void handleStatusTransition(prop.id, "submitted")}>
                            Mark as Sent
                          </button>
                        )}

                        {canAccept && (
                          <button type="button" className="secondary-inline-btn" disabled={busy} onClick={() => void handleStatusTransition(prop.id, "declined")}>
                            Decline
                          </button>
                        )}
                      </div>
                    )}

                    {acceptTargetId === prop.id && (
                      <div className="pipeline-subcard">
                        <span className="team-kicker">CONFIRM CLIENT APPROVAL &amp; FINANCIAL TERMS</span>
                        <div className="proposal-doc-pill">
                          <span>
                            Subtotal <strong>{formatMoney(prop.subtotal_cents)}</strong> · Tax{" "}
                            <strong>{formatMoney(prop.tax_cents)}</strong> ({prop.tax_treatment === "tax_exempt" ? "Tax-Exempt" : prop.tax_treatment === "custom" ? "Custom Tax" : `${(prop.tax_rate_bps / 100).toFixed(2)}%`}) · Total{" "}
                            <strong>{formatMoney(prop.total_cents || prop.subtotal_cents)}</strong> · {prop.billing_terms}
                          </span>
                        </div>
                        <div className="form-grid">
                          <label className="onboarding-field">
                            <span>WHO APPROVED IT?</span>
                            <input value={approverName} onChange={(e) => setApproverName(e.target.value)} placeholder="Client contact name" />
                          </label>
                          <label className="onboarding-field">
                            <span>HOW DID THEY APPROVE?</span>
                            <select value={acceptanceSource} onChange={(e) => setAcceptanceSource(e.target.value)}>
                              {ACCEPTANCE_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                            </select>
                          </label>
                          <label className="onboarding-field">
                            <span>PO # OR NOTE (OPTIONAL)</span>
                            <input value={acceptanceRef} onChange={(e) => setAcceptanceRef(e.target.value)} placeholder="PO-9921" />
                          </label>
                          <label className="onboarding-field">
                            <span>ATTACH CLIENT PO / CONTRACT PDF (OPTIONAL)</span>
                            <input
                              type="file"
                              accept="application/pdf,image/jpeg,image/png,image/webp"
                              onChange={(e) => setAcceptancePoFile(e.currentTarget.files?.[0] ?? null)}
                            />
                          </label>
                        </div>
                        <label className="site-plan-required-toggle">
                          <input
                            type="checkbox"
                            checked={termsConfirmed}
                            onChange={(e) => setTermsConfirmed(e.target.checked)}
                          />
                          <span>
                            I confirm the subtotal ({formatMoney(prop.subtotal_cents)}), tax ({formatMoney(prop.tax_cents)}), total ({formatMoney(prop.total_cents || prop.subtotal_cents)}), and payment schedule match the client’s accepted proposal.
                          </span>
                        </label>
                        <button type="button" className="inline-primary" disabled={busy || !approverName.trim() || !termsConfirmed} onClick={() => void handleRecordAcceptance(prop.id)}>
                          Save client approval →
                        </button>
                      </div>
                    )}

                    {/* REQ-CL-02A: Post-creation Contracts & Customer POs (works on draft, submitted, accepted, converted without re-approving) */}
                    <CustomerAuthDocsSection
                      organizationId={organizationId}
                      estimateId={prop.id}
                      docs={customerAuthDocs}
                      onDocRegistered={(doc) =>
                        setCustomerAuthDocs((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)])
                      }
                    />
                  </article>
                );
              })}
              {proposals.length === 0 && !showProposalForm && (
                <div className="team-empty">
                  <strong>No proposals yet.</strong>
                  <p>Click “Upload Proposal PDF” above to register your first client proposal.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* === JOBS / PROJECTS === */}
        {section === "jobs" && (
          <div className="hub-stack">
            <header className="hub-hero">
              <div>
                <span className="team-kicker">PROJECTS &amp; JOBS</span>
                <h1>Active &amp; Completed Jobs</h1>
                <p>Track delivery status and jump straight into Field Jobs to assign crews, review work, or export a client closeout PDF.</p>
              </div>
              <a className="inline-primary" href="/workspace">Open Field Jobs <span>→</span></a>
            </header>

            <div className="manager-order-list">
              {projects.map((proj) => {
                const cust = customers.find((c) => c.id === proj.customer_id);
                const linkedRecord = fieldRecords.find((r) => r.work_order_id === proj.work_order_id);
                const wf = proj.workflow_snapshot ?? {};
                return (
                  <div className="proposal-card" key={proj.id}>
                    <div className="pipeline-row" style={{ border: "none", padding: 0 }}>
                      <div>
                        <strong>{proj.proposal_title || proj.project_code}</strong>
                      <small>
                        {cust?.name ?? "Customer"} · {proj.project_code} · {formatMoney(proj.contract_base_cents)} ·{" "}
                        {wf.requires_devices || wf.requires_coverage_photos ? "Equipment & Photo Checks" : "Standard Service Deliverables"}
                      </small>
                    </div>
                      <div className="pipeline-row-actions">
                        <span className="step-count">{friendlyJobStatus(proj, linkedRecord)}</span>
                        <a className="secondary-inline-btn" href="/workspace">Open job →</a>
                      </div>
                    </div>
                    <CustomerAuthDocsSection
                      organizationId={organizationId}
                      estimateId={proj.estimate_id}
                      projectId={proj.id}
                      docs={customerAuthDocs}
                      onDocRegistered={(doc) =>
                        setCustomerAuthDocs((prev) => [doc, ...prev.filter((d) => d.id !== doc.id)])
                      }
                    />
                  </div>
                );
              })}
              {projects.length === 0 && (
                <div className="team-empty">
                  <strong>No active jobs yet.</strong>
                  <p>Once a client approves a proposal, click “Start project” to create the job here.</p>
                  {proposalsReadyToStart.length > 0 && canManageProjects && (
                    <button
                      type="button"
                      className="inline-primary"
                      style={{ marginTop: 12, width: "auto" }}
                      onClick={() => navigateSection("proposals")}
                    >
                      Convert {proposalsReadyToStart.length} Approved Proposal{proposalsReadyToStart.length === 1 ? "" : "s"} →
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* === CUSTOMERS (MASTER ACCOUNTS & 60+ LOCATIONS) === */}
        {section === "customers" && canManageProjects && (
          <CustomerProfilePanel
            organizationId={organizationId}
            userRole={role}
            customers={customers}
            initialLocations={locations}
            proposals={proposals}
            projects={projects}
            serviceCalls={initialServiceCalls}
            invoices={invoices}
            onCustomerCreated={(newCust) => setCustomers((prev) => [newCust as CustomerRow, ...prev])}
            onLocationsChanged={(nextLocs) => setLocations(nextLocs)}
            onCustomersRefreshed={refreshCommercialData}
          />
        )}

        {/* === BILLING === */}
        {section === "billing" && canManageBilling && (
          <div className="hub-stack">
            <header className="hub-hero">
              <div>
                <span className="team-kicker">BILLING · QUICKBOOKS REMAINS ACCOUNTING AUTHORITY</span>
                <h1>Ready to Bill &amp; Invoices</h1>
                <p>Prepare deposit or completion invoices according to each project’s agreed payment schedule. Final payments unlock automatically after a manager approves the job.</p>
              </div>
            </header>

            <section className="pipeline-section">
              <div className="step-panel-heading">
                <span className="team-kicker">PROJECT PAYMENT SCHEDULES</span>
                <span className="step-count">{projects.length} PROJECT{projects.length === 1 ? "" : "S"}</span>
              </div>
              <div className="manager-order-list">
                {projects.map((proj) => {
                  const cust = customers.find((c) => c.id === proj.customer_id);
                  const linkedRecord = fieldRecords.find((r) => r.work_order_id === proj.work_order_id);
                  const projectInvoices = invoices.filter((inv) => inv.project_id === proj.id && inv.status !== "void");
                  const opsApproved = Boolean(proj.operational_approved_at || linkedRecord?.phase === "approved" || linkedRecord?.phase === "closed");
                  const storedMilestones = Array.isArray(proj.milestones) ? proj.milestones : [];

                  return (
                    <div className="pipeline-row pipeline-row-stack" key={proj.id}>
                      <div className="pipeline-row-head">
                        <div>
                          <strong>{proj.proposal_title || proj.project_code}</strong>
                          <small>
                            {cust?.name ?? "Customer"} · Contract {formatMoney(proj.contract_base_cents)} ·{" "}
                            {opsApproved ? "Work approved by manager" : "Waiting for manager job approval"}
                          </small>
                        </div>
                        <span className="step-count">{friendlyJobStatus(proj, linkedRecord)}</span>
                      </div>
                      {storedMilestones.length > 0 && (
                        <div className="pipeline-row-actions">
                          {storedMilestones.map((ms) => {
                            const alreadyIssued = projectInvoices.some((inv) => inv.milestone_id === ms.id);
                            const locked = Boolean(ms.requires_ops_approval) && !opsApproved;
                            return (
                              <button
                                key={ms.id}
                                type="button"
                                className={ms.requires_ops_approval ? "inline-primary" : "secondary-inline-btn"}
                                disabled={busy || alreadyIssued || locked}
                                onClick={() => void handleReleaseMilestone(proj, ms)}
                              >
                                {alreadyIssued
                                  ? `${ms.label} · Invoiced`
                                  : locked
                                    ? `${ms.label} · Waiting on Job Approval`
                                    : `Prepare ${ms.label} (${formatMoney(ms.amount_cents)})`}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
                {projects.length === 0 && (
                  <div className="team-empty">
                    <strong>No projects ready for billing yet.</strong>
                    <p>Start a project from an approved proposal and its payment schedule will appear here.</p>
                  </div>
                )}
              </div>
            </section>

            <section className="pipeline-section">
              <div className="step-panel-heading">
                <span className="team-kicker">ISSUED INVOICES</span>
                <span className="step-count">{invoices.length} INVOICE{invoices.length === 1 ? "" : "S"}</span>
              </div>
              <div className="manager-order-list">
                {invoices.map((inv) => (
                  <div className="pipeline-row" key={inv.id}>
                    <div>
                      <strong>{inv.invoice_number}</strong>
                      <small>
                        Subtotal {formatMoney(inv.subtotal_cents)} · Tax {formatMoney(inv.tax_cents)} · Total {formatMoney(inv.total_cents)} · Due {inv.due_on}
                      </small>
                    </div>
                    <span className="step-count">{inv.status.toUpperCase()}</span>
                  </div>
                ))}
                {invoices.length === 0 && (
                  <div className="team-empty">
                    <strong>No invoices issued yet.</strong>
                    <p>Use any “Prepare” button above when a payment milestone is ready.</p>
                  </div>
                )}
              </div>
            </section>
          </div>
        )}

        {section === "ops" && canManageProjects && (
          <SalesOpsPanel
            organizationId={organizationId}
            displayName={displayName}
            isAdmin={role === "admin"}
            team={team}
            customers={activeCustomers}
            projects={projects}
            initialOpportunities={initialOpportunities}
            initialMilestones={initialMilestones}
            initialPurchaseOrders={initialPurchaseOrders}
            initialMaterialRequests={initialMaterialRequests}
            initialChangeOrders={initialChangeOrders}
            initialCommunications={initialCommunications}
          />
        )}

        {section === "finance" && canManageBilling && (
          <FinanceReportsPanel
            organizationId={organizationId}
            projects={projects}
            customers={customers}
            invoices={invoices}
            onInvoiceUpdated={(invoiceId, paidCents, balanceCents, status) => {
              setInvoices((prev) =>
                prev.map((inv) =>
                  inv.id === invoiceId ? { ...inv, paid_cents: paidCents, balance_cents: balanceCents, status } : inv
                )
              );
            }}
            initialExpenses={initialExpenses}
            initialAgreements={initialAgreements}
            initialInventory={initialInventory}
          />
        )}

        <div className="team-page-footer">
          <span>GEORGIA TECHNOLOGY SYSTEMS</span>
          <span>{email}</span>
        </div>
      </section>
    </main>
  );
}
