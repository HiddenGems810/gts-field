import assert from "node:assert/strict";
import test from "node:test";
import { CHECKLIST } from "../lib/domain/checklist.ts";
import { buildCloseoutPackage } from "../lib/closeout/builder.ts";
import { createDefaultDevicesForOrder, createSeedWorkspace } from "../lib/domain/seed.ts";
import {
  approveSitePlanRevision,
  canEditRecord,
  computeRecordProgressPercent,
  createEmptyRecord,
  deriveWorkOrderStatus,
  matchesWorkOrderFilter,
  toggleChecklistItem,
  toggleDeviceVerified,
  transitionFieldRecord,
  updateFieldNote,
  validateRecordRequirements,
  WorkflowTransitionError,
} from "../lib/domain/workflow.ts";
import {
  detectImageSignature,
  MAX_EVIDENCE_BYTES,
  MAX_WORKSPACE_EVIDENCE_BYTES,
  sanitizeCaption,
  sanitizeFileName,
  validateAndPrepareEvidence,
} from "../lib/evidence/image-validator.ts";
import type { EvidenceItem } from "../lib/domain/types.ts";

function makePngBytes(extra = 0): Uint8Array {
  const buf = new Uint8Array(64 + extra);
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  buf[12] = 0x49;
  buf[13] = 0x48;
  buf[14] = 0x44;
  buf[15] = 0x52;
  return buf;
}

function makeJpegBytes(seedByte = 0x11): Uint8Array {
  const buf = new Uint8Array(64);
  buf.set([0xff, 0xd8, 0xff, 0xe0, seedByte], 0);
  return buf;
}

function makeFakeFile(bytes: Uint8Array, type: string, name: string) {
  return new File([bytes as BlobPart], name, { type });
}

function makeEvidence(kind: EvidenceItem["kind"], id: string): EvidenceItem {
  return {
    id,
    workOrderId: "wo-1048",
    name: `${id}.png`,
    kind,
    deviceId: "DEMO-1048-cam-1",
    caption: `Captured ${kind}`,
    mediaType: "image/png",
    sizeBytes: 2048,
    width: 1200,
    height: 900,
    sha256: `hash-${id}`,
    blobId: `blob-${id}`,
    isIllustrativeSample: false,
    addedAt: "2026-12-03T10:00:00.000Z",
  };
}

test("seed workspace provides 6 independent work orders across lifecycle states", () => {
  const { workOrders, records } = createSeedWorkspace();
  assert.equal(workOrders.length, 6);
  assert.equal(records.length, 6);
  const recordById = Object.fromEntries(records.map((r) => [r.workOrderId, r]));
  const statuses = workOrders.map((wo) => deriveWorkOrderStatus(wo, recordById[wo.id], "2026-12-03"));
  assert.deepEqual(statuses, ["active", "upcoming", "review", "correction", "complete", "cancelled"]);
});

