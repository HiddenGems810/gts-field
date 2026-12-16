import Link from "next/link";
import { redirect } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import SovereignPipeline from "@/components/sovereign-pipeline";
import { DEFAULT_SERVICE_TEMPLATES, type ServiceTemplate } from "@/lib/proposals";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type MemberRow = {
  organization_id: string;
  user_id: string;
  role: "technician" | "project_manager" | "admin";
  display_name: string;
  active: boolean;
};

function PipelineNotice({ title, body, href = "/workspace", cta = "Back to Field Workspace" }: { title: string; body: string; href?: string; cta?: string }) {
  return (
    <main className="setup-shell">
      <div className="auth-theme"><ThemeToggle /></div>
      <section>
        <span className="auth-kicker">GTS SOVEREIGN / COMMERCIAL PIPELINE</span>
        <h1>{title}</h1>
        <p>{body}</p>
        <Link className="setup-link" href={href}>{cta} <ArrowIcon /></Link>
      </section>
    </main>
  );
}

export default async function WorkspacePipelinePage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  if (!isSupabaseConfigured()) {
    return (
      <PipelineNotice
        title="Connect the GTS database."
        body="Add the Supabase URL and publishable key to enable authenticated customer, proposal, project, and billing operations."
        href="/demo"
        cta="Open GTS Field Preview"
      />
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  const membershipQuery = await supabase
    .from("gts_field_members")
    .select("organization_id,user_id,role,display_name,active")
    .eq("user_id", user.id)
    .eq("active", true)
    .maybeSingle();

  const membership = membershipQuery.data as unknown as MemberRow | null;
  if (membershipQuery.error || !membership) {
    return (
      <PipelineNotice
        title="Team access required."
        body="Your account does not have an active organization membership. Contact your GTS administrator."
        href="/login"
        cta="Return to sign in"
      />
    );
  }

  const roleGrantQuery = await supabase
    .from("gts_os_role_grants")
    .select("os_role")
    .eq("organization_id", membership.organization_id)
    .eq("user_id", user.id)
    .eq("active", true);

  const osRoles = new Set<string>([
    membership.role,
    ...((roleGrantQuery.data ?? []) as Array<{ os_role: string }>).map((row) => row.os_role),
  ]);

  const canAccessPipeline =
    osRoles.has("admin") ||
    osRoles.has("executive") ||
    osRoles.has("project_manager") ||
    osRoles.has("service_manager") ||
    osRoles.has("account_manager") ||
    osRoles.has("billing_manager");
  if (!canAccessPipeline) {
    return (
      <PipelineNotice
        title="Commercial pipeline is restricted."
        body="Customer records, proposals, and billing review are limited to administrators, project managers, and billing managers."
      />
    );
  }

  const orgId = membership.organization_id;
  // Seed configurable default templates for this organization if none exist yet (safe no-op if already seeded)
  await supabase.rpc("gts_os_ensure_default_service_templates", { target_organization_id: orgId });

  const [
    customersQ,
    estimatesQ,
    docsQ,
    projectsQ,
    invoicesQ,
    recordsQ,
    teamQ,
    templatesQ,
    shiftsQ,
    leavesQ,
    availQ,
    serviceQ,
    empsQ,
    oppsQ,
    milestonesQ,
    posQ,
    matReqsQ,
    cosQ,
    commsQ,
    expensesQ,
    agreementsQ,
    inventoryQ,
    timeEntriesQ,
    locationsQ,
    shiftTasksQ,
    custAuthDocsQ,
  ] = await Promise.all([
    supabase.from("gts_os_customers").select("id,name,contact_name,contact_email,billing_address,payment_terms,tax_exempt,account_tier,business_classification,master_agreement_ref,status,archived_at,archive_reason,merged_into_customer_id,version").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_estimates").select("id,customer_id,estimate_number,title,site_name,site_location,scope,site_plan_required,status,entry_mode,service_categories,revenue_classification,pricing_mode,subtotal_cents,tax_rate_bps,tax_cents,total_cents,tax_treatment,billing_terms,milestones,revision_number,accepted_document_id,approved_by_customer,acceptance_source,primary_location_id,location_ids,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_proposal_documents").select("id,estimate_id,revision_number,file_name,byte_size,sha256_hex,object_path,scan_status,is_accepted_revision,created_at").eq("organization_id", orgId).order("revision_number", { ascending: false }),
    supabase.from("gts_os_projects").select("id,customer_id,estimate_id,work_order_id,project_code,proposal_title,service_categories,revenue_classification,workflow_snapshot,accepted_document_id,status,contract_base_cents,tax_rate_bps,tax_treatment,tax_cents,milestones,operational_approved_at,billing_reviewed_at,primary_location_id,location_ids,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_invoices").select("id,project_id,customer_id,invoice_number,milestone_id,status,subtotal_cents,tax_cents,total_cents,paid_cents,balance_cents,due_on,issued_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_field_records").select("id,work_order_id,phase,submitted_at,reviewed_at,closed_at").eq("organization_id", orgId),
    supabase.from("gts_field_members").select("user_id,role,display_name").eq("organization_id", orgId).eq("active", true),
    supabase.from("gts_os_service_templates").select("code,name,description,default_revenue_category,requires_devices,requires_coverage_photos,requires_site_plan").eq("organization_id", orgId).eq("active", true).order("name"),
    supabase.from("gts_os_shifts").select("id,employee_id,project_id,service_request_id,location_id,work_order_code,shift_date,start_time,end_time,status,assignment_type,confirmation_status,crew_label,notes,assignment_group_id").eq("organization_id", orgId).order("shift_date", { ascending: true }),
    supabase.from("gts_os_leave_requests").select("id,employee_id,start_date,end_date,reason,status").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_employee_availability").select("id,user_id,unavailable_date,all_day,reason").eq("organization_id", orgId),
    supabase.from("gts_os_service_requests").select("id,customer_id,location_id,ticket_number,title,description,severity,site_address,assigned_to,scheduled_for,is_warranty,billable,return_visit_required,status,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_employees").select("id,user_id").eq("organization_id", orgId),
    supabase.from("gts_os_opportunities").select("id,customer_id,title,description,estimated_value_cents,anticipated_award_date,follow_up_date,status,prospect_business_classification,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_project_milestones").select("id,project_id,sort_order,code,label,completed,completed_by_name,completed_at").eq("organization_id", orgId).order("sort_order", { ascending: true }),
    supabase.from("gts_os_purchase_orders").select("id,project_id,vendor_name,po_number,description,total_cents,order_date,expected_delivery_date,status").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_material_requests").select("id,project_id,requested_by_name,item_description,quantity,needed_by,status").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_change_orders").select("id,project_id,co_number,title,reason,amount_cents,status,approved_by").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_communications").select("id,customer_id,project_id,channel,recipient_email,subject,body,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_expenses").select("id,project_id,category,vendor,description,amount_cents,incurred_on,invoice_ref,due_date,payment_status,amount_paid_cents,paid_at,receipt_object_path,receipt_file_name").eq("organization_id", orgId).order("incurred_on", { ascending: false }),
    supabase.from("gts_os_service_agreements").select("id,customer_id,title,cadence,next_service_date,annual_value_cents,status").eq("organization_id", orgId).order("next_service_date", { ascending: true }),
    supabase.from("gts_os_inventory_items").select("id,sku,name,category,qty_on_hand,reorder_point,unit_cost_cents,warehouse_location").eq("organization_id", orgId).order("sku", { ascending: true }),
    supabase.from("gts_os_time_entries").select("id,employee_id,user_id,project_id,work_order_id,service_request_id,entry_type,job_reference,work_date,clock_in_at,clock_out_at,computed_minutes,status,location_consent_recorded").eq("organization_id", orgId).order("clock_in_at", { ascending: false }).limit(250),
    supabase.from("gts_os_customer_locations").select("id,customer_id,location_code,label,address,city,state,postal_code,billing_entity_name,billing_exception_notes,site_contact_name,site_contact_phone,site_contact_email,site_notes,is_primary,active").eq("organization_id", orgId).order("location_code", { ascending: true }),
    supabase.from("gts_os_shift_tasks").select("id,assignment_group_id,assigned_employee_id,description,sort_order,is_completed,completed_at,completed_by_user_id,completed_by_employee_id,completed_by_name,revision,is_archived,created_at,updated_at").eq("organization_id", orgId).eq("is_archived", false).order("sort_order", { ascending: true }),
    supabase.from("gts_os_customer_auth_docs").select("id,estimate_id,project_id,doc_type,po_number,contract_ref,date_received,revision_number,object_path,file_name,byte_size,sha256_hex,notes,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
  ]);

  if (customersQ.error || estimatesQ.error || projectsQ.error || invoicesQ.error) {
    return (
      <PipelineNotice
        title="Commercial tables are not migrated yet."
        body="Apply the GTS OS foundation and Service-Agnostic Proposal migrations in Supabase before using the authenticated commercial pipeline."
      />
    );
  }

  const serviceTemplates = ((templatesQ.data ?? []) as ServiceTemplate[]).length > 0
    ? (templatesQ.data as ServiceTemplate[])
    : DEFAULT_SERVICE_TEMPLATES;

  const userByEmp = new Map<string, string>();
  const empByUser = new Map<string, string>();
  for (const row of (empsQ.data ?? []) as Array<{ id: string; user_id: string | null }>) {
    if (row.user_id) {
      userByEmp.set(row.id, row.user_id);
      empByUser.set(row.user_id, row.id);
    }
  }

  const params = await searchParams;
  const rawSection = params?.section ?? "";
  const validSections = new Set(["home", "schedule", "proposals", "jobs", "ops", "service", "customers", "billing", "finance"]);
  const initialSection = (validSections.has(rawSection) ? rawSection : "home") as
    | "home"
    | "schedule"
    | "proposals"
    | "jobs"
    | "ops"
    | "service"
    | "customers"
    | "billing"
    | "finance";

  return (
    <SovereignPipeline
      organizationId={orgId}
      email={user.email ?? ""}
      displayName={membership.display_name}
      role={membership.role}
      initialSection={initialSection}
      canManageBilling={osRoles.has("admin") || osRoles.has("executive") || osRoles.has("billing_manager")}
      canManageProjects={osRoles.has("admin") || osRoles.has("executive") || osRoles.has("project_manager") || osRoles.has("service_manager") || osRoles.has("account_manager")}
      serviceTemplates={serviceTemplates}
      initialCustomers={(customersQ.data ?? []) as never[]}
      initialProposals={(estimatesQ.data ?? []) as never[]}
      initialDocuments={(docsQ.data ?? []) as never[]}
      initialProjects={(projectsQ.data ?? []) as never[]}
      initialInvoices={(invoicesQ.data ?? []) as never[]}
      initialShifts={((shiftsQ.data ?? []) as Array<Record<string, unknown>>).map((s) => ({ ...s, user_id: userByEmp.get(String(s.employee_id)) ?? null })) as never[]}
      initialLeaveRequests={((leavesQ.data ?? []) as Array<Record<string, unknown>>).map((l) => ({ ...l, user_id: userByEmp.get(String(l.employee_id)) ?? null })) as never[]}
      initialAvailability={(availQ.data ?? []) as never[]}
      initialServiceCalls={(serviceQ.data ?? []) as never[]}
      initialOpportunities={(oppsQ.data ?? []) as never[]}
      initialMilestones={(milestonesQ.data ?? []) as never[]}
      initialPurchaseOrders={(posQ.data ?? []) as never[]}
      initialMaterialRequests={(matReqsQ.data ?? []) as never[]}
      initialChangeOrders={(cosQ.data ?? []) as never[]}
      initialCommunications={(commsQ.data ?? []) as never[]}
      initialExpenses={(expensesQ.data ?? []) as never[]}
      initialAgreements={(agreementsQ.data ?? []) as never[]}
      initialInventory={(inventoryQ.data ?? []) as never[]}
      initialTimeEntries={((timeEntriesQ.data ?? []) as Array<Record<string, unknown>>).map((t) => ({ ...t, user_id: t.user_id ?? userByEmp.get(String(t.employee_id)) ?? null })) as never[]}
      initialLocations={(locationsQ.data ?? []) as never[]}
      initialShiftTasks={(shiftTasksQ.error ? [] : (shiftTasksQ.data ?? [])) as never[]}
      initialCustomerAuthDocs={(custAuthDocsQ.error ? [] : (custAuthDocsQ.data ?? [])) as never[]}
      fieldRecords={(recordsQ.data ?? []) as never[]}
      team={((teamQ.data ?? []) as Array<{ user_id: string; role: string; display_name: string }>).map((m) => ({ ...m, employee_id: empByUser.get(m.user_id) ?? null })) as never[]}
    />
  );
}
