"use client";
import { ChangeEvent, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { CHECKLIST, clearRecord, createDefaultRecord, EvidenceItem, EvidenceKind, FieldRecord, loadRecord, restoreEvidenceAt, saveRecord, validateForSubmission } from "@/lib/field-state";
import DemoWorkspace from "@/components/demo-workspace";

type View = "workspace" | "field" | "review" | "messages" | "closeout";
type SaveState = "loading" | "saving" | "saved" | "unavailable";
const evidenceKinds: { id: EvidenceKind; label: string }[] = [
  { id: "coverage", label: "Coverage view" }, { id: "device", label: "Installed device" }, { id: "verification", label: "VMS verification" },
];
const FIELD_STEPS = ["Assignment", "Install checks", "Site evidence", "Field notes", "Review & send"];
const FIELD_STEP_COPY: [string, string][] = [
  ["Confirm the site and scope.", "Review the work order and approved coverage reference before you begin."],
  ["Verify the installation in the field.", "Work through each required check. Your progress saves on this device as you go."],
  ["Show what was installed.", "Add the coverage and device photos the project manager needs to review."],
  ["Leave the next team a clear note.", "Record the site details that matter for support, operations and closeout."],
  ["Review the record before handoff.", "Check every item below, then send the installation record to project management."],
];
const FIELD_REVIEW_COPY: Record<FieldRecord["phase"], [string, string]> = {
  work: FIELD_STEP_COPY[4],
  submitted: ["Waiting on project review.", "Your installation record is locked while the project manager reviews it."],
  "changes-requested": ["Review the requested correction.", "Address the project manager’s note, update the field record and send it back."],
  approved: ["Your installation is approved.", "The project manager has cleared this record for closeout."],
  closed: ["This field record is closed out.", "The approved snapshot and generated closeout are ready to view."],
};
const phaseLabels: Record<FieldRecord["phase"], string> = { work: "In progress", submitted: "Ready for review", "changes-requested": "Needs correction", approved: "Approved", closed: "Closed out" };

function dateLabel(value: string | null) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(value));
}