test("workflow state machine enforces legal transitions, role checks, and blocks duplicate submissions", () => {
  const { workOrders, records } = createSeedWorkspace();
  const wo1048 = workOrders.find((w) => w.id === "wo-1048")!;
  let rec = records.find((r) => r.workOrderId === "wo-1048")!;

  // Cannot approve or close from work
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "approved",
        actorRole: "project_manager",
        actorName: "Maya Chen",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "INVALID_TRANSITION",
  );

  // Complete checks, devices, photos, and note
  for (const chk of CHECKLIST) {
    rec = toggleChecklistItem(wo1048, rec, chk.id);
  }
  for (const dev of rec.devices) {
    rec = toggleDeviceVerified(wo1048, rec, dev.id);
  }
  rec = {
    ...rec,
    evidence: [makeEvidence("coverage", "c1"), makeEvidence("device", "d1")],
  };
  rec = updateFieldNote(wo1048, rec, "All 5 devices commissioned and tested with dispatch.");

  // PM cannot submit on behalf of technician
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "submitted",
        actorRole: "project_manager",
        actorName: "Maya Chen",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "UNAUTHORIZED_ROLE",
  );

  // Technician submits Round 1
  const sub1 = transitionFieldRecord(wo1048, rec, {
    targetPhase: "submitted",
    actorRole: "technician",
    actorName: "Jordan Ellis",
  });
  rec = sub1.record;
  assert.equal(rec.phase, "submitted");
  assert.equal(rec.sitePlanRevisionUsed, "Rev 03");
  assert.equal(rec.reviewHistory.length, 1);
  assert.equal(canEditRecord(wo1048, rec), false);

  // Duplicate submission blocked
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "submitted",
        actorRole: "technician",
        actorName: "Jordan Ellis",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "DUPLICATE_SUBMISSION",
  );

  // Locked record edits blocked
  assert.throws(
    () => toggleChecklistItem(wo1048, rec, "coverage"),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "LOCKED_RECORD",
  );
  assert.throws(
    () => toggleDeviceVerified(wo1048, rec, rec.devices[0].id),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "LOCKED_RECORD",
  );
  assert.throws(
    () => updateFieldNote(wo1048, rec, "sneaky edit"),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "LOCKED_RECORD",
  );

  // Correction without note blocked
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "changes-requested",
        actorRole: "project_manager",
        actorName: "Maya Chen",
        note: "   ",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "MISSING_CORRECTION_NOTE",
  );

  // PM requests correction targeting CAM-02 and labels check
  const corr = transitionFieldRecord(wo1048, rec, {
    targetPhase: "changes-requested",
    actorRole: "project_manager",
    actorName: "Maya Chen",
    note: "Add rack label photo and re-verify CAM-02 drip loop.",
    targetDeviceIds: [rec.devices[1].id],
    targetCheckIds: ["labels"],
  });
  rec = corr.record;
  assert.equal(rec.phase, "changes-requested");
  assert.equal(rec.reviewHistory.length, 2);
  assert.equal(canEditRecord(wo1048, rec), true);

  // Technician updates note and resubmits -> Round 2 marked resolved, Round 3 created without overwriting Round 2
  rec = updateFieldNote(wo1048, rec, "Re-verified CAM-02 drip loop and labeled patch port C02.");
  const sub2 = transitionFieldRecord(wo1048, rec, {
    targetPhase: "submitted",
    actorRole: "technician",
    actorName: "Jordan Ellis",
  });
  rec = sub2.record;
  assert.equal(rec.reviewHistory.length, 3);
  assert.ok(rec.reviewHistory[1].resolvedAt, "Correction round should record resolvedAt timestamp");

  // Technician cannot approve
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "approved",
        actorRole: "technician",
        actorName: "Jordan Ellis",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "UNAUTHORIZED_ROLE",
  );

  // PM approves and closes
  const app = transitionFieldRecord(wo1048, rec, {
    targetPhase: "approved",
    actorRole: "project_manager",
    actorName: "Maya Chen",
  });
  rec = app.record;
  assert.equal(rec.phase, "approved");

  const closed = transitionFieldRecord(wo1048, rec, {
    targetPhase: "closed",
    actorRole: "project_manager",
    actorName: "Maya Chen",
  });
  rec = closed.record;
  assert.equal(rec.phase, "closed");
  assert.ok(rec.closeout);
  assert.match(rec.closeout.integrityDigest, /^GTS-[0-9A-F]{8}-[0-9A-F]{8}$/);
  assert.equal(rec.closeout.reviewHistory.length, 5);

  // Closed record is strictly immutable
  assert.throws(
    () =>
      transitionFieldRecord(wo1048, rec, {
        targetPhase: "changes-requested",
        actorRole: "project_manager",
        actorName: "Maya Chen",
        note: "Reopen",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "INVALID_TRANSITION",
  );
});

