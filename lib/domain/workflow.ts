import { buildCloseoutPackage } from "../closeout/builder.ts";
import { CHECKLIST } from "./checklist.ts";
import {
  SCHEMA_VERSION,
  type DerivedWorkOrderStatus,
  type DeviceVerification,
  type EvidenceItem,
  type FieldRecord,
  type RecordPhase,
  type ReviewDecision,
  type RoleMode,
  type SitePlanRevision,
  type WorkOrder,
  type WorkOrderFilter,
} from "./types.ts";

export class WorkflowTransitionError extends Error {
  readonly code:
    | "INVALID_TRANSITION"
    | "UNAUTHORIZED_ROLE"
    | "LOCKED_RECORD"
    | "CANCELLED_WORK_ORDER"
    | "VALIDATION_FAILED"
    | "MISSING_CORRECTION_NOTE"
    | "DUPLICATE_SUBMISSION";

  constructor(
    code: WorkflowTransitionError["code"],
    message: string,
  ) {
    super(message);
    this.name = "WorkflowTransitionError";
    this.code = code;
  }
}

const LEGAL_TRANSITIONS: Record<RecordPhase, readonly RecordPhase[]> = {
  work: ["submitted"],
  submitted: ["changes-requested", "approved"],
  "changes-requested": ["submitted"],
  approved: ["closed"],
  closed: [],
};

export function isLegalTransition(from: RecordPhase, to: RecordPhase): boolean {
  return LEGAL_TRANSITIONS[from].includes(to);
}

export function canEditRecord(workOrder: WorkOrder, record: FieldRecord): boolean {
  if (workOrder.operationalStatus === "cancelled") return false;
  return record.phase === "work" || record.phase === "changes-requested";
}

export function isRecordLocked(record: FieldRecord): boolean {
  return record.phase === "submitted" || record.phase === "approved" || record.phase === "closed";
}

export function getApprovedSitePlan(workOrder: WorkOrder): SitePlanRevision | null {
  return workOrder.sitePlans.find((plan) => plan.status === "approved") ?? null;
}

export type ValidationReport = {
  ready: boolean;
  missingCheckIds: string[];
  unverifiedDeviceIds: string[];
  hasCoveragePhoto: boolean;
  hasDevicePhoto: boolean;
  hasFieldNote: boolean;
  planApproved: boolean;
  issues: string[];
  nextActionLabel: string;
  nextSection: "plan" | "devices" | "checklist" | "evidence" | "notes" | "submit";
};

export function validateRecordRequirements(
  workOrder: WorkOrder,
  record: FieldRecord,
): ValidationReport {
  const checkedSet = new Set(record.checked);
  const missingCheckIds = CHECKLIST.filter((item) => !checkedSet.has(item.id)).map((item) => item.id);
  const unverifiedDeviceIds = record.devices
    .filter((device) => !device.verified)
    .map((device) => device.id);
  const hasCoveragePhoto = record.evidence.some((item) => item.kind === "coverage");
  const hasDevicePhoto = record.evidence.some((item) => item.kind === "device");
  const hasFieldNote = record.note.trim().length > 0;
  const approvedPlan = getApprovedSitePlan(workOrder);
  const planApproved = !workOrder.sitePlanRequired || approvedPlan !== null;

  const issues: string[] = [];
  if (workOrder.operationalStatus === "cancelled") {
    issues.push("this work order is cancelled");
  }
  if (!planApproved) {
    issues.push("wait for project manager approval on the site plan");
  }
  if (missingCheckIds.length > 0) {
    issues.push(
      missingCheckIds.length === CHECKLIST.length
        ? "complete every installation check"
        : `complete ${missingCheckIds.length} remaining installation check${missingCheckIds.length === 1 ? "" : "s"}`,
    );
  }
  if (unverifiedDeviceIds.length > 0) {
    issues.push(
      `verify ${unverifiedDeviceIds.length} remaining device${unverifiedDeviceIds.length === 1 ? "" : "s"}`,
    );
  }
  if (!hasCoveragePhoto) {
    issues.push("add a coverage view photo");
  }
  if (!hasDevicePhoto) {
    issues.push("add an installed-device photo");
  }
  if (!hasFieldNote) {
    issues.push("write a field handoff note");
  }

  let nextActionLabel = "Ready for review submission";
  let nextSection: ValidationReport["nextSection"] = "submit";

  if (!planApproved) {
    nextActionLabel = "Site plan requires PM approval before submission";
    nextSection = "plan";
  } else if (missingCheckIds.length > 0) {
    nextActionLabel = `Complete ${missingCheckIds.length} installation check${missingCheckIds.length === 1 ? "" : "s"}`;
    nextSection = "checklist";
  } else if (unverifiedDeviceIds.length > 0) {
    nextActionLabel = `Verify ${unverifiedDeviceIds.length} field device${unverifiedDeviceIds.length === 1 ? "" : "s"}`;
    nextSection = "devices";
  } else if (!hasCoveragePhoto || !hasDevicePhoto) {
    nextActionLabel = !hasCoveragePhoto
      ? "Capture a coverage view photo"
      : "Capture an installed-device photo";
    nextSection = "evidence";
  } else if (!hasFieldNote) {
    nextActionLabel = "Add technician handoff note";
    nextSection = "notes";
  }

  return {
    ready: issues.length === 0,
    missingCheckIds,
    unverifiedDeviceIds,
    hasCoveragePhoto,
    hasDevicePhoto,
    hasFieldNote,
    planApproved,
    issues,
    nextActionLabel,
    nextSection,
  };
}