export default function FieldConsole() {
  const [view, setView] = useState<View>("workspace");
  const [demoResetKey, setDemoResetKey] = useState(0);
  const [fieldStep, setFieldStep] = useState(0);
  const [record, setRecord] = useState<FieldRecord>(() => createDefaultRecord());
  const [ready, setReady] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [evidenceKind, setEvidenceKind] = useState<EvidenceKind>("coverage");
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [correctionDraft, setCorrectionDraft] = useState("");
  const [notice, setNotice] = useState("");
  const [removedPhoto, setRemovedPhoto] = useState<{ item: EvidenceItem; index: number } | null>(null);
  const [online, setOnline] = useState(true);

  useEffect(() => {
    let active = true;
    loadRecord().then((saved) => {
      if (!active) return;
      const restored = saved ?? createDefaultRecord();
      setRecord(restored);
      setFieldStep(restored.phase === "changes-requested" ? 3 : ["submitted", "approved", "closed"].includes(restored.phase) ? 4 : 0);
      setReady(true); setSaveState("saved");
    }).catch(() => {
      if (!active) return;
      setReady(true); setSaveState("unavailable");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!ready) return;
    setSaveState("saving");
    const timer = window.setTimeout(() => saveRecord(record).then(() => setSaveState("saved")).catch(() => setSaveState("unavailable")), 240);
    return () => window.clearTimeout(timer);
  }, [record, ready]);

  useEffect(() => {
    const urls = Object.fromEntries(record.evidence.map((item) => [item.id, item.imageUrl ?? (item.blob ? URL.createObjectURL(item.blob) : "")]));
    setPreviews(urls);
    return () => record.evidence.forEach((item) => { if (item.blob && !item.imageUrl) URL.revokeObjectURL(urls[item.id]); });
  }, [record.evidence]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update(); window.addEventListener("online", update); window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  const canEdit = record.phase === "work" || record.phase === "changes-requested";
  const completion = Math.round(record.checked.length / CHECKLIST.length * 100);
  const missing = useMemo(() => validateForSubmission(record), [record]);
  const fieldPageCopy = fieldStep === 4 ? FIELD_REVIEW_COPY[record.phase] : FIELD_STEP_COPY[fieldStep];
  const readinessTitle = record.phase === "closed" ? "Closeout package generated." : record.phase === "approved" ? "Approved for closeout." : record.phase === "submitted" ? "Awaiting project manager review." : record.phase === "changes-requested" ? "Correction requested." : missing.length ? `${missing.length} item${missing.length === 1 ? "" : "s"} to complete` : "Your field record is ready.";
  const readinessDescription = record.phase === "closed" ? "The approved field record is locked and ready to export." : record.phase === "approved" ? "The review is complete. Open Closeout to generate the final package." : record.phase === "submitted" ? "The field record and its evidence are with the project manager." : record.phase === "changes-requested" ? "Resolve the requested change before sending the record again." : missing.length ? "Resolve the items below before sending this record for review." : "Your checks, photos and field note will be sent together.";
  const coverageCount = record.evidence.filter((item) => item.kind === "coverage").length;
  const deviceCount = record.evidence.filter((item) => item.kind === "device").length;
  const saveLabel = saveState === "loading" ? "Opening local draft" : saveState === "saving" ? "Saving on this device" : saveState === "saved" ? "Draft saved on this device" : "Local storage unavailable";

  function updateRecord(change: (previous: FieldRecord) => FieldRecord) {
    setRecord((previous) => change(previous)); setNotice(""); setRemovedPhoto(null);
  }
  function removePhoto(id: string) {
    const index = record.evidence.findIndex((photo) => photo.id === id);
    if (index < 0) return;
    const item = record.evidence[index];
    updateRecord((previous) => ({ ...previous, evidence: previous.evidence.filter((photo) => photo.id !== id) }));
    setRemovedPhoto({ item, index });
  }
  function undoRemovePhoto() {
    if (!removedPhoto || !canEdit) return;
    const { item, index } = removedPhoto;
    updateRecord((previous) => ({ ...previous, evidence: restoreEvidenceAt(previous.evidence, item, index) }));
    setNotice("Photo restored to this local draft.");
  }
  function toggleCheck(id: string) {
    updateRecord((previous) => {
      const checked = new Set(previous.checked);
      checked.has(id) ? checked.delete(id) : checked.add(id);
      return { ...previous, checked: [...checked] };
    });
  }
  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    const remaining = Math.max(0, 8 - record.evidence.length);
    const accepted: EvidenceItem[] = [];
    const rejected: string[] = [];
    let totalBytes = record.evidence.reduce((total, item) => total + (item.sizeBytes ?? item.blob?.size ?? 0), 0);
    for (const file of files) {
      if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) rejected.push(file.name + " is not a JPEG, PNG or WebP image");
      else if (file.size > 12 * 1024 * 1024) rejected.push(file.name + " exceeds the 12 MB limit");
      else if (totalBytes + file.size > 40 * 1024 * 1024) rejected.push(file.name + " would exceed the 40 MB total photo limit");
      else if (accepted.length >= remaining) rejected.push(file.name + " exceeds the 8-photo limit");
      else {
        accepted.push({ id: crypto.randomUUID(), name: file.name, kind: evidenceKind, caption: "", blob: file, addedAt: new Date().toISOString() });
        totalBytes += file.size;
      }
    }
    if (accepted.length) {
      updateRecord((previous) => ({ ...previous, evidence: [...previous.evidence, ...accepted] }));
      setNotice(accepted.length + (accepted.length === 1 ? " photo added to this device." : " photos added to this device."));
    }
    if (rejected.length) setNotice("Some photos were skipped: " + rejected.join("; ") + ".");
  }
  async function persistAction(next: FieldRecord, message: string) {
    setRecord(next); setNotice(message); setRemovedPhoto(null);
    try { await saveRecord(next); setSaveState("saved"); } catch { setSaveState("unavailable"); }
  }
  async function submitForReview() {
    const missingRequirements = validateForSubmission(record);
    if (missingRequirements.length) {
      const last = missingRequirements.pop();
      setFieldStep(record.checked.length !== CHECKLIST.length ? 1 : !coverageCount || !deviceCount ? 2 : !record.note.trim() ? 3 : 4);
      setNotice("Before you submit, " + missingRequirements.join(", ") + (missingRequirements.length ? " and " : "") + last + ".");
      return;
    }
    await persistAction({ ...record, phase: "submitted", submittedAt: new Date().toISOString() }, "Installation record sent to the project manager queue.");
    setView("review");
  }
  async function requestCorrection() {
    const note = correctionDraft.trim();
    if (!note) { setNotice("Add a clear correction note before returning this record."); return; }
    await persistAction({ ...record, phase: "changes-requested", managerNote: note, reviewedAt: new Date().toISOString() }, "Correction request sent to the field technician.");
    setCorrectionDraft("");
  }
  async function approveRecord() {
    await persistAction({ ...record, phase: "approved", reviewedAt: new Date().toISOString() }, "The installation record is approved for closeout.");
  }
  async function generateCloseout() {
    await persistAction({ ...record, phase: "closed", closedAt: new Date().toISOString() }, "Closeout package generated from the reviewed field record.");
  }
  async function resetRecord() {
    if (!window.confirm("Reset the local demo record, jobs and messages on this device? This removes its saved photos too.")) return;
    try {
      await clearRecord(); setRecord(createDefaultRecord()); setRemovedPhoto(null); setView("workspace"); setFieldStep(0); setDemoResetKey((current) => current + 1); setNotice("Local demo reset."); setSaveState("saved");
    } catch { setNotice("The local record could not be cleared. Please try again."); }
  }

  return <div className="app-shell">
    <aside className="rail">
      <a className="brand" href="#work" onClick={() => setView("field")} aria-label="GTS Field home"><img className="brand-logo" src="/brand/gts-field-wordmark.png" alt="" width="493" height="105" /></a>
      <div className="rail-label">WORKSPACE</div>
      <nav className="rail-nav" aria-label="Workspace">
        <NavButton active={view === "workspace"} number="01" label="Work orders" onClick={() => setView("workspace")} />
        <NavButton active={view === "field"} number="02" label="Field work" onClick={() => setView("field")} />
        <NavButton active={view === "review"} number="03" label="PM review" onClick={() => setView("review")} badge={record.phase === "submitted" ? "1" : undefined} />
        <NavButton active={view === "messages"} number="04" label="Messages" onClick={() => setView("messages")} />
        <NavButton active={view === "closeout"} number="05" label="Closeout" onClick={() => setView("closeout")} />
      </nav>
      <div className="rail-job"><div className="rail-label">ACTIVE WORK ORDER</div><strong>DEMO-1048</strong><span>Public safety · Video</span><div className="rail-progress"><span style={{ width: completion + "%" }} /></div><small>{completion}% of installation checks</small></div>
      <div className="rail-bottom"><span className="demo-lock">◎ SYNTHETIC DEMO</span><p>Design · Install<br />Document · Support</p></div>
    </aside>
    <div className="main-shell">
      <header className="topbar"><div className="crumb"><span>FIELD OPERATIONS</span><b>/</b><strong>{view === "workspace" ? "WORKSPACE" : view === "field" ? "INSTALLATION" : view === "review" ? "PROJECT REVIEW" : view === "messages" ? "TEAM MESSAGES" : "CLOSEOUT"}</strong></div>
        <div className="topbar-right"><span className={"save-indicator " + (saveState === "unavailable" ? "is-error" : "")}><i />{saveLabel}</span><span className="connection" title={online ? "Local demo; no server sync" : "Offline — changes stay on this device"}><i />{online ? "LOCAL" : "OFFLINE"}</span><button className="reset-demo-action" type="button" onClick={resetRecord} disabled={!ready}>Reset demo</button><span className="role-chip"><span className="role-avatar">FT</span><span>Field technician</span><b>DEMO</b></span></div>
      </header>
      <div className="mobile-brand"><button className="mobile-demo" type="button" onClick={resetRecord} disabled={!ready}>Reset demo</button><a className="mobile-home" href="#work" onClick={() => setView("field")} aria-label="GTS Field home"><span className="mobile-mark"><BrandMark /></span></a><span className={"mobile-presence" + (!online ? " is-offline" : "")}><i />{online ? "LOCAL" : "OFFLINE"}</span></div>
      <nav className="mobile-nav" aria-label="Workspace sections"><NavButton active={view === "workspace"} number="01" label="Jobs" onClick={() => setView("workspace")} /><NavButton active={view === "field"} number="02" label="Field" onClick={() => setView("field")} /><NavButton active={view === "review"} number="03" label="Review" onClick={() => setView("review")} badge={record.phase === "submitted" ? "1" : undefined} /><NavButton active={view === "messages"} number="04" label="Messages" onClick={() => setView("messages")} /><NavButton active={view === "closeout"} number="05" label="Closeout" onClick={() => setView("closeout")} /></nav>
      <main className="page-content">
        {!ready && <div className="loading-strip" role="status">Opening this device’s saved work record…</div>}
        <div className="demo-notice"><span className="demo-symbol">i</span><p><strong>Local demo · synthetic project record</strong><span>No sign-in, server sync or live GTS/customer data is connected. Draft text and photos stay in this browser.</span>{/* Temporary sales entry point; remove this link when the buyer converts. */}<Link className="temporary-walkthrough-link" href="/demo/walkthrough">Watch the workflow <span aria-hidden="true">↗</span></Link></p><span className="demo-pill">NOT PRODUCTION</span></div>
        <div className="demo-workspace-shell" hidden={view !== "workspace" && view !== "messages"}><DemoWorkspace key={demoResetKey} screen={view === "messages" ? "messages" : "work"} record={record} onOpenField={() => setView("field")} onOpenReview={() => setView("review")} onOpenCloseout={() => setView("closeout")} /></div>
        {view === "field" && <>
          <PageHeading eyebrow={`SURVEILLANCE INSTALLATION / STEP ${String(fieldStep + 1).padStart(2, "0")} OF 05`} title={fieldPageCopy[0]} description={fieldPageCopy[1]} phase={record.phase} />
          {record.phase === "changes-requested" && <div className="correction-callout"><span className="correction-mark">↳</span><div><strong>Returned by Maya Chen · Project manager</strong><p>{record.managerNote}</p></div><span className="callout-tag">ACTION REQUIRED</span></div>}
          <nav className="field-stepper" aria-label="Installation steps">{FIELD_STEPS.map((label, index) => <button type="button" key={label} className={fieldStep === index ? "is-current" : fieldStep > index ? "is-complete" : ""} onClick={() => index < fieldStep && setFieldStep(index)} aria-current={fieldStep === index ? "step" : undefined} disabled={index > fieldStep}><span>{fieldStep > index ? "✓" : String(index + 1).padStart(2, "0")}</span><strong>{label}</strong></button>)}</nav>
          <div className="field-context"><span>ACTIVE WORK ORDER</span><strong>DEMO-1048 · Public Safety Annex</strong><span>Cedar Grove, Georgia</span></div>
          {fieldStep === 4 && <section className="field-review-summary" aria-labelledby="field-review-title"><div><span className="section-label">SUBMISSION READINESS</span><h2 id="field-review-title">{readinessTitle}</h2><p>{readinessDescription}</p></div><div className="field-review-items"><div><span>INSTALLATION CHECKS</span><strong>{record.checked.length} / {CHECKLIST.length} verified</strong></div><div><span>COVERAGE PHOTO</span><strong>{coverageCount ? `${coverageCount} added` : "Required"}</strong></div><div><span>DEVICE PHOTO</span><strong>{deviceCount ? `${deviceCount} added` : "Required"}</strong></div><div><span>FIELD NOTE</span><strong>{record.note.trim() ? "Added" : "Required"}</strong></div></div>{missing.length > 0 && <ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul>}</section>}
          <div className="work-grid" data-field-step={fieldStep}>
            <div className="work-main">
              <section className="panel checklist-panel"><PanelHeading index="01" label="INSTALLATION CHECKLIST" title="Verify it in the field." aside={<span className="count-label">{record.checked.length} <i>/</i> {CHECKLIST.length} COMPLETE</span>} />
                <div className="checklist">{CHECKLIST.map((item, index) => {
                  const checked = record.checked.includes(item.id);
                  return <label className={"check-row " + (checked ? "is-checked" : "") + (!canEdit ? " is-locked" : "")} key={item.id}>
                    <input type="checkbox" checked={checked} disabled={!canEdit} onChange={() => toggleCheck(item.id)} /><span className="check-box" aria-hidden="true">{checked ? "✓" : String(index + 1).padStart(2, "0")}</span>
                    <span className="check-copy"><span className="check-group">{item.group}</span><strong>{item.title}</strong><small>{item.detail}</small></span>{checked && <span className="check-done">VERIFIED</span>}
                  </label>;
                })}</div><div className="checklist-foot"><span>CHECKS ARE TIED TO THIS WORK ORDER</span><span>{completion}%</span></div>
              </section>
              <section className="panel evidence-panel"><PanelHeading index="02" label="SITE EVIDENCE" title="Show the work." aside={<span className="count-label">{record.evidence.length} <i>/</i> 8 PHOTOS</span>} />
                <p className="section-intro">Capture the installed view and the device itself. Photos are stored with this local draft.</p>
                <div className="evidence-requirements"><Requirement met={coverageCount > 0} label="Coverage view" count={coverageCount} /><Requirement met={deviceCount > 0} label="Installed device" count={deviceCount} /></div>
                {record.evidence.length > 0 && <div className="evidence-grid">{record.evidence.map((item) => <article className="evidence-item" key={item.id}>
                  <div className="evidence-image">{previews[item.id] ? <img src={previews[item.id]} alt={item.caption || item.name} /> : <span>Loading photo…</span>}<span className="evidence-type">{evidenceKinds.find((kind) => kind.id === item.kind)?.label}</span>
                    {canEdit && <button className="remove-photo" type="button" onClick={() => removePhoto(item.id)} aria-label={"Remove " + item.name} title={"Remove " + item.name}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" /></svg></button>}</div>
                  <label className="caption-field"><span>PHOTO NOTE</span><input value={item.caption} onChange={(event) => updateRecord((previous) => ({ ...previous, evidence: previous.evidence.map((photo) => photo.id === item.id ? { ...photo, caption: event.target.value } : photo) }))} disabled={!canEdit} placeholder="Add context for the reviewer" /></label>
                  <div className="evidence-meta"><span>{item.name}</span><span>{Math.max(1, Math.round((item.sizeBytes ?? item.blob?.size ?? 0) / 1024))} KB</span></div>
                </article>)}</div>}
                {canEdit ? <div className="upload-row"><label className="select-wrap"><span>PHOTO TYPE</span><select value={evidenceKind} onChange={(event) => setEvidenceKind(event.target.value as EvidenceKind)}><option value="coverage">Coverage view</option><option value="device">Installed device</option><option value="verification">VMS verification</option></select></label>
                  <label className="upload-button"><input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple onChange={addPhotos} disabled={record.evidence.length >= 8} /><span aria-hidden="true">＋</span><span>Add field photos</span><small>JPEG · PNG · WEBP / 12 MB EACH · 40 MB TOTAL</small></label></div> : <div className="locked-message">Evidence is locked after submission.</div>}
                {canEdit && removedPhoto ? <p className="inline-notice" role="status">Photo removed from this local draft.<button className="undo-action" type="button" onClick={undoRemovePhoto}>Undo</button></p> : notice && <p className="inline-notice" role="status">{notice}</p>}
              </section>
              <section className="panel notes-panel"><PanelHeading index="03" label="FIELD NOTES" title="Leave a useful trail." aside={<span className="optional-tag">REQUIRED FOR SUBMISSION</span>} /><p className="section-intro">Record anything the next technician or the site team needs to know.</p>
                <label className="notes-field"><span className="visually-hidden">Field notes</span><textarea value={record.note} onChange={(event) => updateRecord((previous) => ({ ...previous, note: event.target.value }))} disabled={!canEdit} maxLength={1200} placeholder="Example: North entry camera re-aimed to clear the canopy edge. VMS recording confirmed with the site contact." rows={4} /><span>{record.note.length} / 1,200</span></label></section>
            </div>
            <aside className="job-rail"><section className="job-card"><div className="job-card-top"><span className="job-kicker">WORK ORDER</span><span className="job-id">DEMO-1048</span></div>
              <h2>Public Safety<br />Annex</h2><p className="job-address">Cedar Grove, Georgia <span>· synthetic site</span></p>
              <div className="job-meta"><div><span>SCOPE</span><strong>Video surveillance</strong></div><div><span>DEVICES</span><strong>12 cameras · 4 zones</strong></div><div><span>FIELD LEAD</span><strong>Jordan Ellis <i>· demo</i></strong></div><div><span>PROJECT MANAGER</span><strong>Maya Chen <i>· demo</i></strong></div></div>
              <div className="coverage-wrap"><div className="coverage-heading"><span>APPROVED SITE PLAN</span><span>REV 03 · SAMPLE</span></div><CoverageSketch /><p className="sketch-disclaimer">Synthetic sample. A project manager uploads a revision to the work order, approves it, and the assigned technician sees it here.</p></div></section>
              <section className="handoff-card"><span className="handoff-rule" /><span className="handoff-kicker">RECORD READINESS</span><strong>{record.phase === "submitted" ? "With the project manager." : record.phase === "approved" ? "Ready to close out." : record.phase === "closed" ? "Record complete." : "Every detail has a next reader."}</strong>
                <p>{record.phase === "submitted" ? "The field entry is locked until the PM review is complete." : record.phase === "changes-requested" ? "Resolve the note, update evidence if needed, then resubmit." : record.phase === "approved" || record.phase === "closed" ? "The review trail and field evidence travel together." : "The install checklist, photos and notes become one reviewable record."}</p>
                {canEdit && missing.length > 0 && <small className="validation-hint">Complete all checks, add one coverage view and one device photo, and write a field note.</small>}<div className="saved-line"><i />{saveLabel}</div>
              </section>
            </aside>
          </div>
          <div className="field-step-actions"><button className="step-back" type="button" onClick={() => setFieldStep((current) => Math.max(0, current - 1))} disabled={fieldStep === 0}>← <span>Back</span></button><span>{saveLabel}</span>{fieldStep < FIELD_STEPS.length - 1 ? <button className="primary-button" type="button" onClick={() => setFieldStep((current) => Math.min(FIELD_STEPS.length - 1, current + 1))}><span>{fieldStep === 0 ? "Confirm assignment" : fieldStep === 1 ? "Continue to site evidence" : fieldStep === 2 ? "Continue to field notes" : "Review installation record"}</span><b>→</b></button> : canEdit ? <button className="primary-button" type="button" onClick={submitForReview}><span>{record.phase === "changes-requested" ? "Resubmit for review" : "Submit for project review"}</span><b>↗</b></button> : <button className="primary-button" type="button" onClick={() => setView(record.phase === "closed" || record.phase === "approved" ? "closeout" : "review")}><span>{record.phase === "closed" || record.phase === "approved" ? "View closeout package" : "Open project review"}</span><b>↗</b></button>}</div>
        </>}
        {view === "review" && <ReviewView record={record} previews={previews} onApprove={approveRecord} onRequest={requestCorrection} correctionDraft={correctionDraft} setCorrectionDraft={setCorrectionDraft} goField={() => setView("field")} goCloseout={() => setView("closeout")} notice={notice} />}
        {view === "closeout" && <>
          <PageHeading eyebrow="PROJECT DELIVERY / DEMO-1048" title="Close the loop with a record." description="The package brings the field work, reviewer decision and supporting evidence together." phase={record.phase} />
          {record.phase !== "approved" && record.phase !== "closed" ? <section className="closeout-gate panel"><span className="gate-number">03</span><div><span className="section-label">CLOSEOUT PACKAGE</span><h2>Project manager approval comes first.</h2><p>After the PM approves this installation, generate the closeout package from the reviewed record.</p><button className="text-action" onClick={() => setView("review")}>Open PM review <b>↗</b></button></div><div className="gate-progress"><span>WORKFLOW</span><strong>FIELD <b>→</b> REVIEW <b>→</b> CLOSEOUT</strong><div><i style={{ width: record.phase === "submitted" || record.phase === "changes-requested" ? "66%" : "33%" }} /></div></div></section>
            : <CloseoutView record={record} previews={previews} generated={record.phase === "closed"} onGenerate={generateCloseout} />}
        </>}
        <footer className="app-footer"><span>GTS FIELD <i>·</i> PRODUCT CONCEPT / LOCAL PROTOTYPE</span><a href="/workspace">Secure team workspace ↗</a><a href="https://georgiatechnologysystems.net/solutions/video-surveillance/" target="_blank" rel="noreferrer">GTS surveillance capabilities ↗</a></footer>
      </main>
    </div>
  </div>;
}

function BrandMark() { return <img className="brand-mark" src="/brand/gts-field-symbol.png" alt="" width="29" height="29" />; }
function StatusDot({ phase }: { phase: FieldRecord["phase"] }) { return <span className={"status-dot status-" + phase} aria-hidden="true" />; }
function NavButton({ active, number, label, badge, onClick }: { active: boolean; number: string; label: string; badge?: string; onClick: () => void }) {
  const name = label.toLowerCase();
  const icon = name.includes("field") ? <><path d="M4 11 12 4l8 7" /><path d="M6.5 10v9h11v-9M9.5 19v-5h5v5" /></> : name.includes("review") ? <><path d="M5 4.5h14v15H5z" /><path d="m8 12 2.5 2.5L16 9" /></> : name.includes("message") ? <><path d="M5 5.5h14v11H9l-4 3z" /><path d="M8.5 9.5h7M8.5 12.5h5" /></> : name.includes("job") || name.includes("work") ? <><path d="M4 8h16v12H4z" /><path d="M9 8V5h6v3M4 12h16M10 12v2h4v-2" /></> : <><path d="M6 3.5h9l4 4V20H6z" /><path d="M14 3.5V8h5M9 12h7M9 15.5h7" /></>;
  return <button className={"nav-button " + (active ? "active" : "")} aria-current={active ? "page" : undefined} onClick={onClick}><span className="nav-number">{number}</span><svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg><span>{label}</span>{badge && <b className="nav-badge">{badge}</b>}<i aria-hidden="true">↗</i></button>;
}
function PageHeading({ eyebrow, title, description, phase }: { eyebrow: string; title: string; description: string; phase: FieldRecord["phase"] }) {
  return <section className="page-heading"><div><div className="page-eyebrow"><span className="eyebrow-mark" />{eyebrow}</div><h1 aria-live="polite" aria-atomic="true">{title}</h1><p>{description}</p></div><div className="record-state"><span className="record-state-label">RECORD STATE</span><span className={"phase-chip phase-" + phase}><StatusDot phase={phase} />{phaseLabels[phase]}</span></div></section>;
}
function PanelHeading({ index, label, title, aside }: { index: string; label: string; title: string; aside?: React.ReactNode }) {
  return <div className="panel-heading"><div className="panel-heading-main"><span className="panel-index">{index}</span><div><span className="section-label">{label}</span><h2>{title}</h2></div></div>{aside}</div>;
}
function Requirement({ met, label, count }: { met: boolean; label: string; count: number }) {
  return <div className={"requirement " + (met ? "met" : "")}><span>{met ? "✓" : "○"}</span><div><strong>{label}</strong><small>{met ? count + (count === 1 ? " photo added" : " photos added") : "At least one required"}</small></div></div>;
}
function CoverageSketch() {
  return <div className="site-sketch" aria-label="Illustrative camera coverage layout, not to scale"><div className="sketch-topline"><span>ANNEX · LEVEL 01</span><span>NOT TO SCALE</span></div>
    <svg viewBox="0 0 340 186" role="img" aria-labelledby="plan-title plan-desc"><title id="plan-title">Illustrative camera coverage layout</title><desc id="plan-desc">Four camera positions around a simple building outline.</desc>
      <path className="plan-boundary" d="M59 34h218v116H59z" /><path className="plan-wall" d="M143 34v48h61v68M59 91h84M204 82h73M95 91v59" />
      <path className="plan-soft" d="M65 40 18 14M270 39l53-25M63 144l-46 28M270 144l54 29M164 39l-36 34M215 100l43 36" /><path className="plan-coverage" d="M65 40 18 14M270 39l53-25M63 144l-46 28M270 144l54 29" />
      {[["C1", 59, 34], ["C2", 277, 34], ["C3", 59, 150], ["C4", 277, 150]].map(([label, x, y]) => <g key={label as string} className="camera-point" transform={"translate(" + x + " " + y + ")"}><circle r="11" /><text y="3" textAnchor="middle">{label as string}</text></g>)}
      <text className="plan-zone" x="103" y="67">PUBLIC ENTRY</text><text className="plan-zone" x="161" y="117">DISPATCH</text><text className="plan-zone" x="217" y="135">VEHICLE BAY</text>
    </svg><div className="sketch-legend"><span><i /> CAMERA POSITION</span><span><b /> VIEW DIRECTION</span></div>
  </div>;
}

function ReviewView({ record, previews, onApprove, onRequest, correctionDraft, setCorrectionDraft, goField, goCloseout, notice }: {
  record: FieldRecord; previews: Record<string, string>; onApprove: () => void; onRequest: () => void; correctionDraft: string;
  setCorrectionDraft: (value: string) => void; goField: () => void; goCloseout: () => void; notice: string;
}) {
  const [showCorrection, setShowCorrection] = useState(false);
  if (record.phase === "work") return <><PageHeading eyebrow="PROJECT MANAGER / DEMO-1048" title="Review the record, then release it." description="A clear handoff keeps site details, evidence and the decision in one place." phase={record.phase} />
    <section className="empty-review panel"><span className="empty-index">02</span><div><span className="section-label">PROJECT MANAGER QUEUE</span><h2>No field record is waiting yet.</h2><p>Complete the installation checks, add the required photos and submit from Field work. The record will appear here automatically.</p><button className="text-action" onClick={goField}>Return to field work <b>↗</b></button></div><div className="queue-status"><StatusDot phase={record.phase} /><span>WAITING FOR FIELD SUBMISSION</span></div></section></>;
  if (record.phase === "changes-requested") return <><PageHeading eyebrow="PROJECT MANAGER / DEMO-1048" title="Review the record, then release it." description="A clear handoff keeps site details, evidence and the decision in one place." phase={record.phase} />
    <section className="panel returned-panel"><PanelHeading index="02" label="PROJECT MANAGER QUEUE" title="Waiting on the field team." aside={<span className="status-badge status-badge-returned"><StatusDot phase={record.phase} />CORRECTION REQUESTED</span>} /><div className="returned-note"><span>PM NOTE / MAYA CHEN</span><p>{record.managerNote}</p><small>Returned {dateLabel(record.reviewedAt)} · DEMO</small></div><button className="text-action" onClick={goField}>Open field record <b>↗</b></button></section></>;
  if (record.phase === "approved" || record.phase === "closed") return <><PageHeading eyebrow="PROJECT MANAGER / DEMO-1048" title="Review the record, then release it." description="A clear handoff keeps site details, evidence and the decision in one place." phase={record.phase} />
    <section className="panel approved-panel"><div className="approval-mark">✓</div><div><span className="section-label">REVIEW DECISION / {dateLabel(record.reviewedAt)}</span><h2>Approved by Maya Chen.</h2><p>The field record passed project manager review. The closeout package can now be generated.</p><button className="primary-button" onClick={goCloseout}><span>Continue to closeout</span><b>↗</b></button></div><span className="approved-stamp">GTS<br />FIELD</span></section></>;
  return <><PageHeading eyebrow="PROJECT MANAGER / DEMO-1048" title="Review the record, then release it." description="A clear handoff keeps site details, evidence and the decision in one place." phase={record.phase} />
    <div className="review-layout"><div className="review-main">
      <section className="panel review-summary"><div className="review-topline"><span className="section-label">SUBMITTED INSTALLATION RECORD</span><span className="review-submitted">SENT {dateLabel(record.submittedAt)} · DEMO</span></div>
        <div className="review-title-row"><div><h2>Public Safety Annex</h2><p>Cedar Grove, Georgia <i>· synthetic site</i></p></div><span className="status-badge status-badge-review"><StatusDot phase={record.phase} />AWAITING DECISION</span></div>
        <div className="review-meta"><div><span>WORK ORDER</span><strong>DEMO-1048</strong></div><div><span>SCOPE</span><strong>12 camera installation</strong></div><div><span>FIELD TECH</span><strong>Jordan Ellis <i>· demo</i></strong></div><div><span>PHOTOS</span><strong>{record.evidence.length} files attached</strong></div></div>
      </section>
      <section className="panel review-checks"><PanelHeading index="01" label="FIELD VERIFICATION" title="Installation checks" aside={<span className="count-label">{record.checked.length} <i>/</i> {CHECKLIST.length} VERIFIED</span>} />
        <div className="review-check-list">{CHECKLIST.map((item) => <div className="review-check-row" key={item.id}><span className={record.checked.includes(item.id) ? "review-check-pass" : "review-check-miss"}>{record.checked.includes(item.id) ? "✓" : "—"}</span><div><span>{item.group}</span><strong>{item.title}</strong></div><small>{record.checked.includes(item.id) ? "VERIFIED" : "NOT COMPLETE"}</small></div>)}</div>
      </section>
      <section className="panel review-evidence"><PanelHeading index="02" label="SITE EVIDENCE" title="Photos & field notes" aside={<span className="count-label">{record.evidence.length} ATTACHED</span>} />
        {record.evidence.length ? <div className="review-photo-grid">{record.evidence.map((item) => <figure key={item.id}><div>{previews[item.id] && <img src={previews[item.id]} alt={item.caption || item.name} />}</div><figcaption><span>{evidenceKinds.find((kind) => kind.id === item.kind)?.label}</span><strong>{item.caption || item.name}</strong></figcaption></figure>)}</div> : <p className="empty-inline">No photos attached.</p>}
        <div className="field-note-read"><span>FIELD NOTE / JORDAN ELLIS</span><p>{record.note || "No field note submitted."}</p></div>
      </section>
    </div><aside className="review-decision"><div className="decision-head"><span className="section-label">REVIEW DECISION</span><span>02 / QUALITY GATE</span></div><h2>Release the next step.</h2><p>Approve to let the closeout package be generated, or return one specific correction to the field team.</p>
      <div className="decision-context"><span>SUBMISSION CHECK</span><strong>{record.checked.length === CHECKLIST.length && record.evidence.some((item) => item.kind === "coverage") && record.evidence.some((item) => item.kind === "device") ? "All required items present" : "Review required items"}</strong><small>Checklist · coverage view · device photo · field note</small></div>
      {!showCorrection ? <div className="decision-actions"><button className="primary-button" onClick={onApprove}><span>Approve installation</span><b>✓</b></button><button className="correction-button" onClick={() => setShowCorrection(true)}>Request a correction <b>↗</b></button></div>
        : <div className="correction-form"><label htmlFor="correction-note">CORRECTION FOR THE FIELD TEAM</label><textarea id="correction-note" value={correctionDraft} onChange={(event) => setCorrectionDraft(event.target.value)} rows={5} maxLength={600} placeholder="Name the camera or zone, the issue, and the evidence needed to resolve it." /><small>Be specific enough to act on at the site.</small><button className="primary-button" onClick={onRequest}><span>Return for correction</span><b>↗</b></button><button className="cancel-correction" onClick={() => setShowCorrection(false)}>Cancel</button></div>}
      {notice && <p className="inline-notice" role="status">{notice}</p>}<div className="decision-audit"><span>REVIEWED BY</span><strong>Maya Chen <i>· synthetic reviewer</i></strong><span>REVIEW ACTIVITY</span><p>Decision and correction notes are stored in this local demo record.</p></div>
    </aside></div>
  </>;
}

function CloseoutView({ record, previews, generated, onGenerate }: { record: FieldRecord; previews: Record<string, string>; generated: boolean; onGenerate: () => void }) {
  return <div className="closeout-layout">
    <div className="closeout-action"><span><StatusDot phase={record.phase} />{generated ? "PACKAGE GENERATED · " + dateLabel(record.closedAt) : "APPROVED · " + dateLabel(record.reviewedAt)}</span>{generated ? <button className="primary-button print-button" onClick={() => window.print()}><span>Print / Save as PDF</span><b>↓</b></button> : <button className="primary-button" onClick={onGenerate}><span>Generate closeout package</span><b>↗</b></button>}{generated && <a className="closeout-next-job" href="/workspace">Open work order register <b aria-hidden="true">→</b></a>}</div>
    <article className="closeout-sheet"><div className="closeout-sheet-head"><div className="closeout-wordmark"><img src="/brand/gts-field-wordmark.png" width="156" height="32" alt="GTS Field by Georgia Technology Systems" /></div><span className="closeout-doc-type">INSTALLATION<br />CLOSEOUT RECORD</span></div>
      <div className="closeout-title"><span>DEMO-1048 <i>·</i> VIDEO SURVEILLANCE</span><h2>Public Safety Annex</h2><p>Cedar Grove, Georgia <b>·</b> Synthetic site record</p></div>
      <div className="closeout-facts"><div><span>FIELD LEAD</span><strong>Jordan Ellis <i>· demo</i></strong></div><div><span>PROJECT MANAGER</span><strong>Maya Chen <i>· demo</i></strong></div><div><span>REVIEW DECISION</span><strong>Approved · {dateLabel(record.reviewedAt)}</strong></div><div><span>PACKAGE STATUS</span><strong>{generated ? "Generated · " + dateLabel(record.closedAt) : "Ready to generate"}</strong></div><div><span>SITE PLAN</span><strong>Rev 03 · illustrative sample</strong></div></div>
      <section className="closeout-section"><div className="closeout-section-head"><span>01 / INSTALLATION RECORD</span><span>{record.checked.length} / {CHECKLIST.length} CHECKS VERIFIED</span></div><div className="closeout-checks">{CHECKLIST.map((item) => <div key={item.id}><span className={record.checked.includes(item.id) ? "review-check-pass" : "review-check-miss"}>{record.checked.includes(item.id) ? "✓" : "—"}</span><p>{item.title}</p><small>{item.group}</small></div>)}</div></section>
      <section className="closeout-section"><div className="closeout-section-head"><span>02 / FIELD EVIDENCE</span><span>{record.evidence.length} PHOTOS</span></div><div className="closeout-photos">{record.evidence.map((item) => <figure key={item.id}><div>{previews[item.id] && <img src={previews[item.id]} alt={item.caption || item.name} />}</div><figcaption><span>{evidenceKinds.find((kind) => kind.id === item.kind)?.label}</span><strong>{item.caption || item.name}</strong></figcaption></figure>)}</div></section>
      <section className="closeout-section closeout-notes"><div className="closeout-section-head"><span>03 / FIELD NOTE</span><span>SUBMITTED BY JORDAN ELLIS</span></div><p>{record.note || "No field note supplied."}</p></section>
      <section className="closeout-section closeout-approval"><div><span>04 / PROJECT REVIEW</span><p>{record.managerNote ? "Correction resolved: " + record.managerNote : "Approved by Maya Chen, project manager."}</p></div><span className="approved-stamp"><img src="/brand/gts-field-symbol.png" width="28" height="28" alt="" /></span></section>
      <footer className="closeout-sheet-foot"><span>GTS FIELD · LOCAL PROTOTYPE</span><span>THIS DOCUMENT CONTAINS SYNTHETIC DEMO DATA</span></footer>
    </article>
  </div>;
}
