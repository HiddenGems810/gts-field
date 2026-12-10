import assert from "node:assert/strict";
import test from "node:test";
import { CHECKLIST, createDefaultRecord, restoreEvidenceAt, validateEvidenceFile, validateForSubmission } from "../lib/field-state.ts";
import { mergeTeamMessages, workOrderGroup } from "../lib/workspace-state.ts";
import { demoJobFilter } from "../lib/demo-workspace-state.ts";
import { SITE_PLAN_MAX_BYTES, sitePlanExtension, validateSitePlanFile } from "../lib/site-plan.ts";

test("removed evidence can be restored in place once", () => {
  const photo = (id: string) => ({ id, name: `${id}.jpg`, kind: "coverage" as const, caption: "", blob: null, addedAt: "2026-10-21T00:00:00.000Z" });
  const remaining = [photo("first"), photo("last")];
  const restored = restoreEvidenceAt(remaining, photo("middle"), 1);
  assert.deepEqual(restored.map((item) => item.id), ["first", "middle", "last"]);
  assert.equal(restoreEvidenceAt(restored, photo("middle"), 1), restored);
});

test("a new record lists each required submission item", () => {
  assert.deepEqual(validateForSubmission(createDefaultRecord()), [
    "complete every installation check",
    "add a coverage photo",
    "add an installed-device photo",
    "write a field note",
  ]);
});

test("a required site plan blocks submission until manager approval", () => {
  assert.match(validateForSubmission(createDefaultRecord(), false).at(-1) ?? "", /approve the site plan/);
  assert.deepEqual(validateForSubmission(createDefaultRecord(), true), validateForSubmission(createDefaultRecord()));
});

test("site plan uploads accept supported signatures and reject misleading file types", async () => {
  const file = (bytes: number[], type: string, name: string) => Object.assign(new Blob([Uint8Array.from(bytes)], { type }), { name }) as File;
  assert.equal(sitePlanExtension("application/pdf"), "pdf");
  assert.equal(await validateSitePlanFile(file([0x25, 0x50, 0x44, 0x46, 0x2d], "application/pdf", "plan.pdf")), null);
  assert.equal(await validateSitePlanFile(file([0xff, 0xd8, 0xff, 0x01], "image/jpeg", "plan.jpg")), null);
  assert.match(await validateSitePlanFile(file([0x00, 0x00, 0x00], "application/pdf", "fake.pdf")) ?? "", /contents do not match/);
  const oversized = { name: "large.pdf", type: "application/pdf", size: SITE_PLAN_MAX_BYTES + 1, slice: () => new Blob([]) } as unknown as File;
  assert.match(await validateSitePlanFile(oversized) ?? "", /under 25 MB/);
});

test("a complete record can be sent for review", () => {
  const record = {
    ...createDefaultRecord(),
    checked: CHECKLIST.map((item) => item.id),
    note: "Recording verified at the control desk.",
    evidence: [
      { id: "coverage", name: "coverage.jpg", kind: "coverage" as const, caption: "Entry view", blob: new Blob(["photo"]), addedAt: "2026-10-21T00:00:00.000Z" },
      { id: "device", name: "device.jpg", kind: "device" as const, caption: "Camera C1", blob: new Blob(["photo"]), addedAt: "2026-10-21T00:00:00.000Z" },
    ],
  };
  assert.deepEqual(validateForSubmission(record), []);
});

test("evidence accepts supported photos within both size limits", () => {
  assert.equal(validateEvidenceFile({ type: "image/webp", size: 2 * 1024 * 1024 }, 0), null);
  assert.match(validateEvidenceFile({ type: "image/svg+xml", size: 100 }, 0) ?? "", /JPEG, PNG, or WebP/);
  assert.match(validateEvidenceFile({ type: "image/jpeg", size: 13 * 1024 * 1024 }, 0) ?? "", /12 MB or smaller/);
  assert.match(validateEvidenceFile({ type: "image/png", size: 2 * 1024 * 1024 }, 39 * 1024 * 1024) ?? "", /40 MB per work order/);
});

test("work orders move between scheduled, active, completed, and cancelled groups", () => {
  assert.equal(workOrderGroup("active", "2026-10-22", "2026-10-21"), "upcoming");
  assert.equal(workOrderGroup("active", "2026-10-21", "2026-10-21"), "active");
  assert.equal(workOrderGroup("complete", "2026-10-22", "2026-10-21"), "completed");
  assert.equal(workOrderGroup("cancelled", null, "2026-10-21"), "cancelled");
});

test("realtime message delivery merges duplicates in chronological order", () => {
  const first = { id: "a", created_at: "2026-10-21T10:00:00Z", body: "First" };
  const second = { id: "b", created_at: "2026-10-21T10:01:00Z", body: "Second" };
  assert.deepEqual(mergeTeamMessages([second], [first, second]), [first, second]);
});

test("presentation work orders group approval and correction states for the review filter", () => {
  assert.equal(demoJobFilter("active"), "active");
  assert.equal(demoJobFilter("upcoming"), "upcoming");
  assert.equal(demoJobFilter("review"), "review");
  assert.equal(demoJobFilter("correction"), "review");
  assert.equal(demoJobFilter("approved"), "review");
  assert.equal(demoJobFilter("complete"), "completed");
  assert.equal(demoJobFilter("cancelled"), "cancelled");
});

test("general-service projects submit with completion note only (zero surveillance checks or camera photos)", () => {
  const noteOnly = { ...createDefaultRecord(), note: "Office Wi-Fi access points configured and tested." };
  assert.deepEqual(
    validateForSubmission(noteOnly, true, { requiresDevices: false, requiresCoveragePhotos: false }),
    [],
  );
  assert.deepEqual(
    validateForSubmission(createDefaultRecord(), true, { requiresDevices: false, requiresCoveragePhotos: false }),
    ["write a field note"],
  );
  assert.deepEqual(
    validateForSubmission(noteOnly, true, { requiresDevices: true, requiresCoveragePhotos: false }),
    ["add an installed-device photo"],
  );
});