export function createEmptyRecord(
  workOrderId: string,
  devices: DeviceVerification[] = [],
  now = new Date().toISOString(),
): FieldRecord {
  return {
    schemaVersion: SCHEMA_VERSION,
    workOrderId,
    phase: "work",
    revision: 1,
    checked: [],
    devices: devices.map((device) => ({ ...device })),
    note: "",
    evidence: [],
    managerNote: "",
    reviewHistory: [],
    sitePlanRevisionUsed: null,
    submittedAt: null,
    reviewedAt: null,
    closedAt: null,
    updatedAt: now,
    closeout: null,
  };
}

export function restoreEvidenceAt(
  evidence: EvidenceItem[],
  item: EvidenceItem,
  index: number,
): EvidenceItem[] {
  if (evidence.some((existing) => existing.id === item.id)) return evidence;
  const position = Math.max(0, Math.min(index, evidence.length));
  return [...evidence.slice(0, position), item, ...evidence.slice(position)];
}

export function toggleChecklistItem(
  workOrder: WorkOrder,
  record: FieldRecord,
  checkId: string,
  now = new Date().toISOString(),
): FieldRecord {
  if (!canEditRecord(workOrder, record)) {
    throw new WorkflowTransitionError(
      "LOCKED_RECORD",
      "Checklist items cannot be changed while the record is locked or cancelled.",
    );
  }
  if (!CHECKLIST.some((item) => item.id === checkId)) {
    throw new WorkflowTransitionError("VALIDATION_FAILED", `Unknown checklist item "${checkId}".`);
  }
  const checkedSet = new Set(record.checked);
  if (checkedSet.has(checkId)) {
    checkedSet.delete(checkId);
  } else {
    checkedSet.add(checkId);
  }
  return {
    ...record,
    checked: CHECKLIST.map((item) => item.id).filter((id) => checkedSet.has(id)),
    revision: record.revision + 1,
    updatedAt: now,
  };
}

export function toggleDeviceVerified(
  workOrder: WorkOrder,
  record: FieldRecord,
  deviceId: string,
  noteOverride?: string,
  now = new Date().toISOString(),
): FieldRecord {
  if (!canEditRecord(workOrder, record)) {
    throw new WorkflowTransitionError(
      "LOCKED_RECORD",
      "Device verifications cannot be edited while the record is locked or cancelled.",
    );
  }
  const exists = record.devices.some((device) => device.id === deviceId);
  if (!exists) {
    throw new WorkflowTransitionError("VALIDATION_FAILED", `Unknown device "${deviceId}".`);
  }
  return {
    ...record,
    devices: record.devices.map((device) => {
      if (device.id !== deviceId) return device;
      const nextVerified = noteOverride !== undefined ? device.verified : !device.verified;
      return {
        ...device,
        verified: nextVerified,
        verifiedAt: nextVerified ? device.verifiedAt ?? now : null,
        note: noteOverride !== undefined ? noteOverride : device.note,
      };
    }),
    revision: record.revision + 1,
    updatedAt: now,
  };
}

