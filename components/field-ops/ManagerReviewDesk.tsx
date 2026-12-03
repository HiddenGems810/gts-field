"use client";

import ArrowIcon from "@/components/arrow-icon";
import { useMemo, useState } from "react";
import { CHECKLIST, EVIDENCE_KIND_LABELS, PHASE_LABELS } from "@/lib/domain/checklist";
import { getApprovedSitePlan, validateRecordRequirements } from "@/lib/domain/workflow";
import type { FieldRecord, WorkOrder } from "@/lib/domain/types";
import SiteFloorPlan from "./SiteFloorPlan";

type QueueFilter = "queue" | "corrections" | "approved" | "all";

type Props = {
  workOrders: WorkOrder[];
  recordsByOrderId: Record<string, FieldRecord>;
  selectedOrderId: string;
  previews: Record<string, string>;
  busy: boolean;
  notice: string;
  onSelectOrder: (orderId: string) => void;
  onEnlargePhoto: (photoId: string) => void;
  onApprove: (orderId: string) => Promise<void>;
  onRequestCorrection: (
    orderId: string,
    note: string,
    targetDeviceIds: string[],
    targetCheckIds: string[],
  ) => Promise<boolean>;
  onOpenCloseout: (orderId: string) => void;
  onOpenField: (orderId: string) => void;
};

function dateLabel(value: string | null): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

