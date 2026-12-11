import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeBulkDuplicatePreview,
  expandDuplicateDates,
  isDuplicateModifierActive,
} from "../lib/omega-scheduling.ts";

describe("REQ-CL-08 Enterprise Interactive Shift Management", () => {
  it("computes 8h x 3 techs x 5 days = 120 labor hours and detects conflicts", () => {
    const dates = expandDuplicateDates({
      mode: "range",
      sourceDate: "2026-12-14",
      rangeStart: "2026-12-14",
      rangeEnd: "2026-12-18",
      weekdaysOnly: true,
    });
    assert.equal(dates.length, 5);

    const preview = computeBulkDuplicatePreview({
      startTime: "08:00",
      endTime: "16:00",
      userIds: ["u1", "u2", "u3"],
      targetDates: dates,
      existingShifts: [{ user_id: "u1", shift_date: "2026-12-15", status: "scheduled" }],
      approvedLeaves: [{ user_id: "u2", start_date: "2026-12-17", end_date: "2026-12-17", status: "approved" }],
    });
    assert.equal(preview.operationalDays, 5);
    assert.equal(preview.technicianCount, 3);
    assert.equal(preview.assignmentsToCreate, 15);
    assert.equal(preview.totalLaborHours, 120);
    assert.equal(preview.conflictCount, 2);
  });

  it("detects Alt (Windows) / Option (macOS) drag duplication modifier", () => {
    assert.equal(isDuplicateModifierActive({ altKey: true }), true);
    assert.equal(isDuplicateModifierActive({ altKey: false }), false);
    assert.equal(isDuplicateModifierActive({}), false);
  });
});
