"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import type {
  EvidenceItem,
  EvidenceKind,
  FieldRecord,
  RecordPhase,
  WorkOrder,
  WorkOrderPriority,
} from "@/lib/domain/types";
import {
  canEditRecord,
  restoreEvidenceAt,
  toggleChecklistItem,
  toggleDeviceVerified,
  transitionFieldRecord,
  updateFieldNote,
} from "@/lib/domain/workflow";
import { sanitizeCaption, validateAndPrepareEvidence } from "@/lib/evidence/image-validator";
import {
  WORKSPACE_BROADCAST_CHANNEL,
  broadcastWorkspaceMutation,
  loadOrInitializeWorkspace,
  persistWorkOrderAndRecord,
} from "@/lib/storage/idb-store";
import {
  approveEstimateAndConvertProject,
  createAndApproveChangeOrder,
  createEstimate,
  prepareMilestoneInvoice,
  recordPayment,
  releaseBillingReview,
} from "@/lib/os/finance-engine";
import { computeIntelligenceSnapshot } from "@/lib/os/intelligence-engine";
import {
  loadOsWorkspace,
  resetOsWorkspace,
  saveOsWorkspace,
  subscribeOsSync,
} from "@/lib/os/idb-os-store";
import {
  commitMigrationBatch,
  rollbackMigrationBatch,
  type MigrationDryRunPreview,
} from "@/lib/os/migration-adapters";
import {
  clockInEmployee,
  clockOutTimeEntry,
  decideLeaveRequest,
  reviewTimeEntry,
  toggleBreakTimeEntry,
} from "@/lib/os/operations-engine";
import { createSeedOsWorkspace } from "@/lib/os/seed-os";
import type { GtsOsWorkspace, OsRole, PaymentRecord, ServiceRequestRecord } from "@/lib/os/types";
import ClientPortalViewPanel from "./ClientPortalViewPanel";
import ControlMigrationView from "./ControlMigrationView";
import FieldBridgeView from "./FieldBridgeView";
import FinanceView from "./FinanceView";
import IntelligenceView from "./IntelligenceView";
import OperationsView from "./OperationsView";
import PipelineFlowView from "./PipelineFlowView";

type OsModuleId =
  | "intelligence"
  | "pipeline"
  | "operations"
  | "finance"
  | "field"
  | "client"
  | "control";

const NAV_MODULES: Array<{ id: OsModuleId; code: string; label: string; shortLabel: string }> = [
  { id: "intelligence", code: "01", label: "Intelligence", shortLabel: "Intel" },
  { id: "pipeline", code: "02", label: "Pipeline", shortLabel: "Flow" },
  { id: "operations", code: "03", label: "Operations", shortLabel: "Ops" },
  { id: "finance", code: "04", label: "Finance", shortLabel: "Finance" },
  { id: "field", code: "05", label: "Field Bridge", shortLabel: "Field" },
  { id: "client", code: "06", label: "Client Portal", shortLabel: "Client" },
  { id: "control", code: "07", label: "Control", shortLabel: "Control" },
];

const ROLE_LABELS: Record<OsRole, { name: string; title: string }> = {
  admin: { name: "Executive Admin", title: "Full OS Access" },
  project_manager: { name: "Maya Chen", title: "Project Manager" },
  billing_manager: { name: "David Okafor", title: "Controller / Billing" },
  technician: { name: "Jordan Ellis", title: "Field Technician" },
  customer: { name: "Elena Morales", title: "Customer Portal View" },
};

