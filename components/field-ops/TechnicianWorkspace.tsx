"use client";

import ArrowIcon from "@/components/arrow-icon";
import { useState, type ChangeEvent } from "react";
import { CHECKLIST, EVIDENCE_KIND_LABELS, PHASE_LABELS } from "@/lib/domain/checklist";
import {
  canEditRecord,
  computeRecordProgressPercent,
  getApprovedSitePlan,
  validateRecordRequirements,
} from "@/lib/domain/workflow";
import type {
  EvidenceItem,
  EvidenceKind,
  FieldRecord,
  WorkOrder,
} from "@/lib/domain/types";
import SiteFloorPlan from "./SiteFloorPlan";

type Props = {
  workOrders: WorkOrder[];
  activeOrder: WorkOrder;
  record: FieldRecord;
  previews: Record<string, string>;
  step: number;
  setStep: (step: number) => void;
  saveLabel: string;
  notice: string;
  removedPhoto: { item: EvidenceItem; index: number } | null;
  busy: boolean;
  onSelectOrder: (orderId: string) => void;
  onToggleCheck: (checkId: string) => void;
  onToggleDevice: (deviceId: string, noteOverride?: string) => void;
  onUpdateNote: (note: string) => void;
  onAddPhotos: (
    files: File[],
    kind: EvidenceKind,
    deviceId: string | null,
  ) => Promise<void>;
  onUpdatePhotoCaption: (photoId: string, caption: string) => void;
  onRemovePhoto: (photoId: string) => void;
  onUndoRemovePhoto: () => void;
  onEnlargePhoto: (photoId: string) => void;
  onSubmitForReview: () => Promise<void>;
  onOpenReview: () => void;
  onOpenCloseout: () => void;
};

const STEPS = [
  { id: "plan", label: "Scope & Plan" },
  { id: "devices", label: "Devices" },
  { id: "checklist", label: "Install Checks" },
  { id: "evidence", label: "Site Evidence" },
  { id: "submit", label: "Notes & Handoff" },
] as const;

function stepIndexFromSection(
  section: ReturnType<typeof validateRecordRequirements>["nextSection"],
): number {
  if (section === "plan") return 0;
  if (section === "devices") return 1;
  if (section === "checklist") return 2;
  if (section === "evidence") return 3;
  return 4;
}