export function updateFieldNote(
  workOrder: WorkOrder,
  record: FieldRecord,
  note: string,
  now = new Date().toISOString(),
): FieldRecord {
  if (!canEditRecord(workOrder, record)) {
    throw new WorkflowTransitionError(
      "LOCKED_RECORD",
      "Field notes are locked after submission.",
    );
  }
  return {
    ...record,
    note: note.slice(0, 4000),
    revision: record.revision + 1,
    updatedAt: now,
  };
}

export function approveSitePlanRevision(
  workOrder: WorkOrder,
  planId: string,
  actorName: string,
  actorRole: RoleMode,
  now = new Date().toISOString(),
): WorkOrder {
  if (actorRole !== "project_manager") {
    throw new WorkflowTransitionError(
      "UNAUTHORIZED_ROLE",
      "Only a project manager can approve a site plan revision.",
    );
  }
  if (workOrder.operationalStatus === "cancelled") {
    throw new WorkflowTransitionError(
      "CANCELLED_WORK_ORDER",
      "Site plans cannot be approved on a cancelled work order.",
    );
  }
  const target = workOrder.sitePlans.find((plan) => plan.id === planId);
  if (!target) {
    throw new WorkflowTransitionError("VALIDATION_FAILED", "Site plan revision not found.");
  }
  if (target.status !== "pending") {
    throw new WorkflowTransitionError(
      "INVALID_TRANSITION",
      "Only a pending site plan revision can be approved.",
    );
  }
  return {
    ...workOrder,
    sitePlans: workOrder.sitePlans.map((plan) => {
      if (plan.id === planId) {
        return { ...plan, status: "approved", approvedBy: actorName, approvedAt: now };
      }
      if (plan.status === "approved") {
        return { ...plan, status: "superseded" };
      }
      return plan;
    }),
  };
}

function nextRoundNumber(history: readonly ReviewDecision[]): number {
  const maxRound = history.reduce((max, item) => Math.max(max, item.round), 0);
  return maxRound + 1;
}

