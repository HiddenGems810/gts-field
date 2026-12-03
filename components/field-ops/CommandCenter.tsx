"use client";

import ArrowIcon from "@/components/arrow-icon";
import { useMemo, useState, type FormEvent } from "react";
import { CHECKLIST } from "@/lib/domain/checklist";
import { createDefaultDevicesForOrder, dateOffsetKey } from "@/lib/domain/seed";
import {
  computeRecordProgressPercent,
  deriveWorkOrderStatus,
  getApprovedSitePlan,
  localDateKey,
  matchesWorkOrderFilter,
} from "@/lib/domain/workflow";
import type {
  DerivedWorkOrderStatus,
  FieldRecord,
  RoleMode,
  WorkOrder,
  WorkOrderFilter,
  WorkOrderPriority,
} from "@/lib/domain/types";
import SiteFloorPlan from "./SiteFloorPlan";

type Props = {
  roleMode: RoleMode;
  workOrders: WorkOrder[];
  recordsByOrderId: Record<string, FieldRecord>;
  selectedOrderId: string;
  onSelectOrder: (orderId: string) => void;
  onCreateWorkOrder: (order: WorkOrder, devices: ReturnType<typeof createDefaultDevicesForOrder>) => Promise<boolean>;
  onApproveSitePlan: (orderId: string, planId: string) => Promise<void>;
  onOpenField: (orderId: string) => void;
  onOpenReview: (orderId: string) => void;
  onOpenCloseout: (orderId: string) => void;
};

const FILTERS: Array<{ id: WorkOrderFilter; label: string }> = [
  { id: "all", label: "All jobs" },
  { id: "active", label: "In progress" },
  { id: "review", label: "For review" },
  { id: "upcoming", label: "Upcoming" },
  { id: "complete", label: "Closed out" },
  { id: "cancelled", label: "Cancelled" },
];

const STATUS_LABELS: Record<DerivedWorkOrderStatus, string> = {
  active: "In progress",
  upcoming: "Upcoming",
  review: "Awaiting review",
  correction: "Correction open",
  approved: "Approved",
  complete: "Closed out",
  cancelled: "Cancelled",
};

function formatSchedule(value: string, todayKey: string, tomorrowKey: string): string {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  const date = new Date(y, m - 1, d, 12);
  if (value === todayKey) {
    return `Today · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date)}`;
  }
  if (value === tomorrowKey) {
    return `Tomorrow · ${new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" }).format(date)}`;
  }
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric" }).format(date);
}

