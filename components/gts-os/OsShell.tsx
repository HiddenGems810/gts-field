"use client";

import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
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
  approveChangeOrder,
  approveEstimateAndConvertProject,
  createAndApproveChangeOrder,
  createCustomer,
  createEstimate,
  declineEstimate,
  mintWarrantiesForClosedOrder,
  prepareMilestoneInvoice,
  recordAndApproveExpense,
  recordPayment,
  rejectChangeOrder,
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
} from "@/lib/os/migration-adapters";
import {
  clockInEmployee,
  clockOutTimeEntry,
  createShiftAssignment,
  decideLeaveRequest,
  handleEmployeeCalloutAndReassign,
  reviewTimeEntry,
  toggleBreakTimeEntry,
  updateServiceRequestStatus,
} from "@/lib/os/operations-engine";
import { createSeedOsWorkspace } from "@/lib/os/seed-os";
import type {
  GtsOsWorkspace,
  OsRole,
  ServiceRequestRecord,
} from "@/lib/os/types";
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

const ALLOWED_MODULES_FOR_ROLE: Record<OsRole, readonly OsModuleId[]> = {
  admin: ["intelligence", "pipeline", "operations", "finance", "field", "client", "control"],
  project_manager: ["intelligence", "pipeline", "operations", "field", "control"],
  billing_manager: ["intelligence", "pipeline", "finance", "client", "control"],
  technician: ["operations", "field"],
  customer: ["client"],
};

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
  const [saveLabel, setSaveLabel] = useState("Changes saved on device");
  const [notice, setNotice] = useState("");
  const [online, setOnline] = useState(true);
  const [ready, setReady] = useState(false);
  const [knowHowOpen, setKnowHowOpen] = useState(false);

  const visibleModules = useMemo(
    () => NAV_MODULES.filter((m) => ALLOWED_MODULES_FOR_ROLE[activeRole].includes(m.id)),
    [activeRole],
  );

  function switchRole(nextRole: OsRole) {
    setActiveRole(nextRole);
    const allowed = ALLOWED_MODULES_FOR_ROLE[nextRole];
    if (!allowed.includes(activeModule)) {
      setActiveModule(allowed[0]);
    }
    setNotice("");
  }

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
    let active = true;
    queueMicrotask(() => {
      if (active) void hydrateAll();
    });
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
      active = false;
      unsubOs();
      fieldChannel?.close();
    };
  }, [hydrateAll]);

  useEffect(() => {
    const requestedMod = new URLSearchParams(window.location.search).get("module");
    const syncNet = () => setOnline(navigator.onLine);
    queueMicrotask(() => {
      if (
        requestedMod &&
        NAV_MODULES.some((m) => m.id === requestedMod) &&
        ALLOWED_MODULES_FOR_ROLE[activeRole].includes(requestedMod as OsModuleId)
      ) {
        setActiveModule(requestedMod as OsModuleId);
      }
      syncNet();
    });
    window.addEventListener("online", syncNet);
    window.addEventListener("offline", syncNet);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    return () => {
      window.removeEventListener("online", syncNet);
      window.removeEventListener("offline", syncNet);
    };
  }, [activeRole]);

  const persistOs = useCallback(
    async (
      next: GtsOsWorkspace,
      label = "Saved to IndexedDB (gts-os-v1)",
      expectedUpdatedAt?: string,
    ) => {
      const res = await saveOsWorkspace(next, expectedUpdatedAt);
      if (!res.ok && res.reason === "conflict") {
        setSaveLabel(res.message);
        await hydrateAll();
        return;
      }
      setOsWorkspace(next);
      setSaveLabel(res.ok ? label : res.message);
    },
    [hydrateAll],
  );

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
    entryMode: "pdf_upload" | "manual";
    serviceCategory: string;
    contractSubtotalUsd: number;
    proposalFileName?: string;
    cameraQty?: number;
    unitCameraPriceUsd?: number;
    laborHours?: number;
  }) {
    setBusy(true);
    try {
      const actor = ROLE_LABELS[activeRole];
      const isSurveillanceManual =
        input.serviceCategory === "video_surveillance" &&
        input.entryMode === "manual" &&
        (input.cameraQty ?? 0) > 0;

      const lines = isSurveillanceManual
        ? [
            {
              category: "hardware" as const,
              description: "Surveillance Camera Endpoint + Mount",
              quantity: input.cameraQty ?? 1,
              unitPriceCents: Math.round((input.unitCameraPriceUsd ?? 0) * 100),
              costUnitCents: Math.round((input.unitCameraPriceUsd ?? 0) * 58),
              taxable: true,
              deviceCodePrefix: "CAM",
              deviceCategory: "camera" as const,
              deviceModel: "Axis P3265-LVE",
              zone: "Primary Perimeter",
            },
            {
              category: "labor" as const,
              description: "Certified installation & commissioning",
              quantity: input.laborHours ?? 8,
              unitPriceCents: 14500,
              costUnitCents: 5200,
              taxable: false,
            },
          ]
        : [
            {
              category: "service" as const,
              description: input.proposalFileName
                ? `Reviewed Proposal (${input.proposalFileName})`
                : `${input.serviceCategory.replaceAll("_", " ")} — ${input.siteName}`,
              quantity: 1,
              unitPriceCents: Math.round(Math.max(1, input.contractSubtotalUsd) * 100),
              costUnitCents: 0,
              taxable: false,
            },
          ];

      const { workspace: next } = createEstimate(osWorkspace, {
        customerId: input.customerId,
        siteName: input.siteName,
        siteLocation: input.siteLocation,
        scope: input.scope,
        priority: input.priority,
        sitePlanRequired: input.sitePlanRequired,
        lines,
        actorName: actor.name,
        actorRole: activeRole,
      });
      await persistOs(next, "Proposal saved in IndexedDB", osWorkspace.updatedAt);
      setNotice("New customer proposal registered and ready for acceptance.");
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
        persistOs(result.workspace, `Converted ${result.project.code} across OS + Field`, osWorkspace.updatedAt),
      ]);
      setNotice(
        `Converted ${result.project.code}: created Project, Field Work Order, ${result.fieldRecord.devices.length} devices, and Deposit Milestone.`,
      );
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

      let nextOs: GtsOsWorkspace = {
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
      };

      if (targetPhase === "closed") {
        nextOs = mintWarrantiesForClosedOrder(nextOs, order, result.record, now);
      }

      await persistOs(
        nextOs,
        targetPhase === "approved"
          ? `${order.code} operationally approved — ready for Billing Review`
          : `Saved ${order.code} (${result.record.phase})`,
        osWorkspace.updatedAt,
      );
      setNotice(
        targetPhase === "approved"
          ? `${order.code} operationally approved. Open 04 Finance to release Billing Review & invoice.`
          : targetPhase === "closed"
            ? `${order.code} sealed and device hardware warranties registered to Customer Portal.`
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
          <span className="os-tag-chip">GTS OS 1.0</span>
        </div>

        <nav className="os-rail-nav" aria-label="Operating System Modules">
          {visibleModules.map((mod) => (
            <button
              key={mod.id}
              type="button"
              className={`os-nav-btn${activeModule === mod.id ? " is-active" : ""}`}
              onClick={() => {
                setNotice("");
                setActiveModule(mod.id);
              }}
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
          <span>ACTIVE ROLE</span>
          <select
            aria-label="Preview role view"
            value={activeRole}
            onChange={(e) => switchRole(e.target.value as OsRole)}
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
          <span className="os-lime">LOCAL EVALUATION MODE</span>
          <p>
            Workforce and billing records save locally on this device; live banking stays off.
          </p>
          {activeRole !== "customer" && (
            <div className="os-rail-links">
              <Link href="/demo/walkthrough" prefetch={false}>
                Operations Walkthrough <ArrowIcon />
              </Link>
              <Link href="/" prefetch={false}>
                GTS Field Console <ArrowIcon />
              </Link>
              <Link href="/login" prefetch={false}>
                Team Sign-In <ArrowIcon />
              </Link>
            </div>
          )}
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
            <ThemeToggle />
            <button
              type="button"
              className="os-ghost-btn os-knowhow-trigger"
              onClick={() => setKnowHowOpen(true)}
            >
              Operations Guide
            </button>
            <span className="os-status-pill">
              <i className={online ? "is-online" : "is-offline"} />
              {online ? "LOCAL MODE · ONLINE" : "LOCAL MODE · OFFLINE"}
            </span>
            <span className="os-save-copy">{ready ? saveLabel : "Loading workspace…"}</span>
            <div className="os-mobile-role">
              <select
                aria-label="Active OS role"
                value={activeRole}
                onChange={(e) => switchRole(e.target.value as OsRole)}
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
              onJumpToModule={(mod) => {
                if (ALLOWED_MODULES_FOR_ROLE[activeRole].includes(mod)) {
                  setActiveModule(mod);
                }
              }}
            />
          )}

          {activeModule === "pipeline" && (
            <PipelineFlowView
              workspace={osWorkspace}
              recordsByOrderId={recordsByOrderId}
              activeRole={activeRole}
              busy={busy}
              onCreateCustomer={async (input) => {
                const { workspace: next, customer } = createCustomer(osWorkspace, {
                  ...input,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, `Created customer ${customer.name}`, osWorkspace.updatedAt);
                return customer;
              }}
              onCreateEstimate={handleCreateEstimate}
              onDeclineEstimate={async (estimateId) => {
                const next = declineEstimate(osWorkspace, {
                  estimateId,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Estimate declined", osWorkspace.updatedAt);
              }}
              onConvertEstimate={handleConvertEstimate}
              onOpenProjectInField={(woId) => {
                setSelectedOrderId(woId);
                if (ALLOWED_MODULES_FOR_ROLE[activeRole].includes("field")) {
                  setActiveModule("field");
                }
              }}
              onJumpToModule={(mod) => {
                if (ALLOWED_MODULES_FOR_ROLE[activeRole].includes(mod)) {
                  setActiveModule(mod);
                }
              }}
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
                await persistOs(next, "Clock-in saved locally", osWorkspace.updatedAt);
              }}
              onToggleBreak={async (entryId) => {
                const next = toggleBreakTimeEntry(osWorkspace, {
                  entryId,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, undefined, osWorkspace.updatedAt);
              }}
              onClockOut={async (entryId, dur) => {
                const next = clockOutTimeEntry(osWorkspace, {
                  entryId,
                  overrideDurationMinutes: dur,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Timesheet submitted for PM review", osWorkspace.updatedAt);
              }}
              onReviewTimeEntry={async (entryId, decision, note) => {
                const next = reviewTimeEntry(osWorkspace, {
                  entryId,
                  decision,
                  supervisorNote: note,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, undefined, osWorkspace.updatedAt);
              }}
              onScheduleShift={async (input) => {
                const { workspace: next } = createShiftAssignment(osWorkspace, {
                  ...input,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Shift scheduled", osWorkspace.updatedAt);
              }}
              onCalloutReassign={async (input) => {
                const res = handleEmployeeCalloutAndReassign(osWorkspace, {
                  ...input,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                const affectedOrder = workOrders.find(
                  (w) => w.code.toUpperCase() === res.coverShift.workOrderCode.toUpperCase(),
                );
                const affectedRec = affectedOrder ? recordsByOrderId[affectedOrder.id] : undefined;
                if (affectedOrder && affectedRec) {
                  await persistField(
                    { ...affectedOrder, assignedTech: res.replacementName },
                    affectedRec,
                  );
                }
                await persistOs(
                  res.workspace,
                  `Reassigned shift to ${res.replacementName}`,
                  osWorkspace.updatedAt,
                );
              }}
              onDecideLeave={async (leaveId, decision) => {
                const next = decideLeaveRequest(osWorkspace, {
                  leaveId,
                  decision,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, undefined, osWorkspace.updatedAt);
              }}
              onUpdateServiceRequest={async (requestId, status) => {
                const next = updateServiceRequestStatus(osWorkspace, {
                  requestId,
                  status,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, `Service request ${status}`, osWorkspace.updatedAt);
              }}
            />
          )}

          {activeModule === "finance" && (
            <FinanceView
              workspace={osWorkspace}
              recordsByOrderId={recordsByOrderId}
              activeRole={activeRole}
              busy={busy}
              onReleaseBillingReview={async (projectId) => {
                setBusy(true);
                try {
                  const proj = osWorkspace.projects.find((p) => p.id === projectId);
                  const rec = proj ? recordsByOrderId[proj.workOrderId] ?? null : null;
                  const next = releaseBillingReview(osWorkspace, {
                    projectId,
                    fieldRecord: rec,
                    actorName: ROLE_LABELS[activeRole].name,
                    actorRole: activeRole,
                  });
                  await persistOs(next, "Billing review released", osWorkspace.updatedAt);
                } finally {
                  setBusy(false);
                }
              }}
              onPrepareMilestoneInvoice={async (projectId, milestoneId, includeApprovedCos) => {
                setBusy(true);
                try {
                  const proj = osWorkspace.projects.find((p) => p.id === projectId);
                  const rec = proj ? recordsByOrderId[proj.workOrderId] ?? null : null;
                  const { workspace: next } = prepareMilestoneInvoice(osWorkspace, {
                    projectId,
                    milestoneId,
                    fieldRecord: rec,
                    includeApprovedChangeOrders: includeApprovedCos,
                    actorName: ROLE_LABELS[activeRole].name,
                    actorRole: activeRole,
                  });
                  await persistOs(next, "Milestone invoice prepared & issued", osWorkspace.updatedAt);
                } finally {
                  setBusy(false);
                }
              }}
              onRecordPayment={async (invoiceId, amountCents, method, reference) => {
                setBusy(true);
                try {
                  const { workspace: next } = recordPayment(osWorkspace, {
                    invoiceId,
                    amountCents,
                    method,
                    reference,
                    actorName: ROLE_LABELS[activeRole].name,
                    actorRole: activeRole,
                  });
                  await persistOs(next, "Payment reconciled", osWorkspace.updatedAt);
                } finally {
                  setBusy(false);
                }
              }}
              onCreateChangeOrder={async (input) => {
                const { workspace: next } = createAndApproveChangeOrder(osWorkspace, {
                  projectId: input.projectId,
                  title: input.title,
                  reason: input.reason,
                  amountCents: Math.round(input.amountUsd * 100),
                  costCents: Math.round(input.costUsd * 100),
                  approveImmediately: input.approveImmediately,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, undefined, osWorkspace.updatedAt);
              }}
              onDecideChangeOrder={async (changeOrderId, decision) => {
                const actor = ROLE_LABELS[activeRole];
                const next =
                  decision === "approve"
                    ? approveChangeOrder(osWorkspace, {
                        changeOrderId,
                        actorName: actor.name,
                        actorRole: activeRole,
                      })
                    : rejectChangeOrder(osWorkspace, {
                        changeOrderId,
                        actorName: actor.name,
                        actorRole: activeRole,
                      });
                await persistOs(next, `Change order ${decision}d`, osWorkspace.updatedAt);
              }}
              onRecordExpense={async (input) => {
                const { workspace: next } = recordAndApproveExpense(osWorkspace, {
                  projectId: input.projectId,
                  vendor: input.vendor,
                  category: input.category,
                  description: input.description,
                  amountCents: Math.round(input.amountUsd * 100),
                  receiptRef: input.receiptRef,
                  actorName: ROLE_LABELS[activeRole].name,
                  actorRole: activeRole,
                });
                await persistOs(next, "Project expense logged", osWorkspace.updatedAt);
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
                await persistOs(
                  {
                    ...osWorkspace,
                    updatedAt: sr.createdAt,
                    serviceRequests: [sr, ...osWorkspace.serviceRequests],
                  },
                  "Service request logged",
                  osWorkspace.updatedAt,
                );
              }}
              onDecideChangeOrder={async (changeOrderId, decision) => {
                const next =
                  decision === "approve"
                    ? approveChangeOrder(osWorkspace, {
                        changeOrderId,
                        actorName: ROLE_LABELS[activeRole].name,
                        actorRole: activeRole,
                      })
                    : rejectChangeOrder(osWorkspace, {
                        changeOrderId,
                        actorName: ROLE_LABELS[activeRole].name,
                        actorRole: activeRole,
                      });
                await persistOs(next, `Customer ${decision}d change order`, osWorkspace.updatedAt);
              }}
            />
          )}

          {activeModule === "control" && (
            <ControlMigrationView
              workspace={osWorkspace}
              activeRole={activeRole}
              busy={busy}
              onUpdateSettings={async (patch) => {
                await persistOs(
                  {
                    ...osWorkspace,
                    updatedAt: new Date().toISOString(),
                    settings: {
                      ...osWorkspace.settings,
                      ...patch,
                      formalGlProductionEnabled: false,
                      livePayrollDisbursementEnabled: false,
                    },
                  },
                  "Settings updated",
                  osWorkspace.updatedAt,
                );
              }}
              onCommitMigration={async (preview) => {
                const { workspace: next } = commitMigrationBatch(
                  osWorkspace,
                  preview,
                  ROLE_LABELS[activeRole].name,
                  activeRole,
                );
                await persistOs(next, `Imported batch from ${preview.sourceSystem}`, osWorkspace.updatedAt);
              }}
              onRollbackMigration={async (batchId) => {
                const next = rollbackMigrationBatch(
                  osWorkspace,
                  batchId,
                  ROLE_LABELS[activeRole].name,
                  activeRole,
                );
                await persistOs(next, "Rolled back migration batch", osWorkspace.updatedAt);
              }}
              onRestoreBackup={async (restored) => {
                await persistOs(restored, "Restored verified backup bundle", osWorkspace.updatedAt);
              }}
              onResetSandbox={async () => {
                const res = await resetOsWorkspace();
                setOsWorkspace(res.workspace);
                setSaveLabel("Sample dataset restored");
              }}
            />
          )}
        </main>
      </div>

      <nav className="os-mobile-dock" aria-label="Mobile OS navigation">
        {visibleModules.map((mod) => (
          <button
            key={mod.id}
            type="button"
            className={activeModule === mod.id ? "is-active" : ""}
            onClick={() => {
              setNotice("");
              setActiveModule(mod.id);
            }}
          >
            <span>{mod.code}</span>
            <small>{mod.shortLabel}</small>
          </button>
        ))}
      </nav>

      {knowHowOpen && (
        <div
          className="os-invoice-modal os-no-print"
          role="dialog"
          aria-modal="true"
          aria-label="GTS OS Operations Guide"
        >
          <div className="os-knowhow-card">
            <header className="os-panel-head">
              <div>
                <span>OPERATIONS GUIDE</span>
                <h3>How GTS OS &amp; Field Run End-to-End</h3>
              </div>
              <div className="os-btn-group">
                <Link
                  href="/demo/walkthrough"
                  className="os-primary-btn os-link-btn"
                  prefetch={false}
                >
                  Open 10-Step Walkthrough <ArrowIcon />
                </Link>
                <button
                  type="button"
                  className="os-ghost-btn"
                  onClick={() => setKnowHowOpen(false)}
                >
                  Close
                </button>
              </div>
            </header>

            <p className="os-muted" style={{ marginBottom: 14 }}>
              Role permissions stay separated across Field Execution, Workforce Operations,
              Financial Billing, and Client Portal access.
            </p>

            <div className="os-knowhow-grid">
              <div className="os-entity-card">
                <span className="os-code">01 · QUOTE → PROJECT → SHIFT</span>
                <h4>Customer Quote &amp; Project Handoff</h4>
                <p className="os-muted">
                  Build itemized quotes with tax rules and milestone splits. Approval generates
                  the Project, Field Work Order, device schedule, and technician shift.
                </p>
                {ALLOWED_MODULES_FOR_ROLE[activeRole].includes("pipeline") && (
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => {
                      setActiveModule("pipeline");
                      setKnowHowOpen(false);
                    }}
                  >
                    Open 02 Pipeline →
                  </button>
                )}
              </div>

              <div className="os-entity-card">
                <span className="os-code">02 · CREW, CALL-OUTS &amp; CLOCK</span>
                <h4>Connecteam Workforce Replacement</h4>
                <p className="os-muted">
                  Double-booking shifts are blocked. Same-day call-outs reassign cover techs and sync
                  the active Field Work Order lead immediately. Wages stay hidden from tech roles.
                </p>
                {ALLOWED_MODULES_FOR_ROLE[activeRole].includes("operations") && (
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => {
                      setActiveModule("operations");
                      setKnowHowOpen(false);
                    }}
                  >
                    Open 03 Operations →
                  </button>
                )}
              </div>

              <div className="os-entity-card">
                <span className="os-code">03 · OFFLINE COMMISSIONING &amp; QC</span>
                <h4>Field Record → PM Correction Loop</h4>
                <p className="os-muted">
                  Technicians log serial numbers, checklists, and site photos offline on device.
                  Technicians cannot approve their own work; PMs issue corrections or sign off.
                </p>
                {ALLOWED_MODULES_FOR_ROLE[activeRole].includes("field") && (
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => {
                      setActiveModule("field");
                      setKnowHowOpen(false);
                    }}
                  >
                    Open 05 Field Bridge →
                  </button>
                )}
              </div>

              <div className="os-entity-card">
                <span className="os-code">04 · BILLING GATE, PDF &amp; PORTAL</span>
                <h4>Separated Invoicing &amp; Warranties</h4>
                <p className="os-muted">
                  PM sign-off marks milestones ready to bill; Billing Controller reviews job costs and
                  issues tax invoices. Closeout seals completion records and 12-month warranties.
                </p>
                {ALLOWED_MODULES_FOR_ROLE[activeRole].includes("finance") ? (
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => {
                      setActiveModule("finance");
                      setKnowHowOpen(false);
                    }}
                  >
                    Open 04 Finance →
                  </button>
                ) : (
                  <button
                    type="button"
                    className="os-ghost-btn"
                    onClick={() => {
                      setActiveModule("client");
                      setKnowHowOpen(false);
                    }}
                  >
                    Open 06 Client Portal →
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