export function transitionFieldRecord(
  workOrder: WorkOrder,
  record: FieldRecord,
  params: {
    targetPhase: RecordPhase;
    actorRole: RoleMode;
    actorName: string;
    note?: string;
    targetDeviceIds?: string[];
    targetCheckIds?: string[];
    now?: string;
  },
): { record: FieldRecord; decision: ReviewDecision } {
  const now = params.now ?? new Date().toISOString();

  if (workOrder.operationalStatus === "cancelled") {
    throw new WorkflowTransitionError(
      "CANCELLED_WORK_ORDER",
      "Cancelled work orders are read-only and cannot advance.",
    );
  }

  if (record.phase === "submitted" && params.targetPhase === "submitted") {
    throw new WorkflowTransitionError(
      "DUPLICATE_SUBMISSION",
      "This installation record is already submitted and waiting for PM review.",
    );
  }

  if (!isLegalTransition(record.phase, params.targetPhase)) {
    throw new WorkflowTransitionError(
      "INVALID_TRANSITION",
      `Cannot transition record from "${record.phase}" to "${params.targetPhase}".`,
    );
  }

  if (params.targetPhase === "submitted" && params.actorRole !== "technician") {
    throw new WorkflowTransitionError(
      "UNAUTHORIZED_ROLE",
      "Only the field technician can submit or resubmit an installation record.",
    );
  }

  if (
    (params.targetPhase === "changes-requested" ||
      params.targetPhase === "approved" ||
      params.targetPhase === "closed") &&
    params.actorRole !== "project_manager"
  ) {
    throw new WorkflowTransitionError(
      "UNAUTHORIZED_ROLE",
      "Only a project manager can request corrections, approve, or close out a record.",
    );
  }

  const validation = validateRecordRequirements(workOrder, record);
  const approvedPlan = getApprovedSitePlan(workOrder);

  if (params.targetPhase === "submitted") {
    if (!validation.ready) {
      throw new WorkflowTransitionError(
        "VALIDATION_FAILED",
        `Before submitting: ${validation.issues.join(", ")}.`,
      );
    }

    const updatedHistory = record.reviewHistory.map((entry) =>
      entry.action === "correction_requested" && !entry.resolvedAt
        ? { ...entry, resolvedAt: now }
        : entry,
    );

    const decision: ReviewDecision = {
      id: `rev-${now}-${record.revision}`,
      round: nextRoundNumber(record.reviewHistory),
      action: "submitted",
      actorName: params.actorName,
      actorRole: "technician",
      timestamp: now,
      note: params.note?.trim() || record.note.trim().slice(0, 240),
      targetDeviceIds: [],
      targetCheckIds: [],
      snapshotSummary: {
        checksCompleted: record.checked.length,
        checksTotal: CHECKLIST.length,
        devicesVerified: record.devices.filter((d) => d.verified).length,
        devicesTotal: record.devices.length,
        evidenceCount: record.evidence.length,
        sitePlanRevision: approvedPlan?.revision ?? null,
        fieldNoteExcerpt: record.note.trim().slice(0, 140),
      },
    };

    const nextRecord: FieldRecord = {
      ...record,
      phase: "submitted",
      revision: record.revision + 1,
      sitePlanRevisionUsed: approvedPlan?.revision ?? record.sitePlanRevisionUsed,
      submittedAt: now,
      updatedAt: now,
      reviewHistory: [...updatedHistory, decision],
    };

    return { record: nextRecord, decision };
  }

  if (params.targetPhase === "changes-requested") {
    const cleanNote = (params.note ?? "").trim();
    if (!cleanNote) {
      throw new WorkflowTransitionError(
        "MISSING_CORRECTION_NOTE",
        "Add a specific correction note describing what needs attention before returning this record.",
      );
    }

    const decision: ReviewDecision = {
      id: `rev-${now}-${record.revision}`,
      round: nextRoundNumber(record.reviewHistory),
      action: "correction_requested",
      actorName: params.actorName,
      actorRole: "project_manager",
      timestamp: now,
      note: cleanNote,
      targetDeviceIds: params.targetDeviceIds ?? [],
      targetCheckIds: params.targetCheckIds ?? [],
      resolvedAt: null,
      snapshotSummary: {
        checksCompleted: record.checked.length,
        checksTotal: CHECKLIST.length,
        devicesVerified: record.devices.filter((d) => d.verified).length,
        devicesTotal: record.devices.length,
        evidenceCount: record.evidence.length,
        sitePlanRevision: record.sitePlanRevisionUsed ?? approvedPlan?.revision ?? null,
        fieldNoteExcerpt: record.note.trim().slice(0, 140),
      },
    };

    const nextRecord: FieldRecord = {
      ...record,
      phase: "changes-requested",
      revision: record.revision + 1,
      managerNote: cleanNote,
      reviewedAt: now,
      updatedAt: now,
      reviewHistory: [...record.reviewHistory, decision],
    };

    return { record: nextRecord, decision };
  }

  if (params.targetPhase === "approved") {
    if (!validation.ready) {
      throw new WorkflowTransitionError(
        "VALIDATION_FAILED",
        `Approval blocked — mandatory requirements are incomplete: ${validation.issues.join(", ")}.`,
      );
    }

    const cleanNote =
      (params.note ?? "").trim() ||
      (record.managerNote
        ? `Corrections verified and approved by ${params.actorName}.`
        : `Installation verified and approved for closeout by ${params.actorName}.`);

    const decision: ReviewDecision = {
      id: `rev-${now}-${record.revision}`,
      round: nextRoundNumber(record.reviewHistory),
      action: "approved",
      actorName: params.actorName,
      actorRole: "project_manager",
      timestamp: now,
      note: cleanNote,
      targetDeviceIds: [],
      targetCheckIds: [],
      snapshotSummary: {
        checksCompleted: record.checked.length,
        checksTotal: CHECKLIST.length,
        devicesVerified: record.devices.filter((d) => d.verified).length,
        devicesTotal: record.devices.length,
        evidenceCount: record.evidence.length,
        sitePlanRevision: record.sitePlanRevisionUsed ?? approvedPlan?.revision ?? null,
        fieldNoteExcerpt: record.note.trim().slice(0, 140),
      },
    };

    const nextRecord: FieldRecord = {
      ...record,
      phase: "approved",
      revision: record.revision + 1,
      reviewedAt: now,
      updatedAt: now,
      reviewHistory: [...record.reviewHistory, decision],
    };

    return { record: nextRecord, decision };
  }

  // targetPhase === "closed"
  if (!validation.ready) {
    throw new WorkflowTransitionError(
      "VALIDATION_FAILED",
      `Closeout blocked — mandatory requirements are incomplete: ${validation.issues.join(", ")}.`,
    );
  }

  const decision: ReviewDecision = {
    id: `rev-${now}-${record.revision}`,
    round: nextRoundNumber(record.reviewHistory),
    action: "closed",
    actorName: params.actorName,
    actorRole: "project_manager",
    timestamp: now,
    note: params.note?.trim() || "Immutable closeout delivery package generated.",
    targetDeviceIds: [],
    targetCheckIds: [],
    snapshotSummary: {
      checksCompleted: record.checked.length,
      checksTotal: CHECKLIST.length,
      devicesVerified: record.devices.filter((d) => d.verified).length,
      devicesTotal: record.devices.length,
      evidenceCount: record.evidence.length,
      sitePlanRevision: record.sitePlanRevisionUsed ?? approvedPlan?.revision ?? null,
      fieldNoteExcerpt: record.note.trim().slice(0, 140),
    },
  };

  const preCloseRecord: FieldRecord = {
    ...record,
    phase: "closed",
    revision: record.revision + 1,
    closedAt: now,
    updatedAt: now,
    reviewHistory: [...record.reviewHistory, decision],
  };

  const closeout = buildCloseoutPackage(workOrder, preCloseRecord, {
    generatedAt: now,
    generatedBy: params.actorName,
  });

  return {
    record: { ...preCloseRecord, closeout },
    decision,
  };
}

