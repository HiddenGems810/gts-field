import Link from "next/link";
import { redirect } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import ClientPortalView, { type PortalSnapshot } from "@/components/omega/ClientPortalView";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function ClientPortalPage() {
  if (!isSupabaseConfigured()) {
    return (
      <main className="setup-shell">
        <div className="auth-theme"><ThemeToggle /></div>
        <section>
          <span className="auth-kicker">GTS CLIENT PORTAL</span>
          <h1>Client Portal Unavailable</h1>
          <p>Connect Supabase to enable secure authenticated client portal access.</p>
          <Link className="setup-link" href="/login">Return to Sign In</Link>
        </section>
      </main>
    );
  }

  const supabase = await createSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  const { data, error } = await supabase.rpc("gts_os_client_portal_overview");
  if (error || !data) {
    return (
      <main className="setup-shell">
        <div className="auth-theme"><ThemeToggle /></div>
        <section>
          <span className="auth-kicker">GTS CLIENT PORTAL</span>
          <h1>Client Portal Access Required</h1>
          <p>
            Your account ({user.email}) is not currently assigned to an active customer portal profile.
            Contact Georgia Technology Systems to activate your client portal invitation, or return to the employee workspace.
          </p>
          <div style={{ display: "flex", gap: "12px", flexWrap: "wrap", marginTop: "16px" }}>
            <Link className="setup-link" href="/workspace">Employee Workspace</Link>
            <Link className="setup-link" href="/login">Switch Account</Link>
          </div>
        </section>
      </main>
    );
  }

  return <ClientPortalView snapshot={data as PortalSnapshot} userEmail={user.email ?? ""} />;
}
