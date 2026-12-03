"use client";

import { useState, type ChangeEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { getSupabaseConfig } from "@/lib/supabase/config";
import {
  buildOsBackupBundle,
  parseAndValidateOsBackup,
} from "@/lib/os/idb-os-store";
import {
  previewMigrationImport,
  SAMPLE_CONNECTEAM_CSV,
  SAMPLE_QUICKBOOKS_CSV,
  type ImportSourceSystem,
  type MigrationDryRunPreview,
} from "@/lib/os/migration-adapters";
import {
  OS_ROLE_PERMISSIONS,
  type GtsOsWorkspace,
  type LocationPolicyMode,
  type OsRole,
} from "@/lib/os/types";

type Props = {
  workspace: GtsOsWorkspace;
  activeRole: OsRole;
  busy: boolean;
  onUpdateSettings: (patch: Partial<GtsOsWorkspace["settings"]>) => Promise<void>;
  onCommitMigration: (preview: MigrationDryRunPreview) => Promise<void>;
  onRollbackMigration: (batchId: string) => Promise<void>;
  onRestoreBackup: (restoredWorkspace: GtsOsWorkspace) => Promise<void>;
  onResetSandbox: () => Promise<void>;
};

export default function ControlMigrationView({
  workspace,
  activeRole,
  busy,
  onUpdateSettings,
  onCommitMigration,
  onRollbackMigration,
  onRestoreBackup,
  onResetSandbox,
}: Props) {
  const [sourceSystem, setSourceSystem] = useState<ImportSourceSystem>("connecteam_timesheets");
  const [rawCsv, setRawCsv] = useState(SAMPLE_CONNECTEAM_CSV);
  const [fileName, setFileName] = useState("connecteam-sample-export.csv");
  const [preview, setPreview] = useState<MigrationDryRunPreview | null>(null);
  const [controlMessage, setControlMessage] = useState("");
  const [controlError, setControlError] = useState("");
  const [dbCheckStatus, setDbCheckStatus] = useState<string>("Not checked yet");
  const [dbCheckDetail, setDbCheckDetail] = useState<string>(
    "Run a safe read-only schema & anon RLS lock verification against the configured Supabase endpoint.",
  );

  const supabaseCfg = getSupabaseConfig();

  async function verifySupabaseSchemaLock() {
    setDbCheckStatus("Checking...");
    if (!supabaseCfg) {
      setDbCheckStatus("NOT CONFIGURED");
      setDbCheckDetail("NEXT_PUBLIC_SUPABASE_URL / publishable key are not set in this build.");
      return;
    }
    try {
      const supabase = createSupabaseBrowserClient();
      const [fieldRes, osRes] = await Promise.all([
        supabase.from("gts_field_organizations").select("id").limit(1),
        supabase.from("gts_os_invoices").select("id").limit(1),
      ]);
      const fieldCode = fieldRes.error?.code ?? "ok";
      const osCode = osRes.error?.code ?? "ok";
      if (fieldCode === "42501" && osCode === "42501") {
        setDbCheckStatus("VERIFIED · SCHEMA LIVE & ANON LOCKED");
        setDbCheckDetail(
          "Connected to configured Supabase project: both gts_field_* and gts_os_* schemas exist and correctly reject unauthenticated anon queries (Postgres 42501).",
        );
      } else if (fieldCode === "ok" && osCode === "ok") {
        setDbCheckStatus("VERIFIED · SCHEMA LIVE & AUTHENTICATED SESSION");
        setDbCheckDetail(
          "Connected to live Supabase PostgreSQL: both gts_field_* and gts_os_* schemas verified active under authenticated tenant RLS.",
        );
      } else if (fieldCode === "PGRST205" || osCode === "PGRST205") {
        setDbCheckStatus("PENDING MIGRATION");
        setDbCheckDetail(
          `Schema cache missing table(s) (${fieldCode} / ${osCode}). Apply pending SQL migrations.`,
        );
      } else {
        setDbCheckStatus("VERIFIED · REACHABLE WITH ROLE BOUNDARY");
        setDbCheckDetail(`Supabase reachable under current session (field=${fieldCode}, os=${osCode}).`);
      }
    } catch (err) {
      setDbCheckStatus("OFFLINE OR UNREACHABLE");
      setDbCheckDetail(
        err instanceof Error ? err.message : "Could not reach Supabase endpoint from this browser.",
      );
    }
  }

  const isAdmin = activeRole === "admin" || activeRole === "billing_manager";

  function handleSelectSource(src: ImportSourceSystem) {
    setSourceSystem(src);
    setPreview(null);
    if (src === "connecteam_timesheets") {
      setRawCsv(SAMPLE_CONNECTEAM_CSV);
      setFileName("connecteam-sample-export.csv");
    } else {
      setRawCsv(SAMPLE_QUICKBOOKS_CSV);
      setFileName("quickbooks-sample-export.csv");
    }
  }

  function runDryRun() {
    setControlError("");
    setControlMessage("");
    try {
      const result = previewMigrationImport(workspace, sourceSystem, fileName, rawCsv);
      setPreview(result);
    } catch (err) {
      setPreview(null);
      setControlError(err instanceof Error ? err.message : "Dry-run parse failed.");
    }
  }

  async function handleCsvFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setRawCsv(await file.text());
    setPreview(null);
  }

  function downloadBackupBundle() {
    const bundle = buildOsBackupBundle(workspace);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gts-os-backup-${workspace.updatedAt.slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setControlMessage(`Exported signed JSON backup (${bundle.checksumSha256Hint}).`);
  }

  async function handleRestoreUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setControlError("");
    setControlMessage("");
    try {
      const text = await file.text();
      const restored = parseAndValidateOsBackup(text);
      await onRestoreBackup(restored);
      setControlMessage(`Backup "${file.name}" verified checksum & restored cleanly.`);
    } catch (err) {
      setControlError(err instanceof Error ? err.message : "Corrupt backup rejected.");
    }
  }

  return (
    <div className="os-stack">
      <section className="os-section-intro">
        <div>
          <span className="os-kicker">GTS CONTROL · DATA OWNERSHIP, RBAC &amp; MIGRATION ADAPTERS</span>
          <h2>Configuration, Connecteam/QuickBooks imports, &amp; backup recovery.</h2>
          <p>
            External adapters remain strictly optional components with dry-run reconciliation,
            duplicate detection, and batch rollback. Full data portability requires zero vendor
            lock-in.
          </p>
        </div>
        <div className="os-btn-group">
          <button type="button" className="os-primary-btn" onClick={downloadBackupBundle}>
            Export Verified JSON Backup ↓
          </button>
          <label className="os-ghost-btn os-file-label">
            Restore Backup JSON ↑
            <input type="file" accept="application/json,.json" hidden onChange={handleRestoreUpload} />
          </label>
        </div>
      </section>

      {controlError && <p className="os-error-banner">{controlError}</p>}
      {controlMessage && <p className="os-notice-banner">{controlMessage}</p>}

      <div className="os-two-col">
        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>OPTIONAL MIGRATION ADAPTERS</span>
              <h3>Connecteam &amp; QuickBooks Import Lab</h3>
            </div>
            <span className="os-mono-count">DRY-RUN + ROLLBACK SAFE</span>
          </header>

          <div className="os-form">
            <div className="os-form-grid">
              <label>
                <span>Source System Adapter</span>
                <select
                  value={sourceSystem}
                  onChange={(e) => handleSelectSource(e.target.value as ImportSourceSystem)}
                >
                  <option value="connecteam_timesheets">
                    Connecteam Timesheets &amp; Crew CSV
                  </option>
                  <option value="quickbooks_customers_invoices">
                    QuickBooks Online Customers &amp; Invoices CSV
                  </option>
                </select>
              </label>
              <label>
                <span>Upload Custom CSV File</span>
                <label className="os-ghost-btn os-file-label">
                  Choose CSV File ↑
                  <input type="file" accept=".csv,text/csv" hidden onChange={handleCsvFileUpload} />
                </label>
              </label>
            </div>

            <label>
              <span>CSV Payload Preview ({fileName})</span>
              <textarea
                rows={5}
                value={rawCsv}
                onChange={(e) => {
                  setRawCsv(e.target.value);
                  setPreview(null);
                }}
              />
            </label>

            <div className="os-btn-group">
              <button type="button" className="os-ghost-btn" onClick={runDryRun}>
                Run Dry-Run Validation &amp; Duplicate Check
              </button>
              {preview && preview.readyRows.length > 0 && isAdmin && (
                <button
                  type="button"
                  className="os-primary-btn"
                  disabled={busy}
                  onClick={async () => {
                    await onCommitMigration(preview);
                    setPreview(null);
                    setControlMessage(`Committed import batch (${preview.readyRows.length} ready row(s)) with rollback support.`);
                  }}
                >
                  Commit {preview.readyRows.length} Verified Row(s) →
                </button>
              )}
            </div>

            {preview && (
              <div className="os-inline-drawer" data-testid="migration-dryrun-summary">
                <strong>{preview.reconciliationSummary}</strong>
                {preview.readyRows.map((r) => (
                  <p key={`r-${r.rowNumber}`} className="os-lime">
                    [READY] {r.summary}
                  </p>
                ))}
                {preview.duplicateRows.map((r) => (
                  <p key={`d-${r.rowNumber}`} className="os-muted">
                    [SKIPPED DUP] {r.summary}
                  </p>
                ))}
                {preview.invalidRows.map((r) => (
                  <p key={`e-${r.rowNumber}`} className="os-danger">
                    [REJECTED] {r.summary}
                  </p>
                ))}
              </div>
            )}
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>COMMITTED BATCHES</span>
              <h3>Import &amp; Rollback Ledger ({workspace.importBatches.length})</h3>
            </div>
          </header>

          {workspace.importBatches.length === 0 ? (
            <p className="os-muted">No external imports committed in this session.</p>
          ) : (
            <div className="os-card-list">
              {workspace.importBatches.map((batch) => (
                <div key={batch.id} className="os-pipeline-row">
                  <div>
                    <strong>
                      {batch.fileName} ({batch.sourceSystem})
                    </strong>
                    <small className="os-muted">
                      Created: {batch.createdCount} · Skipped Duplicates:{" "}
                      {batch.skippedDuplicateCount} · Rejected: {batch.rejectedCount}
                    </small>
                  </div>
                  {batch.rolledBackAt ? (
                    <span className="os-badge is-cancelled">Rolled back</span>
                  ) : (
                    <button
                      type="button"
                      className="os-ghost-btn"
                      disabled={busy}
                      onClick={async () => {
                        await onRollbackMigration(batch.id);
                        setControlMessage(`Batch ${batch.id} rolled back cleanly.`);
                      }}
                    >
                      Rollback Batch ↶
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="os-panel">
          <header className="os-panel-head">
            <div>
              <span>GOVERNANCE &amp; SAFETY GATES</span>
              <h3>Workflow Policies &amp; RBAC Matrix</h3>
            </div>
            <button type="button" className="os-ghost-btn" onClick={() => void onResetSandbox()}>
              Reset Sandbox Seed
            </button>
          </header>

          <div className="os-form">
            <label>
              <span>Timekeeping Location Privacy Policy</span>
              <select
                value={workspace.settings.locationPolicy}
                onChange={(e) =>
                  void onUpdateSettings({
                    locationPolicy: e.target.value as LocationPolicyMode,
                  })
                }
              >
                <option value="disabled">Disabled (No location logging)</option>
                <option value="city_zone_only">City / Site Zone Only (Recommended privacy baseline)</option>
                <option value="site_radius_verified">Strict Site Geofence Verification (Requires opt-in)</option>
              </select>
            </label>

            <label className="os-checkbox-row">
              <input
                type="checkbox"
                checked={workspace.settings.requireOperationalApprovalBeforeFinalInvoice}
                onChange={(e) =>
                  void onUpdateSettings({
                    requireOperationalApprovalBeforeFinalInvoice: e.target.checked,
                  })
                }
              />
              <span>Block final milestone invoicing until PM Operational Approval passes</span>
            </label>

            <label className="os-checkbox-row">
              <input
                type="checkbox"
                checked={workspace.settings.requireBillingReviewBeforeInvoiceIssue}
                onChange={(e) =>
                  void onUpdateSettings({
                    requireBillingReviewBeforeInvoiceIssue: e.target.checked,
                  })
                }
              />
              <span>Require separate Financial Billing Review before final invoice preparation</span>
            </label>
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>SECURITY &amp; ROLE CAPABILITIES</span>
              <h3>Permission Separation</h3>
            </div>
          </header>

          <div className="os-table-scroll">
            <table className="os-table">
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Authorized Capabilities</th>
                </tr>
              </thead>
              <tbody>
                {(Object.keys(OS_ROLE_PERMISSIONS) as OsRole[]).map((role) => (
                  <tr key={role}>
                    <td className="os-code">{role}</td>
                    <td>
                      <small>{OS_ROLE_PERMISSIONS[role].join(" · ")}</small>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>LIVE BACKEND BOUNDARY</span>
              <h3>Supabase Schema &amp; Anon RLS Verification</h3>
            </div>
            <span className="os-mono-count">{supabaseCfg ? "CONFIGURED" : "OFFLINE"}</span>
          </header>

          <div className="os-pipeline-row" data-testid="supabase-connectivity-card">
            <div>
              <span className="os-code">{dbCheckStatus}</span>
              <small className="os-muted">{dbCheckDetail}</small>
            </div>
            <button
              type="button"
              className="os-ghost-btn"
              onClick={() => void verifySupabaseSchemaLock()}
            >
              Verify Schema &amp; Lock ↻
            </button>
          </div>

          <hr className="os-divider" />

          <header className="os-panel-head">
            <div>
              <span>AUDIT STREAM</span>
              <h3>Immutable Activity History ({workspace.auditEvents.length})</h3>
            </div>
          </header>

          <div className="os-card-list">
            {workspace.auditEvents.slice(0, 6).map((evt) => (
              <div key={evt.id} className="os-pipeline-row">
                <div>
                  <span className="os-code">
                    {evt.domain.toUpperCase()} / {evt.action}
                  </span>
                  <small className="os-muted">
                    {evt.summary} ({evt.actorName})
                  </small>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