export default function TechnicianWorkspace({
  workOrders,
  activeOrder,
  record,
  previews,
  step,
  setStep,
  saveLabel,
  notice,
  removedPhoto,
  busy,
  onSelectOrder,
  onToggleCheck,
  onToggleDevice,
  onUpdateNote,
  onAddPhotos,
  onUpdatePhotoCaption,
  onRemovePhoto,
  onUndoRemovePhoto,
  onEnlargePhoto,
  onSubmitForReview,
  onOpenReview,
  onOpenCloseout,
}: Props) {
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(
    record.devices[0]?.id ?? null,
  );
  const [evidenceKind, setEvidenceKind] = useState<EvidenceKind>("coverage");
  const [evidenceDeviceId, setEvidenceDeviceId] = useState<string>(
    record.devices[0]?.id ?? "",
  );
  const [uploading, setUploading] = useState(false);

  const editable = canEditRecord(activeOrder, record);
  const validation = validateRecordRequirements(activeOrder, record);
  const approvedPlan = getApprovedSitePlan(activeOrder);
  const progress = computeRecordProgressPercent(record);
  const activeCorrection =
    record.phase === "changes-requested"
      ? [...record.reviewHistory]
          .reverse()
          .find((entry) => entry.action === "correction_requested") ?? null
      : null;

  const flaggedDeviceIds = activeCorrection?.targetDeviceIds ?? [];
  const flaggedCheckIds = activeCorrection?.targetCheckIds ?? [];
  const flaggedDeviceSet = new Set(flaggedDeviceIds);
  const flaggedCheckSet = new Set(flaggedCheckIds);

  const coverageCount = record.evidence.filter((e) => e.kind === "coverage").length;
  const deviceCount = record.evidence.filter((e) => e.kind === "device").length;
  const totalEvidenceBytes = record.evidence.reduce((sum, e) => sum + e.sizeBytes, 0);

  async function handleFileInput(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;
    setUploading(true);
    try {
      await onAddPhotos(files, evidenceKind, evidenceDeviceId || null);
    } finally {
      setUploading(false);
    }
  }

  return (
    <section className="tech-shell" aria-labelledby="tech-title">
      <div className="tech-topbar-card">
        <div className="tech-order-select-wrap">
          <span className="section-label">ACTIVE WORK ORDER</span>
          <label className="visually-hidden" htmlFor="tech-order-switcher">
            Switch active work order
          </label>
          <select
            id="tech-order-switcher"
            className="tech-order-select"
            value={activeOrder.id}
            onChange={(e) => onSelectOrder(e.target.value)}
          >
            {workOrders
              .filter((o) => o.operationalStatus !== "cancelled")
              .map((o) => (
                <option key={o.id} value={o.id}>
                  {o.code} — {o.siteName}
                </option>
              ))}
          </select>
        </div>

        <div className="tech-status-cluster">
          <div className="tech-progress-readout">
            <span>COMPLETION</span>
            <strong>{progress}%</strong>
          </div>
          <span className={`phase-chip phase-${record.phase}`}>
            <span className={`status-dot status-${record.phase}`} aria-hidden="true" />
            {PHASE_LABELS[record.phase]}
          </span>
        </div>
      </div>

      {editable && (
        <div className="next-action-bar" role="region" aria-label="Next required field action">
          <div>
            <span>NEXT REQUIRED ACTION</span>
            <strong>{validation.nextActionLabel}</strong>
          </div>
          {step !== stepIndexFromSection(validation.nextSection) && (
            <button
              type="button"
              className="next-action-jump"
              onClick={() => setStep(stepIndexFromSection(validation.nextSection))}
            >
              Jump to step <ArrowIcon />
            </button>
          )}
        </div>
      )}

      {record.phase === "changes-requested" && (
        <div className="correction-callout" role="alert">
          <span className="correction-mark">↳</span>
          <div>
            <strong>
              Correction requested by {activeCorrection?.actorName ?? activeOrder.projectManager}
              {activeCorrection ? ` · Round ${activeCorrection.round}` : ""}
            </strong>
            <p>{activeCorrection?.note ?? record.managerNote}</p>
            {(flaggedDeviceIds.length > 0 || flaggedCheckIds.length > 0) && (
              <div className="correction-chips">
                {flaggedDeviceIds.map((devId) => {
                  const dev = record.devices.find((d) => d.id === devId);
                  return (
                    <button
                      type="button"
                      key={devId}
                      className="correction-chip"
                      onClick={() => {
                        setSelectedDeviceId(devId);
                        setStep(1);
                      }}
                    >
                      Inspect {dev?.code ?? devId} <ArrowIcon />
                    </button>
                  );
                })}
                {flaggedCheckIds.map((chkId) => {
                  const chk = CHECKLIST.find((c) => c.id === chkId);
                  return (
                    <button
                      type="button"
                      key={chkId}
                      className="correction-chip"
                      onClick={() => setStep(2)}
                    >
                      Check: {chk?.group ?? chkId} <ArrowIcon />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <span className="callout-tag">ACTION REQUIRED</span>
        </div>
      )}

      {!editable && (
        <div className="locked-callout" role="status">
          <div>
            <strong>
              Record locked ({PHASE_LABELS[record.phase]})
            </strong>
            <p>
              {record.phase === "submitted"
                ? "Submitted evidence, devices, and checks are frozen while the Project Manager reviews."
                : record.phase === "approved"
                  ? "Approved by Project Management. Ready to generate the closeout package."
                  : record.phase === "closed"
                    ? "Closed out and sealed. Open the closeout package to view or export PDF."
                    : "Cancelled work orders cannot be modified."}
            </p>
          </div>
          {record.phase === "submitted" ? (
            <button type="button" className="secondary-button" onClick={onOpenReview}>
              <span>View PM review queue</span>
              <b><ArrowIcon /></b>
            </button>
          ) : record.phase === "approved" || record.phase === "closed" ? (
            <button type="button" className="primary-button" onClick={onOpenCloseout}>
              <span>Open closeout record</span>
              <b><ArrowIcon /></b>
            </button>
          ) : null}
        </div>
      )}

      <header className="tech-step-header">
        <div>
          <span className="page-eyebrow">
            <span className="eyebrow-mark" />
            FIELD EXECUTION · STEP 0{step + 1} OF 05
          </span>
          <h1 id="tech-title">
            {step === 0
              ? "Confirm site scope & approved plan."
              : step === 1
                ? "Verify every installed device."
                : step === 2
                  ? "Complete installation checks."
                  : step === 3
                    ? "Capture & tag photographic evidence."
                    : "Record notes & submit for review."}
          </h1>
        </div>
      </header>

      <nav className="field-stepper" aria-label="Field execution steps">
        {STEPS.map((item, idx) => {
          const isCurrent = step === idx;
          const isComplete =
            (idx === 0 && validation.planApproved) ||
            (idx === 1 && validation.unverifiedDeviceIds.length === 0) ||
            (idx === 2 && validation.missingCheckIds.length === 0) ||
            (idx === 3 && validation.hasCoveragePhoto && validation.hasDevicePhoto) ||
            (idx === 4 && record.phase === "submitted");
          return (
            <button
              type="button"
              key={item.id}
              className={`${isCurrent ? "is-current" : ""}${isComplete ? " is-complete" : ""}`}
              aria-current={isCurrent ? "step" : undefined}
              onClick={() => setStep(idx)}
            >
              <span>{isComplete ? "✓" : `0${idx + 1}`}</span>
              <strong>{item.label}</strong>
            </button>
          );
        })}
      </nav>

      {notice && (
        <p className="inline-notice tech-notice" role="status">
          {notice}
          {editable && removedPhoto && (
            <button className="undo-action" type="button" onClick={onUndoRemovePhoto}>
              Undo photo removal
            </button>
          )}
        </p>
      )}

      {/* STEP 0: SCOPE & PLAN */}
      {step === 0 && (
        <div className="tech-two-col">
          <section className="panel tech-panel">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">01</span>
                <div>
                  <span className="section-label">JOB ASSIGNMENT &amp; INSTRUCTIONS</span>
                  <h2>{activeOrder.siteName}</h2>
                </div>
              </div>
              <span className="count-label">{activeOrder.code}</span>
            </div>

            <div className="job-meta tech-meta">
              <div>
                <span>LOCATION</span>
                <strong>{activeOrder.siteLocation}</strong>
              </div>
              <div>
                <span>FIELD LEAD</span>
                <strong>{activeOrder.assignedTech}</strong>
              </div>
              <div>
                <span>PROJECT MANAGER</span>
                <strong>{activeOrder.projectManager}</strong>
              </div>
              <div>
                <span>DEVICES SCHEDULED</span>
                <strong>{record.devices.length} assigned units</strong>
              </div>
            </div>

            <div className="tech-scope-box">
              <span>SCOPE OF WORK</span>
              <p>{activeOrder.scope}</p>
            </div>

            <div className="tech-scope-box">
              <span>FIELD INSTRUCTIONS</span>
              <p>{activeOrder.contextInstructions}</p>
            </div>

            <div className={`plan-status-card${validation.planApproved ? " is-ok" : " is-blocked"}`}>
              <div>
                <span>SITE PLAN GATE</span>
                <strong>
                  {approvedPlan
                    ? `${approvedPlan.revision} approved · ${approvedPlan.fileName}`
                    : activeOrder.sitePlanRequired
                      ? "Waiting for PM site plan approval"
                      : "No site plan gate required"}
                </strong>
                <small>
                  {approvedPlan
                    ? `Approved by ${approvedPlan.approvedBy}`
                    : activeOrder.sitePlanRequired
                      ? "Switch to Project Manager view or Command Center to approve the pending plan before submitting."
                      : "Proceed with standard placement and coverage rules."}
                </small>
              </div>
            </div>
          </section>

          <aside className="panel tech-panel">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">MAP</span>
                <div>
                  <span className="section-label">COVERAGE REFERENCE</span>
                  <h2>Device coordinates</h2>
                </div>
              </div>
            </div>
            <SiteFloorPlan
              workOrder={activeOrder}
              devices={record.devices}
              selectedDeviceId={selectedDeviceId}
              flaggedDeviceIds={flaggedDeviceIds}
              onSelectDevice={(devId) => {
                setSelectedDeviceId(devId);
                setStep(1);
              }}
            />
            <p className="sketch-disclaimer">
              Tap any device pin on the diagram to inspect or verify it in Step 02.
            </p>
          </aside>
        </div>
      )}

      {/* STEP 1: DEVICE-LEVEL VERIFICATION */}
      {step === 1 && (
        <div className="tech-two-col">
          <section className="panel tech-panel">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">02</span>
                <div>
                  <span className="section-label">DEVICE-LEVEL COMMISSIONING</span>
                  <h2>Verify every camera &amp; rack node.</h2>
                </div>
              </div>
              <span className="count-label">
                {record.devices.filter((d) => d.verified).length} <i>/</i> {record.devices.length}{" "}
                VERIFIED
              </span>
            </div>

            <div className="device-list">
              {record.devices.map((device) => {
                const isSelected = selectedDeviceId === device.id;
                const isFlagged = flaggedDeviceSet.has(device.id);
                return (
                  <article
                    key={device.id}
                    className={`device-card${device.verified ? " is-verified" : ""}${isSelected ? " is-selected" : ""}${isFlagged ? " is-flagged" : ""}`}
                  >
                    <div className="device-card-head">
                      <button
                        type="button"
                        className="device-select-btn"
                        onClick={() => setSelectedDeviceId(device.id)}
                      >
                        <span className="device-code">{device.code}</span>
                        <div>
                          <strong>{device.name}</strong>
                          <small>
                            {device.model} · {device.zone}
                          </small>
                        </div>
                      </button>

                      <button
                        type="button"
                        className={`device-verify-btn${device.verified ? " is-done" : ""}`}
                        disabled={!editable}
                        aria-pressed={device.verified}
                        onClick={() => onToggleDevice(device.id)}
                      >
                        {device.verified ? "✓ Verified" : "Verify device"}
                      </button>
                    </div>

                    <div className="device-specs">
                      <span>
                        <b>MOUNT</b> {device.mountType}
                      </span>
                      <span>
                        <b>ADDR</b> {device.ipOrChannel}
                      </span>
                      <span>
                        <b>LABEL</b> {device.cableLabel}
                      </span>
                    </div>

                    {isFlagged && (
                      <div className="device-flag-note">
                        PM flagged {device.code} in correction round. Re-verify after resolving.
                      </div>
                    )}

                    <label className="device-note-field">
                      <span className="visually-hidden">Device commissioning note for {device.code}</span>
                      <input
                        type="text"
                        value={device.note}
                        disabled={!editable}
                        maxLength={240}
                        placeholder="Optional device note (aim angle, port, focus check)…"
                        onChange={(e) => onToggleDevice(device.id, e.target.value)}
                      />
                    </label>
                  </article>
                );
              })}
            </div>
          </section>

          <aside className="panel tech-panel sticky-desktop">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">LOC</span>
                <div>
                  <span className="section-label">INTERACTIVE SCHEMATIC</span>
                  <h2>Select pin on site plan</h2>
                </div>
              </div>
            </div>
            <SiteFloorPlan
              workOrder={activeOrder}
              devices={record.devices}
              selectedDeviceId={selectedDeviceId}
              flaggedDeviceIds={flaggedDeviceIds}
              onSelectDevice={(devId) => setSelectedDeviceId(devId)}
            />
          </aside>
        </div>
      )}

      {/* STEP 2: INSTALLATION CHECKLIST */}
      {step === 2 && (
        <section className="panel tech-panel">
          <div className="panel-heading">
            <div className="panel-heading-main">
              <span className="panel-index">03</span>
              <div>
                <span className="section-label">INSTALLATION CHECKLIST</span>
                <h2>Field quality verification.</h2>
              </div>
            </div>
            <span className="count-label">
              {record.checked.length} <i>/</i> {CHECKLIST.length} COMPLETE
            </span>
          </div>

          <div className="checklist">
            {CHECKLIST.map((item, idx) => {
              const checked = record.checked.includes(item.id);
              const flagged = flaggedCheckSet.has(item.id);
              return (
                <label
                  key={item.id}
                  className={`check-row${checked ? " is-checked" : ""}${!editable ? " is-locked" : ""}${flagged ? " is-flagged" : ""}`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={!editable}
                    onChange={() => onToggleCheck(item.id)}
                  />
                  <span className="check-box" aria-hidden="true">
                    {checked ? "✓" : String(idx + 1).padStart(2, "0")}
                  </span>
                  <span className="check-copy">
                    <span className="check-group">
                      {item.group}
                      {flagged ? " · FLAGGED FOR CORRECTION" : ""}
                    </span>
                    <strong>{item.title}</strong>
                    <small>{item.detail}</small>
                  </span>
                  {checked && <span className="check-done">VERIFIED</span>}
                </label>
              );
            })}
          </div>
        </section>
      )}

      {/* STEP 3: EVIDENCE CAPTURE & CATEGORIZATION */}
      {step === 3 && (
        <section className="panel tech-panel">
          <div className="panel-heading">
            <div className="panel-heading-main">
              <span className="panel-index">04</span>
              <div>
                <span className="section-label">PHOTOGRAPHIC EVIDENCE</span>
                <h2>Capture, tag &amp; verify site imagery.</h2>
              </div>
            </div>
            <span className="count-label">
              {record.evidence.length} / 12 · {(totalEvidenceBytes / (1024 * 1024)).toFixed(1)} / 40 MB
            </span>
          </div>

          <div className="evidence-requirements">
            <div className={`requirement${coverageCount > 0 ? " met" : ""}`}>
              <span>{coverageCount > 0 ? "✓" : "○"}</span>
              <div>
                <strong>Coverage view photo</strong>
                <small>
                  {coverageCount > 0
                    ? `${coverageCount} attached`
                    : "At least 1 required"}
                </small>
              </div>
            </div>
            <div className={`requirement${deviceCount > 0 ? " met" : ""}`}>
              <span>{deviceCount > 0 ? "✓" : "○"}</span>
              <div>
                <strong>Installed device photo</strong>
                <small>
                  {deviceCount > 0 ? `${deviceCount} attached` : "At least 1 required"}
                </small>
              </div>
            </div>
          </div>

          {editable ? (
            <div className="upload-row tech-upload-row">
              <label className="select-wrap">
                <span>CATEGORY</span>
                <select
                  value={evidenceKind}
                  onChange={(e) => setEvidenceKind(e.target.value as EvidenceKind)}
                >
                  <option value="coverage">Coverage view</option>
                  <option value="device">Installed device</option>
                  <option value="rack">Head-end / rack</option>
                  <option value="verification">VMS verification</option>
                </select>
              </label>
              <label className="select-wrap">
                <span>LINK TO DEVICE</span>
                <select
                  value={evidenceDeviceId}
                  onChange={(e) => setEvidenceDeviceId(e.target.value)}
                >
                  <option value="">General site</option>
                  {record.devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.code} · {d.zone}
                    </option>
                  ))}
                </select>
              </label>
              <label className="upload-button">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  multiple
                  disabled={uploading || record.evidence.length >= 12}
                  onChange={(e) => void handleFileInput(e)}
                />
                <span aria-hidden="true">{uploading ? "…" : "＋"}</span>
                <span>{uploading ? "Verifying image…" : "Capture / upload photo"}</span>
                <small>JPEG · PNG · WEBP · 12 MB MAX</small>
              </label>
            </div>
          ) : (
            <div className="locked-message">
              Evidence uploads and removals are locked after submission.
            </div>
          )}

          {record.evidence.length > 0 ? (
            <div className="evidence-grid">
              {record.evidence.map((item) => {
                const preview = previews[item.id] || item.previewUrl || "";
                const linkedDevice = item.deviceId
                  ? record.devices.find((d) => d.id === item.deviceId)
                  : null;
                return (
                  <article className="evidence-item" key={item.id}>
                    <div className="evidence-image">
                      <button
                        type="button"
                        className="evidence-enlarge-trigger"
                        onClick={() => onEnlargePhoto(item.id)}
                        aria-label={`Enlarge ${item.caption || item.name}`}
                      >
                        {preview ? (
                          <img src={preview} alt={item.caption || item.name} />
                        ) : (
                          <span>Loading photo…</span>
                        )}
                      </button>
                      <span className="evidence-type">
                        {EVIDENCE_KIND_LABELS[item.kind]}
                        {linkedDevice ? ` · ${linkedDevice.code}` : ""}
                      </span>
                      {item.isIllustrativeSample && (
                        <span className="evidence-sample-badge">REFERENCE</span>
                      )}
                      {editable && (
                        <button
                          className="remove-photo"
                          type="button"
                          onClick={() => onRemovePhoto(item.id)}
                          aria-label={`Remove ${item.name}`}
                        >
                          <svg viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
                          </svg>
                        </button>
                      )}
                    </div>
                    <label className="caption-field">
                      <span>PHOTO CAPTION</span>
                      <input
                        value={item.caption}
                        disabled={!editable}
                        maxLength={300}
                        placeholder="Context for PM review…"
                        onChange={(e) => onUpdatePhotoCaption(item.id, e.target.value)}
                      />
                    </label>
                    <div className="evidence-meta">
                      <span>{item.name}</span>
                      <span>
                        {item.width && item.height ? `${item.width}×${item.height} · ` : ""}
                        {Math.max(1, Math.round(item.sizeBytes / 1024))} KB
                      </span>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="team-empty">
              <strong>No photos attached yet.</strong>
              <p>
                Capture at least one Coverage view and one Installed device photo using your camera
                or local image library.
              </p>
            </div>
          )}
        </section>
      )}

      {/* STEP 4: NOTES & SUBMISSION READINESS */}
      {step === 4 && (
        <div className="tech-two-col">
          <section className="panel tech-panel">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">05</span>
                <div>
                  <span className="section-label">TECHNICIAN HANDOFF NOTE</span>
                  <h2>Document field conditions &amp; sign-off.</h2>
                </div>
              </div>
              <span className="optional-tag">REQUIRED</span>
            </div>

            <label className="notes-field tech-notes-field">
              <span className="visually-hidden">Technician field note</span>
              <textarea
                value={record.note}
                disabled={!editable}
                maxLength={4000}
                rows={5}
                placeholder="Describe mounting adjustments, cable routing, VMS channel verification, and site contact confirmation…"
                onChange={(e) => onUpdateNote(e.target.value)}
              />
              <span>{record.note.length} / 4,000</span>
            </label>

            {record.reviewHistory.length > 0 && (
              <div className="timeline-block">
                <span className="section-label">REVISION &amp; REVIEW HISTORY</span>
                <ul className="timeline-list">
                  {[...record.reviewHistory].reverse().map((entry) => (
                    <li key={entry.id} className={`timeline-row is-${entry.action}`}>
                      <div>
                        <strong>
                          Round {entry.round} · {entry.action.replace("_", " ").toUpperCase()}
                        </strong>
                        <small>
                          {entry.actorName} ·{" "}
                          {new Date(entry.timestamp).toLocaleString([], {
                            dateStyle: "short",
                            timeStyle: "short",
                          })}
                        </small>
                      </div>
                      <p>{entry.note}</p>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>

          <aside className="panel tech-panel">
            <div className="panel-heading">
              <div className="panel-heading-main">
                <span className="panel-index">GATE</span>
                <div>
                  <span className="section-label">SUBMISSION READINESS</span>
                  <h2>{validation.ready ? "Ready for PM review." : "Items remaining."}</h2>
                </div>
              </div>
            </div>

            <div className="readiness-matrix">
              <button type="button" onClick={() => setStep(0)} className={validation.planApproved ? "is-ok" : "is-miss"}>
                <span>Site plan gate</span>
                <strong>{validation.planApproved ? "Cleared" : "Blocked"}</strong>
              </button>
              <button type="button" onClick={() => setStep(1)} className={validation.unverifiedDeviceIds.length === 0 ? "is-ok" : "is-miss"}>
                <span>Devices verified</span>
                <strong>
                  {record.devices.length - validation.unverifiedDeviceIds.length} /{" "}
                  {record.devices.length}
                </strong>
              </button>
              <button type="button" onClick={() => setStep(2)} className={validation.missingCheckIds.length === 0 ? "is-ok" : "is-miss"}>
                <span>Install checklist</span>
                <strong>
                  {CHECKLIST.length - validation.missingCheckIds.length} / {CHECKLIST.length}
                </strong>
              </button>
              <button type="button" onClick={() => setStep(3)} className={validation.hasCoveragePhoto && validation.hasDevicePhoto ? "is-ok" : "is-miss"}>
                <span>Required photos</span>
                <strong>
                  {validation.hasCoveragePhoto ? "Cov ✓" : "Cov —"} ·{" "}
                  {validation.hasDevicePhoto ? "Dev ✓" : "Dev —"}
                </strong>
              </button>
              <button type="button" onClick={() => setStep(4)} className={validation.hasFieldNote ? "is-ok" : "is-miss"}>
                <span>Field note</span>
                <strong>{validation.hasFieldNote ? "Recorded" : "Required"}</strong>
              </button>
            </div>

            {editable ? (
              <button
                type="button"
                className="primary-button submit-record-btn"
                disabled={!validation.ready || busy}
                onClick={() => void onSubmitForReview()}
              >
                <span>
                  {busy
                    ? "Persisting & submitting…"
                    : record.phase === "changes-requested"
                      ? "Resubmit for PM review"
                      : "Submit for PM review"}
                </span>
                <b><ArrowIcon /></b>
              </button>
            ) : (
              <div className="locked-message">
                {record.phase === "submitted"
                  ? "Waiting on Project Manager review."
                  : "Record already cleared past submission."}
              </div>
            )}

            <div className="saved-line">
              <i />
              {saveLabel}
            </div>
          </aside>
        </div>
      )}

      {/* STICKY ONE-HANDED ACTION BAR */}
      <div className="field-step-actions">
        <button
          className="step-back"
          type="button"
          disabled={step === 0}
          onClick={() => setStep(Math.max(0, step - 1))}
        >
          ← <span>Back</span>
        </button>
        <span className="step-save-status">{saveLabel}</span>
        {step < STEPS.length - 1 ? (
          <button
            className="primary-button"
            type="button"
            onClick={() => setStep(Math.min(STEPS.length - 1, step + 1))}
          >
            <span>Continue to {STEPS[step + 1].label}</span>
            <b>→</b>
          </button>
        ) : editable ? (
          <button
            className="primary-button"
            type="button"
            disabled={!validation.ready || busy}
            onClick={() => void onSubmitForReview()}
          >
            <span>
              {record.phase === "changes-requested" ? "Resubmit record" : "Submit for review"}
            </span>
            <b><ArrowIcon /></b>
          </button>
        ) : (
          <button
            className="primary-button"
            type="button"
            onClick={record.phase === "submitted" ? onOpenReview : onOpenCloseout}
          >
            <span>
              {record.phase === "submitted" ? "Open PM review" : "Open closeout"}
            </span>
            <b><ArrowIcon /></b>
          </button>
        )}
      </div>
    </section>
  );
}
