import { createClient } from "npm:@supabase/supabase-js@2.118.0";

const settings = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };
const response = (message: string, ok = false, token?: string) =>
  Response.json({ ok, message, ...(token ? { token } : {}) }, { headers: { "Cache-Control": "no-store" } });

export function canInvite(memberRole: string, invitedRole: string) {
  return memberRole === "admin" || (memberRole === "project_manager" && invitedRole === "technician");
}

export async function handleInvite(request: Request) {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) return response("Sign in again before creating an invitation.");

  const url = Deno.env.get("SUPABASE_URL");
  const publicKey = Deno.env.get("SUPABASE_ANON_KEY");
  const secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !publicKey || !secret) return response("Invite links are temporarily unavailable.");

  const scoped = createClient(url, publicKey, {
    ...settings,
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data: { user }, error: authError } = await scoped.auth.getUser(token);
  if (authError || !user) return response("Sign in again before creating an invitation.");

  const body = await request.json().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  const name = typeof body?.displayName === "string" ? body.displayName.trim() : "";
  const role = body?.role;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !name || name.length > 120 ||
    (role !== "admin" && role !== "project_manager" && role !== "technician")) {
    return response("Enter a valid work email, name, and team role.");
  }

  const { data: member, error: memberError } = await scoped.from("gts_field_members")
    .select("organization_id, role").eq("user_id", user.id).eq("active", true).maybeSingle();
  if (memberError) return response("Team permissions could not be checked. Try again.");
  if (!member || !canInvite(member.role, role)) return response("Your team role cannot create this invitation.");

  const admin = createClient(url, secret, settings);
  const { data: recorded, error: insertError } = await scoped.from("gts_field_invites")
    .insert({ organization_id: member.organization_id, email, display_name: name, role })
    .select("id").single();
  let inviteId = recorded?.id as string | undefined;
  if (insertError) {
    const { data: pending, error } = await scoped.from("gts_field_invites").select("id, role")
      .eq("organization_id", member.organization_id).eq("email", email)
      .is("accepted_at", null).gt("expires_at", new Date().toISOString()).limit(2);
    if (error || !pending?.length) return response("The invitation could not be recorded. Try again.");
    if (pending.length !== 1 || pending[0].role !== role) {
      return response("This email has a pending invitation. Use the original role to create a replacement link.");
    }
    inviteId = pending[0].id;
  }
  if (!inviteId) return response("The invitation could not be recorded. Try again.");

  const { data: other, error: scopeError } = await admin.from("gts_field_invites").select("id")
    .eq("email", email).neq("organization_id", member.organization_id)
    .is("accepted_at", null).gt("expires_at", new Date().toISOString()).limit(1);
  if (scopeError || other?.length) return response("A link cannot be created for this email. Contact your GTS Field administrator.");

  // GoTrue can regenerate an invite for any unconfirmed user. Only do so
  // for accounts provisioned by this exact invitation.
  const lookup = new URL("/auth/v1/admin/users", url);
  lookup.searchParams.set("filter", email);
  lookup.searchParams.set("per_page", "100");
  const accounts = await fetch(lookup, { headers: { apikey: secret, Authorization: `Bearer ${secret}` } });
  if (!accounts.ok) return response("The invitation was saved, but account access could not be checked. Try again.");
  const { users } = await accounts.json();
  if (!Array.isArray(users) || users.length >= 100) return response("The invitation was saved, but account access could not be checked.");
  const existing = users.find((account) => account.email?.toLowerCase() === email);
  if (existing && (existing.email_confirmed_at || existing.app_metadata?.gts_invite_id !== inviteId)) {
    return response("The invitation was recorded. Ask this person to sign in with their existing account.", true);
  }
  if (!existing) {
    const { error } = await admin.auth.admin.createUser({ email, app_metadata: { gts_invite_id: inviteId } });
    if (error) return response("The invitation was saved, but the account could not be prepared. Try again.");
  }

  const { data: link, error } = await admin.auth.admin.generateLink({ type: "invite", email });
  const hash = link?.properties?.hashed_token;
  if (error || !hash || link.user.app_metadata.gts_invite_id !== inviteId) {
    return response("The invitation was saved, but a link could not be created. Try again.");
  }
  return response("Invite link ready. Share it privately with the recipient.", true, hash);
}

if (import.meta.main) Deno.serve((request) =>
  handleInvite(request).catch(() => response("Invite links are temporarily unavailable. Try again.")));