test("approval cannot bypass mandatory checklist, device, photo, or site plan requirements", () => {
  const { workOrders, records } = createSeedWorkspace();
  const wo1052 = workOrders.find((w) => w.id === "wo-1052")!; // has pending Rev 01 plan
  let rec = records.find((r) => r.workOrderId === "wo-1052")!;

  // Even with checks/devices/photos/note, unapproved site plan blocks submission
  for (const chk of CHECKLIST) rec = toggleChecklistItem(wo1052, rec, chk.id);
  for (const dev of rec.devices) rec = toggleDeviceVerified(wo1052, rec, dev.id);
  rec = {
    ...rec,
    evidence: [makeEvidence("coverage", "c1"), makeEvidence("device", "d1")],
  };
  rec = updateFieldNote(wo1052, rec, "Ready except site plan.");

  const valBefore = validateRecordRequirements(wo1052, rec);
  assert.equal(valBefore.planApproved, false);
  assert.throws(
    () =>
      transitionFieldRecord(wo1052, rec, {
        targetPhase: "submitted",
        actorRole: "technician",
        actorName: "Jordan Ellis",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "VALIDATION_FAILED",
  );

  // Only PM can approve pending site plan
  assert.throws(
    () => approveSitePlanRevision(wo1052, "plan-1052-r1", "Jordan Ellis", "technician"),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "UNAUTHORIZED_ROLE",
  );
  const updatedWo = approveSitePlanRevision(wo1052, "plan-1052-r1", "Maya Chen", "project_manager");
  assert.equal(validateRecordRequirements(updatedWo, rec).ready, true);

  // Submit legitimately, then simulate tampered record missing a device verification -> PM approval must reject!
  const submitted = transitionFieldRecord(updatedWo, rec, {
    targetPhase: "submitted",
    actorRole: "technician",
    actorName: "Jordan Ellis",
  }).record;

  const tamperedSubmitted = {
    ...submitted,
    devices: submitted.devices.map((d, i) => (i === 0 ? { ...d, verified: false } : d)),
  };

  assert.throws(
    () =>
      transitionFieldRecord(updatedWo, tamperedSubmitted, {
        targetPhase: "approved",
        actorRole: "project_manager",
        actorName: "Maya Chen",
      }),
    (err: unknown) => err instanceof WorkflowTransitionError && err.code === "VALIDATION_FAILED",
  );
});

test("evidence validator checks magic bytes, real decode failures, dimensions, duplicates, and workspace quota", async () => {
  assert.equal(detectImageSignature(makePngBytes()), "image/png");
  assert.equal(detectImageSignature(makeJpegBytes()), "image/jpeg");
  assert.equal(detectImageSignature(new Uint8Array([0x3c, 0x73, 0x76, 0x67, 0, 0, 0, 0, 0, 0, 0, 0])), null);

  // Spoofed SVG labeled image/jpeg rejected
  const spoofed = makeFakeFile(
    new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
    "image/jpeg",
    "evil.jpg",
  );
  const spoofResult = await validateAndPrepareEvidence(spoofed, {
    workOrderId: "wo-1048",
    kind: "coverage",
    deviceId: null,
    existingEvidence: [],
    decodeImage: async () => ({ width: 800, height: 600 }),
  });
  assert.equal(spoofResult.ok, false);

  // Corrupted payload failing decoder rejected
  const corruptJpg = makeFakeFile(makeJpegBytes(), "image/jpeg", "corrupt.jpg");
  const corruptResult = await validateAndPrepareEvidence(corruptJpg, {
    workOrderId: "wo-1048",
    kind: "coverage",
    deviceId: null,
    existingEvidence: [],
    decodeImage: async () => {
      throw new Error("Decode error");
    },
  });
  assert.equal(corruptResult.ok, false);
  if (!corruptResult.ok) assert.match(corruptResult.error, /corrupted/i);

  // Undersized image rejected
  const tinyPng = makeFakeFile(makePngBytes(), "image/png", "tiny.png");
  const tinyResult = await validateAndPrepareEvidence(tinyPng, {
    workOrderId: "wo-1048",
    kind: "device",
    deviceId: null,
    existingEvidence: [],
    decodeImage: async () => ({ width: 12, height: 12 }),
  });
  assert.equal(tinyResult.ok, false);

  // Valid image accepted with SHA-256 and dimensions, then duplicate rejected
  const validPng = makeFakeFile(makePngBytes(), "image/png", "cam01<script>.png");
  const validResult = await validateAndPrepareEvidence(validPng, {
    workOrderId: "wo-1048",
    kind: "coverage",
    deviceId: "DEMO-1048-cam-1",
    caption: "  Clear entry\x00view  ",
    existingEvidence: [],
    decodeImage: async () => ({ width: 1200, height: 900 }),
  });
  assert.equal(validResult.ok, true);
  if (validResult.ok) {
    assert.equal(validResult.item.width, 1200);
    assert.equal(validResult.item.height, 900);
    assert.ok(validResult.item.sha256);
    assert.equal(validResult.item.caption, "Clear entryview");
    assert.ok(!validResult.item.name.includes("<"));

    const dupResult = await validateAndPrepareEvidence(validPng, {
      workOrderId: "wo-1048",
      kind: "device",
      deviceId: null,
      existingEvidence: [validResult.item],
      decodeImage: async () => ({ width: 1200, height: 900 }),
    });
    assert.equal(dupResult.ok, false);
    if (!dupResult.ok) assert.match(dupResult.error, /Duplicate photo/i);
  }

  // Workspace total quota guard
  const bigValid = makeFakeFile(makePngBytes(128), "image/png", "over-budget.png");
  const quotaResult = await validateAndPrepareEvidence(bigValid, {
    workOrderId: "wo-1048",
    kind: "coverage",
    deviceId: null,
    existingEvidence: [],
    workspaceTotalBytes: MAX_WORKSPACE_EVIDENCE_BYTES,
    decodeImage: async () => ({ width: 1200, height: 900 }),
  });
  assert.equal(quotaResult.ok, false);
  if (!quotaResult.ok) assert.match(quotaResult.error, /120 MB/i);

  // Filename & caption sanitization
  assert.equal(sanitizeFileName("../../bad\x00name?.png"), ".._.._bad_name_.png");
  assert.equal(sanitizeCaption("ok\x00test"), "oktest");
  assert.equal(MAX_EVIDENCE_BYTES, 12 * 1024 * 1024);
});

test("work order records remain strictly isolated and closeout preserves multi-round history", () => {
  const { workOrders, records } = createSeedWorkspace();
  const wo1048 = workOrders.find((w) => w.id === "wo-1048")!;
  const rec1048 = records.find((r) => r.workOrderId === "wo-1048")!;
  const rec1045 = records.find((r) => r.workOrderId === "wo-1045")!;

  const mutated1048 = toggleChecklistItem(wo1048, rec1048, "coverage");
  assert.equal(mutated1048.checked.length, 1);
  assert.equal(rec1045.checked.length, 5);
  assert.notEqual(mutated1048.workOrderId, rec1045.workOrderId);

  const rec1039 = records.find((r) => r.workOrderId === "wo-1039")!;
  const wo1039 = workOrders.find((w) => w.id === "wo-1039")!;
  const pkg = buildCloseoutPackage(wo1039, rec1039, {
    generatedAt: "2026-12-03T12:00:00.000Z",
    generatedBy: "Maya Chen",
  });
  assert.equal(pkg.deviceResults.length, 5);
  assert.equal(pkg.evidenceManifest.length, 3);
  assert.equal(pkg.reviewHistory.length, 5);
  assert.match(pkg.syntheticDisclaimer, /synthetic/i);

  // Progress & filter helpers
  const emptyRec = createEmptyRecord("wo-x", createDefaultDevicesForOrder("X"));
  assert.equal(computeRecordProgressPercent(emptyRec), 0);
  assert.equal(matchesWorkOrderFilter("correction", "review"), true);
  assert.equal(matchesWorkOrderFilter("active", "review"), false);
});
