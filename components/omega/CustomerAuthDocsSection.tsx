"use client";

import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

export type CustomerAuthDocRow = {
  id: string;
  estimate_id: string | null;
  project_id: string | null;
  doc_type: "customer_po" | "signed_contract" | "notice_to_proceed" | "change_order_auth" | string;
  po_number: string;
  contract_ref: string;
  date_received: string;
  revision_number: number;
  object_path: string;
  file_name: string;
  byte_size: number;
  sha256_hex: string;
  notes: string;
  created_at: string;
};

const DOC_TYPE_LABELS: Record<string, string> = {
  signed_contract: "Signed Contract",
  customer_po: "Customer PO",
  notice_to_proceed: "Notice to Proceed",
  change_order_auth: "Change Authorization",
};

const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);
const MAX_BYTES = 15 * 1024 * 1024;

async function sha256HexOfFile(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export default function CustomerAuthDocsSection({
  organizationId,
  estimateId = null,
  projectId = null,
  docs,
  onDocRegistered,
}: {
  organizationId: string;
  estimateId?: string | null;
  projectId?: string | null;
  docs: CustomerAuthDocRow[];
  onDocRegistered: (doc: CustomerAuthDocRow) => void;
}) {
  const [openForm, setOpenForm] = useState(false);
  const [docType, setDocType] = useState<"signed_contract" | "customer_po" | "notice_to_proceed" | "change_order_auth">("signed_contract");
  const [poNumber, setPoNumber] = useState("");
  const [contractRef, setContractRef] = useState("");
  const [dateReceived, setDateReceived] = useState(() => new Date().toISOString().slice(0, 10));
  const [notes, setNotes] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const matchingDocs = docs.filter(
    (d) =>
      (estimateId && d.estimate_id === estimateId) ||
      (projectId && d.project_id === projectId),
  );

  async function handlePreview(doc: CustomerAuthDocRow) {
    setError(null);
    const { data, error: signErr } = await createSupabaseBrowserClient()
      .storage.from("gts-customer-auth-docs")
      .createSignedUrl(doc.object_path, 300);
    if (signErr || !data?.signedUrl) {
      setError(signErr?.message || "Could not generate private download link.");
      return;
    }
    window.open(data.signedUrl, "_blank", "noopener,noreferrer");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError("Choose a PDF or image file to attach.");
      return;
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      setError("File must be between 1 byte and 15 MB.");
      return;
    }
    const mime = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
    if (!ALLOWED_MIME_TYPES.has(mime)) {
      setError("Only PDF, JPEG, PNG, or WebP files are supported.");
      return;
    }

    setBusy(true);
    setError(null);
    setStatus(null);
    const supabase = createSupabaseBrowserClient();
    const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 140);
    const scopeKey = estimateId || projectId || "doc";
    const objectPath = `${organizationId}/${scopeKey}/${Date.now()}-${safeName}`;
    let uploaded = false;

    try {
      const sha256Hex = await sha256HexOfFile(file);
      const { error: upErr } = await supabase.storage
        .from("gts-customer-auth-docs")
        .upload(objectPath, file, { contentType: mime, upsert: false });
      if (upErr) throw new Error(upErr.message);
      uploaded = true;

      const idempKey = `authdoc-${scopeKey}-${docType}-${sha256Hex.slice(0, 16)}`;
      const { data, error: rpcErr } = await supabase.rpc("gts_os_register_customer_auth_doc", {
        target_organization_id: organizationId,
        target_estimate_id: estimateId,
        target_project_id: projectId,
        target_doc_type: docType,
        target_po_number: poNumber.trim(),
        target_contract_ref: contractRef.trim(),
        target_date_received: dateReceived || null,
        target_object_path: objectPath,
        target_file_name: file.name,
        target_byte_size: file.size,
        target_sha256_hex: sha256Hex,
        target_notes: notes.trim(),
        target_idempotency_key: idempKey,
      });

      if (rpcErr || !data) {
        if (uploaded) {
          await supabase.storage.from("gts-customer-auth-docs").remove([objectPath]);
        }
        throw new Error(rpcErr?.message || "Could not register customer document.");
      }

      const registered = (data as { document: CustomerAuthDocRow }).document;
      onDocRegistered(registered);
      setFile(null);
      setPoNumber("");
      setContractRef("");
      setNotes("");
      setOpenForm(false);
      setStatus(`Attached ${DOC_TYPE_LABELS[docType] ?? docType} "${registered.file_name}" (Rev ${registered.revision_number}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not attach customer document.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid var(--line)", display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <span className="team-kicker" style={{ margin: 0 }}>
          CONTRACTS &amp; CUSTOMER POs ({matchingDocs.length})
        </span>
        <button
          type="button"
          className="secondary-inline-btn"
          style={{ width: "auto", minHeight: 30, padding: "4px 10px", fontSize: 12 }}
          onClick={() => {
            setOpenForm((v) => !v);
            setError(null);
          }}
        >
          {openForm ? "Cancel" : "+ Attach Contract / Customer PO"}
        </button>
      </div>

      {error && <div className="team-error" role="alert"><span>{error}</span></div>}
      {status && <div className="team-success-note" role="status">{status}</div>}

      {matchingDocs.length > 0 && (
        <div className="proposal-doc-stack">
          {matchingDocs.map((doc) => (
            <div className="proposal-doc-strip" key={doc.id}>
              <div className="proposal-doc-info">
                <span className="proposal-pdf-badge">{doc.doc_type === "customer_po" ? "PO" : "DOC"}</span>
                <div className="proposal-doc-text">
                  <strong>{doc.file_name}</strong>
                  <small>
                    {DOC_TYPE_LABELS[doc.doc_type] ?? doc.doc_type} · Rev {doc.revision_number}
                    {doc.po_number ? ` · PO #${doc.po_number}` : ""}
                    {doc.contract_ref ? ` · Ref ${doc.contract_ref}` : ""}
                    {doc.date_received ? ` · Received ${doc.date_received}` : ""}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="secondary-inline-btn"
                style={{ width: "auto" }}
                onClick={() => void handlePreview(doc)}
              >
                View / Download ↗
              </button>
            </div>
          ))}
        </div>
      )}

      {openForm && (
        <form className="pipeline-subcard" onSubmit={handleSubmit} style={{ display: "grid", gap: 10 }}>
          <span className="team-kicker">ATTACH SUPPORTING CUSTOMER DOCUMENT (DOES NOT ALTER PROPOSAL APPROVAL OR VALUE)</span>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>DOCUMENT TYPE</span>
              <select value={docType} onChange={(e) => setDocType(e.target.value as typeof docType)}>
                <option value="signed_contract">Signed Contract</option>
                <option value="customer_po">Customer Purchase Order (PO)</option>
                <option value="notice_to_proceed">Notice to Proceed</option>
                <option value="change_order_auth">Approved Change Authorization</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>CUSTOMER PO # / CONTRACT REF</span>
              <input
                value={docType === "customer_po" ? poNumber : contractRef}
                onChange={(e) => (docType === "customer_po" ? setPoNumber(e.target.value) : setContractRef(e.target.value))}
                placeholder={docType === "customer_po" ? "e.g. PO-2026-4410" : "e.g. MSA-2026-BCBOE"}
              />
            </label>
            <label className="onboarding-field">
              <span>DATE RECEIVED</span>
              <input type="date" value={dateReceived} onChange={(e) => setDateReceived(e.target.value)} />
            </label>
            <label className="onboarding-field">
              <span>DOCUMENT FILE (PDF / IMAGE, MAX 15 MB)</span>
              <input
                type="file"
                accept="application/pdf,image/jpeg,image/png,image/webp,.pdf"
                aria-label="Attach customer contract or PO file"
                onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
                required
              />
            </label>
          </div>
          <label className="onboarding-field">
            <span>INTERNAL NOTES (OPTIONAL)</span>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Executed contract received via email" />
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button type="submit" className="inline-primary" style={{ width: "auto" }} disabled={busy || !file}>
              {busy ? "Uploading & Verifying…" : "Attach Supporting Document"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
