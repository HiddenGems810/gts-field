"use client";

import ArrowIcon from "@/components/arrow-icon";
import { FormEvent, useEffect, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { sitePlanExtension, SitePlan, validateSitePlanFile } from "@/lib/site-plan";

type Props = {
  manager: boolean;
  organizationId: string;
  order: { id: string; code: string; site_name: string; site_plan_required: boolean; status: "active" | "complete" | "cancelled" };
  plans: SitePlan[];
  loading: boolean;
  error: string;
  team: { user_id: string; display_name: string }[];
  onRefresh: () => void;
};

function dateLabel(value: string | null) {
  return value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Not recorded";
}

function memberName(id: string | null, team: Props["team"]) {
  return team.find((member) => member.user_id === id)?.display_name ?? "Team manager";
}

export default function SitePlanPanel({ manager, organizationId, order, plans, loading, error, team, onRefresh }: Props) {
  const [revision, setRevision] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [signedUrl, setSignedUrl] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const currentPlan = plans.find((plan) => plan.status === "approved") ?? null;
  const canManage = manager && order.status === "active";

  useEffect(() => {
    let live = true;
    const objectPath = currentPlan?.object_path;
    if (!objectPath) {
      queueMicrotask(() => {
        if (!live) return;
        setSignedUrl("");
        setActionError("");
      });
      return () => { live = false; };
    }
    async function prepareLink() {
      setSignedUrl("");
      setActionError("");
      try {
        const result = await createSupabaseBrowserClient().storage.from("gts-field-site-plans").createSignedUrl(objectPath!, 3600);
        if (!live) return;
        setSignedUrl(result.data?.signedUrl ?? "");
        if (result.error) setActionError("The approved plan link could not be prepared. Refresh the workspace and try again.");
      } catch {
        if (live) setActionError("The approved plan link could not be prepared. Refresh the workspace and try again.");
      }
    }
    void prepareLink();
    return () => { live = false; };
  }, [currentPlan?.id, currentPlan?.object_path]);

  async function addPlan(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage("");
    setActionError("");
    if (!file) { setActionError("Choose a plan file to upload."); return; }
    if (!revision.trim() || revision.trim().length > 40) { setActionError("Enter a revision label under 40 characters."); return; }
    const validation = await validateSitePlanFile(file);
    if (validation) { setActionError(validation); return; }

    setBusy(true);
    const client = createSupabaseBrowserClient();
    const id = crypto.randomUUID();
    const extension = sitePlanExtension(file.type);
    if (!extension) { setBusy(false); setActionError("That file type is not supported."); return; }
    const objectPath = `${organizationId}/${order.id}/${id}/plan.${extension}`;
    try {
      const { error: uploadError } = await client.storage.from("gts-field-site-plans").upload(objectPath, file, {
        contentType: file.type,
        cacheControl: "3600",
        upsert: false,
      });
      if (uploadError) throw uploadError;

      const { error: insertError } = await client.from("gts_field_site_plans").insert({
        id,
        organization_id: organizationId,
        work_order_id: order.id,
        revision: revision.trim(),
        file_name: file.name,
        media_type: file.type,
        byte_size: file.size,
        object_path: objectPath,
      });
      if (insertError) {
        const { error: cleanupError } = await client.storage.from("gts-field-site-plans").remove([objectPath]);
        throw new Error(cleanupError
          ? `${insertError.message} The incomplete upload could not be removed and needs manager cleanup.`
          : insertError.message);
      }

      setMessage(`${revision.trim()} uploaded. Approve it to make it the technician’s current plan.`);
      setRevision("");
      setFile(null);
      formRef.current?.reset();
      onRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The site plan could not be uploaded. Retry when connected.");
    } finally {
      setBusy(false);
    }
  }

  async function approvePlan(plan: SitePlan) {
    setBusy(true);
    setActionError("");
    setMessage("");
    try {
      const { error: approvalError } = await createSupabaseBrowserClient().rpc("gts_field_approve_site_plan", { target_plan_id: plan.id });
      if (approvalError) throw approvalError;
      setMessage(`${plan.revision} approved. Technicians will see this revision on the assignment.`);
      onRefresh();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : "The plan could not be approved. Refresh and try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section className="site-plan-panel" aria-labelledby="site-plan-title">
    <div className="site-plan-heading"><div><span className="team-kicker">SITE PLAN <i>·</i> {order.code}</span><h2 id="site-plan-title">The approved drawing for this visit.</h2><p>{manager
      ? "Upload the revision, then approve it. Older revisions remain in the work order history."
      : "Review the current approved revision before starting the installation."}</p></div><span className={`site-plan-required${order.site_plan_required ? " is-required" : ""}`}>{order.site_plan_required ? "REQUIRED FOR THIS JOB" : "OPTIONAL FOR THIS JOB"}</span></div>

    {currentPlan ? <article className="site-plan-current"><div className="site-plan-file-mark" aria-hidden="true">{currentPlan.media_type === "application/pdf" ? "PDF" : "IMG"}</div><div className="site-plan-current-copy"><strong>{currentPlan.file_name}</strong><span>{currentPlan.revision} <i>·</i> Approved by {memberName(currentPlan.approved_by, team)} <i>·</i> {dateLabel(currentPlan.approved_at)}</span></div>{signedUrl ? <a className="site-plan-open" href={signedUrl} target="_blank" rel="noopener noreferrer">Open approved plan <span aria-hidden="true"><ArrowIcon /></span></a> : <span className="site-plan-link-state">Preparing private link…</span>}</article>
      : <div className={`site-plan-empty${order.site_plan_required ? " is-required" : ""}`} role="status"><strong>{order.site_plan_required ? "Waiting for an approved plan." : "No plan is attached to this work order."}</strong><span>{order.site_plan_required ? "The technician cannot start until a project manager approves a revision." : "The manager can attach a plan if the site requires one."}</span></div>}

    {currentPlan?.media_type.startsWith("image/") && signedUrl && <a className="site-plan-image-link" href={signedUrl} target="_blank" rel="noopener noreferrer" aria-label={`Open ${currentPlan.file_name} in a new tab`}><img className="site-plan-image" src={signedUrl} alt={`Approved site plan ${currentPlan.revision}: ${currentPlan.file_name}`} /></a>}

    {error || actionError ? <p className="site-plan-error" role="alert">{actionError || error}</p> : null}
    {loading ? <p className="site-plan-loading" role="status">Loading plan history…</p> : plans.length > 0 && <div className="site-plan-history"><span className="team-kicker">PLAN HISTORY <i>·</i> {plans.length} REVISION{plans.length === 1 ? "" : "S"}</span>{plans.map((plan) => <article className="site-plan-history-row" key={plan.id}><span className="site-plan-history-mark">{plan.status === "approved" ? "✓" : plan.status === "pending" ? "·" : "—"}</span><span className="site-plan-history-copy"><strong>{plan.revision} <i>·</i> {plan.file_name}</strong><small>Uploaded by {memberName(plan.uploaded_by, team)} · {dateLabel(plan.uploaded_at)}</small></span><span className={`site-plan-status is-${plan.status}`}>{plan.status}</span>{canManage && plan.status === "pending" && <button type="button" className="site-plan-approve" disabled={busy} onClick={() => void approvePlan(plan)}>Approve revision <span aria-hidden="true">→</span></button>}</article>)}</div>}

    {manager && <form ref={formRef} className="site-plan-upload" onSubmit={(event) => void addPlan(event)}><div><span className="team-kicker">ADD A REVISION</span><p>{order.status === "active" ? "PDF, JPEG, PNG, or WebP · up to 25 MB. A new approval supersedes the previous one." : "This work order is closed. Its plan history is read-only."}</p></div><div className="site-plan-upload-fields"><label className="onboarding-field"><span>REVISION LABEL</span><input value={revision} onChange={(event) => setRevision(event.target.value)} maxLength={40} required disabled={!canManage || busy} placeholder="Rev 01" /></label><label className="site-plan-file-select"><span>{file ? file.name : "Choose plan file"}</span><small>PDF / JPG / PNG / WEBP</small><input type="file" accept="application/pdf,image/jpeg,image/png,image/webp" disabled={!canManage || busy} onChange={(event) => setFile(event.currentTarget.files?.[0] ?? null)} /></label><button className="inline-primary" type="submit" disabled={!canManage || busy || !file || !revision.trim()}>{busy ? "Working…" : "Upload revision"}<span aria-hidden="true">→</span></button></div>{!canManage && order.status === "active" && <p className="site-plan-access-note">Only project managers and admins can add or approve revisions.</p>}{message && <p className="site-plan-success" role="status">{message}</p>}</form>}
    {manager && !error && !actionError && message === "" && plans.length > 0 && <p className="site-plan-audit-note">Uploads, approvals, and superseded revisions are recorded in the work-order audit trail.</p>}
  </section>;
}
