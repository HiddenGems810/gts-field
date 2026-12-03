"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const scenes = [
  { label: "Set up the job", eyebrow: "01 / COMMAND CENTER", title: "Start with a clear assignment.", copy: "Open any work order with its site context, priority, device schedule, and field lead. Every job maintains its own isolated IndexedDB record on device." },
  { label: "Approve the plan", eyebrow: "02 / SITE PLAN", title: "Put the right drawing in the field.", copy: "The manager approves a plan revision before work begins. Technicians verify individual cameras against the interactive floor schematic while earlier revisions remain archived." },
  { label: "Open the assignment", eyebrow: "03 / TECHNICIAN", title: "The crew arrives with context.", copy: "The technician opens the assignment, reviews device locations and mounts on the schematic, and confirms the installation scope offline or online." },
  { label: "Document the install", eyebrow: "04 / FIELD RECORD", title: "Capture work and device proof together.", copy: "Device-level verification, five mandatory installation checks, validated coverage and hardware photos, and a field note build one reviewable record." },
  { label: "Submit for review", eyebrow: "05 / HANDOFF", title: "Send a complete record forward.", copy: "Submission enforces mandatory checks, devices, photos, and notes before locking the revision and routing it to the Project Manager review queue." },
  { label: "Resolve corrections", eyebrow: "06 / CORRECTION LOOP", title: "Make review feedback traceable.", copy: "If an item fails inspection, the manager flags exact devices or checklist items. Resubmissions preserve every prior review round cleanly in the audit timeline." },
  { label: "Close out the work", eyebrow: "07 / APPROVAL", title: "Approval becomes a sealed deliverable.", copy: "After final approval, GTS Field generates an immutable closeout record with a SHA verification digest, device table, photo manifest, PDF export, and JSON backup." },
  { label: "Move to the next job", eyebrow: "08 / OPERATIONS", title: "Finish one job. Keep the fleet moving.", copy: "Sealed jobs lock against accidental edits while remaining work orders, open corrections, and coordination threads stay live in the Command Center." },
];

const installChecks = ["Coverage matches plan", "Mounts sealed", "Cables labeled", "Live view and recording", "Operator handoff tested"];

