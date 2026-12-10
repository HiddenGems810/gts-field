import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import Link from "next/link";
import { redirect } from "next/navigation";
import TeamWorkspace from "@/components/team-workspace";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type MemberRow = { organization_id: string; user_id: string; role: "technician" | "project_manager" | "admin"; display_name: string; active: boolean };
type WorkflowSnapshot = { requires_devices?: boolean; requires_coverage_photos?: boolean; requires_site_plan?: boolean; service_categories?: string[] };
type WorkOrderRow = { id: string; code: string; site_name: string; site_location: string; scope: string; assigned_to: string | null; scheduled_for: string | null; site_plan_required: boolean; status: "active" | "complete" | "cancelled"; workflow_snapshot?: WorkflowSnapshot | null };
type TeamRow = { user_id: string; role: MemberRow["role"]; display_name: string };

function WorkspaceMessage({ title, body, link = "/demo" }: { title: string; body: string; link?: string }) {
  return <main className="setup-shell"><div className="auth-theme"><ThemeToggle /></div><section><span className="auth-kicker">GTS FIELD / TEAM OPERATIONS</span><h1>{title}</h1><p>{body}</p><Link className="setup-link" href={link}>{link === "/login" ? "Return to sign in" : "Open GTS Field Preview"} <ArrowIcon /></Link></section></main>;
}

export default async function WorkspacePage() {
  if (!isSupabaseConfigured()) return <WorkspaceMessage title="Connect the GTS Field project." body="Add the project URL and publishable key, then apply the workflow migration to enable authenticated team operations." />;

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  const membershipQuery = await supabase.from("gts_field_members").select("organization_id,user_id,role,display_name,active").eq("user_id", user.id).maybeSingle();
  if (membershipQuery.error) return <WorkspaceMessage title="Team records are not ready." body="The GTS Field database migration has not been applied or the team service is unavailable. Ask the project administrator to check the Supabase migration state." />;

  let membership = membershipQuery.data as unknown as MemberRow | null;
  if (!membership) {
    const { error: inviteError } = await supabase.rpc("gts_field_claim_invite");
    if (inviteError) return <WorkspaceMessage title="Team access is pending setup." body="Your sign-in is valid, but the team invitation service is not available yet. Ask the GTS Field administrator to verify your invitation and database setup." link="/login" />;
    const refreshed = await supabase.from("gts_field_members").select("organization_id,user_id,role,display_name,active").eq("user_id", user.id).maybeSingle();
    if (refreshed.error) return <WorkspaceMessage title="Team records are not ready." body="The team workspace could not read its access record. Ask the project administrator to check the Supabase migration state." />;
    membership = refreshed.data as unknown as MemberRow | null;
  }

  if (!membership) return <WorkspaceMessage title="Your account is not on the GTS Field team." body={`Signed in as ${user.email ?? "your invited account"}. Ask a project administrator to add your role before opening work orders.`} link="/login" />;

  const [ordersQuery, teamQuery, projectsQuery] = await Promise.all([
    supabase.from("gts_field_work_orders").select("id,code,site_name,site_location,scope,assigned_to,scheduled_for,site_plan_required,status").eq("organization_id", membership.organization_id).order("updated_at", { ascending: false }),
    supabase.from("gts_field_members").select("user_id,role,display_name").eq("organization_id", membership.organization_id).eq("active", true),
    supabase.from("gts_os_projects").select("work_order_id,workflow_snapshot").eq("organization_id", membership.organization_id).not("work_order_id", "is", null),
  ]);
  if (ordersQuery.error || teamQuery.error) return <WorkspaceMessage title="Could not load the team workspace." body="Your access check passed, but the latest work order data could not be read. Refresh or ask the project administrator to inspect the service." link="/login" />;

  const snapshotByOrderId = new Map<string, WorkflowSnapshot>();
  for (const row of (projectsQuery.data ?? []) as Array<{ work_order_id: string | null; workflow_snapshot: WorkflowSnapshot | null }>) {
    if (row.work_order_id && row.workflow_snapshot && Object.keys(row.workflow_snapshot).length > 0) {
      snapshotByOrderId.set(row.work_order_id, row.workflow_snapshot);
    }
  }

  const enrichedOrders = ((ordersQuery.data ?? []) as unknown as WorkOrderRow[]).map((order) => ({
    ...order,
    workflow_snapshot: snapshotByOrderId.get(order.id) ?? null,
  }));

  return <TeamWorkspace
    userId={user.id}
    email={user.email ?? ""}
    organizationId={membership.organization_id}
    displayName={membership.display_name}
    role={membership.role}
    workOrders={enrichedOrders}
    team={(teamQuery.data ?? []) as unknown as TeamRow[]}
  />;
}
