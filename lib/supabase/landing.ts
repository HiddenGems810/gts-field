import type { SupabaseClient } from "@supabase/supabase-js";

export type LandingRoute = "/workspace/pipeline" | "/workspace";

/**
 * Resolves the role-specific landing page for an authenticated GTS user:
 * - Administrators, Project Managers, and Billing Managers land in the Business Hub (/workspace/pipeline).
 * - Field Technicians land directly in Field Jobs (/workspace).
 */
export async function resolveAuthenticatedLanding(
  supabase: SupabaseClient,
  userId: string,
): Promise<LandingRoute> {
  try {
    const { data: membership } = await supabase
      .from("gts_field_members")
      .select("organization_id,role,active")
      .eq("user_id", userId)
      .eq("active", true)
      .maybeSingle();

    if (!membership) return "/workspace";

    const roles = new Set<string>([membership.role]);
    const { data: grants } = await supabase
      .from("gts_os_role_grants")
      .select("os_role")
      .eq("organization_id", membership.organization_id)
      .eq("user_id", userId)
      .eq("active", true);

    for (const row of (grants ?? []) as Array<{ os_role: string }>) {
      roles.add(row.os_role);
    }

    if (roles.has("admin") || roles.has("project_manager") || roles.has("billing_manager")) {
      return "/workspace/pipeline";
    }
    return "/workspace";
  } catch {
    return "/workspace";
  }
}
