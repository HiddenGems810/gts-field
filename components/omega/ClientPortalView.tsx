"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export type PortalSnapshot = {
  organization_id: string;
  customer: {
    id: string;
    name: string;
    contact_name: string;
    payment_terms: string;
    restricted_locations: boolean;
  };
  locations?: Array<{ id: string; location_code: string; label: string; address: string }>;
  projects: Array<{ id: string; code: string; title: string; status: string; site_name: string; site_location: string; created_at: string }>;
  proposals: Array<{ id: string; estimate_number: string; title: string; status: string; total_cents: number; billing_terms: string; created_at: string }>;
  invoices: Array<{ id: string; invoice_number: string; status: string; total_cents: number; paid_cents?: number; balance_cents?: number; due_on: string | null; created_at: string }>;
  documents: Array<{ id: string; project_id: string; folder_code: string; file_name: string; object_path?: string; created_at: string }>;
  service_calls: Array<{ id: string; ticket_number: string; title: string; severity: string; status: string; site_address: string; created_at: string }>;
};

function money(cents: number) {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format((cents || 0) / 100);
}

export default function ClientPortalView({ snapshot, userEmail }: { snapshot: PortalSnapshot; userEmail: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"overview" | "projects" | "invoices" | "documents" | "service">("overview");
  const [serviceCalls, setServiceCalls] = useState(snapshot.service_calls);
  const [title, setTitle] = useState("");
  const [selectedLocationId, setSelectedLocationId] = useState(snapshot.locations?.[0]?.id ?? "");
  const [address, setAddress] = useState(snapshot.locations?.[0]?.address ?? "");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const openBalanceCents = snapshot.invoices
    .filter((i) => i.status !== "paid" && i.status !== "void")
    .reduce((sum, i) => sum + (i.balance_cents ?? i.total_cents ?? 0), 0);

  async function handleDownloadDocument(doc: PortalSnapshot["documents"][number]) {
    if (!doc.object_path) return;
    setErr(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.storage.from("gts-project-docs").createSignedUrl(doc.object_path, 300);
      if (error || !data?.signedUrl) throw new Error(error?.message || "Could not open document.");
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not open shared document.");
    }
  }

  async function handleSignOut() {
    const supabase = createSupabaseBrowserClient();
    await supabase.auth.signOut();
    router.push("/login");
  }

  async function handleSubmitService(e: FormEvent) {
    e.preventDefault();
    if (!title.trim() || !description.trim()) return;
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data, error } = await supabase.rpc("gts_os_client_submit_service_request", {
        target_title: title.trim(),
        target_description: description.trim(),
        target_site_address: address.trim(),
        target_location_id: selectedLocationId || null,
      });
      if (error) throw new Error(error.message);
      const res = data as { service_request_id: string; ticket_number: string };
      setServiceCalls((prev) => [
        {
          id: res.service_request_id,
          ticket_number: res.ticket_number,
          title: title.trim(),
          severity: "standard",
          status: "open",
          site_address: address.trim(),
          created_at: new Date().toISOString(),
        },
        ...prev,
      ]);
      setTitle("");
      setAddress("");
      setDescription("");
      setMsg(`Service request ${res.ticket_number} submitted. Our team will follow up shortly.`);
    } catch (ex) {
      setErr(ex instanceof Error ? ex.message : "Could not submit service request.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="team-shell" style={{ maxWidth: "1120px", margin: "0 auto", padding: "24px 20px 64px" }}>
      <header style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px", paddingBottom: "20px", borderBottom: "1px solid var(--border)" }}>
        <div>
          <span className="team-kicker">GEORGIA TECHNOLOGY SYSTEMS · CLIENT PORTAL</span>
          <h1 style={{ margin: "4px 0 0", fontSize: "1.6rem" }}>{snapshot.customer.name}</h1>
          <p style={{ margin: "4px 0 0", color: "var(--muted)", fontSize: "0.9rem" }}>
            Signed in as {userEmail} · {snapshot.customer.restricted_locations ? "Location-Scoped Access" : "Account-Wide Access"}
          </p>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
          <ThemeToggle />
          <button type="button" className="inline-secondary" onClick={() => void handleSignOut()}>
            Sign Out
          </button>
        </div>
      </header>

      <nav style={{ display: "flex", gap: "8px", flexWrap: "wrap", margin: "20px 0" }} aria-label="Client portal sections">
        {(
          [
            ["overview", "Overview"],
            ["projects", `Projects (${snapshot.projects.length})`],
            ["invoices", `Invoices (${snapshot.invoices.length})`],
            ["documents", `Shared Documents (${snapshot.documents.length})`],
            ["service", `Service Requests (${serviceCalls.length})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={tab === id ? "inline-primary" : "inline-secondary"}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </nav>

      {tab === "overview" && (
        <div className="hub-stack">
          <div className="onboarding-grid">
            <div className="omega-kpi">
              <span>ACTIVE PROJECTS</span>
              <strong>{snapshot.projects.length}</strong>
            </div>
            <div className="omega-kpi">
              <span>PROPOSALS</span>
              <strong>{snapshot.proposals.length}</strong>
            </div>
            <div className="omega-kpi">
              <span>OPEN INVOICE BALANCE</span>
              <strong>{money(openBalanceCents)}</strong>
            </div>
            <div className="omega-kpi">
              <span>OPEN SERVICE TICKETS</span>
              <strong>{serviceCalls.filter((s) => s.status !== "completed" && s.status !== "closed").length}</strong>
            </div>
          </div>

          <section className="pipeline-section">
            <div className="step-panel-heading"><span className="team-kicker">RECENT PROPOSALS</span></div>
            <div className="manager-order-list">
              {snapshot.proposals.map((p) => (
                <div className="pipeline-row" key={p.id}>
                  <div>
                    <strong>{p.estimate_number} · {p.title}</strong>
                    <small>{p.billing_terms} · Status: {p.status.toUpperCase()}</small>
                  </div>
                  <span className="step-count">{money(p.total_cents)}</span>
                </div>
              ))}
              {snapshot.proposals.length === 0 && (
                <div className="team-empty"><strong>No shared proposals yet.</strong></div>
              )}
            </div>
          </section>
        </div>
      )}

      {tab === "projects" && (
        <section className="pipeline-section">
          <div className="manager-order-list">
            {snapshot.projects.map((p) => (
              <div className="pipeline-row" key={p.id}>
                <div>
                  <strong>{p.code} · {p.title}</strong>
                  <small>{p.site_name} — {p.site_location}</small>
                </div>
                <span className="step-count">{p.status.toUpperCase()}</span>
              </div>
            ))}
            {snapshot.projects.length === 0 && <div className="team-empty"><strong>No active projects yet.</strong></div>}
          </div>
        </section>
      )}

      {tab === "invoices" && (
        <section className="pipeline-section">
          <div className="manager-order-list">
            {snapshot.invoices.map((i) => (
              <div className="pipeline-row" key={i.id}>
                <div>
                  <strong>{i.invoice_number}</strong>
                  <small>
                    {i.due_on ? `Due ${i.due_on}` : "Standard terms"} · {i.status.toUpperCase()}
                    {(i.paid_cents ?? 0) > 0 ? ` · Paid ${money(i.paid_cents ?? 0)} of ${money(i.total_cents)}` : ""}
                  </small>
                </div>
                <span className="step-count">
                  {i.status === "paid" ? "PAID" : `Bal: ${money(i.balance_cents ?? i.total_cents)}`}
                </span>
              </div>
            ))}
            {snapshot.invoices.length === 0 && <div className="team-empty"><strong>No invoices issued yet.</strong></div>}
          </div>
        </section>
      )}

      {tab === "documents" && (
        <section className="pipeline-section">
          <div className="manager-order-list">
            {snapshot.documents.map((d) => (
              <div className="pipeline-row" key={d.id}>
                <div>
                  <strong>{d.file_name}</strong>
                  <small>Folder: {d.folder_code.replaceAll("_", " ")}</small>
                </div>
                {d.object_path ? (
                  <button type="button" className="secondary-inline-btn" onClick={() => void handleDownloadDocument(d)}>
                    View / Download ↗
                  </button>
                ) : (
                  <span className="step-count">SHARED</span>
                )}
              </div>
            ))}
            {snapshot.documents.length === 0 && (
              <div className="team-empty">
                <strong>No shared documents yet.</strong>
                <p>Closeout reports, approved drawings, and warranties shared by Georgia Technology Systems will appear here.</p>
              </div>
            )}
          </div>
        </section>
      )}

      {tab === "service" && (
        <div className="hub-stack">
          <form className="pipeline-form" onSubmit={handleSubmitService}>
            <div className="step-panel-heading"><span className="team-kicker">SUBMIT A SERVICE REQUEST</span></div>
            {err && <p className="form-message" role="alert">{err}</p>}
            {msg && <p className="form-message" role="status">{msg}</p>}
            <div className="onboarding-grid">
              <label className="onboarding-field">
                <span>ISSUE SUMMARY</span>
                <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Rear door card reader offline" required minLength={3} maxLength={160} />
              </label>
              {(snapshot.locations?.length ?? 0) > 0 && (
                <label className="onboarding-field">
                  <span>SERVICE LOCATION</span>
                  <select
                    value={selectedLocationId}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setSelectedLocationId(nextId);
                      const loc = snapshot.locations?.find((l) => l.id === nextId);
                      if (loc) setAddress(loc.address);
                    }}
                  >
                    <option value="">General / Unspecified Location</option>
                    {snapshot.locations?.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.location_code} — {l.label}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label className="onboarding-field">
                <span>SITE / LOCATION ADDRESS</span>
                <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Building or location address" maxLength={240} />
              </label>
            </div>
            <label className="onboarding-field">
              <span>DETAILS</span>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} placeholder="Describe the issue and best onsite contact..." required minLength={5} maxLength={2000} />
            </label>
            <button type="submit" className="inline-primary" disabled={busy}>
              Submit Service Request →
            </button>
          </form>

          <section className="pipeline-section">
            <div className="manager-order-list">
              {serviceCalls.map((s) => (
                <div className="pipeline-row" key={s.id}>
                  <div>
                    <strong>{s.ticket_number} · {s.title}</strong>
                    <small>{s.site_address || "Primary site"} · {s.status.toUpperCase()}</small>
                  </div>
                  <span className="step-count">{s.severity.toUpperCase()}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      )}
    </main>
  );
}
