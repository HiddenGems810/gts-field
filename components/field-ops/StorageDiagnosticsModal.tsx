"use client";

import { useEffect } from "react";
import type { StorageDiagnostics } from "@/lib/storage/idb-store";
import { MAX_WORKSPACE_EVIDENCE_BYTES } from "@/lib/evidence/image-validator";

type Props = {
  open: boolean;
  onClose: () => void;
  diagnostics: StorageDiagnostics | null;
  online: boolean;
  swStatus: "unsupported" | "registering" | "ready" | "update-available" | "error";
  onApplySwUpdate: () => void;
  onExportWorkspace: () => void;
  onResetWorkspace: () => void;
};

function formatMb(bytes: number | null): string {
  if (bytes === null) return "Unavailable";
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function StorageDiagnosticsModal({
  open,
  onClose,
  diagnostics,
  online,
  swStatus,
  onApplySwUpdate,
  onExportWorkspace,
  onResetWorkspace,
}: Props) {
  useEffect(() => {
    if (!open) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const evidenceMb = diagnostics ? (diagnostics.evidenceBytesStored / (1024 * 1024)).toFixed(2) : "0.00";
  const budgetMb = Math.round(MAX_WORKSPACE_EVIDENCE_BYTES / (1024 * 1024));
  const swLabel =
    swStatus === "ready"
      ? "Offline shell cached & ready"
      : swStatus === "update-available"
        ? "New shell version staged"
        : swStatus === "registering"
          ? "Registering offline shell…"
          : swStatus === "error"
            ? "Service worker registration failed"
            : "Offline shell caching unsupported in this context";

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="diag-modal-title"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="diag-modal">
        <header className="diag-head">
          <div>
            <span className="section-label">DEVICE STORAGE & OFFLINE DIAGNOSTICS</span>
            <h2 id="diag-modal-title">Local persistence & boundary status</h2>
          </div>
          <button
            type="button"
            className="lightbox-close"
            onClick={onClose}
            aria-label="Close diagnostics"
          >
            Close ✕
          </button>
        </header>

        <div className="diag-grid">
          <div className="diag-cell">
            <span>BROWSER NETWORK</span>
            <strong>{online ? "Browser reports online" : "Offline — local mode active"}</strong>
            <small>
              Network status reflects device connectivity only. It does not indicate live server sync.
            </small>
          </div>
          <div className="diag-cell">
            <span>SERVER SYNCHRONIZATION</span>
            <strong>Not connected (Local prototype)</strong>
            <small>
              Records, photos, and decisions remain inside this browser&apos;s IndexedDB (`gts-field-v2`).
            </small>
          </div>
          <div className="diag-cell">
            <span>OFFLINE APP SHELL</span>
            <strong>{swLabel}</strong>
            {swStatus === "update-available" && (
              <button type="button" className="diag-inline-btn" onClick={onApplySwUpdate}>
                Activate updated app shell ↗
              </button>
            )}
            <small>
              Scoped strictly to static shell routes; excludes `/login`, `/workspace`, `/auth/*`.
            </small>
          </div>
          <div className="diag-cell">
            <span>INDEXEDDB EVIDENCE BUDGET</span>
            <strong>
              {evidenceMb} MB / {budgetMb} MB ({diagnostics?.blobCount ?? 0} stored photos)
            </strong>
            <small>
              {diagnostics?.usedBytes !== null && diagnostics?.quotaBytes !== null
                ? `Browser origin usage: ${formatMb(diagnostics?.usedBytes ?? null)} of ${formatMb(diagnostics?.quotaBytes ?? null)} (${diagnostics?.percentUsed ?? 0}%)`
                : `${diagnostics?.workOrderCount ?? 0} work orders persisted locally.`}
            </small>
          </div>
        </div>

        <footer className="diag-actions">
          <button type="button" className="secondary-button" onClick={onExportWorkspace}>
            <span>Export workspace JSON backup</span>
            <b>↓</b>
          </button>
          <button type="button" className="danger-button" onClick={onResetWorkspace}>
            <span>Reset synthetic workspace</span>
            <b>↺</b>
          </button>
        </footer>
      </div>
    </div>
  );
}
