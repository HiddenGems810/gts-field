import assert from "node:assert/strict";
import test from "node:test";
import { CHECKLIST, createDefaultRecord, validateForSubmission } from "../lib/field-state.ts";

test("a new record lists each required submission item", () => {
  assert.deepEqual(validateForSubmission(createDefaultRecord()), [
    "complete every installation check",
    "add a coverage photo",
    "add an installed-device photo",
    "write a field note",
  ]);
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
