"use client";

import { FormEvent, useState } from "react";
import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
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

type CustomerRow = {
  id: string;
  name: string;
  contact_name: string;
  contact_email: string;
  billing_address: string;
  payment_terms: string;
  tax_exempt: boolean;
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

type TeamMember = { user_id: string; role: string; display_name: string };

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

function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

function defaultDueDate(daysOut: number): string {
  return new Date(Date.now() + daysOut * 86_400_000).toISOString().slice(0, 10);
}

export default function SovereignPipeline({
  organizationId,
  email,
  displayName,
  role,
  canManageBilling,
  canManageProjects,
  serviceTemplates,
  initialCustomers,
  initialProposals,
  initialDocuments,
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
  serviceTemplates: ServiceTemplate[];
  initialCustomers: CustomerRow[];
  initialProposals: ProposalRow[];
  initialDocuments: ProposalDocRow[];
  initialProjects: ProjectRow[];
  initialInvoices: InvoiceRow[];
  fieldRecords: FieldRecordSummary[];
  team: TeamMember[];
}) {
  const [customers, setCustomers] = useState(initialCustomers);
  const [proposals, setProposals] = useState(initialProposals);
  const [documents, setDocuments] = useState(initialDocuments);
  const [projects, setProjects] = useState(initialProjects);
  const [invoices, setInvoices] = useState(initialInvoices);

  // Proposal registration form state (PDF-first default!)
  const [entryMode, setEntryMode] = useState<ProposalEntryMode>("pdf_upload");
  const [showNewCustomer, setShowNewCustomer] = useState(initialCustomers.length === 0);
  const [selectedCustomerId, setSelectedCustomerId] = useState(initialCustomers[0]?.id ?? "");
  const [selectedCategories, setSelectedCategories] = useState<string[]>(["general_service"]);
  const [revenueClassification, setRevenueClassification] = useState("services");
  const [pricingMode, setPricingMode] = useState<ProposalPricingMode>("lump_sum");
  const [taxTreatment, setTaxTreatment] = useState<ProposalTaxTreatment>("taxable");
  const [taxRatePercent, setTaxRatePercent] = useState("0");
  const [customTaxDollars, setCustomTaxDollars] = useState("0");
  const [billingPreset, setBillingPreset] = useState<"single" | "deposit_50_50" | "progress_30_40_30" | "custom">("single");
  const [initialStatus, setInitialStatus] = useState<"draft" | "submitted">("draft");
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfValidationNote, setPdfValidationNote] = useState("");
  const [uploadProgress, setUploadProgress] = useState("");
  const [lineItems, setLineItems] = useState<LineItemDraft[]>([
    { id: "line-1", description: "", category: "services", quantity: "1", unitPriceDollars: "" },
  ]);
  const [customMilestones, setCustomMilestones] = useState<CustomMilestoneDraft[]>([
    { id: "kickoff", label: "Mobilization / Kickoff", amountDollars: "", requiresOpsApproval: false },
    { id: "completion", label: "Final Delivery & Sign-Off", amountDollars: "", requiresOpsApproval: true },
  ]);

  // Proposal acceptance & conversion state
  const [acceptTargetId, setAcceptTargetId] = useState<string | null>(null);
  const [approverName, setApproverName] = useState("");
  const [acceptanceSource, setAcceptanceSource] = useState<string>("signed_pdf");
  const [acceptanceRef, setAcceptanceRef] = useState("");
  const [assignTechByProposal, setAssignTechByProposal] = useState<Record<string, string>>({});

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const technicians = team.filter((member) => member.role === "technician");
  const workflowPreview = mergeWorkflowRequirements(selectedCategories, serviceTemplates);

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
    const [pQ, dQ, prQ, invQ] = await Promise.all([
      supabase.from("gts_os_estimates").select("id,customer_id,estimate_number,title,site_name,site_location,scope,site_plan_required,status,entry_mode,service_categories,revenue_classification,pricing_mode,subtotal_cents,tax_rate_bps,tax_cents,total_cents,tax_treatment,billing_terms,milestones,revision_number,accepted_document_id,approved_by_customer,acceptance_source,created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("gts_os_proposal_documents").select("id,estimate_id,revision_number,file_name,byte_size,sha256_hex,object_path,scan_status,is_accepted_revision,created_at").eq("organization_id", organizationId).order("revision_number", { ascending: false }),
      supabase.from("gts_os_projects").select("id,customer_id,estimate_id,work_order_id,project_code,proposal_title,service_categories,revenue_classification,workflow_snapshot,accepted_document_id,status,contract_base_cents,tax_rate_bps,tax_treatment,tax_cents,milestones,operational_approved_at,billing_reviewed_at,created_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
      supabase.from("gts_os_invoices").select("id,project_id,customer_id,invoice_number,milestone_id,status,subtotal_cents,tax_cents,total_cents,paid_cents,balance_cents,due_on,issued_at").eq("organization_id", organizationId).order("created_at", { ascending: false }),
    ]);
    if (pQ.data) setProposals(pQ.data as ProposalRow[]);
    if (dQ.data) setDocuments(dQ.data as ProposalDocRow[]);
    if (prQ.data) setProjects(prQ.data as ProjectRow[]);
    if (invQ.data) setInvoices(invQ.data as InvoiceRow[]);
  }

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
      const created = data as CustomerRow;
      setCustomers((current) => [created, ...current]);
      setSelectedCustomerId(created.id);
      if (created.tax_exempt) setTaxTreatment("tax_exempt");
      setShowNewCustomer(false);
      setStatusMessage(`Customer "${created.name}" saved.`);
      formElement.reset();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not create customer.");
    } finally {
      setBusy(false);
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
    setPdfValidationNote(`Verified PDF · ${check.safeName} · ${(file.size / 1024).toFixed(1)} KB · SHA-256 ${check.sha256Hex.slice(0, 12)}…`);
  }

  async function uploadProposalPdfForEstimate(estimateId: string, file: File): Promise<void> {
    const validated = await validateProposalPdfFile(file);
    if (!validated.ok) throw new Error(validated.error);

    const supabase = createSupabaseBrowserClient();
    const objectPath = `${organizationId}/${estimateId}/${crypto.randomUUID()}-${validated.safeName}`;
    setUploadProgress("Uploading private PDF proposal…");
    const { error: uploadError } = await supabase.storage
      .from("gts-proposals")
      .upload(objectPath, file, { contentType: "application/pdf", cacheControl: "3600", upsert: false });
    if (uploadError) throw new Error(`PDF upload failed: ${uploadError.message}`);

    setUploadProgress("Recording proposal revision & integrity hash…");
    const { error: regError } = await supabase.rpc("gts_os_register_proposal_document", {
      target_organization_id: organizationId,
      target_estimate_id: estimateId,
      target_file_name: validated.safeName,
      target_byte_size: file.size,
      target_sha256_hex: validated.sha256Hex,
      target_object_path: objectPath,
    });
    if (regError) {
      // Clean up orphaned Storage object so Storage and DB metadata stay consistent
      await supabase.storage.from("gts-proposals").remove([objectPath]);
      throw new Error(`Proposal metadata registration failed: ${regError.message}`);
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
      if (!selectedCustomerId) throw new Error("Select or create a customer first.");
      if (entryMode === "pdf_upload" && !pdfFile) {
        throw new Error("Attach a verified proposal PDF, or switch to Create Proposal Manually.");
      }

      const estimateNumber = String(form.get("estimate_number") || "").trim().toUpperCase();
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
            throw new Error("Complete all line item descriptions, quantities, and unit prices.");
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

      if (subtotalCents <= 0) throw new Error("Enter a positive contract subtotal.");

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
          throw new Error("Every custom billing milestone requires a label and positive amount.");
        }
        billingTermsLabel = `Custom schedule (${milestones.length} milestones)`;
      } else {
        milestones = buildMilestonesFromPreset(billingPreset, subtotalCents);
        billingTermsLabel =
          billingPreset === "single"
            ? "Single payment upon completion"
            : billingPreset === "deposit_50_50"
              ? "50% Deposit / 50% Final Completion"
              : "30% Deposit / 40% Progress / 30% Final Completion";
      }

      const supabase = createSupabaseBrowserClient();
      const { data: created, error: createErr } = await supabase.rpc("gts_os_create_proposal", {
        target_organization_id: organizationId,
        target_customer_id: selectedCustomerId,
        target_estimate_number: estimateNumber,
        target_title: title,
        target_site_name: title,
        target_site_location: siteLocation,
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
      });
      if (createErr || !created) throw createErr ?? new Error("Proposal could not be registered.");

      const estId = (created as { estimate_id: string }).estimate_id;
      if (pdfFile) {
        await uploadProposalPdfForEstimate(estId, pdfFile);
      }

      await refreshCommercialData();
      setPdfFile(null);
      setPdfValidationNote("");
      setUploadProgress("");
      setStatusMessage(
        `Proposal ${estimateNumber} registered in ${initialStatus.toUpperCase()} status (${formatMoney((created as { total_cents: number }).total_cents)}). Record customer acceptance when approved.`,
      );
      formElement.reset();
    } catch (err) {
      setUploadProgress("");
      setErrorMessage(err instanceof Error ? err.message : "Proposal registration failed.");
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
      setStatusMessage("Uploaded new PDF revision. Any previously accepted revision remains preserved.");
    } catch (err) {
      setUploadProgress("");
      setErrorMessage(err instanceof Error ? err.message : "Could not upload proposal revision.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreviewDocument(doc: ProposalDocRow) {
    setErrorMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.storage.from("gts-proposals").createSignedUrl(doc.object_path, 300);
      if (error || !data?.signedUrl) throw error ?? new Error("Could not generate authorized PDF link.");
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not open proposal PDF.");
    }
  }

  async function handleRecordAcceptance(proposalId: string) {
    setBusy(true);
    setErrorMessage("");
    setStatusMessage("");
    try {
      const supabase = createSupabaseBrowserClient();
      const { error } = await supabase.rpc("gts_os_record_proposal_acceptance", {
        target_organization_id: organizationId,
        target_estimate_id: proposalId,
        target_accepted_by_customer: approverName,
        target_acceptance_source: acceptanceSource,
        target_acceptance_reference: acceptanceRef,
      });
      if (error) throw error;
      await refreshCommercialData();
      setAcceptTargetId(null);
      setApproverName("");
      setAcceptanceRef("");
      setStatusMessage("Customer acceptance recorded and accepted PDF revision locked. Ready to convert to Project.");
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not record proposal acceptance.");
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
      setStatusMessage(`Proposal marked ${nextStatus.toUpperCase()}.`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Could not update proposal status.");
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
          ? `Project ${result.project_code} already existed (idempotent replay).`
          : `Project ${result?.project_code ?? workOrderCode} and linked Work Order created with snapshotted workflow requirements.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Proposal conversion failed.");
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
          ? `Invoice ${result.invoice_number} was already issued (duplicate blocked).`
          : `Invoice ${result?.invoice_number} released for ${formatMoney(result?.total_cents ?? milestone.amount_cents)}.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Billing release blocked by contractual policy.");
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
          <strong>PROPOSALS, PROJECTS &amp; BILLING</strong>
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
          <span className="team-kicker">SERVICE-AGNOSTIC COMMERCIAL PIPELINE · QUICKBOOKS REMAINS ACCOUNTING AUTHORITY</span>
          <h1>Proposals to Project Delivery &amp; Billing.</h1>
          <p>Upload an existing proposal PDF or register a proposal manually across any technology service category. Operational checks and billing gates adapt automatically to each accepted contract.</p>
        </header>

        {errorMessage && <div className="team-error" role="alert"><span>{errorMessage}</span></div>}
        {statusMessage && <div className="team-success-note" role="status">{statusMessage}</div>}
        {uploadProgress && <div className="team-conflict-backup" role="status"><span>{uploadProgress}</span></div>}

        {canManageProjects && (
          <section className="pipeline-card">
            <div className="step-panel-heading">
              <span className="team-kicker">01 · REGISTER PROPOSAL</span>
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
                  Create Proposal Manually
                </button>
              </div>
            </div>

            <div className="pipeline-customer-bar">
              <label className="onboarding-field">
                <span>CUSTOMER</span>
                <select
                  name="selected_customer"
                  value={selectedCustomerId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedCustomerId(nextId);
                    const found = customers.find((c) => c.id === nextId);
                    if (found?.tax_exempt) setTaxTreatment("tax_exempt");
                  }}
                >
                  <option value="">Select existing customer…</option>
                  {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <button
                type="button"
                className="secondary-inline-btn"
                onClick={() => setShowNewCustomer((v) => !v)}
              >
                {showNewCustomer ? "Hide New Customer Form" : "+ New Customer"}
              </button>
            </div>

            {showNewCustomer && (
              <form className="onboarding-form pipeline-subcard" onSubmit={handleCreateCustomer}>
                <span className="team-kicker">NEW CUSTOMER RECORD</span>
                <div className="form-grid">
                  <label className="onboarding-field"><span>COMPANY NAME</span><input name="name" required minLength={2} maxLength={200} placeholder="Acme Commercial Group" /></label>
                  <label className="onboarding-field"><span>PRIMARY CONTACT</span><input name="contact_name" required maxLength={120} placeholder="Jordan Taylor" /></label>
                  <label className="onboarding-field"><span>CONTACT EMAIL</span><input name="contact_email" type="email" required maxLength={200} placeholder="contact@company.com" /></label>
                  <label className="onboarding-field"><span>PAYMENT TERMS</span><select name="payment_terms" defaultValue="Net 30"><option value="Due on receipt">Due on receipt</option><option value="Net 15">Net 15</option><option value="Net 30">Net 30</option></select></label>
                  <label className="onboarding-field field-wide"><span>BILLING ADDRESS</span><input name="billing_address" required maxLength={240} placeholder="Street address, city, state" /></label>
                </div>
                <label className="site-plan-required-toggle"><input type="checkbox" name="tax_exempt" /><span>Tax-exempt customer</span></label>
                <button className="inline-primary" type="submit" disabled={busy}>Save customer <span>→</span></button>
              </form>
            )}

            <form className="onboarding-form" onSubmit={handleRegisterProposal}>
              {entryMode === "pdf_upload" && (
                <div className="proposal-pdf-dropzone">
                  <label className="onboarding-field">
                    <span>EXISTING PROPOSAL PDF (PRIVATE STORAGE · MAX 25 MB)</span>
                    <input
                      type="file"
                      accept="application/pdf,.pdf"
                      aria-label="Upload existing proposal PDF"
                      onChange={(e) => void handlePdfSelection(e.currentTarget.files?.[0] ?? null)}
                    />
                  </label>
                  {pdfValidationNote && <p className="proposal-pdf-verified" role="status">{pdfValidationNote}</p>}
                  <small>Your PDF is stored privately inside your organization bucket with SHA-256 verification. No need to re-type line items unless you want itemized tracking.</small>
                </div>
              )}

              <div className="form-grid">
                <label className="onboarding-field"><span>PROPOSAL REFERENCE #</span><input name="estimate_number" required minLength={2} maxLength={40} placeholder="PROP-2026-1050" /></label>
                <label className="onboarding-field"><span>PROPOSAL TITLE</span><input name="title" required minLength={2} maxLength={160} placeholder="HQ Network & Office Technology Upgrade" /></label>
                <label className="onboarding-field"><span>PROJECT / SITE LOCATION</span><input name="site_location" required maxLength={240} placeholder="Suite 400, Atlanta, GA" /></label>
                <label className="onboarding-field">
                  <span>INITIAL STATUS</span>
                  <select value={initialStatus} onChange={(e) => setInitialStatus(e.target.value as "draft" | "submitted")}>
                    <option value="draft">Draft (internal review)</option>
                    <option value="submitted">Submitted to customer</option>
                  </select>
                </label>
                <label className="onboarding-field field-wide"><span>SCOPE SUMMARY (OPTIONAL)</span><textarea name="scope" maxLength={1000} placeholder="Brief summary of deliverables or reference to attached proposal PDF" /></label>
              </div>

              <fieldset className="service-category-fieldset">
                <legend>SERVICE CATEGORIES (SELECT ALL THAT APPLY)</legend>
                <div className="service-category-grid">
                  {serviceTemplates.map((tpl) => {
                    const checked = selectedCategories.includes(tpl.code);
                    return (
                      <label key={tpl.code} className={`service-chip${checked ? " is-selected" : ""}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCategory(tpl.code)}
                        />
                        <span>
                          <strong>{tpl.name}</strong>
                          <small>{tpl.description}</small>
                        </span>
                      </label>
                    );
                  })}
                </div>
                <p className="workflow-activation-hint">
                  Active workflow requirements:{" "}
                  {workflowPreview.requiresDevices || workflowPreview.requiresCoveragePhotos
                    ? `${workflowPreview.requiresDevices ? "Equipment verification" : ""}${workflowPreview.requiresDevices && workflowPreview.requiresCoveragePhotos ? " + " : ""}${workflowPreview.requiresCoveragePhotos ? "Coverage photos" : ""}`
                    : "General service deliverables & completion notes only (no cameras or surveillance fields required)."}
                </p>
              </fieldset>

              <div className="form-grid">
                <label className="onboarding-field">
                  <span>PRICING STRUCTURE</span>
                  <select value={pricingMode} onChange={(e) => setPricingMode(e.target.value as ProposalPricingMode)}>
                    <option value="lump_sum">Reviewed Lump-Sum Value (Recommended for PDF)</option>
                    <option value="itemized">Optional Itemized Line Items</option>
                  </select>
                </label>
                <label className="onboarding-field">
                  <span>REVENUE CLASSIFICATION</span>
                  <select value={revenueClassification} onChange={(e) => setRevenueClassification(e.target.value)}>
                    {REVENUE_CLASSIFICATIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                  </select>
                </label>
                {pricingMode === "lump_sum" && (
                  <label className="onboarding-field">
                    <span>CONTRACT SUBTOTAL (USD)</span>
                    <input name="subtotal_dollars" type="number" step="0.01" min="1" required placeholder="4500.00" />
                  </label>
                )}
                <label className="onboarding-field">
                  <span>TAX TREATMENT</span>
                  <select value={taxTreatment} onChange={(e) => setTaxTreatment(e.target.value as ProposalTaxTreatment)}>
                    <option value="taxable">Taxable (% rate)</option>
                    <option value="tax_exempt">Tax-Exempt ($0.00)</option>
                    <option value="custom">Verified Custom Tax Amount ($)</option>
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
                    <span>VERIFIED TAX AMOUNT (USD)</span>
                    <input type="number" step="0.01" min="0" value={customTaxDollars} onChange={(e) => setCustomTaxDollars(e.target.value)} />
                  </label>
                )}
                <label className="onboarding-field">
                  <span>CONTRACTUAL BILLING SCHEDULE</span>
                  <select value={billingPreset} onChange={(e) => setBillingPreset(e.target.value as typeof billingPreset)}>
                    <option value="single">Single payment upon completion</option>
                    <option value="deposit_50_50">50% Deposit / 50% Final Completion</option>
                    <option value="progress_30_40_30">30% Deposit / 40% Progress / 30% Final</option>
                    <option value="custom">Custom contractual milestones</option>
                  </select>
                </label>
              </div>

              {pricingMode === "itemized" && (
                <div className="pipeline-subcard">
                  <span className="team-kicker">OPTIONAL ITEMIZED LINES</span>
                  {lineItems.map((line, index) => (
                    <div className="form-grid" key={line.id}>
                      <label className="onboarding-field">
                        <span>DESCRIPTION</span>
                        <input
                          value={line.description}
                          onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, description: e.target.value } : item))}
                          placeholder="Service or deliverable description"
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>QTY</span>
                        <input
                          type="number"
                          step="0.5"
                          min="0.5"
                          value={line.quantity}
                          onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, quantity: e.target.value } : item))}
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>UNIT PRICE (USD)</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={line.unitPriceDollars}
                          onChange={(e) => setLineItems((prev) => prev.map((item, i) => i === index ? { ...item, unitPriceDollars: e.target.value } : item))}
                        />
                      </label>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    onClick={() => setLineItems((prev) => [...prev, { id: `line-${prev.length + 1}`, description: "", category: revenueClassification, quantity: "1", unitPriceDollars: "" }])}
                  >
                    + Add Line Item
                  </button>
                </div>
              )}

              {billingPreset === "custom" && (
                <div className="pipeline-subcard">
                  <span className="team-kicker">CUSTOM CONTRACTUAL MILESTONES</span>
                  {customMilestones.map((ms, index) => (
                    <div className="form-grid" key={`${ms.id}-${index}`}>
                      <label className="onboarding-field">
                        <span>MILESTONE ID</span>
                        <input
                          value={ms.id}
                          onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, id: e.target.value } : m))}
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>LABEL</span>
                        <input
                          value={ms.label}
                          onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, label: e.target.value } : m))}
                        />
                      </label>
                      <label className="onboarding-field">
                        <span>AMOUNT (USD)</span>
                        <input
                          type="number"
                          step="0.01"
                          min="1"
                          value={ms.amountDollars}
                          onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, amountDollars: e.target.value } : m))}
                        />
                      </label>
                      <label className="site-plan-required-toggle">
                        <input
                          type="checkbox"
                          checked={ms.requiresOpsApproval}
                          onChange={(e) => setCustomMilestones((prev) => prev.map((m, i) => i === index ? { ...m, requiresOpsApproval: e.target.checked } : m))}
                        />
                        <span>Require operational approval before billing</span>
                      </label>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    onClick={() => setCustomMilestones((prev) => [...prev, { id: `milestone-${prev.length + 1}`, label: "", amountDollars: "", requiresOpsApproval: false }])}
                  >
                    + Add Milestone
                  </button>
                </div>
              )}

              <details className="pipeline-advanced">
                <summary>Advanced options (site plan gate &amp; internal notes)</summary>
                <div className="form-grid">
                  <label className="site-plan-required-toggle">
                    <input type="checkbox" name="site_plan_required" />
                    <span>Require an approved site drawing before field work begins</span>
                  </label>
                  <label className="onboarding-field field-wide">
                    <span>INTERNAL NOTES (NOT SHOWN TO CUSTOMER)</span>
                    <textarea name="internal_notes" maxLength={1000} placeholder="Internal commercial or delivery notes" />
                  </label>
                </div>
              </details>

              <button className="inline-primary" type="submit" disabled={busy || !selectedCustomerId}>
                {entryMode === "pdf_upload" ? "Upload PDF & Register Proposal →" : "Register Proposal →"}
              </button>
            </form>
          </section>
        )}

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">02 · PROPOSALS &amp; CUSTOMER ACCEPTANCE</span>
            <span className="step-count">{proposals.length} TOTAL</span>
          </div>
          <div className="manager-order-list">
            {proposals.map((prop) => {
              const cust = customers.find((c) => c.id === prop.customer_id);
              const propDocs = documents.filter((d) => d.estimate_id === prop.id);
              const canAccept = prop.status === "draft" || prop.status === "submitted" || prop.status === "sent";
              const canConvert = prop.status === "accepted" || prop.status === "approved";

              return (
                <div className="pipeline-row pipeline-row-stack" key={prop.id}>
                  <div className="pipeline-row-head">
                    <div>
                      <strong>{prop.estimate_number} · {prop.title || prop.site_name}</strong>
                      <small>
                        {cust?.name ?? "Customer"} · {prop.site_location} · {formatMoney(prop.total_cents || prop.subtotal_cents)} ({prop.tax_treatment}) · Services: {(prop.service_categories ?? ["general_service"]).join(", ")}
                      </small>
                      {prop.approved_by_customer && (
                        <small>Accepted by {prop.approved_by_customer} ({prop.acceptance_source || "confirmed"})</small>
                      )}
                    </div>
                    <span className="step-count">{prop.status.toUpperCase()} · REV {prop.revision_number ?? 1}</span>
                  </div>

                  {propDocs.length > 0 && (
                    <div className="proposal-doc-list">
                      {propDocs.map((doc) => (
                        <div className="proposal-doc-pill" key={doc.id}>
                          <span>
                            Rev {doc.revision_number}: <strong>{doc.file_name}</strong>
                            {doc.is_accepted_revision && <em> · ACCEPTED REVISION (LOCKED)</em>}
                          </span>
                          <button type="button" className="secondary-inline-btn" onClick={() => void handlePreviewDocument(doc)}>
                            Open PDF
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {canManageProjects && prop.status !== "declined" && prop.status !== "withdrawn" && prop.status !== "superseded" && (
                    <div className="pipeline-row-actions">
                      <label className="secondary-inline-btn">
                        Upload Revised PDF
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
                          Mark Submitted
                        </button>
                      )}

                      {canAccept && (
                        <button
                          type="button"
                          className="inline-primary"
                          disabled={busy}
                          onClick={() => {
                            setAcceptTargetId(acceptTargetId === prop.id ? null : prop.id);
                            setApproverName(cust?.contact_name ?? "");
                          }}
                        >
                          {acceptTargetId === prop.id ? "Cancel Acceptance" : "Record Acceptance →"}
                        </button>
                      )}

                      {canConvert && (
                        <>
                          <select
                            aria-label={`Assign lead for ${prop.estimate_number}`}
                            value={assignTechByProposal[prop.id] ?? ""}
                            onChange={(e) => setAssignTechByProposal((prev) => ({ ...prev, [prop.id]: e.target.value }))}
                          >
                            <option value="">Unassigned</option>
                            {technicians.map((t) => <option key={t.user_id} value={t.user_id}>{t.display_name}</option>)}
                          </select>
                          <button type="button" className="inline-primary" disabled={busy} onClick={() => void handleConvertProposal(prop)}>
                            Convert to Project &amp; Work Order →
                          </button>
                        </>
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
                      <span className="team-kicker">RECORD CUSTOMER ACCEPTANCE</span>
                      <div className="form-grid">
                        <label className="onboarding-field">
                          <span>CUSTOMER APPROVER NAME</span>
                          <input value={approverName} onChange={(e) => setApproverName(e.target.value)} placeholder="Authorized signer name" />
                        </label>
                        <label className="onboarding-field">
                          <span>ACCEPTANCE SOURCE</span>
                          <select value={acceptanceSource} onChange={(e) => setAcceptanceSource(e.target.value)}>
                            {ACCEPTANCE_SOURCES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                          </select>
                        </label>
                        <label className="onboarding-field">
                          <span>PO / REFERENCE (OPTIONAL)</span>
                          <input value={acceptanceRef} onChange={(e) => setAcceptanceRef(e.target.value)} placeholder="PO-9921 or Email date" />
                        </label>
                      </div>
                      <button type="button" className="inline-primary" disabled={busy || !approverName.trim()} onClick={() => void handleRecordAcceptance(prop.id)}>
                        Confirm Customer Acceptance →
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
            {proposals.length === 0 && (
              <div className="team-empty">
                <strong>No proposals registered yet.</strong>
                <p>Upload an existing proposal PDF or create a manual proposal above.</p>
              </div>
            )}
          </div>
        </section>

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">03 · PROJECTS &amp; CONTRACTUAL BILLING REVIEW</span>
            <span className="step-count">{projects.length} PROJECT{projects.length === 1 ? "" : "S"}</span>
          </div>
          <div className="manager-order-list">
            {projects.map((proj) => {
              const cust = customers.find((c) => c.id === proj.customer_id);
              const linkedRecord = fieldRecords.find((r) => r.work_order_id === proj.work_order_id);
              const projectInvoices = invoices.filter((inv) => inv.project_id === proj.id && inv.status !== "void");
              const opsApproved = Boolean(proj.operational_approved_at || linkedRecord?.phase === "approved" || linkedRecord?.phase === "closed");
              const wf = proj.workflow_snapshot ?? {};
              const storedMilestones = Array.isArray(proj.milestones) ? proj.milestones : [];

              return (
                <div className="pipeline-row pipeline-row-stack" key={proj.id}>
                  <div className="pipeline-row-head">
                    <div>
                      <strong>{proj.project_code} · {proj.proposal_title || cust?.name || "Project"}</strong>
                      <small>
                        {cust?.name ?? "Customer"} · Contract: {formatMoney(proj.contract_base_cents)} · Services: {(proj.service_categories ?? ["general_service"]).join(", ")} · Workflow: {wf.requires_devices || wf.requires_coverage_photos ? "Equipment / Coverage Verification Active" : "General Deliverables (Zero Devices Required)"}
                      </small>
                      <small>
                        Field Record: {linkedRecord ? linkedRecord.phase.toUpperCase() : "NOT STARTED"} · Operational Gate: {opsApproved ? "APPROVED" : "AWAITING APPROVAL"}
                      </small>
                    </div>
                    <span className="step-count">{proj.status.toUpperCase()}</span>
                  </div>

                  {canManageBilling && storedMilestones.length > 0 && (
                    <div className="pipeline-row-actions">
                      {storedMilestones.map((ms) => {
                        const alreadyIssued = projectInvoices.some((inv) => inv.milestone_id === ms.id);
                        const needsOps = Boolean(ms.requires_ops_approval);
                        const locked = needsOps && !opsApproved;
                        return (
                          <button
                            key={ms.id}
                            type="button"
                            className={needsOps ? "inline-primary" : "secondary-inline-btn"}
                            disabled={busy || alreadyIssued || locked}
                            onClick={() => void handleReleaseMilestone(proj, ms)}
                          >
                            {alreadyIssued
                              ? `${ms.label} (Issued)`
                              : locked
                                ? `${ms.label} (Locked: Needs Ops Approval)`
                                : `Release ${ms.label} (${formatMoney(ms.amount_cents)})`}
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
                <strong>No active projects yet.</strong>
                <p>Accept a proposal above and convert it into a project and work order.</p>
              </div>
            )}
          </div>
        </section>

        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">04 · ISSUED INVOICES (INTEGER-CENT LEDGER)</span>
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
            {invoices.length === 0 && (
              <div className="team-empty">
                <strong>No invoices released yet.</strong>
                <p>Release a contractual milestone invoice above.</p>
              </div>
            )}
          </div>
        </section>

        <div className="team-page-footer">
          <span>GTS SOVEREIGN <i>·</i> SERVICE-AGNOSTIC COMMERCIAL PIPELINE</span>
          <span>{email}</span>
        </div>
      </section>
    </main>
  );
}
