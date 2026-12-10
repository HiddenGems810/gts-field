import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import TeamLogin from "@/components/team-login";
import { hasSupabaseSessionCookie, isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string }> }) {
  if (!isSupabaseConfigured()) return <main className="setup-shell"><div className="auth-theme"><ThemeToggle /></div><section><span className="auth-kicker">TEAM ACCESS / NOT CONFIGURED</span><h1>Secure access is ready for setup.</h1><p>Add the Supabase URL and publishable key, then apply the team workflow migration to enable sign-in.</p><a className="auth-submit setup-link" href="/demo">Open GTS Field Preview <span><ArrowIcon /></span></a></section></main>;

  let hasActiveSession = false;
  try {
    const cookieStore = await cookies();
    if (hasSupabaseSessionCookie(cookieStore.getAll())) {
      const supabase = await createSupabaseServerClient();
      const { data } = await supabase.auth.getClaims();
      hasActiveSession = Boolean(data?.claims);
    }
  } catch {
    // Allow login screen to render cleanly if Supabase check fails
  }

  if (hasActiveSession) redirect("/workspace");
  const params = await searchParams;
  const issue = params.error === "link" ? "link" : undefined;
  return <TeamLogin issue={issue} />;
}
