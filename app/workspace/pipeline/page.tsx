import Link from "next/link";
import { redirect } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import SovereignPipeline from "@/components/sovereign-pipeline";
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

export default async function WorkspacePipelinePage() {
  if (!isSupabaseConfigured()) {
    return (
      <PipelineNotice
        title="Connect the GTS database."
        body="Add the Supabase URL and publishable key to enable authenticated customer, estimate, project, and billing operations."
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

  // Check extended OS role grants (e.g., billing_manager) in addition to core Field role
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

  const canAccessPipeline = osRoles.has("admin") || osRoles.has("project_manager") || osRoles.has("billing_manager");
  if (!canAccessPipeline) {
    return (
      <PipelineNotice
        title="Commercial pipeline is restricted."
        body="Customer records, estimates, and billing review are limited to administrators, project managers, and billing managers."
      />
    );
  }

  const orgId = membership.organization_id;
  const [customersQ, estimatesQ, projectsQ, invoicesQ, recordsQ, teamQ] = await Promise.all([
    supabase.from("gts_os_customers").select("id,name,contact_name,contact_email,billing_address,payment_terms,tax_exempt").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_estimates").select("id,customer_id,estimate_number,site_name,site_location,scope,site_plan_required,status,tax_rate_bps,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_projects").select("id,customer_id,estimate_id,work_order_id,project_code,status,contract_base_cents,tax_rate_bps,operational_approved_at,billing_reviewed_at,created_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_os_invoices").select("id,project_id,customer_id,invoice_number,milestone_id,status,subtotal_cents,tax_cents,total_cents,paid_cents,balance_cents,due_on,issued_at").eq("organization_id", orgId).order("created_at", { ascending: false }),
    supabase.from("gts_field_records").select("id,work_order_id,phase,submitted_at,reviewed_at,closed_at").eq("organization_id", orgId),
    supabase.from("gts_field_members").select("user_id,role,display_name").eq("organization_id", orgId).eq("active", true),
  ]);

  if (customersQ.error || estimatesQ.error || projectsQ.error || invoicesQ.error) {
    return (
      <PipelineNotice
        title="Commercial tables are not migrated yet."
        body="Apply the GTS OS foundation and Sovereign vertical slice migrations in Supabase before using the authenticated commercial pipeline."
      />
    );
  }

  return (
    <SovereignPipeline
      organizationId={orgId}
      email={user.email ?? ""}
      displayName={membership.display_name}
      role={membership.role}
      canManageBilling={osRoles.has("admin") || osRoles.has("billing_manager")}
      canManageProjects={osRoles.has("admin") || osRoles.has("project_manager")}
      initialCustomers={(customersQ.data ?? []) as never[]}
      initialEstimates={(estimatesQ.data ?? []) as never[]}
      initialProjects={(projectsQ.data ?? []) as never[]}
      initialInvoices={(invoicesQ.data ?? []) as never[]}
      fieldRecords={(recordsQ.data ?? []) as never[]}
      team={(teamQ.data ?? []) as never[]}
    />
  );
}
