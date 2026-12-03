import FieldConsole from "@/components/field-console";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { hasSupabaseSessionCookie, isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  let hasActiveSession = false;

  if (isSupabaseConfigured()) {
    try {
      const cookieStore = await cookies();
      if (hasSupabaseSessionCookie(cookieStore.getAll())) {
        const supabase = await createSupabaseServerClient();
        const { data } = await supabase.auth.getClaims();
        hasActiveSession = Boolean(data?.claims);
      }
    } catch {
      // Fall back safely to local prototype workspace if auth check cannot run offline
    }
  }

  if (hasActiveSession) {
    redirect("/workspace");
  }

  return <FieldConsole />;
}