export default function WorkflowWalkthrough() {
  const [active, setActive] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const current = scenes[active];

  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReducedMotion(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (reducedMotion && playing) setPlaying(false);
  }, [reducedMotion, playing]);

  useEffect(() => {
    if (!playing || reducedMotion) return;
    const timer = window.setTimeout(() => {
      if (active === scenes.length - 1) setPlaying(false);
      else setActive((step) => step + 1);
    }, 4600);
    return () => window.clearTimeout(timer);
  }, [active, playing, reducedMotion]);

  function goTo(step: number) {
    setActive(Math.max(0, Math.min(scenes.length - 1, step)));
    if (window.matchMedia("(max-width: 720px)").matches) {
      document.querySelector(".walkthrough-stage")?.scrollIntoView({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
    }
  }

  return <div className="walkthrough-page">
    <header className="walkthrough-header">
      <Link href="/demo" className="walkthrough-brand" aria-label="GTS Field demo home">
        <img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" />
      </Link>
      <span className="walkthrough-header-label"><i aria-hidden="true" /> PRESENTATION PREVIEW</span>
      <Link href="/demo" className="walkthrough-exit">Return to demo <span aria-hidden="true">↗</span></Link>
    </header>

    <main className="walkthrough-main">
      <div className="walkthrough-intro">
        <div>
          <p className="walkthrough-kicker"><span /> FIELD OPERATIONS / WORK ORDER LIFECYCLE</p>
          <h1>From approved plan<br />to <em>installation closeout.</em></h1>
          <p className="walkthrough-subtitle">One job moves from project manager to field technician, through review and corrections, then into a complete closeout record.</p>
        </div>
        <div className="walkthrough-meta"><span>~32 SECOND GUIDED TOUR</span><span>8 STEPS · ONE WORK ORDER</span><small>Synthetic presentation record · DEMO-1048</small></div>
      </div>

      <section className="walkthrough-stage" aria-label="GTS Field workflow presentation">
        <div className="walkthrough-story" aria-live="polite" aria-atomic="true">
          <span className="walkthrough-step-label">{current.eyebrow}</span>
          <span className="walkthrough-step-count">{String(active + 1).padStart(2, "0")} <i>/</i> {String(scenes.length).padStart(2, "0")}</span>
          <h2 key={current.title} className="walkthrough-title">{current.title}</h2>
          <p key={current.copy} className="walkthrough-copy">{current.copy}</p>
          <div className="walkthrough-trace" aria-hidden="true"><span style={{ width: `${((active + 1) / scenes.length) * 100}%` }} /></div>
          <p className="walkthrough-record-note"><b>DEMO-1048</b><span>Public Safety Annex</span><span>Cedar Grove · Synthetic site</span></p>
        </div>

        <div className="walkthrough-visual" key={active} aria-label={`Illustration: ${current.label}`}>
          <VisualScene step={active} />
        </div>
      </section>

      <div className="walkthrough-controls">
        <div className="walkthrough-transport">
          <button type="button" className="walkthrough-play" disabled={reducedMotion} onClick={() => {
            if (active === scenes.length - 1 && !playing) setActive(0);
            setPlaying((value) => !value);
          }} aria-label={playing ? "Pause walkthrough" : active === scenes.length - 1 ? "Replay walkthrough" : "Play walkthrough"}>
            {playing ? <><span aria-hidden="true">Ⅱ</span> Pause</> : <><span aria-hidden="true">{active === scenes.length - 1 ? "↺" : "▶"}</span> {active === scenes.length - 1 ? "Replay walkthrough" : "Play walkthrough"}</>}
          </button>
          <button type="button" className="walkthrough-skip" onClick={() => goTo(active - 1)} disabled={active === 0} aria-label="Previous step">← <span>Back</span></button>
          <button type="button" className="walkthrough-skip" onClick={() => goTo(active + 1)} disabled={active === scenes.length - 1} aria-label="Next step"><span>Next</span> →</button>
        </div>
        {reducedMotion && <p className="walkthrough-motion-note">Reduced motion is on. Use the step controls to move through the story.</p>}
        <nav className="walkthrough-steps" aria-label="Choose a workflow step">
          {scenes.map((scene, index) => <button type="button" key={scene.label} onClick={() => goTo(index)} className={index === active ? "is-active" : index < active ? "is-complete" : ""} aria-current={index === active ? "step" : undefined} aria-label={`Step ${index + 1}: ${scene.label}`}>
            <span>{index < active ? "✓" : String(index + 1).padStart(2, "0")}</span><b>{scene.label}</b>
          </button>)}
        </nav>
      </div>

      <footer className="walkthrough-footer"><span><i aria-hidden="true" /> LOCAL PRESENTATION · SYNTHETIC SAMPLE DATA</span><Link href="/demo">Explore the interactive demo <b aria-hidden="true">↗</b></Link></footer>
    </main>
  </div>;
}

function VisualScene({ step }: { step: number }) {
  if (step === 0) return <div className="walk-visual-content walk-work-order">
    <VisualTopline label="NEW WORK ORDER" state="ASSIGNED" />
    <div className="walk-work-order-heading"><span>DEMO-1048</span><strong>Public Safety Annex</strong><small>Video surveillance · Cedar Grove, GA</small></div>
    <div className="walk-work-order-details"><div><span>FIELD LEAD</span><strong>Jordan Ellis</strong></div><div><span>PROJECT MANAGER</span><strong>Maya Chen</strong></div><div><span>SCOPE</span><strong>12 cameras · 4 zones</strong></div><div><span>PLAN REQUIRED</span><strong>Yes</strong></div></div>
    <div className="walk-assignment-line"><span className="walk-avatar">JE</span><span><b>Assigned to Jordan Ellis</b><small>Installation · 1 work order</small></span><i>✓</i></div>
    <div className="walk-context-label">ONE RECORD · SCOPE, OWNER, SITE AND STATUS</div>
  </div>;
  if (step === 1) return <div className="walk-visual-content walk-plan-scene">
    <VisualTopline label="SITE PLAN HISTORY" state="REV 03 APPROVED" />
    <div className="walk-plan-layout"><div className="walk-plan-drawing"><FloorPlan /><span>PUBLIC SAFETY ANNEX / COVERAGE ZONES</span></div>
      <div className="walk-plan-events"><div className="walk-plan-event"><i>01</i><span><b>Rev 03 uploaded</b><small>PDF · linked to DEMO-1048</small></span><b>✓</b></div><div className="walk-plan-event"><i>02</i><span><b>Manager approval</b><small>Current approved revision</small></span><b>✓</b></div><div className="walk-plan-event is-muted"><i>03</i><span><b>Revision history</b><small>Earlier versions retained</small></span><span>›</span></div></div></div>
    <p className="walk-visual-footnote">Only the approved revision becomes the technician’s current field reference.</p>
  </div>;
  if (step === 2) return <div className="walk-visual-content walk-assignment-scene">
    <div className="walk-phone"><div className="walk-phone-top"><span>9:41</span><span>•••</span></div><div className="walk-phone-brand"><img src="/brand/gts-field-symbol.png" alt="" width="40" height="40" /><span>MY ASSIGNMENT</span></div>
      <p className="walk-phone-kicker">DEMO-1048 · TODAY</p><h3>Public Safety<br />Annex</h3><p className="walk-phone-address">Cedar Grove, Georgia</p>
      <div className="walk-phone-plan"><span>APPROVED SITE PLAN</span><b>Rev 03 · PDF <i>↗</i></b><small>Approved drawing for this visit</small></div>
      <div className="walk-phone-scope"><span>INSTALLATION SCOPE</span><strong>12 cameras <i>·</i> 4 zones</strong></div>
      <div className="walk-phone-button">Begin installation <b>→</b></div>
    </div><div className="walk-phone-side"><span className="walk-phone-side-index">FIELD VIEW</span><h3>Ready before<br />the first drill.</h3><p>Assignment, location, scope and approved plan travel together on the technician’s job.</p><span className="walk-mini-steps"><i>01</i> Assignment <b>→</b> <i>02</i> Install</span></div>
  </div>;
  if (step === 3) return <div className="walk-visual-content walk-record-scene">
    <VisualTopline label="INSTALLATION RECORD" state="5 / 5 VERIFIED" />
    <div className="walk-record-layout"><div className="walk-check-list">{installChecks.map((item, index) => <div className="walk-check" key={item} style={{ animationDelay: `${index * 90}ms` }}><i>✓</i><span>{item}</span><small>VERIFIED</small></div>)}</div>
      <div className="walk-evidence-side"><span className="walk-mini-label">FIELD EVIDENCE</span><div className="walk-evidence-tiles"><div><b>▧</b><span>COVERAGE VIEW</span><small>Photo added</small></div><div><b>⌖</b><span>INSTALLED DEVICE</span><small>Photo added</small></div></div><div className="walk-note-card"><span>FIELD NOTE</span><p>Final view confirmed with site contact. VMS recording checked.</p><i>NOTE SAVED TO WORK ORDER</i></div></div></div>
    <p className="walk-visual-footnote">Sample evidence slots · no customer imagery is shown.</p>
  </div>;
  if (step === 4) return <div className="walk-visual-content walk-submit-scene">
    <VisualTopline label="READY FOR PROJECT REVIEW" state="SUBMITTED" />
    <div className="walk-submit-heading"><div className="walk-submit-check">✓</div><div><span>DEMO-1048</span><strong>Installation record sent</strong><small>Project manager review is next</small></div></div>
    <div className="walk-submit-items"><div><i>✓</i><span>Installation checklist</span><b>5 / 5</b></div><div><i>✓</i><span>Required field photos</span><b>2 types</b></div><div><i>✓</i><span>Field note</span><b>Included</b></div></div>
    <div className="walk-handoff"><span className="walk-avatar walk-avatar-pm">MC</span><span><b>Maya Chen</b><small>Project manager · review queue</small></span><i>RECEIVED</i></div>
    <p className="walk-visual-footnote">Submission validates the required record before it moves to manager review.</p>
  </div>;
  if (step === 5) return <div className="walk-visual-content walk-correction-scene">
    <VisualTopline label="REVIEW ACTIVITY" state="RESUBMITTED · IN REVIEW" />
    <div className="walk-audit-list"><div className="walk-audit-entry"><i className="is-green">✓</i><span><b>Submitted for review</b><small>Jordan Ellis · Field technician</small></span><em>RECORD LOCKED</em></div><div className="walk-audit-entry is-returned"><i>↶</i><span><b>Correction requested</b><small>Confirm the entry camera clears the canopy.</small></span><em>BY MAYA CHEN</em></div><div className="walk-audit-entry"><i className="is-green">✓</i><span><b>Updated and resubmitted</b><small>Technician added a new coverage view.</small></span><em>REVISION SAVED</em></div><div className="walk-audit-entry is-current"><i className="is-green">✓</i><span><b>Ready for final review</b><small>History remains attached to this work order.</small></span><em>IN REVIEW</em></div></div>
    <div className="walk-audit-caption"><span>TIME-STAMPED DECISIONS</span><span>ONE AUDIT TRAIL</span></div>
  </div>;
  if (step === 6) return <div className="walk-visual-content walk-closeout-scene">
    <div className="walk-closeout-paper"><div className="walk-paper-head"><img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" /><span>INSTALLATION<br />CLOSEOUT RECORD</span></div><div className="walk-paper-title"><span>DEMO-1048 <i>·</i> VIDEO SURVEILLANCE</span><h3>Public Safety Annex</h3><p>Cedar Grove, Georgia · Synthetic site record</p></div><div className="walk-paper-facts"><div><span>FIELD LEAD</span><b>Jordan Ellis</b></div><div><span>PROJECT MANAGER</span><b>Maya Chen</b></div><div><span>APPROVED PLAN</span><b>Rev 03 · Sample</b></div><div><span>REVIEW</span><b>Approved for closeout</b></div></div><div className="walk-paper-section"><span>INSTALLATION CHECKS</span><b>5 verified <i>✓</i></b></div><div className="walk-paper-section"><span>FIELD EVIDENCE</span><b>Coverage · Device <i>✓</i></b></div><div className="walk-paper-section"><span>FIELD NOTE</span><b>Submitted by Jordan Ellis <i>✓</i></b></div><div className="walk-paper-section"><span>PROJECT REVIEW</span><b>Approved by Maya Chen <i>✓</i></b></div><div className="walk-paper-footer"><span>PRINT-READY RECORD</span><span>GTS FIELD / DEMO</span></div></div>
    <div className="walk-paper-side"><span className="walk-step-label-small">FINAL DELIVERABLE</span><h3>Work, evidence<br />and review in one file.</h3><p>This record prints cleanly to PDF or exports as a structured JSON snapshot—carrying checks, device schedule, photo checksums, and every review round.</p><span className="walk-paper-stamp">APPROVED</span></div>
  </div>;
  return <div className="walk-visual-content walk-queue-scene">
    <VisualTopline label="WORK ORDER QUEUE" state="TEAM WORKSPACE" />
    <div className="walk-queue-columns"><section><span className="walk-queue-heading">COMPLETED <b>02</b></span><article className="walk-queue-row is-done"><i>✓</i><span><b>Public Safety Annex</b><small>DEMO-1048 · Closed out</small></span><em>COMPLETE</em></article><article className="walk-queue-row"><i>✓</i><span><b>Cedar Grove Transit Hub</b><small>DEMO-1039 · Closed out</small></span><em>COMPLETE</em></article></section><section><span className="walk-queue-heading">UPCOMING <b>01</b></span><article className="walk-queue-row is-next"><i>01</i><span><b>Northside Community Campus</b><small>DEMO-1052 · Assigned</small></span><em>NEXT</em></article></section></div>
    <div className="walk-queue-message"><span>PRIVATE TEAM INBOX</span><div><span className="walk-avatar walk-avatar-pm">MC</span><p><b>Maya Chen · Project manager</b><br />I confirmed the site access window with the contact.</p></div><i>↗</i></div>
    <div className="walk-queue-end"><span className="walk-avatar">JE</span><p><b>Jordan Ellis</b><br />Next assignment ready when the team is.</p><i>→</i></div>
    <p className="walk-visual-footnote">Illustrative post-closeout state · sample job records are local to this browser.</p>
  </div>;
}

function VisualTopline({ label, state }: { label: string; state: string }) {
  return <div className="walk-visual-topline"><span>{label}</span><b><i />{state}</b></div>;
}

function FloorPlan() {
  return <svg viewBox="0 0 360 210" role="img" aria-label="Synthetic camera coverage plan: a sample building layout with four marked surveillance zones">
    <path className="walk-floor-wall" d="M21 19h318v167H21zM21 88h104v98M125 19v68m0 0h88v99m0-99h126M213 123h126M273 88v35" />
    <path className="walk-floor-route" d="M37 171 91 111l55 49 67-69 66 43 46-77" />
    <circle className="walk-floor-camera" cx="37" cy="171" r="5" /><circle className="walk-floor-camera" cx="91" cy="111" r="5" /><circle className="walk-floor-camera" cx="213" cy="91" r="5" /><circle className="walk-floor-camera" cx="325" cy="57" r="5" />
    <text x="40" y="34">ENTRY</text><text x="136" y="34">LOBBY</text><text x="229" y="108">HALL</text><text x="277" y="153">EAST WING</text>
  </svg>;
}