export default function OsShell() {
  const [osWorkspace, setOsWorkspace] = useState<GtsOsWorkspace>(() =>
    createSeedOsWorkspace(),
  );
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>([]);
  const [recordsByOrderId, setRecordsByOrderId] = useState<Record<string, FieldRecord>>({});
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [activeModule, setActiveModule] = useState<OsModuleId>("intelligence");
  const [activeRole, setActiveRole] = useState<OsRole>("admin");
  const [selectedOrderId, setSelectedOrderId] = useState("wo-1048");
  const [removedPhoto, setRemovedPhoto] = useState<{ item: EvidenceItem; index: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveLabel, setSaveLabel] = useState("Saved in IndexedDB (gts-os-v1)");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(true);
  const [ready, setReady] = useState(false);

  const hydrateAll = useCallback(async () => {
    const [fieldSnap, osRes] = await Promise.all([
      loadOrInitializeWorkspace(),
      loadOsWorkspace(),
    ]);
    const recMap: Record<string, FieldRecord> = {};
    for (const r of fieldSnap.records) {
      recMap[r.workOrderId] = r;
    }
    const nextPreviews: Record<string, string> = {};
    for (const r of fieldSnap.records) {
      for (const item of r.evidence) {
        if (item.blobId) {
          const blob = fieldSnap.blobs.get(item.blobId);
          if (blob) {
            nextPreviews[item.id] = URL.createObjectURL(blob);
          }
        } else if (item.previewUrl) {
          nextPreviews[item.id] = item.previewUrl;
        }
      }
    }
    setWorkOrders(fieldSnap.workOrders);
    setRecordsByOrderId(recMap);
    setPreviews(nextPreviews);
    setOsWorkspace(osRes.workspace);
    if (!osRes.persistence.ok) {
      setSaveLabel(osRes.persistence.message);
    }
    setReady(true);
  }, []);

  useEffect(() => {
    void hydrateAll();
    const unsubOs = subscribeOsSync(() => void hydrateAll());
    let fieldChannel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        fieldChannel = new BroadcastChannel(WORKSPACE_BROADCAST_CHANNEL);
        fieldChannel.onmessage = () => void hydrateAll();
      } catch {
        // Ignore restricted origins
      }
    }
    return () => {
      unsubOs();
      fieldChannel?.close();
    };
  }, [hydrateAll]);

  useEffect(() => {
    const syncNet = () => setOnline(navigator.onLine);
    syncNet();
    window.addEventListener("online", syncNet);
    window.addEventListener("offline", syncNet);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    return () => {
      window.removeEventListener("online", syncNet);
      window.removeEventListener("offline", syncNet);
    };
  }, []);

  const persistOs = useCallback(async (next: GtsOsWorkspace, label = "Saved to IndexedDB (gts-os-v1)") => {
    setOsWorkspace(next);
    const res = await saveOsWorkspace(next);
    setSaveLabel(res.ok ? label : res.message);
  }, []);

  const persistField = useCallback(
    async (
      order: WorkOrder,
      record: FieldRecord,
      addedBlobs: Array<{ id: string; blob: Blob }> = [],
      removedBlobIds: string[] = [],
    ) => {
      setWorkOrders((prev) => prev.map((w) => (w.id === order.id ? order : w)));
      setRecordsByOrderId((prev) => ({ ...prev, [order.id]: record }));
      const res = await persistWorkOrderAndRecord(order, record, addedBlobs, removedBlobIds);
      if (res.ok) {
        broadcastWorkspaceMutation(order.id, record.revision);
      }
      setSaveLabel(res.ok ? "Field + OS state persisted" : res.message);
    },
    [],
  );

  const fieldRecords = useMemo(
    () => Object.values(recordsByOrderId),
    [recordsByOrderId],
  );

  const intelligence = useMemo(
    () => computeIntelligenceSnapshot(osWorkspace, workOrders, fieldRecords),
    [osWorkspace, workOrders, fieldRecords],
  );

  async function handleCreateEstimate(input: {
    customerId: string;
    siteName: string;
    siteLocation: string;
    scope: string;
    priority: WorkOrderPriority;
    sitePlanRequired: boolean;
    cameraQty: number;
    unitCameraPriceUsd: number;
    laborHours: number;
  }) {
    setBusy(true);
    try {
      const actor = ROLE_LABELS[activeRole];
      const { workspace: next } = createEstimate(osWorkspace, {
        customerId: input.customerId,
        siteName: input.siteName,
        siteLocation: input.siteLocation,
        scope: input.scope,
        priority: input.priority,
        sitePlanRequired: input.sitePlanRequired,
        lines: [
          {
            category: "hardware",
            description: "Surveillance Camera Endpoint + Mount",
            quantity: input.cameraQty,
            unitPriceCents: Math.round(input.unitCameraPriceUsd * 100),
            costUnitCents: Math.round(input.unitCameraPriceUsd * 58),
            taxable: true,
            deviceCodePrefix: "CAM",
            deviceCategory: "camera",
            deviceModel: "Axis P3265-LVE",
            zone: "Primary Perimeter",
          },
          {
            category: "hardware",
            description: "GTS Enterprise PoE NVR Head-End",
            quantity: 1,
            unitPriceCents: 185000,
            costUnitCents: 102000,
            taxable: true,
            deviceCodePrefix: "NVR",
            deviceCategory: "nvr",
            deviceModel: "GTS-NVR-16",
            zone: "MDF Closet",
          },
          {
            category: "labor",
            description: "Certified installation & commissioning",
            quantity: input.laborHours,
            unitPriceCents: 14500,
            costUnitCents: 5200,
            taxable: false,
          },
        ],
        actorName: actor.name,
        actorRole: activeRole,
      });
      await persistOs(next, "Estimate saved in IndexedDB");
      setNotice("New customer estimate created and queued for conversion.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConvertEstimate(
    estimateId: string,
    customerApproverName: string,
    assignedLeadId: string,
    scheduledDate: string,
  ) {
    setBusy(true);
    try {
      const actor = ROLE_LABELS[activeRole];
      const result = approveEstimateAndConvertProject(osWorkspace, {
        estimateId,
        customerApproverName,
        assignedLeadId,
        projectManagerName: "Maya Chen",
        scheduledDate,
        actorName: actor.name,
        actorRole: activeRole,
        existingOrderCount: workOrders.length,
      });

      setWorkOrders((prev) => [result.workOrder, ...prev]);
      setRecordsByOrderId((prev) => ({
        ...prev,
        [result.workOrder.id]: result.fieldRecord,
      }));
      setSelectedOrderId(result.workOrder.id);

      await Promise.all([
        persistWorkOrderAndRecord(result.workOrder, result.fieldRecord),
        persistOs(result.workspace, `Converted ${result.project.code} across OS + Field`),
      ]);
      setNotice(
        `Converted ${result.project.code}: created Project, Field Work Order, ${result.fieldRecord.devices.length} devices, and enabled Deposit Milestone.`,
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleReleaseBillingReview(projectId: string) {
    setBusy(true);
    try {
      const proj = osWorkspace.projects.find((p) => p.id === projectId);
      const rec = proj ? recordsByOrderId[proj.workOrderId] ?? null : null;
      const actor = ROLE_LABELS[activeRole];
      const next = releaseBillingReview(osWorkspace, {
        projectId,
        fieldRecord: rec,
        actorName: actor.name,
        actorRole: activeRole,
      });
      await persistOs(next);
    } finally {
      setBusy(false);
    }
  }

  async function handlePrepareMilestoneInvoice(
    projectId: string,
    milestoneId: string,
    includeApprovedCos: boolean,
  ) {
    setBusy(true);
    try {
      const proj = osWorkspace.projects.find((p) => p.id === projectId);
      const rec = proj ? recordsByOrderId[proj.workOrderId] ?? null : null;
      const actor = ROLE_LABELS[activeRole];
      const { workspace: next } = prepareMilestoneInvoice(osWorkspace, {
        projectId,
        milestoneId,
        fieldRecord: rec,
        includeApprovedChangeOrders: includeApprovedCos,
        actorName: actor.name,
        actorRole: activeRole,
      });
      await persistOs(next);
    } finally {
      setBusy(false);
    }
  }

  async function handleRecordPayment(
    invoiceId: string,
    amountCents: number,
    method: PaymentRecord["method"],
    reference: string,
  ) {
    setBusy(true);
    try {
      const actor = ROLE_LABELS[activeRole];
      const { workspace: next } = recordPayment(osWorkspace, {
        invoiceId,
        amountCents,
        method,
        reference,
        actorName: actor.name,
        actorRole: activeRole,
      });
      await persistOs(next);
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleCheck(orderId: string, checkId: string) {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec) return;
    try {
      await persistField(order, toggleChecklistItem(order, rec, checkId));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update checklist.");
    }
  }

  async function handleToggleDevice(orderId: string, deviceId: string, noteOverride?: string) {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec) return;
    try {
      await persistField(order, toggleDeviceVerified(order, rec, deviceId, noteOverride));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update device verification.");
    }
  }

  async function handleUpdateNote(orderId: string, note: string) {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec) return;
    try {
      await persistField(order, updateFieldNote(order, rec, note));
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update field note.");
    }
  }

  async function handleUpdateCaption(orderId: string, photoId: string, caption: string) {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec || !canEditRecord(order, rec)) return;
    const nextRec: FieldRecord = {
      ...rec,
      revision: rec.revision + 1,
      updatedAt: new Date().toISOString(),
      evidence: rec.evidence.map((e) =>
        e.id === photoId ? { ...e, caption: sanitizeCaption(caption) } : e,
      ),
    };
    await persistField(order, nextRec);
  }

  async function handleAddPhotos(
    orderId: string,
    files: File[],
    kind: EvidenceKind,
    deviceId: string | null,
  ) {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec || !canEditRecord(order, rec)) return;

    setBusy(true);
    try {
      const currentTotal = Object.values(recordsByOrderId)
        .flatMap((r) => r.evidence)
        .reduce((s, item) => s + item.sizeBytes, 0);

      let workingRec = rec;
      const addedBlobs: Array<{ id: string; blob: Blob }> = [];
      for (const file of files) {
        const prepared = await validateAndPrepareEvidence(file, {
          workOrderId: order.id,
          kind,
          deviceId,
          existingEvidence: workingRec.evidence,
          workspaceTotalBytes: currentTotal,
        });
        if (!prepared.ok) {
          setNotice(prepared.error);
          return;
        }
        if (prepared.item.blobId) {
          addedBlobs.push({ id: prepared.item.blobId, blob: prepared.blob });
        }
        const previewUrl = URL.createObjectURL(prepared.blob);
        setPreviews((prev) => ({
          ...prev,
          [prepared.item.id]: previewUrl,
        }));
        workingRec = {
          ...workingRec,
          revision: workingRec.revision + 1,
          updatedAt: new Date().toISOString(),
          evidence: [...workingRec.evidence, prepared.item],
        };
      }
      await persistField(order, workingRec, addedBlobs);
    } finally {
      setBusy(false);
    }
  }

  async function handleTransitionField(
    orderId: string,
    targetPhase: RecordPhase,
    note = "",
    targetDeviceIds: string[] = [],
    targetCheckIds: string[] = [],
  ): Promise<boolean> {
    const order = workOrders.find((w) => w.id === orderId);
    const rec = recordsByOrderId[orderId];
    if (!order || !rec) return false;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const roleForField =
        targetPhase === "submitted" ? "technician" : "project_manager";
      const result = transitionFieldRecord(order, rec, {
        targetPhase,
        actorName: ROLE_LABELS[activeRole].name,
        actorRole: roleForField,
        note,
        targetDeviceIds,
        targetCheckIds,
        now,
      });
      await persistField(order, result.record);

      const nextProjects = osWorkspace.projects.map((p) => {
        if (p.workOrderId !== order.id) return p;
        if (targetPhase === "approved") {
          return {
            ...p,
            status: "billing_ready" as const,
            operationalApprovedAt: now,
            operationalApprovedBy: ROLE_LABELS[activeRole].name,
            milestones: p.milestones.map((m) =>
              m.trigger === "operational_approval" && m.status === "pending"
                ? { ...m, status: "ready" as const }
                : m,
            ),
            updatedAt: now,
            version: p.version + 1,
          };
        }
        if (targetPhase === "closed") {
          return {
            ...p,
            status: "closed" as const,
            operationalApprovedAt: p.operationalApprovedAt ?? now,
            updatedAt: now,
            version: p.version + 1,
          };
        }
        if (targetPhase === "submitted") {
          return { ...p, status: "awaiting_ops_approval" as const, updatedAt: now };
        }
        return { ...p, status: "in_field" as const, updatedAt: now };
      });

      await persistOs(
        {
          ...osWorkspace,
          updatedAt: now,
          projects: nextProjects,
          auditEvents: [
            {
              id: `aud-field-${Date.now()}`,
              timestamp: now,
              actorName: ROLE_LABELS[activeRole].name,
              actorRole: activeRole,
              domain: "field",
              action: `field_${targetPhase}`,
              entityType: "work_order",
              entityId: order.id,
              summary: `Field ${order.code}: transitioned to "${result.record.phase}"`,
            },
            ...osWorkspace.auditEvents,
          ],
        },
        targetPhase === "approved"
          ? `${order.code} operationally approved — ready for Billing Review in Finance`
          : `Saved ${order.code} (${result.record.phase})`,
      );
      setNotice(
        targetPhase === "approved"
          ? `${order.code} operationally approved. Open 04 Finance to release Billing Review & invoice.`
          : `${order.code} transitioned to ${result.record.phase}.`,
      );
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Workflow transition blocked.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="os-app-shell">
      <aside className="os-rail" aria-label="GTS OS Modules">
        <div className="os-rail-brand">
          <img
            src="/brand/gts-field-wordmark.png"
            alt="GTS OS"
            className="os-brand-logo"
          />
          <span className="os-tag-chip">OS FOUNDATION</span>
        </div>

        <nav className="os-rail-nav" aria-label="Operating System Modules">
          {NAV_MODULES.map((mod) => (
            <button
              key={mod.id}
              type="button"
              className={`os-nav-btn${activeModule === mod.id ? " is-active" : ""}`}
              onClick={() => setActiveModule(mod.id)}
            >
              <span>{mod.code}</span>
              <strong>{mod.label}</strong>
              {mod.id === "finance" &&
                (intelligence.revenueAwaitingInvoicing.amountCents ?? 0) > 0 && (
                  <em>!</em>
                )}
            </button>
          ))}
        </nav>

        <div className="os-role-box">
          <span>ACTIVE SANDBOX ROLE</span>
          <select
            aria-label="Simulated OS role"
            value={activeRole}
            onChange={(e) => setActiveRole(e.target.value as OsRole)}
          >
            <option value="admin">Executive Admin</option>
            <option value="project_manager">Project Manager (Maya Chen)</option>
            <option value="billing_manager">Controller / Billing (David Okafor)</option>
            <option value="technician">Field Technician (Jordan Ellis)</option>
            <option value="customer">Customer Portal (Elena Morales)</option>
          </select>
          <small>{ROLE_LABELS[activeRole].title}</small>
        </div>

        <div className="os-rail-foot">
          <span className="os-lime">LOCAL SANDBOX · SYNTHETIC</span>
          <p>
            No live payroll, bank feeds, or production Supabase database is mutated.
          </p>
          <div className="os-rail-links">
            <Link href="/" prefetch={false}>
              Standalone GTS Field ↗
            </Link>
            <Link href="/demo/walkthrough" prefetch={false}>
              Walkthrough ↗
            </Link>
          </div>
        </div>
      </aside>

      <div className="os-main">
        <header className="os-topbar">
          <div className="os-crumb">
            <strong>GTS OS</strong>
            <span>/</span>
            <b>{NAV_MODULES.find((m) => m.id === activeModule)?.label.toUpperCase()}</b>
          </div>

          <div className="os-topbar-status">
            <span className="os-status-pill">
              <i className={online ? "is-online" : "is-offline"} />
              {online ? "SANDBOX · ONLINE" : "SANDBOX · OFFLINE READY"}
            </span>
            <span className="os-save-copy">{ready ? saveLabel : "Loading IndexedDB..."}</span>
            <div className="os-mobile-role">
              <select
                aria-label="Active OS role"
                value={activeRole}
                onChange={(e) => setActiveRole(e.target.value as OsRole)}
              >
                <option value="admin">Admin</option>
                <option value="project_manager">PM</option>
                <option value="billing_manager">Billing</option>
                <option value="technician">Tech</option>
                <option value="customer">Client</option>
              </select>
            </div>
          </div>
        </header>

        <main className="os-content">
          {notice && <div className="os-toast" role="status">{notice}</div>}

          {activeModule === "intelligence" && (
            <IntelligenceView
              intelligence={intelligence}
              onJumpToModule={(mod) => setActiveModule(mod)}
            />
          )}

          {activeModule === "pipeline" && (
            <PipelineFlowView
              workspace={osWorkspace}
              recordsByOrderId={recordsByOrderId}
              activeRole={activeRole}
              busy={busy}
              onCreateEstimate={handleCreateEstimate}
              onConvertEstimate={handleConvertEstimate}
              onOpenProjectInField={(woId) => {
                setSelectedOrderId(woId);
                setActiveModule("field");
              }}
              onJumpToModule={(mod) => setActiveModule(mod)}
            />
          )}

          {activeModule === "operations" && (
            <OperationsView
              workspace={osWorkspace}
              activeRole={activeRole}
              busy={busy}
              onClockIn={async (employeeId, projectId, note) => {
                const { workspace: next } = clockInEmployee(osWorkspace, {
                  employeeId,
                  projectId,
                  note,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Clock-in saved offline/locally");
              }}
              onToggleBreak={async (entryId) => {
                const next = toggleBreakTimeEntry(osWorkspace, {
                  entryId,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next);
              }}
              onClockOut={async (entryId, dur) => {
                const next = clockOutTimeEntry(osWorkspace, {
                  entryId,
                  overrideDurationMinutes: dur,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Timesheet submitted for PM review");
              }}
              onReviewTimeEntry={async (entryId, decision, note) => {
                const next = reviewTimeEntry(osWorkspace, {
                  entryId,
                  decision,
                  supervisorNote: note,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next);
              }}
              onDecideLeave={async (leaveId, decision) => {
                const next = decideLeaveRequest(osWorkspace, {
                  leaveId,
                  decision,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next);
              }}
            />
          )}

          {activeModule === "finance" && (
            <FinanceView
              workspace={osWorkspace}
              recordsByOrderId={recordsByOrderId}
              activeRole={activeRole}
              busy={busy}
              onReleaseBillingReview={handleReleaseBillingReview}
              onPrepareMilestoneInvoice={handlePrepareMilestoneInvoice}
              onRecordPayment={handleRecordPayment}
              onCreateChangeOrder={async (input) => {
                const actor = ROLE_LABELS[activeRole];
                const { workspace: next } = createAndApproveChangeOrder(osWorkspace, {
                  projectId: input.projectId,
                  title: input.title,
                  reason: input.reason,
                  amountCents: Math.round(input.amountUsd * 100),
                  costCents: Math.round(input.costUsd * 100),
                  approveImmediately: input.approveImmediately,
                  actorName: actor.name,
                  actorRole: activeRole,
                });
                await persistOs(next);
              }}
            />
          )}

          {activeModule === "field" && (
            <FieldBridgeView
              workOrders={workOrders}
              recordsByOrderId={recordsByOrderId}
              selectedOrderId={selectedOrderId}
              previews={previews}
              activeRole={activeRole}
              busy={busy}
              notice={notice}
              removedPhoto={removedPhoto}
              onSelectOrder={setSelectedOrderId}
              onToggleCheck={handleToggleCheck}
              onToggleDevice={handleToggleDevice}
              onUpdateNote={handleUpdateNote}
              onAddPhotos={handleAddPhotos}
              onUpdatePhotoCaption={handleUpdateCaption}
              onRemovePhoto={async (id, photoId) => {
                const order = workOrders.find((w) => w.id === id);
                const rec = recordsByOrderId[id];
                if (!order || !rec || !canEditRecord(order, rec)) return;
                const idx = rec.evidence.findIndex((e) => e.id === photoId);
                if (idx >= 0) {
                  setRemovedPhoto({ item: rec.evidence[idx], index: idx });
                }
                const nextRec: FieldRecord = {
                  ...rec,
                  revision: rec.revision + 1,
                  updatedAt: new Date().toISOString(),
                  evidence: rec.evidence.filter((e) => e.id !== photoId),
                };
                await persistField(order, nextRec);
              }}
              onUndoRemovePhoto={async (id) => {
                const order = workOrders.find((w) => w.id === id);
                const rec = recordsByOrderId[id];
                if (!order || !rec || !removedPhoto) return;
                const nextRec: FieldRecord = {
                  ...rec,
                  revision: rec.revision + 1,
                  updatedAt: new Date().toISOString(),
                  evidence: restoreEvidenceAt(rec.evidence, removedPhoto.item, removedPhoto.index),
                };
                setRemovedPhoto(null);
                await persistField(order, nextRec);
              }}
              onSubmitForReview={async (id) => {
                await handleTransitionField(id, "submitted");
              }}
              onApprove={async (id) => {
                await handleTransitionField(id, "approved");
              }}
              onRequestCorrection={(id, note, devIds, checkIds) =>
                handleTransitionField(id, "changes-requested", note, devIds, checkIds)
              }
              onGenerateCloseout={async (id) => {
                await handleTransitionField(id, "closed");
              }}
            />
          )}

          {activeModule === "client" && (
            <ClientPortalViewPanel
              workspace={osWorkspace}
              workOrders={workOrders}
              records={fieldRecords}
              busy={busy}
              onCreateServiceRequest={async (input) => {
                const sr: ServiceRequestRecord = {
                  id: `sr-${Date.now()}`,
                  customerId: input.customerId,
                  projectId: input.projectId,
                  subject: input.subject.trim(),
                  severity: input.severity,
                  description: input.description.trim(),
                  status: "open",
                  createdAt: new Date().toISOString(),
                };
                await persistOs({
                  ...osWorkspace,
                  updatedAt: sr.createdAt,
                  serviceRequests: [sr, ...osWorkspace.serviceRequests],
                });
              }}
            />
          )}

          {activeModule === "control" && (
            <ControlMigrationView
              workspace={osWorkspace}
              activeRole={activeRole}
              busy={busy}
              onUpdateSettings={async (patch) => {
                await persistOs({
                  ...osWorkspace,
                  updatedAt: new Date().toISOString(),
                  settings: {
                    ...osWorkspace.settings,
                    ...patch,
                    formalGlProductionEnabled: false,
                    livePayrollDisbursementEnabled: false,
                  },
                });
              }}
              onCommitMigration={async (preview) => {
                const { workspace: next } = commitMigrationBatch(
                  osWorkspace,
                  preview,
                  ROLE_LABELS[activeRole].name,
                  activeRole,
                );
                await persistOs(next, `Imported batch from ${preview.sourceSystem}`);
              }}
              onRollbackMigration={async (batchId) => {
                const next = rollbackMigrationBatch(
                  osWorkspace,
                  batchId,
                  ROLE_LABELS[activeRole].name,
                  activeRole,
                );
                await persistOs(next, "Rolled back migration batch");
              }}
              onRestoreBackup={async (restored) => {
                await persistOs(restored, "Restored verified backup bundle");
              }}
              onResetSandbox={async () => {
                const res = await resetOsWorkspace();
                setOsWorkspace(res.workspace);
                setSaveLabel("Sandbox reset to clean baseline");
              }}
            />
          )}
        </main>
      </div>

      <nav className="os-mobile-dock" aria-label="Mobile OS navigation">
        {NAV_MODULES.map((mod) => (
          <button
            key={mod.id}
            type="button"
            className={activeModule === mod.id ? "is-active" : ""}
            onClick={() => setActiveModule(mod.id)}
          >
            <span>{mod.code}</span>
            <small>{mod.shortLabel}</small>
          </button>
        ))}
      </nav>
    </div>
  );
}