export default function ManagerReviewDesk({
  workOrders,
  recordsByOrderId,
  selectedOrderId,
  previews,
  busy,
  notice,
  onSelectOrder,
  onEnlargePhoto,
  onApprove,
  onRequestCorrection,
  onOpenCloseout,
  onOpenField,
}: Props) {
  const [queueFilter, setQueueFilter] = useState<QueueFilter>("queue");
  const [showCorrectionForm, setShowCorrectionForm] = useState(false);
  const [correctionNote, setCorrectionNote] = useState("");
  const [targetDeviceIds, setTargetDeviceIds] = useState<string[]>([]);
  const [targetCheckIds, setTargetCheckIds] = useState<string[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string | null>(null);

  const items = useMemo(
    () =>
      workOrders
        .filter((wo) => wo.operationalStatus !== "cancelled")
        .map((wo) => ({ order: wo, record: recordsByOrderId[wo.id] }))
        .filter((entry): entry is { order: WorkOrder; record: FieldRecord } => Boolean(entry.record)),
    [workOrders, recordsByOrderId],
  );

  const queueCounts = useMemo(
    () => ({
      queue: items.filter((i) => i.record.phase === "submitted").length,
      corrections: items.filter((i) => i.record.phase === "changes-requested").length,
      approved: items.filter((i) => i.record.phase === "approved" || i.record.phase === "closed").length,
      all: items.length,
    }),
    [items],
  );

  const visibleQueue = useMemo(() => {
    if (queueFilter === "queue") return items.filter((i) => i.record.phase === "submitted");
    if (queueFilter === "corrections") return items.filter((i) => i.record.phase === "changes-requested");
    if (queueFilter === "approved") {
      return items.filter((i) => i.record.phase === "approved" || i.record.phase === "closed");
    }
    return items;
  }, [items, queueFilter]);

  const activeEntry =
    items.find((i) => i.order.id === selectedOrderId) ??
    visibleQueue[0] ??
    items[0] ??
    null;

  const activeOrder = activeEntry?.order ?? null;
  const activeRecord = activeEntry?.record ?? null;
  const validation =
    activeOrder && activeRecord ? validateRecordRequirements(activeOrder, activeRecord) : null;
  const approvedPlan = activeOrder ? getApprovedSitePlan(activeOrder) : null;

  function toggleDeviceTarget(id: string) {
    setTargetDeviceIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function toggleCheckTarget(id: string) {
    setTargetCheckIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  async function submitCorrection() {
    if (!activeOrder) return;
    const ok = await onRequestCorrection(
      activeOrder.id,
      correctionNote,
      targetDeviceIds,
      targetCheckIds,
    );
    if (ok) {
      setCorrectionNote("");
      setTargetDeviceIds([]);
      setTargetCheckIds([]);
      setShowCorrectionForm(false);
    }
  }

  return (
    <section className="pm-desk" aria-labelledby="pm-desk-title">
      <header className="pm-header">
        <div>
          <span className="page-eyebrow">
            <span className="eyebrow-mark" />
            PROJECT MANAGER QUALITY GATE · MULTI-RECORD REVIEW
          </span>
          <h1 id="pm-desk-title">Inspect field evidence. Release closeout.</h1>
          <p>
            Review device verifications, installation checks, and photos side by side. Approval is
            strictly blocked unless all mandatory criteria pass.
          </p>
        </div>
      </header>

      <div className="pm-queue-bar">
        <div className="demo-job-filters" role="group" aria-label="Filter PM review queue">
          {(
            [
              ["queue", "Needs decision"],
              ["corrections", "Open corrections"],
              ["approved", "Approved & closed"],
              ["all", "All active jobs"],
            ] as const
          ).map(([id, label]) => (
            <button
              type="button"
              key={id}
              aria-pressed={queueFilter === id}
              className={queueFilter === id ? "is-active" : ""}
              onClick={() => setQueueFilter(id)}
            >
              {label}
              <span>{queueCounts[id]}</span>
            </button>
          ))}
        </div>

        <div className="pm-queue-strip" role="list" aria-label="Filtered work orders">
          {visibleQueue.map(({ order, record }) => (
            <button
              type="button"
              key={order.id}
              className={`pm-queue-pill${activeOrder?.id === order.id ? " is-selected" : ""}`}
              onClick={() => {
                onSelectOrder(order.id);
                setShowCorrectionForm(false);
              }}
            >
              <span className={`status-dot status-${record.phase}`} aria-hidden="true" />
              <strong>{order.code}</strong>
              <span>{order.siteName}</span>
              <em>{PHASE_LABELS[record.phase]}</em>
            </button>
          ))}
          {visibleQueue.length === 0 && (
            <p className="pm-queue-empty">
              No records in this queue filter. Switch filters or select a job from the Command Center.
            </p>
          )}
        </div>
      </div>

      {activeOrder && activeRecord && validation ? (
        <div className="review-layout">
          <div className="review-main">
            <section className="panel review-summary">
              <div className="review-topline">
                <span className="section-label">INSTALLATION SUBMISSION RECORD</span>
                <span className="review-submitted">
                  {activeRecord.submittedAt
                    ? `SUBMITTED ${dateLabel(activeRecord.submittedAt)}`
                    : "NOT YET SUBMITTED"}
                </span>
              </div>
              <div className="review-title-row">
                <div>
                  <h2>{activeOrder.siteName}</h2>
                  <p>
                    {activeOrder.code} · {activeOrder.siteLocation}
                  </p>
                </div>
                <span className={`phase-chip phase-${activeRecord.phase}`}>
                  <span className={`status-dot status-${activeRecord.phase}`} aria-hidden="true" />
                  {PHASE_LABELS[activeRecord.phase]}
                </span>
              </div>
              <div className="review-meta">
                <div>
                  <span>FIELD TECH</span>
                  <strong>{activeOrder.assignedTech}</strong>
                </div>
                <div>
                  <span>SITE PLAN REF</span>
                  <strong>
                    {activeRecord.sitePlanRevisionUsed ??
                      approvedPlan?.revision ??
                      "None required"}
                  </strong>
                </div>
                <div>
                  <span>DEVICES</span>
                  <strong>
                    {activeRecord.devices.filter((d) => d.verified).length} /{" "}
                    {activeRecord.devices.length} verified
                  </strong>
                </div>
                <div>
                  <span>EVIDENCE</span>
                  <strong>{activeRecord.evidence.length} files attached</strong>
                </div>
              </div>
            </section>

            {/* DEVICE-LEVEL VERIFICATION TABLE + MAP */}
            <section className="panel review-checks">
              <div className="panel-heading">
                <div className="panel-heading-main">
                  <span className="panel-index">01</span>
                  <div>
                    <span className="section-label">DEVICE COMMISSIONING AUDIT</span>
                    <h2>Cameras &amp; head-end rack schedule</h2>
                  </div>
                </div>
                <span className="count-label">
                  {activeRecord.devices.filter((d) => d.verified).length} <i>/</i>{" "}
                  {activeRecord.devices.length} VERIFIED
                </span>
              </div>

              <div className="pm-device-grid">
                <div className="pm-device-table">
                  {activeRecord.devices.map((device) => (
                    <button
                      type="button"
                      key={device.id}
                      className={`pm-device-row${selectedDeviceId === device.id ? " is-selected" : ""}`}
                      onClick={() => setSelectedDeviceId(device.id)}
                    >
                      <span
                        className={device.verified ? "review-check-pass" : "review-check-miss"}
                      >
                        {device.verified ? "✓" : "—"}
                      </span>
                      <div className="pm-device-copy">
                        <strong>
                          {device.code} · {device.name}
                        </strong>
                        <small>
                          {device.model} · {device.ipOrChannel} · Label: {device.cableLabel}
                        </small>
                        {device.note && <em>Tech note: {device.note}</em>}
                      </div>
                      <small>{device.verified ? "VERIFIED" : "PENDING"}</small>
                    </button>
                  ))}
                </div>
                <div className="pm-device-map">
                  <SiteFloorPlan
                    workOrder={activeOrder}
                    devices={activeRecord.devices}
                    selectedDeviceId={selectedDeviceId}
                    onSelectDevice={(id) => setSelectedDeviceId(id)}
                  />
                </div>
              </div>
            </section>

            {/* CHECKLIST AUDIT */}
            <section className="panel review-checks">
              <div className="panel-heading">
                <div className="panel-heading-main">
                  <span className="panel-index">02</span>
                  <div>
                    <span className="section-label">FIELD VERIFICATION</span>
                    <h2>Installation checks</h2>
                  </div>
                </div>
                <span className="count-label">
                  {activeRecord.checked.length} <i>/</i> {CHECKLIST.length} VERIFIED
                </span>
              </div>
              <div className="review-check-list">
                {CHECKLIST.map((item) => {
                  const passed = activeRecord.checked.includes(item.id);
                  return (
                    <div className="review-check-row" key={item.id}>
                      <span className={passed ? "review-check-pass" : "review-check-miss"}>
                        {passed ? "✓" : "—"}
                      </span>
                      <div>
                        <span>{item.group}</span>
                        <strong>{item.title}</strong>
                      </div>
                      <small>{passed ? "VERIFIED" : "MISSING"}</small>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* EVIDENCE & TECHNICIAN NOTE */}
            <section className="panel review-evidence">
              <div className="panel-heading">
                <div className="panel-heading-main">
                  <span className="panel-index">03</span>
                  <div>
                    <span className="section-label">SITE EVIDENCE &amp; FIELD NOTE</span>
                    <h2>Inspect submitted photos</h2>
                  </div>
                </div>
                <span className="count-label">{activeRecord.evidence.length} ATTACHED</span>
              </div>

              {activeRecord.evidence.length > 0 ? (
                <div className="review-photo-grid">
                  {activeRecord.evidence.map((item) => {
                    const src = previews[item.id] || item.previewUrl || "";
                    const linkedDevice = item.deviceId
                      ? activeRecord.devices.find((d) => d.id === item.deviceId)
                      : null;
                    return (
                      <figure key={item.id}>
                        <button
                          type="button"
                          className="evidence-enlarge-trigger"
                          onClick={() => onEnlargePhoto(item.id)}
                          aria-label={`Inspect ${item.caption || item.name}`}
                        >
                          {src ? (
                            <img src={src} alt={item.caption || item.name} />
                          ) : (
                            <span className="empty-inline">Preview unavailable</span>
                          )}
                        </button>
                        <figcaption>
                          <span>
                            {EVIDENCE_KIND_LABELS[item.kind]}
                            {linkedDevice ? ` · ${linkedDevice.code}` : ""}
                            {item.isIllustrativeSample ? " · REFERENCE" : ""}
                          </span>
                          <strong>{item.caption || item.name}</strong>
                          <small className="evidence-digest-line">
                            {item.width && item.height ? `${item.width}×${item.height} · ` : ""}
                            {item.sha256 ? `SHA ${item.sha256.slice(0, 10)}` : "Local blob"}
                          </small>
                        </figcaption>
                      </figure>
                    );
                  })}
                </div>
              ) : (
                <p className="empty-inline">No photographic evidence attached yet.</p>
              )}

              <div className="field-note-read">
                <span>FIELD HANDOFF NOTE · {activeOrder.assignedTech.toUpperCase()}</span>
                <p>{activeRecord.note || "No technician field note recorded yet."}</p>
              </div>
            </section>

            {/* TRACEABLE REVISION & CORRECTION HISTORY */}
            <section className="panel review-checks">
              <div className="panel-heading">
                <div className="panel-heading-main">
                  <span className="panel-index">04</span>
                  <div>
                    <span className="section-label">TRACEABLE REVISION TIMELINE</span>
                    <h2>Submissions, corrections &amp; approvals</h2>
                  </div>
                </div>
                <span className="count-label">{activeRecord.reviewHistory.length} EVENTS</span>
              </div>
              {activeRecord.reviewHistory.length > 0 ? (
                <ul className="timeline-list">
                  {[...activeRecord.reviewHistory].reverse().map((entry) => (
                    <li key={entry.id} className={`timeline-row is-${entry.action}`}>
                      <div>
                        <strong>
                          Round {entry.round} · {entry.action.replace("_", " ").toUpperCase()}
                        </strong>
                        <small>
                          {entry.actorName} ({entry.actorRole === "project_manager" ? "PM" : "Tech"}) ·{" "}
                          {dateLabel(entry.timestamp)}
                        </small>
                      </div>
                      <p>{entry.note}</p>
                      {(entry.targetDeviceIds.length > 0 || entry.targetCheckIds.length > 0) && (
                        <div className="timeline-targets">
                          <span>Targeted items:</span>
                          {entry.targetDeviceIds.map((id) => {
                            const dev = activeRecord.devices.find((d) => d.id === id);
                            return <code key={id}>{dev?.code ?? id}</code>;
                          })}
                          {entry.targetCheckIds.map((id) => (
                            <code key={id}>{id}</code>
                          ))}
                          {entry.resolvedAt && (
                            <em className="resolved-pill">Resolved {dateLabel(entry.resolvedAt)}</em>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-inline">
                  No submissions or review decisions recorded on this work order yet.
                </p>
              )}
            </section>
          </div>

          {/* RIGHT DECISION RAIL */}
          <aside className="review-decision">
            <div className="decision-head">
              <span className="section-label">REVIEW DECISION</span>
              <span>QUALITY GATE</span>
            </div>
            <h2>
              {activeRecord.phase === "submitted"
                ? "Release the next step."
                : activeRecord.phase === "changes-requested"
                  ? "Correction open with technician."
                  : activeRecord.phase === "approved" || activeRecord.phase === "closed"
                    ? "Approved for closeout."
                    : "Waiting on technician."}
            </h2>
            <p>
              {activeRecord.phase === "submitted"
                ? "Approve once all checks, devices, and evidence satisfy site standards, or return targeted corrections."
                : activeRecord.phase === "changes-requested"
                  ? "This record is unlocked for technician edits until resubmission."
                  : activeRecord.phase === "approved" || activeRecord.phase === "closed"
                    ? "Open Closeout to view, print, or save the installation delivery PDF."
                    : "Technician work is still in progress."}
            </p>

            <div className="decision-context">
              <span>MANDATORY REQUIREMENT GATE</span>
              <strong>
                {validation.ready
                  ? "All mandatory requirements met"
                  : `${validation.issues.length} requirement${validation.issues.length === 1 ? "" : "s"} incomplete`}
              </strong>
              {!validation.ready && (
                <ul className="gate-issue-list">
                  {validation.issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              )}
            </div>

            {activeRecord.phase === "submitted" ? (
              !showCorrectionForm ? (
                <div className="decision-actions">
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!validation.ready || busy}
                    onClick={() => void onApprove(activeOrder.id)}
                  >
                    <span>Approve installation</span>
                    <b>✓</b>
                  </button>
                  <button
                    type="button"
                    className="correction-button"
                    disabled={busy}
                    onClick={() => setShowCorrectionForm(true)}
                  >
                    Request targeted correction <b><ArrowIcon /></b>
                  </button>
                </div>
              ) : (
                <div className="correction-form">
                  <label htmlFor="pm-correction-note">CORRECTION INSTRUCTIONS</label>
                  <textarea
                    id="pm-correction-note"
                    value={correctionNote}
                    onChange={(e) => setCorrectionNote(e.target.value)}
                    rows={4}
                    maxLength={1000}
                    placeholder="Specify exact camera/device, angle or seal issue, and required photo evidence…"
                  />
                  <div className="target-picker">
                    <span>TAG DEVICES (OPTIONAL)</span>
                    <div>
                      {activeRecord.devices.map((dev) => (
                        <button
                          type="button"
                          key={dev.id}
                          className={`target-chip${targetDeviceIds.includes(dev.id) ? " is-selected" : ""}`}
                          aria-pressed={targetDeviceIds.includes(dev.id)}
                          onClick={() => toggleDeviceTarget(dev.id)}
                        >
                          {dev.code}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="target-picker">
                    <span>TAG CHECKS (OPTIONAL)</span>
                    <div>
                      {CHECKLIST.map((chk) => (
                        <button
                          type="button"
                          key={chk.id}
                          className={`target-chip${targetCheckIds.includes(chk.id) ? " is-selected" : ""}`}
                          aria-pressed={targetCheckIds.includes(chk.id)}
                          onClick={() => toggleCheckTarget(chk.id)}
                        >
                          {chk.group}
                        </button>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={!correctionNote.trim() || busy}
                    onClick={() => void submitCorrection()}
                  >
                    <span>Return correction to tech</span>
                    <b><ArrowIcon /></b>
                  </button>
                  <button
                    type="button"
                    className="cancel-correction"
                    onClick={() => setShowCorrectionForm(false)}
                  >
                    Cancel
                  </button>
                </div>
              )
            ) : activeRecord.phase === "approved" || activeRecord.phase === "closed" ? (
              <div className="decision-actions">
                <button
                  type="button"
                  className="primary-button"
                  onClick={() => onOpenCloseout(activeOrder.id)}
                >
                  <span>
                    {activeRecord.phase === "closed"
                      ? "Open closeout package"
                      : "Generate closeout package"}
                  </span>
                  <b>→</b>
                </button>
              </div>
            ) : (
              <div className="decision-actions">
                <button
                  type="button"
                  className="secondary-button"
                  onClick={() => onOpenField(activeOrder.id)}
                >
                  <span>Inspect in technician view</span>
                  <b><ArrowIcon /></b>
                </button>
              </div>
            )}

            {notice && (
              <p className="inline-notice" role="status">
                {notice}
              </p>
            )}

            <div className="decision-audit">
              <span>ASSIGNED REVIEWER</span>
              <strong>{activeOrder.projectManager} · Project manager</strong>
              <span>AUDIT INTEGRITY</span>
              <p>
                Decisions append to immutable round history inside IndexedDB without overwriting
                prior rounds.
              </p>
            </div>
          </aside>
        </div>
      ) : (
        <div className="team-empty">
          <strong>No active work order selected.</strong>
          <p>Select a job from the Command Center to review its field record.</p>
        </div>
      )}
    </section>
  );
}
