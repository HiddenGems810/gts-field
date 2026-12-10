"use client";

import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "./arrow-icon";

import Link from "next/link";
import { useEffect, useState } from "react";

type WalkthroughScene = {
  label: string;
  eyebrow: string;
  owner: string;
  rule: string;
  replaces: string;
  title: string;
  copy: string;
  tryLabel: string;
  tryHref: string;
};

const scenes: WalkthroughScene[] = [
  {
    label: "Quote & terms",
    eyebrow: "01 / PIPELINE & QUOTING",
    owner: "Admin / PM / Billing",
    rule: "Integer-cents tax & locked milestone splits",
    replaces: "Replaces QuickBooks Estimates",
    title: "Capture customer terms and build a structured quote.",
    copy: "Create a customer record with payment terms (Net 15/30 or Due on Receipt), optional tax exemption, hardware/cabling/labor line items, internal unit cost estimates, and milestone billing splits (e.g. 50% Deposit, 40% Commissioning, 10% Closeout).",
    tryLabel: "Open 02 Pipeline →",
    tryHref: "/os?module=pipeline",
  },
  {
    label: "Project dispatch",
    eyebrow: "02 / PROJECT HANDOFF",
    owner: "Project Manager",
    rule: "Zero orphaned work orders or lost scopes",
    replaces: "Project & Dispatch Flow",
    title: "Approve the quote into a project, work order, and shift.",
    copy: "One approval action creates the commercial Project, linked GTS Field Work Order, device hardware schedule, and initial technician Shift Assignment. Approved scope stays linked through closeout.",
    tryLabel: "Open 02 Pipeline →",
    tryHref: "/os?module=pipeline",
  },
  {
    label: "Crew & call-out",
    eyebrow: "03 / OPERATIONS DISPATCH",
    owner: "Ops Director / PM",
    rule: "Overlap guard + instant cover syncs Field Lead",
    replaces: "Replaces Connecteam Scheduling",
    title: "Schedule shifts and cover same-day technician call-outs.",
    copy: "Shift scheduling blocks overlapping times automatically. When a lead calls out at 6:30 AM, operations assigns a certified cover tech in one step, updating the active GTS Field Work Order lead immediately.",
    tryLabel: "Open 03 Operations →",
    tryHref: "/os?module=operations",
  },
  {
    label: "Time & privacy",
    eyebrow: "04 / FIELD TIMEKEEPING",
    owner: "Technician -> PM Review",
    rule: "City/zone check-in · Technicians cannot self-approve or see wages",
    replaces: "Replaces Connecteam Time Clock",
    title: "Job-linked timekeeping with clear location privacy.",
    copy: "Technicians clock in, log breaks, and clock out against assigned projects under your location setting (Disabled, City/Zone Only, or Site Geofence Opt-in). Supervisors approve hours; hourly labor costs remain hidden from field accounts.",
    tryLabel: "Open 03 Operations →",
    tryHref: "/os?module=operations",
  },
  {
    label: "Site plan lock",
    eyebrow: "05 / SITE PLAN REVISION",
    owner: "PM -> Field Tech",
    rule: "Only approved revision reaches active installation",
    replaces: "GTS Field Blueprint Control",
    title: "Put the exact approved drawing in the technician's hand.",
    copy: "Upload schematic PDF or site plans and approve a single active revision before installation starts. Earlier drafts stay archived with full revision history.",
    tryLabel: "Open 05 Field Bridge →",
    tryHref: "/os?module=field",
  },
  {
    label: "Offline field work",
    eyebrow: "06 / OFFLINE COMMISSIONING",
    owner: "Field Technician",
    rule: "Local device storage + 5 checks + coverage & hardware photos",
    replaces: "GTS Field Execution",
    title: "Verify every camera, serial, and photo offline or online.",
    copy: "Work inside riser closets and basements without signal loss. Technicians record each device serial, IP, and zone, complete all 5 quality checks, attach coverage and hardware photos, and save a field note.",
    tryLabel: "Open GTS Field Workbench →",
    tryHref: "/demo",
  },
  {
    label: "PM QC loop",
    eyebrow: "07 / QUALITY REVIEW",
    owner: "Project Manager",
    rule: "Technicians cannot approve their own work; rounds are immutable",
    replaces: "GTS Field Quality Control",
    title: "Resolve field issues with documented correction rounds.",
    copy: "Submission locks technician edits and routes the record to the PM review queue. If a mount needs an aim adjustment or sharper photo, the PM flags specific devices. Every correction and resubmission stays stamped in the audit timeline.",
    tryLabel: "Open 05 Field Bridge →",
    tryHref: "/os?module=field",
  },
  {
    label: "Billing review gate",
    eyebrow: "08 / SEPARATED FINANCE GATE",
    owner: "Billing Controller / Admin",
    rule: "PM Ops Approval != Billing Release; Print PDF & Idempotent AR",
    replaces: "Replaces QuickBooks Invoicing",
    title: "Separate operational approval from financial billing.",
    copy: "Field roles cannot release invoices. Once PM sign-off clears the installation, Finance completes a billing review, attaches approved change orders, issues duplicate-protected milestone invoices, and prints client PDFs.",
    tryLabel: "Open 04 Finance →",
    tryHref: "/os?module=finance",
  },
  {
    label: "Costing & portal",
    eyebrow: "09 / JOB COSTING & WARRANTIES",
    owner: "Controller + Customer",
    rule: "Verified Profit != Pipeline Est; Closeout mints 12-mo warranties",
    replaces: "GTS Finance + Customer Portal",
    title: "Track job margins and deliver a long-term client portal.",
    copy: "Supplier receipts and approved crew hours feed job costing so leadership compares estimated margin against actual cost. Closing a project registers 12-month serialized warranties and change orders into the Customer Portal.",
    tryLabel: "Open 06 Client Portal →",
    tryHref: "/os?module=client",
  },
  {
    label: "Own & migrate",
    eyebrow: "10 / DATA OWNERSHIP & MIGRATION",
    owner: "Executive Admin",
    rule: "CPA lock on Formal GL · Validation imports + JSON backups",
    replaces: "Connecteam & QuickBooks Import",
    title: "Keep company records under direct GTS ownership.",
    copy: "Import Connecteam timesheets and QuickBooks invoices with duplicate checking and batch rollback, export verified JSON backups anytime, and keep General Ledger posting held until CPA sign-off.",
    tryLabel: "Open 07 Control →",
    tryHref: "/os?module=control",
  },
];

