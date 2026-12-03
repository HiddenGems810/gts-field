import FieldConsole from "@/components/field-console";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (isSupabaseConfigured()) {
    try {
      const cookieStore = await cookies();
      const hasAuthCookie = cookieStore.getAll().some((cookie) => cookie.name.startsWith("sb-"));
      if (hasAuthCookie) {
        const supabase = await createSupabaseServerClient();
        const { data } = await supabase.auth.getClaims();
        if (data?.claims) {
          redirect("/workspace");
        }
      }
    } catch {
      // Fall back safely to local prototype workspace if auth check cannot run offline
    }
  }

  return <FieldConsole />;
}
