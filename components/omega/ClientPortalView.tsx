"use client";

import { FormEvent, useState } from "react";
import { useRouter } from "next/navigation";
import ThemeToggle from "@/components/theme-toggle";
import { formatUsdCents as money } from "@/lib/format";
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

function statusTone(status: string): string {
  const s = status.toLowerCase();
  if (s === "accepted" || s === "approved" || s === "paid" || s === "completed" || s === "active" || s === "converted") {
    return "portal-status portal-status--green";
  }
  if (s === "open" || s === "sent" || s === "submitted" || s === "pending" || s === "overdue" || s === "urgent" || s === "high") {
    return "portal-status portal-status--amber";
  }
  return "portal-status";
}

function formatStatusLabel(status: string): string {
  return status.replaceAll("_", " ");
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

  const openTicketsCount = serviceCalls.filter((s) => s.status !== "completed" && s.status !== "closed").length;
  const locations = snapshot.locations ?? [];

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
    <div className="portal-page">
      <header className="portal-chrome">
        <div className="portal-chrome-inner">
          <div className="portal-brand">
            <span className="portal-brand-mark" aria-hidden="true">GTS</span>
            <div className="portal-brand-text">
              <strong>Georgia Technology Systems</strong>
              <span>Client Portal</span>
            </div>
          </div>

          <div className="portal-chrome-actions">
            <div className="portal-user-chip">
              <strong>{userEmail}</strong>
              <span aria-hidden="true">·</span>
              <span>{snapshot.customer.restricted_locations ? "Location-Scoped" : "Account-Wide"}</span>
            </div>
            <ThemeToggle />
            <button type="button" className="portal-btn" onClick={() => void handleSignOut()}>
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main id="gts-main-content" className="portal-container">
        <section className="portal-identity" aria-labelledby="portal-customer-heading">
          <div className="portal-identity-copy">
            <span className="portal-kicker">CUSTOMER ACCOUNT</span>
            <h1 id="portal-customer-heading">{snapshot.customer.name}</h1>
            <p className="portal-identity-meta">
              {snapshot.customer.contact_name ? (
                <>
                  <span>Primary Contact: {snapshot.customer.contact_name}</span>
                  <span className="portal-meta-sep" aria-hidden="true">·</span>
                </>
              ) : null}
              <span>Terms: {snapshot.customer.payment_terms || "Standard"}</span>
              {locations.length > 0 ? (
                <>
                  <span className="portal-meta-sep" aria-hidden="true">·</span>
                  <span>{locations.length} Active {locations.length === 1 ? "Location" : "Locations"}</span>
                </>
              ) : null}
            </p>
          </div>

          <button
            type="button"
            className="portal-btn portal-btn--primary"
            onClick={() => setTab("service")}
          >
            + Request Service
          </button>
        </section>

        <nav className="portal-tabs" aria-label="Client portal sections">
          {(
            [
              ["overview", "Overview", null],
              ["projects", "Projects", snapshot.projects.length],
              ["invoices", "Invoices", snapshot.invoices.length],
              ["documents", "Shared Documents", snapshot.documents.length],
              ["service", "Service Requests", serviceCalls.length],
            ] as const
          ).map(([id, label, count]) => (
            <button
              key={id}
              type="button"
              className={`portal-tab${tab === id ? " is-active" : ""}`}
              aria-current={tab === id ? "page" : undefined}
              onClick={() => setTab(id)}
            >
              <span>{label}</span>
              {count !== null && <span className="portal-tab-count">{count}</span>}
            </button>
          ))}
        </nav>

        {err && tab !== "service" && (
          <p className="portal-banner portal-banner--error" role="alert">{err}</p>
        )}

        {tab === "overview" && (
          <>
            <section className="portal-kpi-strip" aria-label="Account summary metrics">
              <div className="portal-kpi-cell">
                <span className="portal-kpi-label">Active Projects</span>
                <strong className="portal-kpi-value">{snapshot.projects.length}</strong>
                <span className="portal-kpi-sub">In delivery or scheduled</span>
              </div>
              <div className="portal-kpi-cell">
                <span className="portal-kpi-label">Proposals</span>
                <strong className="portal-kpi-value">{snapshot.proposals.length}</strong>
                <span className="portal-kpi-sub">Shared estimates &amp; scopes</span>
              </div>
              <div className="portal-kpi-cell">
                <span className="portal-kpi-label">Open Balance</span>
                <strong className={`portal-kpi-value${openBalanceCents === 0 ? " portal-kpi-value--accent" : ""}`}>
                  {money(openBalanceCents)}
                </strong>
                <span className="portal-kpi-sub">
                  {openBalanceCents === 0 ? "Account current" : `${snapshot.invoices.length} invoice(s) on file`}
                </span>
              </div>
              <div className="portal-kpi-cell">
                <span className="portal-kpi-label">Open Service Tickets</span>
                <strong className="portal-kpi-value">{openTicketsCount}</strong>
                <span className="portal-kpi-sub">{serviceCalls.length} total submitted</span>
              </div>
            </section>

            <section className="portal-section" aria-labelledby="portal-proposals-title">
              <div className="portal-section-header">
                <h2 id="portal-proposals-title" className="portal-section-title">Recent Proposals</h2>
                <span className="portal-section-count">{snapshot.proposals.length} total</span>
              </div>
              <div className="portal-ledger">
                {snapshot.proposals.map((p) => (
                  <div className="portal-row" key={p.id}>
                    <div className="portal-row-main">
                      <div className="portal-row-title">
                        <span className="portal-code">{p.estimate_number}</span>
                        <span>{p.title}</span>
                      </div>
                      <span className="portal-row-sub">{p.billing_terms || "Standard terms"}</span>
                    </div>
                    <div className="portal-row-right">
                      <span className={statusTone(p.status)}>{formatStatusLabel(p.status)}</span>
                      <span className="portal-amount">{money(p.total_cents)}</span>
                    </div>
                  </div>
                ))}
                {snapshot.proposals.length === 0 && (
                  <div className="portal-empty">
                    <strong>No shared proposals yet.</strong>
                    <p>Approved and submitted proposals from Georgia Technology Systems will appear here.</p>
                  </div>
                )}
              </div>
            </section>

            {locations.length > 0 && (
              <section className="portal-section" aria-labelledby="portal-locations-title">
                <div className="portal-section-header">
                  <h2 id="portal-locations-title" className="portal-section-title">Service Locations</h2>
                  <span className="portal-section-count">{locations.length} active</span>
                </div>
                <div className="portal-ledger">
                  {locations.map((loc) => (
                    <div className="portal-row" key={loc.id}>
                      <div className="portal-row-main">
                        <div className="portal-row-title">
                          {loc.location_code && <span className="portal-code">{loc.location_code}</span>}
                          <span>{loc.label}</span>
                        </div>
                        <span className="portal-row-sub">{loc.address || "Address on file"}</span>
                      </div>
                      <div className="portal-row-right">
                        <span className="portal-status portal-status--green">Active Site</span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {tab === "projects" && (
          <section className="portal-section" aria-labelledby="portal-projects-title">
            <div className="portal-section-header">
              <h2 id="portal-projects-title" className="portal-section-title">Projects &amp; Installations</h2>
              <span className="portal-section-count">{snapshot.projects.length} total</span>
            </div>
            <div className="portal-ledger">
              {snapshot.projects.map((p) => (
                <div className="portal-row" key={p.id}>
                  <div className="portal-row-main">
                    <div className="portal-row-title">
                      <span className="portal-code">{p.code}</span>
                      <span>{p.title}</span>
                    </div>
                    <span className="portal-row-sub">
                      {[p.site_name, p.site_location].filter(Boolean).join(" — ") || "Location details pending"}
                    </span>
                  </div>
                  <div className="portal-row-right">
                    <span className={statusTone(p.status)}>{formatStatusLabel(p.status)}</span>
                  </div>
                </div>
              ))}
              {snapshot.projects.length === 0 && (
                <div className="portal-empty">
                  <strong>No active projects yet.</strong>
                  <p>Once a proposal is approved and scheduled, your active installations will be tracked here.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {tab === "invoices" && (
          <section className="portal-section" aria-labelledby="portal-invoices-title">
            <div className="portal-section-header">
              <h2 id="portal-invoices-title" className="portal-section-title">Invoices &amp; Balances</h2>
              <span className="portal-section-count">{snapshot.invoices.length} issued</span>
            </div>
            <div className="portal-ledger">
              {snapshot.invoices.map((i) => (
                <div className="portal-row" key={i.id}>
                  <div className="portal-row-main">
                    <div className="portal-row-title">
                      <span className="portal-code">{i.invoice_number}</span>
                    </div>
                    <span className="portal-row-sub">
                      {i.due_on ? `Due ${i.due_on}` : "Standard terms"}
                      {(i.paid_cents ?? 0) > 0 ? ` · Paid ${money(i.paid_cents ?? 0)} of ${money(i.total_cents)}` : ""}
                    </span>
                  </div>
                  <div className="portal-row-right">
                    <span className={statusTone(i.status)}>{formatStatusLabel(i.status)}</span>
                    <span className="portal-amount">
                      {i.status === "paid" ? money(i.total_cents) : money(i.balance_cents ?? i.total_cents)}
                    </span>
                  </div>
                </div>
              ))}
              {snapshot.invoices.length === 0 && (
                <div className="portal-empty">
                  <strong>No invoices issued yet.</strong>
                  <p>Issued invoices, payment progress, and remaining balances will appear here.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {tab === "documents" && (
          <section className="portal-section" aria-labelledby="portal-docs-title">
            <div className="portal-section-header">
              <h2 id="portal-docs-title" className="portal-section-title">Shared Documents</h2>
              <span className="portal-section-count">{snapshot.documents.length} files</span>
            </div>
            <div className="portal-ledger">
              {snapshot.documents.map((d) => (
                <div className="portal-row" key={d.id}>
                  <div className="portal-row-main">
                    <div className="portal-row-title">
                      <span>{d.file_name}</span>
                    </div>
                    <span className="portal-row-sub">Folder: {d.folder_code.replaceAll("_", " ")}</span>
                  </div>
                  <div className="portal-row-right">
                    {d.object_path ? (
                      <button type="button" className="portal-btn" onClick={() => void handleDownloadDocument(d)}>
                        View / Download ↗
                      </button>
                    ) : (
                      <span className="portal-status">Shared</span>
                    )}
                  </div>
                </div>
              ))}
              {snapshot.documents.length === 0 && (
                <div className="portal-empty">
                  <strong>No shared documents yet.</strong>
                  <p>Closeout reports, approved drawings, and warranties shared by Georgia Technology Systems will appear here.</p>
                </div>
              )}
            </div>
          </section>
        )}

        {tab === "service" && (
          <>
            <section className="portal-section" aria-labelledby="portal-service-form-title">
              <div className="portal-section-header">
                <h2 id="portal-service-form-title" className="portal-section-title">Submit a Service Request</h2>
                <span className="portal-section-count">Direct dispatch queue</span>
              </div>
              <form className="portal-form" onSubmit={handleSubmitService}>
                {err && <p className="portal-banner portal-banner--error" role="alert">{err}</p>}
                {msg && <p className="portal-banner portal-banner--success" role="status">{msg}</p>}
                <div className="portal-form-grid">
                  <label className="portal-field">
                    <span>Issue Summary</span>
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Rear door card reader offline"
                      required
                      minLength={3}
                      maxLength={160}
                    />
                  </label>
                  {locations.length > 0 && (
                    <label className="portal-field">
                      <span>Service Location</span>
                      <select
                        value={selectedLocationId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setSelectedLocationId(nextId);
                          const loc = locations.find((l) => l.id === nextId);
                          if (loc) setAddress(loc.address);
                        }}
                      >
                        <option value="">General / Unspecified Location</option>
                        {locations.map((l) => (
                          <option key={l.id} value={l.id}>
                            {l.location_code ? `${l.location_code} — ` : ""}{l.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="portal-field">
                    <span>Site / Location Address</span>
                    <input
                      value={address}
                      onChange={(e) => setAddress(e.target.value)}
                      placeholder="Building or location address"
                      maxLength={240}
                    />
                  </label>
                </div>
                <label className="portal-field">
                  <span>Details</span>
                  <textarea
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={4}
                    placeholder="Describe the issue and best onsite contact..."
                    required
                    minLength={5}
                    maxLength={2000}
                  />
                </label>
                <div>
                  <button type="submit" className="portal-btn portal-btn--primary" disabled={busy}>
                    {busy ? "Submitting…" : "Submit Service Request →"}
                  </button>
                </div>
              </form>
            </section>

            <section className="portal-section" aria-labelledby="portal-tickets-title">
              <div className="portal-section-header">
                <h2 id="portal-tickets-title" className="portal-section-title">Service Request History</h2>
                <span className="portal-section-count">{serviceCalls.length} tickets</span>
              </div>
              <div className="portal-ledger">
                {serviceCalls.map((s) => (
                  <div className="portal-row" key={s.id}>
                    <div className="portal-row-main">
                      <div className="portal-row-title">
                        <span className="portal-code">{s.ticket_number}</span>
                        <span>{s.title}</span>
                      </div>
                      <span className="portal-row-sub">{s.site_address || "Primary site"}</span>
                    </div>
                    <div className="portal-row-right">
                      <span className={statusTone(s.severity)}>{formatStatusLabel(s.severity)}</span>
                      <span className={statusTone(s.status)}>{formatStatusLabel(s.status)}</span>
                    </div>
                  </div>
                ))}
                {serviceCalls.length === 0 && (
                  <div className="portal-empty">
                    <strong>No service requests submitted yet.</strong>
                    <p>Use the form above whenever your team needs troubleshooting, maintenance, or system adjustments.</p>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </main>

      <footer className="portal-footer">
        <span>GEORGIA TECHNOLOGY SYSTEMS · SECURE CLIENT PORTAL</span>
        <span>{snapshot.customer.name}</span>
      </footer>
    </div>
  );
}