export default function CommandCenter({
  roleMode,
  workOrders,
  recordsByOrderId,
  selectedOrderId,
  onSelectOrder,
  onCreateWorkOrder,
  onApproveSitePlan,
  onOpenField,
  onOpenReview,
  onOpenCloseout,
}: Props) {
  const [filter, setFilter] = useState<WorkOrderFilter>("all");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [createMsg, setCreateMsg] = useState("");
  const [creating, setCreating] = useState(false);

  const todayKey = localDateKey();
  const tomorrowKey = dateOffsetKey(1, new Date().toISOString());

  const enriched = useMemo(
    () =>
      workOrders.map((order) => {
        const record = recordsByOrderId[order.id];
        const status = deriveWorkOrderStatus(order, record, todayKey);
        const progress = computeRecordProgressPercent(record);
        return { order, record, status, progress };
      }),
    [workOrders, recordsByOrderId, todayKey],
  );

  const counts = useMemo(() => {
    const out = { active: 0, upcoming: 0, review: 0, correction: 0, approved: 0, complete: 0, cancelled: 0 };
    for (const item of enriched) {
      out[item.status] += 1;
    }
    return {
      ...out,
      reviewCombined: out.review + out.correction + out.approved,
    };
  }, [enriched]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return enriched.filter(({ order, status }) => {
      if (!matchesWorkOrderFilter(status, filter)) return false;
      if (!q) return true;
      return (
        order.code.toLowerCase().includes(q) ||
        order.siteName.toLowerCase().includes(q) ||
        order.siteLocation.toLowerCase().includes(q) ||
        order.assignedTech.toLowerCase().includes(q)
      );
    });
  }, [enriched, filter, query]);

  const selectedEntry =
    filtered.find((item) => item.order.id === selectedOrderId) ??
    enriched.find((item) => item.order.id === selectedOrderId) ??
    filtered[0] ??
    null;

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateMsg("");
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    const code = String(form.get("code") ?? "").trim().toUpperCase();
    const siteName = String(form.get("siteName") ?? "").trim();
    const siteLocation = String(form.get("siteLocation") ?? "").trim();
    const scope = String(form.get("scope") ?? "").trim();
    const assignedTech = String(form.get("assignedTech") ?? "").trim();
    const priority = (String(form.get("priority") ?? "routine") as WorkOrderPriority) || "routine";
    const scheduledFor = String(form.get("scheduledFor") ?? localDateKey());
    const sitePlanRequired = form.get("sitePlanRequired") === "on";

    if (!code || !siteName || !siteLocation || !scope || !assignedTech) {
      setCreateMsg("Enter code, site name, location, scope, and technician.");
      return;
    }
    if (workOrders.some((o) => o.code.toLowerCase() === code.toLowerCase())) {
      setCreateMsg(`Work order ${code} already exists in this workspace.`);
      return;
    }

    const id = `wo-${Date.now()}`;
    const now = new Date().toISOString();
    const devices = createDefaultDevicesForOrder(code);
    const newOrder: WorkOrder = {
      id,
      code,
      siteName,
      siteLocation,
      clientLabel: "Commercial Account · Local Record",
      priority,
      scope,
      assignedTech,
      projectManager: "Maya Chen",
      scheduledFor,
      sitePlanRequired,
      operationalStatus: "active",
      contextInstructions:
        "Verify device mounting, cable labeling, and live VMS recording across all assigned nodes.",
      createdAt: now,
      sitePlans: sitePlanRequired
        ? [
            {
              id: `plan-${id}-r1`,
              revision: "Rev 01",
              fileName: `${code.toLowerCase()}-coverage-rev01.pdf`,
              mediaType: "application/pdf",
              byteSize: 1_120_000,
              status: "approved",
              uploadedBy: "Maya Chen",
              uploadedAt: now,
              approvedBy: "Maya Chen",
              approvedAt: now,
              notes: "Initial approved schematic generated for field commissioning.",
            },
          ]
        : [],
      floorPlan: {
        floorLabel: `${code} · LEVEL 01`,
        outlinePath: "M59 34h218v116H59z",
        interiorWallsPath: "M143 34v48h61v68M59 91h84M204 82h73M95 91v59",
        zones: [
          { label: "PRIMARY ENTRY", x: 103, y: 67 },
          { label: "MDF RACK", x: 161, y: 117 },
          { label: "PERIMETER", x: 217, y: 135 },
        ],
      },
    };

    setCreating(true);
    const saved = await onCreateWorkOrder(newOrder, devices);
    setCreating(false);
    if (saved) {
      formEl.reset();
      setShowCreate(false);
      setFilter("all");
      onSelectOrder(newOrder.id);
      setCreateMsg(`${code} persisted to local browser storage.`);
    } else {
      setCreateMsg("Could not persist the new work order to browser storage.");
    }
  }

  return (
    <section className="cmd-center" aria-labelledby="cmd-title">
      <header className="cmd-header">
        <div>
          <span className="page-eyebrow">
            <span className="eyebrow-mark" />
            FIELD OPERATIONS COMMAND ·{" "}
            {roleMode === "project_manager" ? "PROJECT MANAGER VIEW" : "FIELD TECHNICIAN VIEW"}
          </span>
          <h1 id="cmd-title">Every work order, accountable end-to-end.</h1>
          <p>
            Select any work order below to inspect its devices, evidence, review rounds, or closeout
            record. Every job maintains an independent IndexedDB record on this device.
          </p>
        </div>
        <div className="cmd-header-actions">
          <button
            type="button"
            className="primary-button cmd-new-btn"
            onClick={() => {
              setShowCreate((prev) => !prev);
              setCreateMsg("");
            }}
          >
            <span>{showCreate ? "Close new work order" : "New work order"}</span>
            <b>{showCreate ? "✕" : "+"}</b>
          </button>
        </div>
      </header>

      <section className="cmd-metrics" aria-label="Work order status totals">
        <div className="metric-tile">
          <span>IN PROGRESS</span>
          <strong>{counts.active}</strong>
          <small>Active field execution</small>
        </div>
        <div className="metric-tile">
          <span>AWAITING REVIEW</span>
          <strong>{counts.review}</strong>
          <small>In PM quality gate</small>
        </div>
        <div className="metric-tile is-warn">
          <span>OPEN CORRECTIONS</span>
          <strong>{counts.correction}</strong>
          <small>Returned to technician</small>
        </div>
        <div className="metric-tile is-good">
          <span>CLOSED OUT</span>
          <strong>{counts.complete + counts.approved}</strong>
          <small>{counts.complete} sealed · {counts.approved} ready</small>
        </div>
      </section>

      {showCreate && (
        <form className="panel cmd-create-form" onSubmit={(e) => void handleCreate(e)}>
          <div className="panel-heading">
            <div className="panel-heading-main">
              <span className="panel-index">NEW</span>
              <div>
                <span className="section-label">NEW WORK ORDER</span>
                <h2>Create a field assignment.</h2>
              </div>
            </div>
          </div>
          <div className="form-grid">
            <label className="onboarding-field">
              <span>WORK ORDER CODE</span>
              <input name="code" required maxLength={24} placeholder="DEMO-1060" />
            </label>
            <label className="onboarding-field">
              <span>ASSIGNED TECHNICIAN</span>
              <select name="assignedTech" required defaultValue="Jordan Ellis">
                <option value="Jordan Ellis">Jordan Ellis</option>
                <option value="Priya Nair">Priya Nair</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>SITE NAME</span>
              <input name="siteName" required maxLength={120} placeholder="Riverdale Annex" />
            </label>
            <label className="onboarding-field">
              <span>CITY / LOCATION</span>
              <input name="siteLocation" required maxLength={140} placeholder="Riverdale, Georgia" />
            </label>
            <label className="onboarding-field">
              <span>PRIORITY</span>
              <select name="priority" defaultValue="priority">
                <option value="routine">Routine</option>
                <option value="priority">Priority</option>
                <option value="critical">Critical</option>
              </select>
            </label>
            <label className="onboarding-field">
              <span>SCHEDULED DATE</span>
              <input name="scheduledFor" type="date" required defaultValue={localDateKey()} />
            </label>
            <label className="onboarding-field field-wide">
              <span>INSTALLATION SCOPE</span>
              <textarea
                name="scope"
                required
                maxLength={320}
                placeholder="Install and verify 4 IP cameras and 16-ch NVR with entry coverage calibration."
              />
            </label>
          </div>
          <label className="site-plan-required-toggle">
            <input type="checkbox" name="sitePlanRequired" defaultChecked />
            <span>Attach approved Rev 01 coverage plan requirement</span>
          </label>
          <div className="cmd-create-foot">
            <button className="primary-button" type="submit" disabled={creating}>
              <span>{creating ? "Saving to device…" : "Save work order"}</span>
              <b>→</b>
            </button>
            {createMsg && (
              <p className="inline-notice" role="status">
                {createMsg}
              </p>
            )}
          </div>
        </form>
      )}

      {createMsg && !showCreate && (
        <p className="inline-notice cmd-toast" role="status">
          {createMsg}
        </p>
      )}

      <div className="cmd-workspace-grid">
        <section className="panel cmd-register" aria-label="Work order register">
          <div className="cmd-controls-bar">
            <div className="demo-job-filters" role="group" aria-label="Filter work orders">
              {FILTERS.map((item) => {
                const count =
                  item.id === "all"
                    ? enriched.length
                    : item.id === "review"
                      ? counts.reviewCombined
                      : counts[item.id];
                return (
                  <button
                    type="button"
                    key={item.id}
                    aria-pressed={filter === item.id}
                    className={filter === item.id ? "is-active" : ""}
                    onClick={() => setFilter(item.id)}
                  >
                    {item.label}
                    <span>{count}</span>
                  </button>
                );
              })}
            </div>
            <label className="cmd-search">
              <span className="visually-hidden">Search work orders</span>
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter by code, site, or tech…"
              />
            </label>
          </div>

          <div className="cmd-list" role="list">
            {filtered.map(({ order, record, status, progress }) => {
              const isSelected = selectedEntry?.order.id === order.id;
              const verifiedDevices = record?.devices.filter((d) => d.verified).length ?? 0;
              const totalDevices = record?.devices.length ?? 0;
              return (
                <div role="listitem" key={order.id} className="cmd-list-item">
                  <button
                    type="button"
                    className={`cmd-row${isSelected ? " is-selected" : ""}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectOrder(order.id)}
                  >
                    <div className="cmd-row-main">
                      <div className="cmd-row-top">
                        <span className="cmd-code">{order.code}</span>
                        <span className={`priority-tag is-${order.priority}`}>
                          {order.priority.toUpperCase()}
                        </span>
                        {record && record.reviewHistory.length > 0 && (
                          <span className="round-tag">
                            R{record.reviewHistory.length}
                          </span>
                        )}
                      </div>
                      <strong>{order.siteName}</strong>
                      <small>
                        {order.siteLocation} · {order.assignedTech}
                      </small>
                    </div>
                    <div className="cmd-row-status">
                      <span className={`demo-job-status status-${status}`}>
                        <i aria-hidden="true" />
                        {STATUS_LABELS[status]}
                      </span>
                      <small>
                        {formatSchedule(order.scheduledFor, todayKey, tomorrowKey)} · {verifiedDevices}/{totalDevices} devices ·{" "}
                        {progress}%
                      </small>
                    </div>
                  </button>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div className="team-empty">
                <strong>No work orders match that filter.</strong>
                <p>Clear your search query or switch to All jobs.</p>
              </div>
            )}
          </div>
        </section>

        <aside className="panel cmd-detail" aria-live="polite">
          {selectedEntry ? (
            (() => {
              const { order, record, status, progress } = selectedEntry;
              const approvedPlan = getApprovedSitePlan(order);
              const pendingPlan = order.sitePlans.find((p) => p.status === "pending") ?? null;
              const verifiedCount = record?.devices.filter((d) => d.verified).length ?? 0;
              const totalDevices = record?.devices.length ?? 0;
              const latestDecision = record?.reviewHistory.at(-1) ?? null;

              return (
                <>
                  <div className="cmd-detail-head">
                    <span className="section-label">SELECTED WORK ORDER</span>
                    <span className={`demo-job-status status-${status}`}>
                      <i aria-hidden="true" />
                      {STATUS_LABELS[status]}
                    </span>
                  </div>
                  <span className="demo-detail-code">{order.code}</span>
                  <h2>{order.siteName}</h2>
                  <p className="demo-detail-location">
                    {order.siteLocation} · {order.clientLabel}
                  </p>

                  <div className="cmd-detail-facts">
                    <div>
                      <span>SCHEDULE</span>
                      <strong>{formatSchedule(order.scheduledFor, todayKey, tomorrowKey)}</strong>
                    </div>
                    <div>
                      <span>FIELD LEAD</span>
                      <strong>{order.assignedTech}</strong>
                    </div>
                    <div>
                      <span>PROJECT MANAGER</span>
                      <strong>{order.projectManager}</strong>
                    </div>
                    <div>
                      <span>SITE PLAN</span>
                      <strong>
                        {approvedPlan
                          ? `${approvedPlan.revision} · Approved`
                          : pendingPlan
                            ? `${pendingPlan.revision} · Pending approval`
                            : order.sitePlanRequired
                              ? "Missing required plan"
                              : "Optional"}
                      </strong>
                    </div>
                    <div className="wide">
                      <span>INSTALLATION SCOPE</span>
                      <strong>{order.scope}</strong>
                    </div>
                  </div>

                  {pendingPlan && !approvedPlan && (
                    <div className="plan-gate-banner">
                      <div>
                        <strong>Site plan {pendingPlan.revision} awaits PM approval</strong>
                        <small>{pendingPlan.fileName}</small>
                      </div>
                      {roleMode === "project_manager" ? (
                        <button
                          type="button"
                          className="inline-primary"
                          onClick={() => void onApproveSitePlan(order.id, pendingPlan.id)}
                        >
                          Approve {pendingPlan.revision} <span>✓</span>
                        </button>
                      ) : (
                        <small>Switch to PM role to approve before field start.</small>
                      )}
                    </div>
                  )}

                  <div className="cmd-progress-block">
                    <div>
                      <span>READINESS PROGRESS</span>
                      <strong>
                        {progress}% · {record?.checked.length ?? 0}/{CHECKLIST.length} checks ·{" "}
                        {verifiedCount}/{totalDevices} devices
                      </strong>
                    </div>
                    <div className="cmd-progress-bar">
                      <i style={{ width: `${progress}%` }} />
                    </div>
                  </div>

                  {record && (
                    <SiteFloorPlan workOrder={order} devices={record.devices} />
                  )}

                  {latestDecision && (
                    <div className="cmd-latest-event">
                      <span>LATEST WORKFLOW ACTIVITY · ROUND {latestDecision.round}</span>
                      <strong>
                        {latestDecision.action.replace("_", " ").toUpperCase()} by{" "}
                        {latestDecision.actorName}
                      </strong>
                      <p>{latestDecision.note}</p>
                    </div>
                  )}

                  <div className="cmd-detail-actions">
                    {status === "complete" || status === "approved" ? (
                      <>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => onOpenCloseout(order.id)}
                        >
                          <span>
                            {status === "complete"
                              ? "Open closeout package"
                              : "Generate closeout package"}
                          </span>
                          <b>→</b>
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => onOpenReview(order.id)}
                        >
                          <span>Inspect review history</span>
                          <b><ArrowIcon /></b>
                        </button>
                      </>
                    ) : status === "review" ? (
                      <>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => onOpenReview(order.id)}
                        >
                          <span>Open PM review desk</span>
                          <b>→</b>
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => onOpenField(order.id)}
                        >
                          <span>Inspect locked field record</span>
                          <b><ArrowIcon /></b>
                        </button>
                      </>
                    ) : status === "cancelled" ? (
                      <div className="locked-message">
                        Cancelled work orders are retained in the register for audit traceability
                        and cannot be edited.
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="primary-button"
                          onClick={() => onOpenField(order.id)}
                        >
                          <span>
                            {status === "correction"
                              ? "Resolve requested correction"
                              : "Open field workflow"}
                          </span>
                          <b>→</b>
                        </button>
                        <button
                          type="button"
                          className="secondary-button"
                          onClick={() => onOpenReview(order.id)}
                        >
                          <span>Open PM review view</span>
                          <b><ArrowIcon /></b>
                        </button>
                      </>
                    )}
                  </div>
                </>
              );
            })()
          ) : (
            <div className="team-empty">
              <strong>Select a work order.</strong>
              <p>Choose any work order from the register to inspect its status and actions.</p>
            </div>
          )}
        </aside>
      </div>
    </section>
  );
}
