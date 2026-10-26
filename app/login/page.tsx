import { redirect } from "next/navigation";
import TeamLogin from "@/components/team-login";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string }> }) {
  if (!isSupabaseConfigured()) return <main className="setup-shell"><section><span className="auth-kicker">TEAM ACCESS / NOT CONFIGURED</span><h1>Secure access is ready for setup.</h1><p>Add the Supabase URL and publishable key, then apply the reviewed team workflow migration to enable sign-in.</p><a className="auth-submit setup-link" href="/demo">Open synthetic product demo <span>↗</span></a></section></main>;

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase.auth.getClaims();
  if (data?.claims) redirect("/workspace");
  const params = await searchParams;
  const issue = params.error === "link" ? "link" : undefined;
  return <TeamLogin issue={issue} />;
}
