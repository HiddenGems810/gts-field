import Link from "next/link";
import { redirect } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import ClientPortalView, { type PortalSnapshot } from "@/components/omega/ClientPortalView";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type AdminPortalSnapshot = PortalSnapshot & {
  admin_preview?: boolean;
  available_customers?: Array<{ id: string; name: string }>;
};

export default async function ClientPortalPage({
  searchParams,
}: {
  searchParams: Promise<{ customerId?: string }>;
}) {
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

  const params = await searchParams;
  const requestedCustomerId = params?.customerId?.trim() || null;

  // 1. Check standard external client portal membership first
  const portalRes = await supabase.rpc("gts_os_client_portal_overview");
  if (!portalRes.error && portalRes.data) {
    return <ClientPortalView snapshot={portalRes.data as PortalSnapshot} userEmail={user.email ?? ""} />;
  }

  // 2. Allow active organization administrators to access /portal for any customer in their org
  const adminRes = await supabase.rpc("gts_os_admin_portal_preview", {
    target_customer_id: requestedCustomerId,
  });

  if (!adminRes.error && adminRes.data) {
    const snap = adminRes.data as AdminPortalSnapshot;
    const customers = snap.available_customers ?? [];
    return (
      <>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "10px 20px",
            borderBottom: "1px solid var(--line)",
            background: "var(--surface-2, var(--panel))",
            fontSize: 13,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <span className="step-count">ADMIN PORTAL ACCESS</span>
            <span>
              Viewing Client Portal as: <strong>{snap.customer?.name ?? "Customer"}</strong>
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {customers.length > 1 && (
              <form method="get" action="/portal" style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <select
                  name="customerId"
                  defaultValue={snap.customer?.id ?? ""}
                  aria-label="Switch customer portal preview"
                  style={{ minHeight: 32, padding: "4px 8px", fontSize: 12.5 }}
                >
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
                <button type="submit" className="secondary-inline-btn" style={{ width: "auto", minHeight: 32, padding: "4px 10px", fontSize: 12 }}>
                  Switch
                </button>
              </form>
            )}
            <Link className="secondary-inline-btn" href="/workspace/pipeline" style={{ width: "auto", minHeight: 32, padding: "4px 10px", fontSize: 12 }}>
              ← Business Hub
            </Link>
          </div>
        </div>
        <ClientPortalView snapshot={snap} userEmail={user.email ?? ""} />
      </>
    );
  }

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
