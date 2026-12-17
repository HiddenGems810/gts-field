import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  evaluateCustomerReadiness,
  evaluateProposalReadiness,
  evaluateServiceTicketReadiness,
  evaluateShiftPublishReadiness,
  evaluateWorkOrderReadiness,
  isMeaningfulText,
  isValidEmail,
  isValidPhone,
  resolveContactHierarchy,
} from "../lib/operational-readiness.ts";

describe("REQ-CL-13 — Centralized Operational Readiness Policy", () => {
  it("rejects whitespace-only and placeholder text", () => {
    assert.equal(isMeaningfulText(""), false);
    assert.equal(isMeaningfulText("   "), false);
    assert.equal(isMeaningfulText("TBD"), false);
    assert.equal(isMeaningfulText("N/A"), false);
    assert.equal(isMeaningfulText("---"), false);
    assert.equal(isMeaningfulText("Test"), false);
    assert.equal(isMeaningfulText("Swap faulty door reader"), true);
    assert.equal(isMeaningfulText("GA", 2), true);
  });

  it("validates phone numbers and emails accurately", () => {
    assert.equal(isValidPhone("706-555-0142"), true);
    assert.equal(isValidPhone("(404) 555-1299"), true);
    assert.equal(isValidPhone("000-000-0000"), false);
    assert.equal(isValidPhone("12345"), false);
    assert.equal(isValidEmail("jason@banks.k12.ga.us"), true);
    assert.equal(isValidEmail("not-an-email"), false);
  });

  it("C01-C03: enforces active customer POC and contact method", () => {
    assert.equal(evaluateCustomerReadiness({ name: "Banks County BOE", contactName: "", contactPhone: "706-555-0199" }).ready, false);
    assert.equal(evaluateCustomerReadiness({ name: "Banks County BOE", contactName: "Jason McNabb", contactPhone: "", contactEmail: "" }).ready, false);
    assert.equal(evaluateCustomerReadiness({ name: "Banks County BOE", contactName: "Jason McNabb", contactPhone: "706-555-0199" }).ready, true);
    assert.equal(evaluateCustomerReadiness({ name: "Banks County BOE", contactName: "Jason McNabb", contactEmail: "jmcnabb@banks.k12.ga.us" }).ready, true);
  });

  it("REQ-CL-13A: resolves 4-tier contact hierarchy without mixing unrelated people", () => {
    const resolved = resolveContactHierarchy({
      explicit: { name: "Site Override", phone: "706-555-9999" },
      location: { name: "Location Lead", phone: "706-555-2222" },
      customer: { name: "Corporate Billing", email: "ap@corp.com" },
    });
    assert.equal(resolved.source, "assignment");
    assert.equal(resolved.name, "Site Override");
    assert.equal(resolved.phone, "706-555-9999");
    assert.equal(resolved.email, "");

    // Incomplete explicit onsite contact must NOT inherit corporate billing's email!
    const incompleteExplicit = resolveContactHierarchy({
      explicit: { name: "Bob the Foreman", phone: "", email: "" },
      customer: { name: "Corporate Billing", email: "ap@corp.com" },
    });
    assert.equal(incompleteExplicit.complete, false);
    assert.equal(incompleteExplicit.name, "Bob the Foreman");
    assert.equal(incompleteExplicit.email, "");

    // Same person across layers MAY combine phone + email
    const samePerson = resolveContactHierarchy({
      explicit: { name: "Principal Smith", phone: "706-555-3333" },
      location: { name: "Principal Smith", email: "smith@school.edu" },
    });
    assert.equal(samePerson.complete, true);
    assert.equal(samePerson.phone, "706-555-3333");
    assert.equal(samePerson.email, "smith@school.edu");

    const fromLoc = resolveContactHierarchy({
      location: { name: "Principal Smith", phone: "706-555-3333" },
      customer: { name: "Corporate Billing", email: "ap@corp.com" },
    });
    assert.equal(fromLoc.source, "location");
    assert.equal(fromLoc.name, "Principal Smith");
    assert.equal(fromLoc.email, "");
  });

  it("S01-S06: service tickets accept structured tasks as actionable work and reject incomplete tickets", () => {
    const missingAll = evaluateServiceTicketReadiness({
      customerId: "c1",
      title: "Camera offline",
      siteAddress: "",
      pocName: "",
      description: "",
    });
    assert.equal(missingAll.ready, false);
    assert.ok(missingAll.missing.length >= 4);

    const withTasksOnly = evaluateServiceTicketReadiness({
      customerId: "c1",
      siteAddress: "712 Thompson St, Homer, GA 30547",
      title: "Main Lobby Reader Down",
      pocName: "Jason McNabb",
      pocPhone: "706-555-0142",
      description: "",
      tasks: ["Test Wiegand wiring at panel", "Replace faulty proximity reader"],
    });
    assert.equal(withTasksOnly.ready, true);
  });

  it("D01-D05 & D12-D13: blocks Connecteam title-only shifts, allows complete shifts, tentative drafts, and internal activities", () => {
    // Connecteam failure: title + tech only, published
    const connecteamFail = evaluateShiftPublishReadiness({
      assignmentType: "project",
      confirmationStatus: "confirmed",
      startTime: "08:00",
      endTime: "16:00",
      assignedUserCount: 1,
    });
    assert.equal(connecteamFail.ready, false);
    assert.ok(connecteamFail.missing.includes("Physical service address"));
    assert.ok(connecteamFail.missing.includes("Point-of-contact name"));

    // Complete published shift
    const completeShift = evaluateShiftPublishReadiness({
      assignmentType: "project",
      confirmationStatus: "confirmed",
      siteAddress: "712 Thompson St, Homer, GA 30547",
      pocName: "Jason McNabb",
      pocPhone: "706-555-0142",
      tasks: ["Pull cable C17 to DMARC Location"],
      startTime: "08:00",
      endTime: "16:00",
      assignedUserCount: 2,
    });
    assert.equal(completeShift.ready, true);

    // Tentative planning draft allowed without full dispatch info
    const draftShift = evaluateShiftPublishReadiness({
      assignmentType: "project",
      confirmationStatus: "tentative",
      startTime: "08:00",
      endTime: "16:00",
      assignedUserCount: 1,
    });
    assert.equal(draftShift.ready, true);

    // Internal warehouse/training shift does not require customer/site info
    const internalOk = evaluateShiftPublishReadiness({
      assignmentType: "warehouse",
      confirmationStatus: "confirmed",
      startTime: "08:00",
      endTime: "12:00",
      assignedUserCount: 1,
    });
    assert.equal(internalOk.ready, true);

    // Internal shift cannot smuggle a customer project_id
    const internalBypass = evaluateShiftPublishReadiness({
      assignmentType: "shop",
      confirmationStatus: "confirmed",
      projectId: "proj-123",
      startTime: "08:00",
      endTime: "12:00",
      assignedUserCount: 1,
    });
    assert.equal(internalBypass.ready, false);
  });

  it("P01-P02 & S09-S10: validates proposal and direct work order readiness", () => {
    assert.equal(
      evaluateProposalReadiness({
        customerId: "c1",
        title: "Access Control Upgrade",
        siteAddress: "100 Main St, Atlanta, GA",
        pocName: "Dana Brooks",
        pocEmail: "dana@example.com",
        scope: "Install 4 card readers and door controllers",
      }).ready,
      true,
    );
    assert.equal(
      evaluateWorkOrderReadiness({
        siteName: "Main Office",
        siteAddress: "100 Main St, Atlanta, GA",
        pocName: "Dana Brooks",
        pocPhone: "404-555-0188",
        scope: "Replace NVR hard drives",
      }).ready,
      true,
    );
  });
});
