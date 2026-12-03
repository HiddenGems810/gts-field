import { CHECKLIST } from "../domain/checklist.ts";
import type { CloseoutPackage, FieldRecord, WorkOrder } from "../domain/types.ts";

/**
 * Computes a deterministic, collision-resistant hex digest for local closeout integrity verification.
 * Note: This is a local integrity checksum, not a cryptographic third-party PKI signature.
 */
export function computeDeterministicDigest(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const part1 = (h2 >>> 0).toString(16).padStart(8, "0");
  const part2 = (h1 >>> 0).toString(16).padStart(8, "0");
  return `GTS-${part1.toUpperCase()}-${part2.toUpperCase()}`;
}

export function buildCloseoutPackage(
  workOrder: WorkOrder,
  record: FieldRecord,
  options: { generatedAt: string; generatedBy: string; approvalNote?: string },
): CloseoutPackage {
  const checkedSet = new Set(record.checked);
  const approvedPlan =
    workOrder.sitePlans.find((plan) => plan.revision === record.sitePlanRevisionUsed) ??
    workOrder.sitePlans.find((plan) => plan.status === "approved") ??
    null;

  const deviceCodeById = new Map(record.devices.map((device) => [device.id, device.code]));

  const approvalEntry =
    [...record.reviewHistory].reverse().find((entry) => entry.action === "approved") ?? null;

  const approvalAt = approvalEntry?.timestamp ?? record.reviewedAt ?? options.generatedAt;
  const approvedBy = approvalEntry?.actorName ?? workOrder.projectManager;
  const approvalNote =
    options.approvalNote ??
    approvalEntry?.note ??
    (record.managerNote
      ? `Correction resolved: ${record.managerNote}`
      : `Approved by ${workOrder.projectManager} after field verification.`);

  const payloadCore = {
    documentId: `CO-${workOrder.code}-R${record.revision}`,
    schemaVersion: record.schemaVersion,
    generatedAt: options.generatedAt,
    generatedBy: options.generatedBy,
    workOrderCode: workOrder.code,
    siteName: workOrder.siteName,
    siteLocation: workOrder.siteLocation,
    clientLabel: workOrder.clientLabel,
    priority: workOrder.priority,
    scope: workOrder.scope,
    scheduledFor: workOrder.scheduledFor,
    fieldLead: workOrder.assignedTech,
    projectManager: workOrder.projectManager,
    sitePlanRevision: approvedPlan?.revision ?? record.sitePlanRevisionUsed ?? null,
    sitePlanFileName: approvedPlan?.fileName ?? null,
    sitePlanApprovedAt: approvedPlan?.approvedAt ?? null,
    checklistResults: CHECKLIST.map((item) => ({
      id: item.id,
      group: item.group,
      title: item.title,
      verified: checkedSet.has(item.id),
    })),
    deviceResults: record.devices.map((device) => ({
      code: device.code,
      name: device.name,
      category: device.category,
      model: device.model,
      zone: device.zone,
      ipOrChannel: device.ipOrChannel,
      cableLabel: device.cableLabel,
      verified: device.verified,
      verifiedAt: device.verifiedAt,
      note: device.note,
    })),
    evidenceManifest: record.evidence.map((item) => ({
      id: item.id,
      kind: item.kind,
      deviceCode: item.deviceId ? deviceCodeById.get(item.deviceId) ?? null : null,
      fileName: item.name,
      mediaType: item.mediaType,
      sizeBytes: item.sizeBytes,
      width: item.width,
      height: item.height,
      sha256: item.sha256,
      caption: item.caption,
      addedAt: item.addedAt,
      isIllustrativeSample: Boolean(item.isIllustrativeSample),
    })),
    fieldNote: record.note,
    reviewHistory: record.reviewHistory,
    approvalDecision: {
      approvedBy,
      approvedAt: approvalAt,
      note: approvalNote,
    },
  };

  const integrityDigest = computeDeterministicDigest(JSON.stringify(payloadCore));

  return {
    ...payloadCore,
    integrityDigest,
    syntheticDisclaimer:
      "Local prototype delivery record built from synthetic work-order data. Not transmitted to a production server or external customer system.",
  };
}
