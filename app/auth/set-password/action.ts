"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function setInvitePassword(_message: string, form: FormData): Promise<string> {
  const password = form.get("password");
  if (typeof password !== "string" || password.length < 12 || new TextEncoder().encode(password).length > 72) {
    return "Use at least 12 characters and at most 72 UTF-8 bytes.";
  }
  if (password !== form.get("confirm")) return "The passwords do not match.";
  const cookieStore = await cookies();
  if (!cookieStore.has("gts-invite-password")) return "This setup session expired. Contact your team administrator.";
  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || user?.id !== cookieStore.get("gts-invite-password")?.value) {
    return "This setup session expired. Contact your team administrator.";
  }
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return "Your password could not be saved. Try a different password or try again shortly.";
  cookieStore.set("gts-invite-password", "", { path: "/auth/set-password", maxAge: 0 });
  redirect("/workspace");
}
