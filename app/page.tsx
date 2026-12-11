import FieldConsole from "@/components/field-console";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { hasSupabaseSessionCookie, isSupabaseConfigured } from "@/lib/supabase/config";
import { resolveAuthenticatedLanding } from "@/lib/supabase/landing";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ code?: string; token_hash?: string; type?: string }>;
}) {
  const params = await searchParams;
  if (params.code) {
    redirect(`/auth/callback?code=${encodeURIComponent(params.code)}&next=/auth/set-password`);
  }
  if (params.token_hash && (params.type === "recovery" || params.type === "invite")) {
    redirect(
      `/auth/callback?token_hash=${encodeURIComponent(params.token_hash)}&type=${encodeURIComponent(params.type)}`,
    );
  }

  let landingTarget: string | null = null;

  if (isSupabaseConfigured()) {
    try {
      const cookieStore = await cookies();
      if (hasSupabaseSessionCookie(cookieStore.getAll())) {
        const supabase = await createSupabaseServerClient();
        const { data: { user } } = await supabase.auth.getUser();
        if (user) {
          landingTarget = await resolveAuthenticatedLanding(supabase, user.id);
        }
      }
    } catch {
      // Fall back safely to local prototype workspace if auth check cannot run offline
    }
    if (landingTarget) {
      redirect(landingTarget);
    }
    redirect("/login");
  }

  return <FieldConsole />;
}
