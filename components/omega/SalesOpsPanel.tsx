"use client";

import { FormEvent, useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { PROJECT_JOB_FOLDERS } from "@/lib/omega-scheduling";
import {
  CUSTOMER_CLASSIFICATIONS,
  normalizeBusinessClassification,
  type CustomerBusinessClassification,
} from "@/lib/customer-classifications";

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
type TeamMemberOption = { user_id: string; role: string; display_name: string };
type ProjectDocRow = {
  id: string;
  project_id: string;
  folder_code: string;
  field_accessible: boolean;
  file_name: string;
  byte_size: number;
  object_path: string;
  created_at: string;
};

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
  isAdmin = false,
  team = [],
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
  isAdmin?: boolean;
  team?: TeamMemberOption[];
  customers: CustomerOption[];
  projects: ProjectOption[];
  initialOpportunities: OpportunityRow[];
  initialMilestones: ProjectMilestoneRow[];
  initialPurchaseOrders: PurchaseOrderRow[];
  initialMaterialRequests: MaterialRequestRow[];
  initialChangeOrders: ChangeOrderRow[];
  initialCommunications: CommunicationRow[];
}) {
  const [subTab, setSubTab] = useState<"opportunities" | "milestones" | "purchasing" | "change_orders" | "docs" | "comms" | "team">("opportunities");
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
  const [oppMode, setOppMode] = useState<"existing" | "prospect">("existing");
  const [prospectCompany, setProspectCompany] = useState("");
  const [prospectContact, setProspectContact] = useState("");
  const [prospectEmail, setProspectEmail] = useState("");
  const [prospectPhone, setProspectPhone] = useState("");
  const [prospectAddress, setProspectAddress] = useState("");
  const [prospectClassification, setProspectClassification] = useState<CustomerBusinessClassification>("uncategorized");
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

  // PO-linked supplier invoice drawer state (REQ-CL-06A: zero redundant re-entry)
  const [invoicingPoId, setInvoicingPoId] = useState<string | null>(null);
  const [poInvRef, setPoInvRef] = useState("");
  const [poInvAmountDollars, setPoInvAmountDollars] = useState("");
  const [poInvDueDate, setPoInvDueDate] = useState("");

  async function handleRecordPoInvoice(po: PurchaseOrderRow) {
    const cents = Math.round((Number.parseFloat(poInvAmountDollars) || 0) * 100);
    if (cents === 0) {
      setErrorMsg("Enter a non-zero supplier invoice or credit amount.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const idempKey = `po-inv-${po.id}-${(poInvRef.trim() || "std").toLowerCase()}-${cents}`;
      const { error } = await createSupabaseBrowserClient().rpc("gts_os_record_po_expense", {
        target_organization_id: organizationId,
        target_purchase_order_id: po.id,
        target_amount_cents: cents,
        target_invoice_ref: poInvRef.trim(),
        target_due_date: poInvDueDate || null,
        target_idempotency_key: idempKey,
      });
      if (error) throw new Error(error.message);
      setInvoicingPoId(null);
      setPoInvRef("");
      setPoInvAmountDollars("");
      setPoInvDueDate("");
      setStatusMsg(
        `Recorded supplier invoice (${money(cents)}) against ${po.po_number}. Provisional received PO cost is automatically reconciled with zero double-counting.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not record supplier invoice.");
    } finally {
      setBusy(false);
    }
  }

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

  // 12-Folder Project Documents state
  const [projectDocs, setProjectDocs] = useState<ProjectDocRow[]>([]);
  const [docFolderCode, setDocFolderCode] = useState<string>(PROJECT_JOB_FOLDERS[1].code);
  const [docFile, setDocFile] = useState<File | null>(null);

  // Admin Team Role state
  const [teamList, setTeamList] = useState<TeamMemberOption[]>(team);

  useEffect(() => {
    if (subTab !== "docs" || !selectedProjectId) return;
    let active = true;
    createSupabaseBrowserClient()
      .from("gts_os_project_documents")
      .select("id,project_id,folder_code,field_accessible,file_name,byte_size,object_path,created_at")
      .eq("project_id", selectedProjectId)
      .order("created_at", { ascending: false })
      .then((res: { data: unknown }) => {
        if (active && Array.isArray(res.data)) setProjectDocs(res.data as ProjectDocRow[]);
      });
    return () => {
      active = false;
    };
  }, [subTab, selectedProjectId]);

  async function handleUploadProjectDoc(e: FormEvent) {
    e.preventDefault();
    if (!selectedProjectId || !docFile) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const folderMeta = PROJECT_JOB_FOLDERS.find((f) => f.code === docFolderCode);
      const safeName = docFile.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
      const objectPath = `${organizationId}/${selectedProjectId}/${docFolderCode}/${Date.now()}-${safeName}`;
      const supabase = createSupabaseBrowserClient();
      const { error: upErr } = await supabase.storage
        .from("gts-project-docs")
        .upload(objectPath, docFile, { contentType: docFile.type || "application/pdf", upsert: false });
      if (upErr) throw new Error(upErr.message);

      const { data, error: insErr } = await supabase
        .from("gts_os_project_documents")
        .insert({
          organization_id: organizationId,
          project_id: selectedProjectId,
          folder_code: docFolderCode,
          field_accessible: Boolean(folderMeta?.fieldAccessible),
          file_name: docFile.name,
          media_type: docFile.type || "application/pdf",
          byte_size: docFile.size,
          object_path: objectPath,
        })
        .select("id,project_id,folder_code,field_accessible,file_name,byte_size,object_path,created_at")
        .single();
      if (insErr || !data) throw new Error(insErr?.message || "Could not record project document.");
      setProjectDocs((prev) => [data as ProjectDocRow, ...prev]);
      setDocFile(null);
      setStatusMsg(`Uploaded ${docFile.name} to ${folderMeta?.label ?? docFolderCode}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenProjectDoc(doc: ProjectDocRow) {
    const supabase = createSupabaseBrowserClient();
    const { data, error } = await supabase.storage.from("gts-project-docs").createSignedUrl(doc.object_path, 300);
    if (error || !data?.signedUrl) {
      setErrorMsg(error?.message || "Could not generate private download link.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function handleUpdateMemberRole(member: TeamMemberOption, nextRole: string, active: boolean) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const baseRole = nextRole === "admin" ? "admin" : nextRole === "technician" ? "technician" : "project_manager";
      const osRoles = [nextRole];
      const { error } = await createSupabaseBrowserClient().rpc("gts_os_update_member_access", {
        target_organization_id: organizationId,
        target_user_id: member.user_id,
        target_role: baseRole,
        target_active: active,
        target_os_roles: osRoles,
        target_custom_permissions: {},
      });
      if (error) throw new Error(error.message);
      setTeamList((prev) =>
        active
          ? prev.map((m) => (m.user_id === member.user_id ? { ...m, role: nextRole } : m))
          : prev.filter((m) => m.user_id !== member.user_id),
      );
      setStatusMsg(active ? `Updated ${member.display_name} to ${nextRole.replaceAll("_", " ")}.` : `Deactivated ${member.display_name}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update member access.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateOpportunity(e: FormEvent) {
    e.preventDefault();
    if (!oppTitle.trim()) return;
    if (oppMode === "existing" && !oppCustomerId) return;
    if (oppMode === "prospect" && prospectCompany.trim().length < 2) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const cents = Math.max(0, Math.round((Number.parseFloat(oppValueDollars) || 0) * 100));
      const payload =
        oppMode === "existing"
          ? {
              organization_id: organizationId,
              customer_id: oppCustomerId,
              title: oppTitle.trim(),
              estimated_value_cents: cents,
              anticipated_award_date: oppAwardDate || null,
              status: "new_opportunity",
            }
          : {
              organization_id: organizationId,
              customer_id: null,
              prospect_company: prospectCompany.trim(),
              prospect_contact_name: prospectContact.trim(),
              prospect_email: prospectEmail.trim(),
              prospect_phone: prospectPhone.trim(),
              prospect_address: prospectAddress.trim(),
              prospect_business_classification: prospectClassification,
              title: oppTitle.trim(),
              estimated_value_cents: cents,
              anticipated_award_date: oppAwardDate || null,
              status: "new_opportunity",
            };
      const { data, error } = await supabase
        .from("gts_os_opportunities")
        .insert(payload)
        .select("id,customer_id,title,description,estimated_value_cents,anticipated_award_date,follow_up_date,status,created_at,prospect_company")
        .single();
      if (error || !data) throw new Error(error?.message || "Could not save opportunity.");
      setOpportunities((prev) => [data as OpportunityRow, ...prev]);
      setOppTitle("");
      setOppValueDollars("");
      setOppAwardDate("");
      setProspectCompany("");
      setProspectContact("");
      setProspectEmail("");
      setProspectPhone("");
      setProspectAddress("");
      setProspectClassification("uncategorized");
      setStatusMsg(
        oppMode === "prospect"
          ? "Prospect opportunity added. It will automatically import into Customers when awarded."
          : "Opportunity added to sales pipeline.",
      );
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
      const targetOpp = opportunities.find((o) => o.id === oppId);
      if (nextStatus === "awarded" && targetOpp && !targetOpp.customer_id) {
        const { data: conv, error: convErr } = await supabase.rpc("gts_os_convert_opportunity_to_customer", {
          target_organization_id: organizationId,
          target_opportunity_id: oppId,
        });
        if (convErr) throw new Error(convErr.message);
        const newCustId = (conv as { customer_id?: string } | null)?.customer_id ?? null;
        setOpportunities((prev) =>
          prev.map((o) => (o.id === oppId ? { ...o, status: "awarded", customer_id: newCustId ?? o.customer_id } : o)),
        );
        setStatusMsg("Opportunity awarded and prospect automatically imported into your active Customer base.");
      } else {
        const { error } = await supabase
          .from("gts_os_opportunities")
          .update({ status: nextStatus, updated_at: new Date().toISOString() })
          .eq("id", oppId);
        if (error) throw new Error(error.message);
        setOpportunities((prev) => prev.map((o) => (o.id === oppId ? { ...o, status: nextStatus } : o)));
        setStatusMsg("Opportunity stage updated.");
      }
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
    const po = purchaseOrders.find((p) => p.id === poId);
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let partialCents: number | null = null;
      if (nextStatus === "partially_received" && po) {
        const entered = window.prompt(
          `Enter received dollar amount for ${po.po_number} (PO total ${money(po.total_cents)}):`,
          ((po.total_cents / 2) / 100).toFixed(2),
        );
        if (entered === null) {
          setBusy(false);
          return;
        }
        partialCents = Math.round((Number.parseFloat(entered) || 0) * 100);
        if (partialCents <= 0) throw new Error("Received amount must be greater than $0.");
      }
      const { error } = await createSupabaseBrowserClient().rpc("gts_os_record_po_receipt", {
        target_organization_id: organizationId,
        target_purchase_order_id: poId,
        target_status: nextStatus,
        target_received_cents: partialCents,
      });
      if (error) throw new Error(error.message);
      setPurchaseOrders((prev) => prev.map((p) => (p.id === poId ? { ...p, status: nextStatus } : p)));
      const effectNote =
        nextStatus === "received" && po
          ? ` — ${money(po.total_cents)} is now recognized in project job costing pending supplier invoice reconciliation.`
          : nextStatus === "partially_received" && partialCents
            ? ` — ${money(partialCents)} is now recognized in project job costing; remaining balance stays in open commitments.`
            : nextStatus === "canceled"
              ? " — removed from open commitments and recognized costs."
              : " — active in open purchasing commitments.";
      setStatusMsg(`PO ${po?.po_number ?? ""} marked as ${nextStatus.replaceAll("_", " ")}${effectNote}`);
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
        <button type="button" role="tab" aria-selected={subTab === "docs"} className={`hub-nav-btn${subTab === "docs" ? " is-active" : ""}`} onClick={() => setSubTab("docs")}>
          12-Folder Docs
        </button>
        <button type="button" role="tab" aria-selected={subTab === "comms"} className={`hub-nav-btn${subTab === "comms" ? " is-active" : ""}`} onClick={() => setSubTab("comms")}>
          Client Log <em>{communications.length}</em>
        </button>
        {isAdmin && (
          <button type="button" role="tab" aria-selected={subTab === "team"} className={`hub-nav-btn${subTab === "team" ? " is-active" : ""}`} onClick={() => setSubTab("team")}>
            Team &amp; Roles <em>{teamList.length}</em>
          </button>
        )}
      </div>

      {subTab === "opportunities" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleCreateOpportunity}>
            <div className="step-panel-heading">
              <span className="team-kicker">NEW OPPORTUNITY</span>
              <div style={{ display: "flex", gap: "8px" }}>
                <button
                  type="button"
                  className={oppMode === "existing" ? "inline-primary" : "secondary-inline-btn"}
                  onClick={() => setOppMode("existing")}
                >
                  Existing Customer
                </button>
                <button
                  type="button"
                  className={oppMode === "prospect" ? "inline-primary" : "secondary-inline-btn"}
                  onClick={() => setOppMode("prospect")}
                >
                  New Prospect (Import on Award)
                </button>
              </div>
            </div>
            <div className="onboarding-grid">
              {oppMode === "existing" ? (
                <label className="onboarding-field">
                  <span>CUSTOMER</span>
                  <select value={oppCustomerId} onChange={(e) => setOppCustomerId(e.target.value)} required>
                    <option value="">Select customer…</option>
                    {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select>
                </label>
              ) : (
                <>
                  <label className="onboarding-field">
                    <span>PROSPECT COMPANY NAME</span>
                    <input value={prospectCompany} onChange={(e) => setProspectCompany(e.target.value)} placeholder="e.g. Banks County School District" required />
                  </label>
                  <label className="onboarding-field">
                    <span>BUSINESS CLASSIFICATION</span>
                    <select
                      value={prospectClassification}
                      onChange={(e) => setProspectClassification(normalizeBusinessClassification(e.target.value))}
                    >
                      {CUSTOMER_CLASSIFICATIONS.map((opt) => (
                        <option key={opt.code} value={opt.code}>{opt.singular}</option>
                      ))}
                    </select>
                  </label>
                  <label className="onboarding-field">
                    <span>PROSPECT CONTACT NAME</span>
                    <input value={prospectContact} onChange={(e) => setProspectContact(e.target.value)} placeholder="Primary contact" />
                  </label>
                  <label className="onboarding-field">
                    <span>PROSPECT EMAIL</span>
                    <input type="email" value={prospectEmail} onChange={(e) => setProspectEmail(e.target.value)} placeholder="contact@prospect.com" />
                  </label>
                  <label className="onboarding-field">
                    <span>PROSPECT PHONE</span>
                    <input value={prospectPhone} onChange={(e) => setProspectPhone(e.target.value)} placeholder="(770) 555-0199" />
                  </label>
                  <label className="onboarding-field field-wide">
                    <span>PROSPECT ADDRESS</span>
                    <input value={prospectAddress} onChange={(e) => setProspectAddress(e.target.value)} placeholder="Street, City, State ZIP" />
                  </label>
                </>
              )}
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
            <button
              type="submit"
              className="inline-primary"
              disabled={busy || (oppMode === "existing" ? !oppCustomerId : prospectCompany.trim().length < 2)}
            >
              {oppMode === "prospect" ? "Add Prospect Opportunity" : "Add Opportunity"}
            </button>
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
                <div key={po.id} style={{ display: "grid", gap: 8 }}>
                  <div className="pipeline-row">
                    <div>
                      <strong>{po.po_number} · {po.vendor_name}</strong>
                      <small>{money(po.total_cents)} · {po.description || "Materials"} · Ordered {po.order_date}</small>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                      {po.status !== "canceled" && (
                        <button
                          type="button"
                          className="secondary-inline-btn"
                          style={{ width: "auto" }}
                          disabled={busy}
                          onClick={() => {
                            if (invoicingPoId === po.id) {
                              setInvoicingPoId(null);
                            } else {
                              setInvoicingPoId(po.id);
                              setPoInvAmountDollars((po.total_cents / 100).toFixed(2));
                              setPoInvRef("");
                              setPoInvDueDate("");
                            }
                          }}
                        >
                          {invoicingPoId === po.id ? "Cancel Invoice" : "Record Supplier Invoice"}
                        </button>
                      )}
                      <select aria-label={`Status for ${po.po_number}`} value={po.status} disabled={busy} onChange={(e) => void handleUpdatePOStatus(po.id, e.target.value)}>
                        <option value="ordered">Ordered</option>
                        <option value="partially_received">Partially Received</option>
                        <option value="received">Received</option>
                        <option value="backordered">Backordered</option>
                        <option value="canceled">Canceled</option>
                      </select>
                    </div>
                  </div>
                  {invoicingPoId === po.id && (
                    <div className="pipeline-subcard" style={{ display: "grid", gap: 10 }}>
                      <span className="team-kicker">RECONCILE SUPPLIER INVOICE FOR {po.po_number} · {po.vendor_name}</span>
                      <div className="onboarding-grid">
                        <label className="onboarding-field">
                          <span>INVOICE AMOUNT ($) — NEGATIVE FOR CREDIT</span>
                          <input type="number" step="0.01" value={poInvAmountDollars} onChange={(e) => setPoInvAmountDollars(e.target.value)} />
                        </label>
                        <label className="onboarding-field">
                          <span>SUPPLIER INVOICE #</span>
                          <input value={poInvRef} onChange={(e) => setPoInvRef(e.target.value)} placeholder="INV-10492" />
                        </label>
                        <label className="onboarding-field">
                          <span>DUE DATE (OPTIONAL)</span>
                          <input type="date" value={poInvDueDate} onChange={(e) => setPoInvDueDate(e.target.value)} />
                        </label>
                      </div>
                      <div style={{ display: "flex", justifyContent: "flex-end" }}>
                        <button type="button" className="inline-primary" style={{ width: "auto" }} disabled={busy} onClick={() => void handleRecordPoInvoice(po)}>
                          Save Linked Supplier Invoice
                        </button>
                      </div>
                    </div>
                  )}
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

      {subTab === "docs" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleUploadProjectDoc}>
            <div className="step-panel-heading"><span className="team-kicker">UPLOAD TO 12-FOLDER PROJECT REPOSITORY</span></div>
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>PROJECT</span>
                <select value={selectedProjectId} onChange={(e) => setSelectedProjectId(e.target.value)} required>
                  <option value="">Select project…</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.project_code} — {p.proposal_title}</option>)}
                </select>
              </label>
              <label className="onboarding-field">
                <span>FOLDER (FIELD vs RESTRICTED)</span>
                <select value={docFolderCode} onChange={(e) => setDocFolderCode(e.target.value)}>
                  {PROJECT_JOB_FOLDERS.map((f) => (
                    <option key={f.code} value={f.code}>
                      {f.label} ({f.fieldAccessible ? "Field visible" : "Office / Restricted"})
                    </option>
                  ))}
                </select>
              </label>
              <label className="onboarding-field">
                <span>FILE (PDF / IMAGE)</span>
                <input type="file" accept=".pdf,image/*" onChange={(e) => setDocFile(e.target.files?.[0] ?? null)} required />
              </label>
            </div>
            <button type="submit" className="inline-primary" disabled={busy || !selectedProjectId || !docFile}>
              Upload to Project Folder
            </button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {projectDocs.map((doc) => {
                const folderMeta = PROJECT_JOB_FOLDERS.find((f) => f.code === doc.folder_code);
                return (
                  <div className="pipeline-row" key={doc.id}>
                    <div>
                      <strong>{doc.file_name}</strong>
                      <small>
                        {folderMeta?.label ?? doc.folder_code} · {doc.field_accessible ? "Field Accessible" : "Restricted (Office Only)"} ·{" "}
                        {Math.max(1, Math.round(doc.byte_size / 1024))} KB
                      </small>
                    </div>
                    <button type="button" className="secondary-inline-btn" onClick={() => void handleOpenProjectDoc(doc)}>
                      Open File
                    </button>
                  </div>
                );
              })}
              {projectDocs.length === 0 && (
                <div className="team-empty"><strong>No project documents uploaded for this job yet.</strong></div>
              )}
            </div>
          </section>
        </div>
      )}

      {subTab === "team" && isAdmin && (
        <section className="pipeline-section">
          <div className="step-panel-heading">
            <span className="team-kicker">EMPLOYEE ROLES &amp; ACCESS CONTROL (6-ROLE RBAC)</span>
            <span className="step-count">{teamList.length} ACTIVE</span>
          </div>
          <div className="manager-order-list">
            {teamList.map((member) => (
              <div className="pipeline-row" key={member.user_id}>
                <div>
                  <strong>{member.display_name}</strong>
                  <small>Current role: {member.role.replaceAll("_", " ")}</small>
                </div>
                <div className="pipeline-row-actions">
                  <select
                    aria-label={`Role for ${member.display_name}`}
                    value={member.role}
                    disabled={busy}
                    onChange={(e) => void handleUpdateMemberRole(member, e.target.value, true)}
                  >
                    <option value="admin">Admin / Executive</option>
                    <option value="account_manager">Account Manager</option>
                    <option value="project_manager">Project Manager</option>
                    <option value="service_manager">Service Manager</option>
                    <option value="billing_manager">Billing / Accounting</option>
                    <option value="technician">Field Technician</option>
                  </select>
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    disabled={busy}
                    onClick={() => {
                      if (window.confirm(`Deactivate ${member.display_name}'s access?`)) {
                        void handleUpdateMemberRole(member, member.role, false);
                      }
                    }}
                  >
                    Deactivate
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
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