const installChecks = [
  "Coverage matches plan",
  "Mounts sealed",
  "Cables labeled",
  "Live view & recording",
  "Operator handoff tested",
];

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
    }, 5200);
    return () => window.clearTimeout(timer);
  }, [active, playing, reducedMotion]);

  function goTo(step: number) {
    setActive(Math.max(0, Math.min(scenes.length - 1, step)));
    if (window.matchMedia("(max-width: 720px)").matches) {
      document
        .querySelector(".walkthrough-stage")
        ?.scrollIntoView({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
    }
  }

  return (
    <div className="walkthrough-page">
      <header className="walkthrough-header">
        <Link href="/os" className="walkthrough-brand" aria-label="GTS OS home">
          <img
            src="/brand/gts-field-wordmark.png"
            alt="GTS Field & GTS OS"
            width="493"
            height="105"
          />
        </Link>
        <span className="walkthrough-header-label">
          <i aria-hidden="true" /> OPERATING WORKFLOW · GTS OS &amp; FIELD
        </span>
        <nav className="walkthrough-header-links" aria-label="Operations">
          <Link href="/os" className="walkthrough-exit" prefetch={false}>
            GTS OS <ArrowIcon />
          </Link>
          <Link href="/demo" className="walkthrough-exit" prefetch={false}>
            Field Console <ArrowIcon />
          </Link>
          <Link href="/login" className="walkthrough-exit" prefetch={false}>
            Team Sign-In <ArrowIcon />
          </Link>
        </nav>
        <ThemeToggle />
      </header>

      <main className="walkthrough-main">
        <div className="walkthrough-intro">
          <div>
            <p className="walkthrough-kicker">
              <span /> GEORGIA TECHNOLOGY SYSTEMS / OPERATIONS WORKFLOW
            </p>
            <h1>
              From customer quote
              <br />
              to <em>billed, warranted closeout.</em>
            </h1>
            <p className="walkthrough-subtitle">
              Follow the end-to-end commercial flow from initial site estimate through technician
              commissioning, independent billing review, job costing, and customer portal delivery.
            </p>
          </div>
          <div className="walkthrough-meta">
            <span>10-STEP OPERATING STANDARD</span>
            <span>QUOTE → DISPATCH → FIELD → BILLING → PORTAL</span>
            <small>Sample Account Reference · Cedar Grove &amp; Northside</small>
          </div>
        </div>

        <section className="walkthrough-stage" aria-label="GTS OS workflow presentation">
          <div className="walkthrough-story" aria-live="polite" aria-atomic="true">
            <span className="walkthrough-step-label">{current.eyebrow}</span>
            <span className="walkthrough-step-count">
              {String(active + 1).padStart(2, "0")} <i>/</i>{" "}
              {String(scenes.length).padStart(2, "0")}
            </span>
            <h2 key={current.title} className="walkthrough-title">
              {current.title}
            </h2>
            <p key={current.copy} className="walkthrough-copy">
              {current.copy}
            </p>

            <div className="walk-rule-grid">
              <div>
                <span>ROLE OWNER</span>
                <strong>{current.owner}</strong>
              </div>
              <div>
                <span>SYSTEM SAFEGUARD</span>
                <strong>{current.rule}</strong>
              </div>
              <div>
                <span>SYSTEM SCOPE</span>
                <strong>{current.replaces}</strong>
              </div>
            </div>

            <div className="walkthrough-trace" aria-hidden="true">
              <span style={{ width: `${((active + 1) / scenes.length) * 100}%` }} />
            </div>

            <div className="walk-story-cta-row">
              <Link href={current.tryHref} className="walk-try-link" prefetch={false}>
                {current.tryLabel}
              </Link>
            </div>
          </div>

          <div
            className="walkthrough-visual"
            key={active}
            aria-label={`Illustration: ${current.label}`}
          >
            <VisualScene step={active} />
          </div>
        </section>

        <div className="walkthrough-controls">
          <div className="walkthrough-transport">
            <button
              type="button"
              className="walkthrough-play"
              disabled={reducedMotion}
              onClick={() => {
                if (active === scenes.length - 1 && !playing) setActive(0);
                setPlaying((value) => !value);
              }}
              aria-label={
                playing
                  ? "Pause walkthrough"
                  : active === scenes.length - 1
                    ? "Replay walkthrough"
                    : "Play walkthrough"
              }
            >
              {playing ? (
                <>
                  <span aria-hidden="true">Ⅱ</span> Pause
                </>
              ) : (
                <>
                  <span aria-hidden="true">{active === scenes.length - 1 ? "↺" : "▶︎"}</span>{" "}
                  {active === scenes.length - 1 ? "Replay tour" : "Start tour"}
                </>
              )}
            </button>
            <button
              type="button"
              className="walkthrough-skip"
              onClick={() => goTo(active - 1)}
              disabled={active === 0}
              aria-label="Previous step"
            >
              ← <span>Back</span>
            </button>
            <button
              type="button"
              className="walkthrough-skip"
              onClick={() => goTo(active + 1)}
              disabled={active === scenes.length - 1}
              aria-label="Next step"
            >
              <span>Next</span> →
            </button>
          </div>
          {reducedMotion && (
            <p className="walkthrough-motion-note">
              Reduced motion is on. Use step buttons or Next/Back to inspect each stage.
            </p>
          )}
          <nav className="walkthrough-steps" aria-label="Choose an operating step">
            {scenes.map((scene, index) => (
              <button
                type="button"
                key={scene.label}
                onClick={() => goTo(index)}
                className={
                  index === active ? "is-active" : index < active ? "is-complete" : ""
                }
                aria-current={index === active ? "step" : undefined}
                aria-label={`Step ${index + 1}: ${scene.label}`}
              >
                <span>{index < active ? "✓" : String(index + 1).padStart(2, "0")}</span>
                <b>{scene.label}</b>
              </button>
            ))}
          </nav>
        </div>

        <footer className="walkthrough-footer">
          <span>
            <i aria-hidden="true" /> GEORGIA TECHNOLOGY SYSTEMS · ROLE SEPARATION ACTIVE
          </span>
          <div className="walkthrough-footer-actions">
            <Link href="/os" prefetch={false}>
              Open GTS OS <b aria-hidden="true"><ArrowIcon /></b>
            </Link>
            <Link href="/demo" prefetch={false}>
              GTS Field Console <b aria-hidden="true"><ArrowIcon /></b>
            </Link>
          </div>
        </footer>
      </main>
    </div>
  );
}

function VisualScene({ step }: { step: number }) {
  if (step === 0) {
    return (
      <div className="walk-visual-content">
        <VisualTopline label="ESTIMATE · Q-2026-1052" state="NET 30 · READY TO SEND" />
        <div className="walk-work-order-heading">
          <span>NORTHSIDE COMMUNITY CAMPUS</span>
          <strong>$12,840 Contract Quote</strong>
          <small>6 IP turret cameras · NVR · Cat6A risers · Georgia Sales Tax (7.00%)</small>
        </div>
        <div className="walk-submit-items">
          <div>
            <i>$</i>
            <span>4K Turret Camera Bundle (6 units @ $1,150)</span>
            <b>$6,900.00</b>
          </div>
          <div>
            <i>$</i>
            <span>Field Installation &amp; Aiming Labor (16 hrs @ $165)</span>
            <b>$2,640.00</b>
          </div>
          <div>
            <i>%</i>
            <span>Milestone Schedule: 50% Deposit · 40% Field Sign-Off · 10% Closeout</span>
            <b>3 STAGES</b>
          </div>
        </div>
        <div className="walk-context-label">
          ESTIMATED HARDWARE + LABOR COST BASELINES STORED SEPARATELY FROM CLIENT PRICE
        </div>
      </div>
    );
  }

  if (step === 1) {
    return (
      <div className="walk-visual-content walk-work-order">
        <VisualTopline label="QUOTE → PROJECT HANDOFF" state="LINKED ACROSS OS + FIELD" />
        <div className="walk-work-order-heading">
          <span>DEMO-1052</span>
          <strong>Northside Community Campus</strong>
          <small>Converted from approved Estimate Q-2026-1052 in one transaction</small>
        </div>
        <div className="walk-work-order-details">
          <div>
            <span>COMMERCIAL PROJECT</span>
            <strong>PRJ-1052 · In Planning</strong>
          </div>
          <div>
            <span>GTS FIELD WORK ORDER</span>
            <strong>WO-1052 · Synced Lead</strong>
          </div>
          <div>
            <span>DEVICE SCHEDULE</span>
            <strong>CAM-01..06 · Serial Slots</strong>
          </div>
          <div>
            <span>DISPATCH SHIFT</span>
            <strong>2026-12-05 · 08:00–16:30</strong>
          </div>
        </div>
        <div className="walk-assignment-line">
          <span className="walk-avatar">JE</span>
          <span>
            <b>Assigned to Jordan Ellis</b>
            <small>Site plan approval required · Deposit milestone active</small>
          </span>
          <i>✓</i>
        </div>
      </div>
    );
  }

  if (step === 2) {
    return (
      <div className="walk-visual-content walk-correction-scene">
        <VisualTopline label="CREW DISPATCH & CALL-OUT COVER" state="OVERLAP CHECK PASS" />
        <div className="walk-audit-list">
          <div className="walk-audit-entry is-returned">
            <i>!</i>
            <span>
              <b>06:30 AM Call-Out Logged — Jordan Ellis</b>
              <small>Shift 08:00–16:30 on DEMO-1048 marked unavailable.</small>
            </span>
            <em>CALL-OUT LOGGED</em>
          </div>
          <div className="walk-audit-entry">
            <i className="is-green">✓</i>
            <span>
              <b>Conflict Check Passed for Marcus Vance</b>
              <small>OSHA-10 &amp; AXIS NVR certifications active · zero shift overlap.</small>
            </span>
            <em>COVER VERIFIED</em>
          </div>
          <div className="walk-audit-entry is-current">
            <i className="is-green">↻</i>
            <span>
              <b>Work Order DEMO-1048 Lead Synced</b>
              <small>Field bridge &amp; schedule now reflect Marcus Vance immediately.</small>
            </span>
            <em>OPS + FIELD SYNCED</em>
          </div>
        </div>
        <div className="walk-audit-caption">
          <span>DOUBLE-BOOKING PREVENTED AT ENGINE + DB</span>
          <span>CONNECTEAM SCHEDULING RETIRED</span>
        </div>
      </div>
    );
  }

  if (step === 3) {
    return (
      <div className="walk-visual-content">
        <VisualTopline label="JOB-LINKED TIME CLOCK" state="PRIVACY · CITY ZONE ONLY" />
        <div className="walk-work-order-details" style={{ marginTop: 14 }}>
          <div>
            <span>ACTIVE PROJECT PUNCH</span>
            <strong>DEMO-1048 · 08:02 – 15:47 (15m break)</strong>
          </div>
          <div>
            <span>LOCATION POLICY</span>
            <strong>City &amp; Site Zone Only (Privacy-Protected Check-In)</strong>
          </div>
          <div>
            <span>TECH VISIBILITY RULE</span>
            <strong>Hours only · Wage rates redacted</strong>
          </div>
          <div>
            <span>APPROVAL SEPARATION</span>
            <strong>Tech submits → PM approves for job costing</strong>
          </div>
        </div>
        <div className="walk-handoff" style={{ marginTop: 12 }}>
          <span className="walk-avatar walk-avatar-pm">MC</span>
          <span>
            <b>Maya Chen · PM Timesheet Review</b>
            <small>7h 30m approved → Direct Labor COGS allocated to DEMO-1048</small>
          </span>
          <i>APPROVED</i>
        </div>
        <p className="walk-visual-footnote">
          Approved hours export to CSV for payroll processing; direct ACH payout remains disabled.
        </p>
      </div>
    );
  }

  if (step === 4) {
    return (
      <div className="walk-visual-content walk-plan-scene">
        <VisualTopline label="SITE PLAN HISTORY" state="REV 03 APPROVED" />
        <div className="walk-plan-layout">
          <div className="walk-plan-drawing">
            <FloorPlan />
            <span>PUBLIC SAFETY ANNEX / COVERAGE ZONES</span>
          </div>
          <div className="walk-plan-events">
            <div className="walk-plan-event">
              <i>01</i>
              <span>
                <b>Rev 03 uploaded</b>
                <small>PDF · linked to DEMO-1048</small>
              </span>
              <b>✓</b>
            </div>
            <div className="walk-plan-event">
              <i>02</i>
              <span>
                <b>Manager approval</b>
                <small>Current approved revision</small>
              </span>
              <b>✓</b>
            </div>
            <div className="walk-plan-event is-muted">
              <i>03</i>
              <span>
                <b>Revision history</b>
                <small>Earlier versions retained</small>
              </span>
              <span>›</span>
            </div>
          </div>
        </div>
        <p className="walk-visual-footnote">
          Only the approved revision becomes the technician’s active field reference.
        </p>
      </div>
    );
  }

  if (step === 5) {
    return (
      <div className="walk-visual-content walk-assignment-scene">
        <div className="walk-phone">
          <div className="walk-phone-top">
            <span>9:41</span>
            <span>OFFLINE READY</span>
          </div>
          <div className="walk-phone-brand">
            <img src="/brand/gts-field-symbol.png" alt="" width="40" height="40" />
            <span>COMMISSIONING</span>
          </div>
          <p className="walk-phone-kicker">DEMO-1048 · 12 CAMERAS</p>
          <h3>
            Public Safety
            <br />
            Annex
          </h3>
          <p className="walk-phone-address">Offline Ready · Saves Locally on Device</p>
          <div className="walk-phone-plan">
            <span>DEVICES + CHECKS</span>
            <b>
              4 / 4 Serials · 5 / 5 Checks <i>✓</i>
            </b>
            <small>CAM-01 · 10.40.12.21 · S/N verified</small>
          </div>
          <div className="walk-phone-scope">
            <span>REQUIRED EVIDENCE</span>
            <strong>
              Coverage Shot <i>+</i> Device Photo
            </strong>
          </div>
          <div className="walk-phone-button">
            Lock &amp; Submit for PM Review <b>→</b>
          </div>
        </div>
        <div className="walk-phone-side">
          <span className="walk-phone-side-index">06 FIELD EXECUTION</span>
          <h3>
            Built for risers
            <br />
            with zero bars.
          </h3>
          <p>
            Every device toggle, serial number, checklist item, note, and validated photo persists
            locally in IndexedDB immediately so work never freezes waiting on cellular signal.
          </p>
          <span className="walk-mini-steps">
            <i>{installChecks.length} checks</i> + <b>photos</b> + <i>serials</i>
          </span>
          <div className="walk-specimen-pair">
            <figure>
              <img
                src="/demo-assets/gts-field-install-kit.jpg"
                alt="Technician calibration tablet and low-voltage commissioning kit"
              />
              <figcaption>CALIBRATION &amp; FIELD KIT</figcaption>
            </figure>
            <figure>
              <img
                src="/demo-assets/gts-evidence-bay-fov.jpg"
                alt="Verified loading bay surveillance camera coverage angle at dusk"
              />
              <figcaption>INSTALLED COVERAGE VIEW</figcaption>
            </figure>
          </div>
        </div>
      </div>
    );
  }

  if (step === 6) {
    return (
      <div className="walk-visual-content walk-correction-scene">
        <VisualTopline label="PM QUALITY REVIEW LOOP" state="IMMUTABLE AUDIT ROUND" />
        <div className="walk-audit-list">
          <div className="walk-audit-entry">
            <i className="is-green">✓</i>
            <span>
              <b>Round 1 — Submitted by Technician</b>
              <small>All 5 mandatory checks, 4 serials &amp; field note locked for review.</small>
            </span>
            <em>LOCKED FOR QC</em>
          </div>
          <div className="walk-audit-entry is-returned">
            <i>↶</i>
            <span>
              <b>Correction Requested on CAM-01</b>
              <small>Confirm main entry camera angle clears bay awning glare.</small>
            </span>
            <em>BY MAYA CHEN</em>
          </div>
          <div className="walk-audit-entry is-current">
            <i className="is-green">✓</i>
            <span>
              <b>Round 2 — Resubmitted &amp; Approved</b>
              <small>Updated coverage shot attached · PM sign-off clears closeout.</small>
            </span>
            <em>OPS APPROVED</em>
          </div>
        </div>
        <div className="walk-audit-caption">
          <span>CORRECTION REASONS CANNOT BE OVERWRITTEN</span>
          <span>SEPARATION OF DUTIES ENFORCED</span>
        </div>
      </div>
    );
  }

  if (step === 7) {
    return (
      <div className="walk-visual-content walk-closeout-scene">
        <div className="walk-closeout-paper">
          <div className="walk-paper-head">
            <img src="/brand/gts-field-wordmark.png" alt="GTS Field" width="493" height="105" />
            <span>
              TAX INVOICE
              <br />
              INV-2026-0842
            </span>
          </div>
          <div className="walk-paper-title">
            <span>
              PRJ-1039 <i>·</i> BILLING REVIEW VERIFIED
            </span>
            <h3>Cedar Grove Transit Hub</h3>
            <p>Issued after PM Operational Approval + Independent Billing Review</p>
          </div>
          <div className="walk-paper-facts">
            <div>
              <span>OPS SIGN-OFF REF</span>
              <b>PM-APPROVED-1039</b>
            </div>
            <div>
              <span>BILLING RELEASE</span>
              <b>David Okafor · Controller</b>
            </div>
          </div>
          <div className="walk-paper-section">
            <span>FINAL MILESTONE + APPROVED CO</span>
            <b>
              $7,480.00 <i>✓</i>
            </b>
          </div>
          <div className="walk-paper-section">
            <span>GEORGIA SALES TAX (7.00%)</span>
            <b>$523.60</b>
          </div>
          <div className="walk-paper-section">
            <span>IDEMPOTENT GUARD</span>
            <b>No duplicate issue</b>
          </div>
          <div className="walk-paper-footer">
            <span>PRINT-READY PDF</span>
            <span>GTS FINANCE / AR</span>
          </div>
        </div>
        <div className="walk-paper-side">
          <span className="walk-step-label-small">BILLING GATE</span>
          <h3>
            Two locks before
            <br />
            final billing.
          </h3>
          <p>
            Field work can never trigger billing alone. PM Operational Approval and separate
            Finance Review both seal before an invoice prints or posts to Accounts Receivable.
          </p>
          <span className="walk-paper-stamp">BILLING VERIFIED</span>
        </div>
      </div>
    );
  }

  if (step === 8) {
    return (
      <div className="walk-visual-content">
        <VisualTopline label="JOB COSTING + CLIENT PORTAL" state="REALIZED MARGIN VERIFIED" />
        <div className="walk-queue-columns">
          <section>
            <span className="walk-queue-heading">
              PRJ-1039 PROFITABILITY <b>ACTUALS</b>
            </span>
            <article className="walk-queue-row is-done">
              <i>$</i>
              <span>
                <b>Billed &amp; Reconciled</b>
                <small>Milestone + CO · ACH settled</small>
              </span>
              <em>$15,400</em>
            </article>
            <article className="walk-queue-row">
              <i>−</i>
              <span>
                <b>Hardware + Approved Labor COGS</b>
                <small>Receipts + PM-approved timesheets</small>
              </span>
              <em>$8,920</em>
            </article>
            <article className="walk-queue-row is-next">
              <i>%</i>
              <span>
                <b>Verified Gross Margin</b>
                <small>True margin after field costs</small>
              </span>
              <em>42.1%</em>
            </article>
          </section>
          <section>
            <span className="walk-queue-heading">
              CLIENT PORTAL <b>ELENA MORALES</b>
            </span>
            <article className="walk-queue-row is-done">
              <i>✓</i>
              <span>
                <b>12-Month Hardware Warranties</b>
                <small>Auto-minted on Closeout for 8 serials</small>
              </span>
              <em>ACTIVE</em>
            </article>
            <article className="walk-queue-row is-next">
              <i>↻</i>
              <span>
                <b>Self-Service Approvals &amp; Support</b>
                <small>Approve Change Orders or request visit</small>
              </span>
              <em>PORTAL LIVE</em>
            </article>
          </section>
        </div>
        <p className="walk-visual-footnote">
          Realized profit on completed jobs is strictly isolated from estimated future pipeline values.
        </p>
      </div>
    );
  }

  return (
    <div className="walk-visual-content">
      <VisualTopline label="OWNERSHIP, MIGRATION & SECURITY" state="GL CPA LOCK ACTIVE" />
      <div className="walk-queue-columns">
        <section>
          <span className="walk-queue-heading">
            MIGRATION LAB <b>DRY-RUN SAFE</b>
          </span>
          <article className="walk-queue-row is-done">
            <i>CSV</i>
            <span>
              <b>Connecteam Timesheets Import</b>
              <small>Validates crew, dates &amp; duplicate IDs</small>
            </span>
            <em>ROLLBACK READY</em>
          </article>
          <article className="walk-queue-row is-done">
            <i>QB</i>
            <span>
              <b>QuickBooks Customers &amp; AR Import</b>
              <small>Dry-run preview before committing rows</small>
            </span>
            <em>PORTABLE</em>
          </article>
        </section>
        <section>
          <span className="walk-queue-heading">
            ARCHITECTURE <b>POSTGRES + IDB</b>
          </span>
          <article className="walk-queue-row is-done">
            <i>RLS</i>
            <span>
              <b>Row-Level Security + Invite-Only Auth</b>
              <small>Tenant isolated · Tech wages hidden</small>
            </span>
            <em>ENFORCED</em>
          </article>
          <article className="walk-queue-row is-next">
            <i>GL</i>
            <span>
              <b>CPA Accounting Guard</b>
              <small>Journal preview CSV ready; formal GL locked</small>
            </span>
            <em>CPA GATE</em>
          </article>
        </section>
      </div>
      <div className="walk-headend-banner">
        <img
          src="/demo-assets/gts-rack-headend.jpg"
          alt="IDF communication rack headend ready for serialized warranty handoff"
        />
        <div>
          <span>COMMISSIONED &amp; ARCHIVED</span>
          <strong>Direct GTS Ownership · Full Export Portability</strong>
        </div>
      </div>
      <div className="walk-queue-end">
        <span className="walk-avatar">GTS</span>
        <p>
          <b>Launch GTS OS or GTS Field</b>
          <br />
          Open GTS OS (`/os`) or GTS Field (`/demo`) to manage work orders across roles.
        </p>
        <i>→</i>
      </div>
    </div>
  );
}

function VisualTopline({ label, state }: { label: string; state: string }) {
  return (
    <div className="walk-visual-topline">
      <span>{label}</span>
      <b>
        <i />
        {state}
      </b>
    </div>
  );
}

function FloorPlan() {
  return (
    <svg
      viewBox="0 0 360 210"
      role="img"
      aria-label="Camera coverage plan: facility layout showing four marked surveillance zones"
    >
      <path
        className="walk-floor-wall"
        d="M21 19h318v167H21zM21 88h104v98M125 19v68m0 0h88v99m0-99h126M213 123h126M273 88v35"
      />
      <path
        className="walk-floor-route"
        d="M37 171 91 111l55 49 67-69 66 43 46-77"
      />
      <circle className="walk-floor-camera" cx="37" cy="171" r="5" />
      <circle className="walk-floor-camera" cx="91" cy="111" r="5" />
      <circle className="walk-floor-camera" cx="213" cy="91" r="5" />
      <circle className="walk-floor-camera" cx="325" cy="57" r="5" />
      <text x="40" y="34">
        ENTRY
      </text>
      <text x="136" y="34">
        LOBBY
      </text>
      <text x="229" y="108">
        HALL
      </text>
      <text x="277" y="153">
        EAST WING
      </text>
    </svg>
  );
}
