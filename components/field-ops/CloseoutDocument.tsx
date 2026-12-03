"use client";

import ArrowIcon from "@/components/arrow-icon";
import { CHECKLIST, EVIDENCE_KIND_LABELS, PHASE_LABELS } from "@/lib/domain/checklist";
import { buildCloseoutPackage } from "@/lib/closeout/builder";
import { getApprovedSitePlan } from "@/lib/domain/workflow";
import type { FieldRecord, WorkOrder } from "@/lib/domain/types";

type Props = {
  workOrders: WorkOrder[];
  activeOrder: WorkOrder;
  record: FieldRecord;
  previews: Record<string, string>;
  busy: boolean;
  onSelectOrder: (orderId: string) => void;
  onGenerateCloseout: (orderId: string) => Promise<void>;
  onOpenReview: () => void;
  onOpenWorkspace: () => void;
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

export default function CloseoutDocument({
  workOrders,
  activeOrder,
  record,
  previews,
  busy,
  onSelectOrder,
  onGenerateCloseout,
  onOpenReview,
  onOpenWorkspace,
}: Props) {
  const canViewPackage = record.phase === "approved" || record.phase === "closed";
  const approvedPlan = getApprovedSitePlan(activeOrder);

  const pkg =
    record.closeout ??
    (canViewPackage
      ? buildCloseoutPackage(activeOrder, record, {
          generatedAt: record.closedAt ?? record.reviewedAt ?? new Date().toISOString(),
          generatedBy: activeOrder.projectManager,
        })
      : null);

  function downloadJson() {
    if (!pkg) return;
    const blob = new Blob([JSON.stringify(pkg, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${activeOrder.code.toLowerCase()}-closeout-package.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="closeout-shell" aria-labelledby="closeout-page-title">
      <div className="closeout-top-switcher">
        <div>
          <span className="page-eyebrow">
            <span className="eyebrow-mark" />
            PROJECT DELIVERY · {activeOrder.code}
          </span>
          <h1 id="closeout-page-title">Installation Closeout Record</h1>
        </div>
        <label className="closeout-order-picker">
          <span>WORK ORDER</span>
          <select value={activeOrder.id} onChange={(e) => onSelectOrder(e.target.value)}>
            {workOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code} — {o.siteName}
              </option>
            ))}
          </select>
        </label>
      </div>

      {!canViewPackage || !pkg ? (
        <section className="closeout-gate panel">
          <span className="gate-number">GATE</span>
          <div>
            <span className="section-label">PROJECT MANAGER APPROVAL REQUIRED</span>
            <h2>Approval must precede closeout generation.</h2>
            <p>
              <strong>{activeOrder.code}</strong> is currently in{" "}
              <strong>{PHASE_LABELS[record.phase]}</strong>. Complete field checks, submit for PM
              review, and obtain approval before generating the sealed closeout document.
            </p>
            <button type="button" className="text-action" onClick={onOpenReview}>
              Open PM review desk <b><ArrowIcon /></b>
            </button>
          </div>
          <div className="gate-progress">
            <span>WORKFLOW STAGE</span>
            <strong>
              FIELD <b>→</b> REVIEW <b>→</b> CLOSEOUT
            </strong>
            <div>
              <i
                style={{
                  width:
                    record.phase === "submitted" || record.phase === "changes-requested"
                      ? "66%"
                      : "33%",
                }}
              />
            </div>
          </div>
        </section>
      ) : (
        <div className="closeout-layout">
          <div className="closeout-action">
            <span>
              <span className={`status-dot status-${record.phase}`} aria-hidden="true" />
              {record.phase === "closed"
                ? `SEALED CLOSEOUT · ${dateLabel(record.closedAt)}`
                : `APPROVED · READY TO SEAL`}
            </span>
            <div className="closeout-action-buttons">
              {record.phase === "approved" ? (
                <button
                  type="button"
                  className="primary-button"
                  disabled={busy}
                  onClick={() => void onGenerateCloseout(activeOrder.id)}
                >
                  <span>{busy ? "Generating closeout…" : "Seal closeout package"}</span>
                  <b>→</b>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="primary-button print-button"
                    onClick={() => window.print()}
                  >
                    <span>Print / Save as PDF</span>
                    <b>↓</b>
                  </button>
                  <button type="button" className="secondary-button" onClick={downloadJson}>
                    <span>Export JSON record</span>
                    <b>↓</b>
                  </button>
                </>
              )}
              <button type="button" className="closeout-next-job" onClick={onOpenWorkspace}>
                Command center <b aria-hidden="true">→</b>
              </button>
            </div>
          </div>

          <article className="closeout-sheet">
            <header className="closeout-sheet-head">
              <div className="closeout-wordmark">
                <img
                  src="/brand/gts-field-wordmark.png"
                  width="156"
                  height="33"
                  alt="GTS Field by Georgia Technology Systems"
                />
              </div>
              <div className="closeout-doc-type">
                <strong>INSTALLATION DELIVERY &amp; CLOSEOUT RECORD</strong>
                <span>DOC ID: {pkg.documentId}</span>
                <span>DIGEST: {pkg.integrityDigest}</span>
              </div>
            </header>

            <div className="closeout-disclaimer-bar">
              LOCAL CLOSEOUT RECORD · SAVED ON DEVICE FOR EVALUATION
            </div>

            <div className="closeout-title">
              <span>
                {pkg.workOrderCode} <i>·</i> {pkg.clientLabel.toUpperCase()} <i>·</i>{" "}
                {pkg.priority.toUpperCase()}
              </span>
              <h2>{pkg.siteName}</h2>
              <p>
                {pkg.siteLocation} <b>·</b> Scope: {pkg.scope}
              </p>
            </div>

            <div className="closeout-facts">
              <div>
                <span>FIELD LEAD</span>
                <strong>{pkg.fieldLead}</strong>
              </div>
              <div>
                <span>PROJECT MANAGER</span>
                <strong>{pkg.projectManager}</strong>
              </div>
              <div>
                <span>APPROVED SITE PLAN</span>
                <strong>
                  {pkg.sitePlanRevision
                    ? `${pkg.sitePlanRevision} (${pkg.sitePlanFileName ?? "Drawing"})`
                    : approvedPlan?.revision ?? "Not required"}
                </strong>
              </div>
              <div>
                <span>DOCUMENT STATUS</span>
                <strong>
                  {record.phase === "closed"
                    ? `Sealed · ${dateLabel(pkg.generatedAt)}`
                    : "Approved Draft Preview"}
                </strong>
              </div>
            </div>

            <section className="closeout-section">
              <div className="closeout-section-head">
                <span>01 / INSTALLATION VERIFICATION CHECKLIST</span>
                <span>
                  {pkg.checklistResults.filter((c) => c.verified).length} / {CHECKLIST.length}{" "}
                  VERIFIED
                </span>
              </div>
              <div className="closeout-checks">
                {pkg.checklistResults.map((item) => (
                  <div key={item.id}>
                    <span className={item.verified ? "review-check-pass" : "review-check-miss"}>
                      {item.verified ? "✓" : "—"}
                    </span>
                    <p>{item.title}</p>
                    <small>{item.group}</small>
                  </div>
                ))}
              </div>
            </section>

            <section className="closeout-section">
              <div className="closeout-section-head">
                <span>02 / DEVICE COMMISSIONING SCHEDULE</span>
                <span>
                  {pkg.deviceResults.filter((d) => d.verified).length} / {pkg.deviceResults.length}{" "}
                  DEVICES VERIFIED
                </span>
              </div>
              <table className="closeout-table">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Device &amp; Model</th>
                    <th>Zone</th>
                    <th>Channel / IP</th>
                    <th>Cable Label</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {pkg.deviceResults.map((device) => (
                    <tr key={device.code}>
                      <td>
                        <strong>{device.code}</strong>
                      </td>
                      <td>
                        {device.name}
                        <br />
                        <small>{device.model}</small>
                      </td>
                      <td>{device.zone}</td>
                      <td>
                        <code>{device.ipOrChannel}</code>
                      </td>
                      <td>
                        <code>{device.cableLabel}</code>
                      </td>
                      <td>{device.verified ? "VERIFIED" : "PENDING"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="closeout-section">
              <div className="closeout-section-head">
                <span>03 / PHOTOGRAPHIC EVIDENCE MANIFEST</span>
                <span>{pkg.evidenceManifest.length} VERIFIED FILES</span>
              </div>
              <div className="closeout-photos">
                {record.evidence.map((item) => {
                  const src = previews[item.id] || item.previewUrl || "";
                  const manifestEntry = pkg.evidenceManifest.find((m) => m.id === item.id);
                  return (
                    <figure key={item.id}>
                      <div>{src && <img src={src} alt={item.caption || item.name} />}</div>
                      <figcaption>
                        <span>
                          {EVIDENCE_KIND_LABELS[item.kind]}
                          {manifestEntry?.deviceCode ? ` · ${manifestEntry.deviceCode}` : ""}
                        </span>
                        <strong>{item.caption || item.name}</strong>
                        <small>
                          {item.width && item.height ? `${item.width}×${item.height}px · ` : ""}
                          {item.sha256 ? `SHA ${item.sha256.slice(0, 12)}` : "Local"}
                          {item.isIllustrativeSample ? " · REFERENCE PHOTO" : ""}
                        </small>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            </section>

            <section className="closeout-section closeout-notes">
              <div className="closeout-section-head">
                <span>04 / TECHNICIAN FIELD NOTE</span>
                <span>AUTHORED BY {pkg.fieldLead.toUpperCase()}</span>
              </div>
              <p>{pkg.fieldNote || "No field note supplied."}</p>
            </section>

            <section className="closeout-section">
              <div className="closeout-section-head">
                <span>05 / REVIEW, CORRECTION &amp; APPROVAL TRAIL</span>
                <span>{pkg.reviewHistory.length} RECORDED EVENTS</span>
              </div>
              <div className="closeout-timeline">
                {pkg.reviewHistory.map((entry) => (
                  <div key={entry.id} className="closeout-timeline-row">
                    <span>
                      R{entry.round} · {entry.action.replace("_", " ").toUpperCase()}
                    </span>
                    <div>
                      <strong>
                        {entry.actorName} · {dateLabel(entry.timestamp)}
                      </strong>
                      <p>{entry.note}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="closeout-section closeout-approval">
              <div>
                <span>06 / FINAL SIGN-OFF</span>
                <p>
                  <strong>Approved by {pkg.approvalDecision.approvedBy}</strong> on{" "}
                  {dateLabel(pkg.approvalDecision.approvedAt)} — {pkg.approvalDecision.note}
                </p>
              </div>
              <span className="approved-stamp">
                <img src="/brand/gts-field-symbol.png" width="28" height="28" alt="" />
              </span>
            </section>

            <footer className="closeout-sheet-foot">
              <span>
                GEORGIA TECHNOLOGY SYSTEMS · {pkg.documentId}
              </span>
              <span>Local Closeout Record · Stored on Device</span>
            </footer>
          </article>
        </div>
      )}
    </section>
  );
}
