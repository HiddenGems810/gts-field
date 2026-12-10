"use server";

import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function sendTeamInvitation(form: FormData): Promise<{ ok: boolean; message: string; link?: string }> {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.functions.invoke("create-team-invite", {
    body: { email: form.get("email"), displayName: form.get("display_name"), role: form.get("role") },
  });
  if (error || typeof data?.message !== "string") {
    return { ok: false, message: "Invite links are temporarily unavailable. Try again." };
  }
  if (data.ok !== true || typeof data.token !== "string") {
    return { ok: data.ok === true, message: data.message };
  }

  const link = new URL("https://gts-field-one.vercel.app/auth/accept-invite");
  link.hash = new URLSearchParams({ token: data.token }).toString();
  return { ok: true, message: data.message, link: link.href };
}