export function localDateKey(date = new Date()): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function deriveWorkOrderStatus(
  workOrder: WorkOrder,
  record: FieldRecord | undefined,
  today = localDateKey(),
): DerivedWorkOrderStatus {
  if (workOrder.operationalStatus === "cancelled") return "cancelled";
  if (record?.phase === "closed") return "complete";
  if (record?.phase === "approved") return "approved";
  if (record?.phase === "changes-requested") return "correction";
  if (record?.phase === "submitted") return "review";

  const hasWorkStarted =
    Boolean(record) &&
    ((record?.checked.length ?? 0) > 0 ||
      (record?.devices.some((d) => d.verified) ?? false) ||
      (record?.evidence.length ?? 0) > 0 ||
      Boolean(record?.note.trim()));

  if (!hasWorkStarted && workOrder.scheduledFor > today) {
    return "upcoming";
  }
  return "active";
}

export function matchesWorkOrderFilter(
  status: DerivedWorkOrderStatus,
  filter: WorkOrderFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "review") return status === "review" || status === "correction" || status === "approved";
  return status === filter;
}

export function computeRecordProgressPercent(record: FieldRecord | undefined): number {
  if (!record) return 0;
  const totalUnits = CHECKLIST.length + record.devices.length + 2; // checks + devices + (2 required photo kinds)
  if (totalUnits === 0) return 0;
  const doneChecks = record.checked.length;
  const doneDevices = record.devices.filter((d) => d.verified).length;
  const doneCoverage = record.evidence.some((e) => e.kind === "coverage") ? 1 : 0;
  const doneDevicePhoto = record.evidence.some((e) => e.kind === "device") ? 1 : 0;
  return Math.min(100, Math.round(((doneChecks + doneDevices + doneCoverage + doneDevicePhoto) / totalUnits) * 100));
}
