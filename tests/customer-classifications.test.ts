import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  CUSTOMER_CLASSIFICATIONS,
  computeClassificationCounts,
  filterCustomerLocations,
  formatLocationAddress,
  getClassificationLabel,
  normalizeBusinessClassification,
} from "../lib/customer-classifications.ts";

describe("REQ-CL-11 Customer Business Classifications", () => {
  it("exposes the 5 canonical categories with Uncategorized fallback", () => {
    assert.equal(CUSTOMER_CLASSIFICATIONS.length, 5);
    assert.equal(normalizeBusinessClassification(undefined), "uncategorized");
    assert.equal(normalizeBusinessClassification(""), "uncategorized");
    assert.equal(normalizeBusinessClassification("UNKNOWN_TIER"), "uncategorized");
    assert.equal(normalizeBusinessClassification("ELECTRICAL_CONTRACTOR"), "electrical_contractor");
    assert.equal(getClassificationLabel("general_contractor"), "General Contractors");
    assert.equal(getClassificationLabel("general_contractor", true), "General Contractor");
  });

  it("computes accurate live counts scoped by lifecycle status without auto-classifying", () => {
    const sample = [
      { status: "active", business_classification: "end_user" },
      { status: "active", business_classification: "general_contractor" },
      { status: "active", business_classification: "electrical_contractor" },
      { status: "active", business_classification: "subcontractor" },
      { status: "active", business_classification: null },
      { status: "archived", business_classification: "end_user" },
      { status: "merged", business_classification: "end_user" },
    ];
    const activeCounts = computeClassificationCounts(sample, "active");
    assert.deepEqual(activeCounts, {
      all: 5,
      end_user: 1,
      general_contractor: 1,
      electrical_contractor: 1,
      subcontractor: 1,
      uncategorized: 1,
    });
    const archivedCounts = computeClassificationCounts(sample, "archived");
    assert.equal(archivedCounts.all, 1);
    assert.equal(archivedCounts.end_user, 1);
  });
});

describe("REQ-CL-12 Proposal Location Search & Formatting", () => {
  it("formats physical location addresses cleanly", () => {
    assert.equal(
      formatLocationAddress({ address: "712 Thompson St", city: "Homer", state: "GA", postal_code: "30547" }),
      "712 Thompson St, Homer, GA 30547",
    );
    assert.equal(formatLocationAddress({ address: "500 Peachtree St" }), "500 Peachtree St");
  });

  it("filters 60+ locations cleanly by customer, active status, name, code, or city", () => {
    const locs = Array.from({ length: 65 }, (_, idx) => ({
      id: `loc-${idx}`,
      customer_id: idx < 60 ? "cust-nat" : "cust-other",
      active: idx !== 5,
      label: idx === 42 ? "Banks County Middle School" : `Site ${idx + 1}`,
      location_code: `LOC-${String(idx + 1).padStart(3, "0")}`,
      address: `${100 + idx} Main St`,
      city: idx === 42 ? "Homer" : "Atlanta",
      state: "GA",
    }));

    assert.equal(filterCustomerLocations(locs, "cust-nat", "").length, 59); // 60 minus 1 inactive
    const byName = filterCustomerLocations(locs, "cust-nat", "middle school");
    assert.equal(byName.length, 1);
    assert.equal(byName[0].id, "loc-42");
    const byCode = filterCustomerLocations(locs, "cust-nat", "LOC-043");
    assert.equal(byCode.length, 1);
    assert.equal(byCode[0].id, "loc-42");
    // Must never leak another customer's locations
    assert.equal(filterCustomerLocations(locs, "cust-nat", "Site 63").length, 0);
  });
});
