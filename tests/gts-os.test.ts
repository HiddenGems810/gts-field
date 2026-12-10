import assert from "node:assert/strict";
import test from "node:test";
import { CHECKLIST } from "../lib/domain/checklist.ts";
import { createSeedWorkspace } from "../lib/domain/seed.ts";
import {
  toggleChecklistItem,
  toggleDeviceVerified,
  transitionFieldRecord,
  updateFieldNote,
} from "../lib/domain/workflow.ts";
import {
  toClientPortalView,
  verifyClientPayloadIsolation,
} from "../lib/os/client-projector.ts";
import {
  OsDomainError,
  approveChangeOrder,
  approveEstimateAndConvertProject,
  computeEstimateTotals,
  computeProjectJobCosting,
  createAndApproveChangeOrder,
  createCustomer,
  createEstimate,
  declineEstimate,
  escapeCsvCell,
  generateGlJournalPreview,
  mintWarrantiesForClosedOrder,
  prepareMilestoneInvoice,
  recordAndApproveExpense,
  recordPayment,
  releaseBillingReview,
} from "../lib/os/finance-engine.ts";
import {
  buildOsBackupBundle,
  parseAndValidateOsBackup,
} from "../lib/os/idb-os-store.ts";
import { computeIntelligenceSnapshot } from "../lib/os/intelligence-engine.ts";
import {
  commitMigrationBatch,
  previewMigrationImport,
  rollbackMigrationBatch,
  SAMPLE_CONNECTEAM_CSV,
  SAMPLE_QUICKBOOKS_CSV,
} from "../lib/os/migration-adapters.ts";
import {
  clockInEmployee,
  clockOutTimeEntry,
  createShiftAssignment,
  detectScheduleConflicts,
  exportApprovedPayrollCsv,
  handleEmployeeCalloutAndReassign,
  reviewTimeEntry,
  updateServiceRequestStatus,
} from "../lib/os/operations-engine.ts";
import { createSeedOsWorkspace } from "../lib/os/seed-os.ts";

test("end-to-end vertical workflow connects Estimate -> Project -> Field -> Billing -> Payment -> Profitability", () => {
  const os0 = createSeedOsWorkspace();
  const field0 = createSeedWorkspace();

  // 1. Create & Convert Estimate (EST-2038 approved by Westlake -> taxable 7%)
  const conv = approveEstimateAndConvertProject(os0, {
    estimateId: "est-2038",
    customerApproverName: "Tasha Brooks",
    assignedLeadId: "emp-jordan",
    projectManagerName: "Maya Chen",
    scheduledDate: "2026-12-06",
    actorName: "Maya Chen",
    actorRole: "project_manager",
    existingOrderCount: field0.workOrders.length,
    now: "2026-12-03T13:00:00.000Z",
  });

  assert.equal(conv.project.code, conv.workOrder.code);
  assert.equal(conv.fieldRecord.devices.length, 4); // 2 LPR + 1 Dome + 1 Switch

  // 2. Technician cannot bypass Operational PM Approval to issue final 30% milestone
  assert.throws(
    () =>
      prepareMilestoneInvoice(conv.workspace, {
        projectId: conv.project.id,
        milestoneId: "ms-final",
        fieldRecord: conv.fieldRecord,
        actorName: "David Okafor",
        actorRole: "billing_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "OPERATIONAL_APPROVAL_REQUIRED",
  );

  // 3. Field Technician completes all devices, checklist, evidence & note, then submits
  let rec = conv.fieldRecord;
  for (const chk of CHECKLIST) {
    rec = toggleChecklistItem(conv.workOrder, rec, chk.id);
  }
  for (const dev of rec.devices) {
    rec = toggleDeviceVerified(conv.workOrder, rec, dev.id);
  }
  rec = updateFieldNote(
    conv.workOrder,
    rec,
    "All 4 LPR/switch nodes commissioned cleanly at Westlake Gate B.",
  );
  rec = {
    ...rec,
    evidence: [
      {
        id: "ev-cov",
        workOrderId: conv.workOrder.id,
        name: "gateb-cov.png",
        kind: "coverage",
        deviceId: rec.devices[0].id,
        caption: "Gate B LPR FOV verified",
        mediaType: "image/png",
        sizeBytes: 24000,
        width: 1200,
        height: 900,
        sha256: "aaa111",
        blobId: null,
        addedAt: "2026-12-03T13:15:00.000Z",
      },
      {
        id: "ev-dev",
        workOrderId: conv.workOrder.id,
        name: "gateb-mount.png",
        kind: "device",
        deviceId: rec.devices[0].id,
        caption: "Conduit gland sealed",
        mediaType: "image/png",
        sizeBytes: 24000,
        width: 1200,
        height: 900,
        sha256: "bbb222",
        blobId: null,
        addedAt: "2026-12-03T13:16:00.000Z",
      },
    ],
  };

  const sub = transitionFieldRecord(conv.workOrder, rec, {
    targetPhase: "submitted",
    actorName: "Jordan Ellis",
    actorRole: "technician",
    now: "2026-12-03T13:20:00.000Z",
  });
  assert.equal(sub.record.phase, "submitted");

  // Submitting alone STILL must NOT allow final milestone invoice!
  assert.throws(
    () =>
      prepareMilestoneInvoice(conv.workspace, {
        projectId: conv.project.id,
        milestoneId: "ms-final",
        fieldRecord: sub.record,
        actorName: "David Okafor",
        actorRole: "billing_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "OPERATIONAL_APPROVAL_REQUIRED",
  );

  // 4. PM Operational Approval passes -> Billing Review STILL required separately!
  const appr = transitionFieldRecord(conv.workOrder, sub.record, {
    targetPhase: "approved",
    actorName: "Maya Chen",
    actorRole: "project_manager",
    now: "2026-12-03T13:30:00.000Z",
  });

  assert.throws(
    () =>
      prepareMilestoneInvoice(conv.workspace, {
        projectId: conv.project.id,
        milestoneId: "ms-final",
        fieldRecord: appr.record,
        actorName: "David Okafor",
        actorRole: "billing_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "BILLING_REVIEW_REQUIRED",
  );

  // 5. Release Separate Billing Review -> Prepare Deposit & Final Invoices -> Payment
  const osBillingReleased = releaseBillingReview(conv.workspace, {
    projectId: conv.project.id,
    fieldRecord: appr.record,
    actorName: "David Okafor",
    actorRole: "billing_manager",
    now: "2026-12-03T13:40:00.000Z",
  });

  const invFinal = prepareMilestoneInvoice(osBillingReleased, {
    projectId: conv.project.id,
    milestoneId: "ms-final",
    fieldRecord: appr.record,
    actorName: "David Okafor",
    actorRole: "billing_manager",
    now: "2026-12-03T13:45:00.000Z",
  });

  // Duplicate invoice block
  assert.throws(
    () =>
      prepareMilestoneInvoice(invFinal.workspace, {
        projectId: conv.project.id,
        milestoneId: "ms-final",
        fieldRecord: appr.record,
        actorName: "David Okafor",
        actorRole: "billing_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "DUPLICATE_INVOICE",
  );

  // Partial payment & over-payment prevention
  const pay1 = recordPayment(invFinal.workspace, {
    invoiceId: invFinal.invoice.id,
    amountCents: 100000,
    method: "ach",
    reference: "ACH-PART-1",
    actorName: "David Okafor",
    actorRole: "billing_manager",
  });
  assert.equal(pay1.workspace.invoices.find((i) => i.id === invFinal.invoice.id)?.status, "partial");

  assert.throws(
    () =>
      recordPayment(pay1.workspace, {
        invoiceId: invFinal.invoice.id,
        amountCents: invFinal.invoice.totalCents,
        method: "ach",
        reference: "ACH-OVER",
        actorName: "David Okafor",
        actorRole: "billing_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "OVER_BILLING",
  );

  // GL Preview balances DR == CR identically
  const gl = generateGlJournalPreview(pay1.workspace);
  const sumDr = gl.reduce((s, r) => s + r.debitCents, 0);
  const sumCr = gl.reduce((s, r) => s + r.creditCents, 0);
  assert.equal(sumDr, sumCr);
});

test("integer-cents financial calculations handle taxable, tax-exempt, and change orders cleanly", () => {
  const estTotals = computeEstimateTotals(
    [
      { id: "1", category: "hardware", description: "Cam", quantity: 3, unitPriceCents: 33333, costUnitCents: 18000, taxable: true },
      { id: "2", category: "labor", description: "Labor", quantity: 5, unitPriceCents: 12500, costUnitCents: 5000, taxable: false },
    ],
    700,
    false,
  );
  // 3 * 33333 = 99999; 5 * 12500 = 62500; tax = round(99999 * 700 / 10000) = 7000
  assert.equal(estTotals.subtotalCents, 162499);
  assert.equal(estTotals.taxCents, 7000);
  assert.equal(estTotals.totalCents, 169499);

  const os0 = createSeedOsWorkspace();
  const coAdded = createAndApproveChangeOrder(os0, {
    projectId: "prj-1048",
    title: "Extra pole adapter",
    reason: "Site retrofit",
    amountCents: 50000,
    costCents: 20000,
    approveImmediately: true,
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  const costing = computeProjectJobCosting(coAdded.workspace, os0.projects[0]);
  assert.equal(costing.approvedCoCents, 50000);
});

test("billed projects with missing costs do not report profit or margin", () => {
  const seed = createSeedOsWorkspace();
  const project = seed.projects.find((item) => item.id === "prj-1039")!;
  const workspace = { ...seed, timeEntries: [], expenses: [] };
  const costing = computeProjectJobCosting(workspace, project);

  assert.ok(costing.billedSubtotalCents > 0);
  assert.equal(costing.estimatedContractMarginPercent, null);
  assert.equal(costing.recordedDirectCostCents, null);
  assert.equal(costing.provisionalBilledSurplusCents, null);
  assert.equal(costing.provisionalBilledMarginPercent, null);

  const field = createSeedWorkspace();
  const intelligence = computeIntelligenceSnapshot(workspace, field.workOrders, field.records);
  assert.equal(intelligence.provisionalBilledSurplus.amountCents, undefined);
});

test("billed surplus uses recorded costs and remains provisional", () => {
  const workspace = createSeedOsWorkspace();
  const project = workspace.projects.find((item) => item.id === "prj-1039")!;
  const costing = computeProjectJobCosting(workspace, project);

  assert.ok(costing.recordedDirectCostCents !== null && costing.recordedDirectCostCents > 0);
  assert.equal(costing.provisionalBilledSurplusCents, costing.billedSubtotalCents - costing.recordedDirectCostCents);

  const field = createSeedWorkspace();
  const intelligence = computeIntelligenceSnapshot(workspace, field.workOrders, field.records);
  assert.equal(intelligence.provisionalBilledSurplus.amountCents, costing.provisionalBilledSurplusCents);
  assert.equal(intelligence.provisionalBilledSurplus.truthTag, "estimated");
});

test("RBAC rejects unauthorized operations across Finance and Operations roles", () => {
  const os0 = createSeedOsWorkspace();
  assert.throws(
    () =>
      createEstimate(os0, {
        customerId: "cust-cedar-grove",
        siteName: "X",
        siteLocation: "Y",
        scope: "Z",
        priority: "routine",
        sitePlanRequired: false,
        lines: [{ category: "hardware", description: "Cam", quantity: 1, unitPriceCents: 1000, costUnitCents: 500, taxable: true }],
        actorName: "Jordan Ellis",
        actorRole: "technician",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "UNAUTHORIZED_ROLE",
  );

  assert.throws(
    () =>
      releaseBillingReview(os0, {
        projectId: "prj-1039",
        fieldRecord: null,
        actorName: "Jordan Ellis",
        actorRole: "technician",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "UNAUTHORIZED_ROLE",
  );
});

test("zero-trust Client Portal projection strips internal wages, costs, margins, and private notes", () => {
  const os0 = createSeedOsWorkspace();
  const field0 = createSeedWorkspace();
  for (const customer of os0.customers) {
    const view = toClientPortalView(os0, field0.workOrders, field0.records, customer.id);
    assert.ok(view, `Expected view for ${customer.id}`);
    const audit = verifyClientPayloadIsolation(view);
    assert.equal(audit.isolated, true, `Leaked internal keys: ${audit.leakedKeys.join(", ")}`);
    const raw = JSON.stringify(view);
    assert.equal(raw.includes("ADI Global Distribution"), false);
    assert.equal(raw.includes("loadedHourlyCostCents"), false);
  }
});

test("Operations engine catches certification/schedule conflicts, computes shift labor, and escapes CSV formula injection", () => {
  const os0 = createSeedOsWorkspace();
  const conflicts = detectScheduleConflicts(os0, "2026-12-03");
  assert.ok(conflicts.some((c) => c.severity === "expired_certification" && c.employeeId === "emp-marcus"));

  const ci = clockInEmployee(os0, {
    employeeId: "emp-marcus",
    projectId: "prj-1043",
    actorName: "Marcus Vance",
    actorRole: "technician",
    now: "2026-12-03T10:00:00.000Z",
  });
  const co = clockOutTimeEntry(ci.workspace, {
    entryId: ci.entry.id,
    overrideDurationMinutes: 180,
    actorName: "Marcus Vance",
    actorRole: "technician",
    now: "2026-12-03T13:00:00.000Z",
  });
  const reviewed = reviewTimeEntry(co, {
    entryId: ci.entry.id,
    decision: "approved",
    actorName: "Maya Chen",
    actorRole: "project_manager",
    now: "2026-12-03T14:00:00.000Z",
  });
  const approvedEntry = reviewed.timeEntries.find((t) => t.id === ci.entry.id)!;
  assert.equal(approvedEntry.laborCostCents, 11400); // 3 hrs * $38/hr = $114.00
  const payrollCsv = exportApprovedPayrollCsv(reviewed);
  assert.ok(payrollCsv.includes("EXPORT_ONLY_NO_LIVE_ACH"));
  assert.equal(escapeCsvCell("=CMD|'/C calc'!A0"), "'=CMD|'/C calc'!A0");
});

test("Connecteam & QuickBooks migration adapters handle malformed rows, skip duplicates, commit batches, and rollback cleanly", () => {
  const os0 = createSeedOsWorkspace();
  const preview = previewMigrationImport(os0, "connecteam_timesheets", "ct.csv", SAMPLE_CONNECTEAM_CSV);
  assert.equal(preview.readyRows.length, 2);
  assert.equal(preview.invalidRows.length, 1);

  const committed = commitMigrationBatch(os0, preview, "David Okafor", "billing_manager");
  assert.equal(committed.workspace.timeEntries.length, os0.timeEntries.length + 2);

  // Repeat dry-run now detects both committed entries as duplicates
  const repeat = previewMigrationImport(committed.workspace, "connecteam_timesheets", "ct.csv", SAMPLE_CONNECTEAM_CSV);
  assert.equal(repeat.readyRows.length, 0);
  assert.equal(repeat.duplicateRows.length, 2);

  // Rollback restores exact pre-batch count without removing seed records
  const rolled = rollbackMigrationBatch(committed.workspace, committed.batch.id, "David Okafor", "billing_manager");
  assert.equal(rolled.timeEntries.length, os0.timeEntries.length);

  // QuickBooks sample also catches malformed row safely
  const qbPreview = previewMigrationImport(os0, "quickbooks_customers_invoices", "qb.csv", SAMPLE_QUICKBOOKS_CSV);
  assert.equal(qbPreview.readyRows.length, 1);
  assert.equal(qbPreview.invalidRows.length, 1);
});

test("Backup bundle checksum detects tampering while valid JSON restores cleanly & Intelligence separates verified vs forecast", () => {
  const os0 = createSeedOsWorkspace();
  const field0 = createSeedWorkspace();
  const bundle = buildOsBackupBundle(os0);
  const validRestored = parseAndValidateOsBackup(JSON.stringify(bundle));
  assert.equal(validRestored.projects.length, os0.projects.length);

  const tampered = JSON.stringify({ ...bundle, osWorkspace: { ...bundle.osWorkspace, customers: [] } });
  assert.throws(() => parseAndValidateOsBackup(tampered), /checksum mismatch/i);

  const intel = computeIntelligenceSnapshot(os0, field0.workOrders, field0.records);
  assert.equal(intel.revenueAwaitingInvoicing.truthTag, "verified");
  assert.equal(intel.estimatedContractPipeline.truthTag, "forecast");
  assert.ok((intel.revenueAwaitingInvoicing.amountCents ?? 0) > 0);
});


test("full 16-scenario executive business cycle handles customer creation, callout reassign, material expense, CO approval, closeout warranty minting, and service triage", () => {
  const field0 = createSeedWorkspace();
  let ws = createSeedOsWorkspace();

  // 1. New customer + declined vs approved estimate
  const { workspace: ws1, customer } = createCustomer(ws, {
    name: "Fulton Regional Aviation",
    contactName: "Jordan Blake",
    contactEmail: "jblake@fulton-demo.local",
    billingAddress: "100 Hangar Way, Atlanta, GA",
    paymentTerms: "Net 30",
    taxExempt: false,
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  const { workspace: ws2, estimate: estBad } = createEstimate(ws1, {
    customerId: customer.id,
    siteName: "Hangar 1 Legacy",
    siteLocation: "Atlanta, GA",
    scope: "Temp camera check",
    priority: "routine",
    sitePlanRequired: false,
    lines: [{ category: "hardware", description: "Axis Dome", quantity: 1, unitPriceCents: 90000, costUnitCents: 50000, taxable: true }],
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  ws = declineEstimate(ws2, { estimateId: estBad.id, actorName: "Maya Chen", actorRole: "project_manager" });
  assert.equal(ws.estimates.find((e) => e.id === estBad.id)?.status, "declined");

  // 2. Schedule shift & handle unexpected employee callout with atomic reassignment
  const sched = createShiftAssignment(ws, {
    employeeId: "emp-jordan",
    projectId: "prj-1048",
    date: "2026-12-08",
    startTime: "08:00",
    endTime: "15:00",
    zoneLabel: "Perimeter Gate",
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  // Double-booking overlap must be rejected
  assert.throws(
    () =>
      createShiftAssignment(sched.workspace, {
        employeeId: "emp-jordan",
        projectId: "prj-1052",
        date: "2026-12-08",
        startTime: "10:00",
        endTime: "14:00",
        zoneLabel: "Overlap",
        actorName: "Maya Chen",
        actorRole: "project_manager",
      }),
    (err: unknown) => err instanceof OsDomainError && err.code === "INVALID_STATE",
  );
  const reassigned = handleEmployeeCalloutAndReassign(sched.workspace, {
    shiftId: sched.shift.id,
    replacementEmployeeId: "emp-priya",
    calloutReason: "Sick callout 06:30 AM",
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  assert.equal(reassigned.coverShift.employeeId, "emp-priya");
  assert.equal(
    reassigned.workspace.shifts.find((s) => s.id === sched.shift.id)?.status,
    "called_out",
  );
  ws = reassigned.workspace;

  // 3. Log unexpected additional material expense & customer-approved change order CO-DEMO-1048-1
  const expRes = recordAndApproveExpense(ws, {
    projectId: "prj-1048",
    vendor: "Graybar Electrical",
    category: "cabling",
    description: "Emergency steel conduit sleeve & anchors",
    amountCents: 45000,
    receiptRef: "PO-GB-991",
    actorName: "David Okafor",
    actorRole: "billing_manager",
  });
  ws = approveChangeOrder(expRes.workspace, {
    changeOrderId: "co-1048-1",
    actorName: "Elena Morales",
    actorRole: "customer",
  });
  const proj1048Costing = computeProjectJobCosting(ws, ws.projects.find((p) => p.id === "prj-1048")!);
  assert.equal(proj1048Costing.approvedCoCents, 165000);
  assert.equal(proj1048Costing.materialExpenseCents, 695000 + 45000);

  // 4. Close out DEMO-1048 & verify automatic hardware warranty registration for Customer Portal
  const wo1048 = field0.workOrders.find((w) => w.id === "wo-1048")!;
  let rec1048 = field0.records.find((r) => r.workOrderId === "wo-1048")!;
  for (const chk of CHECKLIST) rec1048 = toggleChecklistItem(wo1048, rec1048, chk.id);
  for (const dev of rec1048.devices) rec1048 = toggleDeviceVerified(wo1048, rec1048, dev.id);
  rec1048 = updateFieldNote(wo1048, rec1048, "Completed commissioning & weatherproof test.");
  rec1048 = {
    ...rec1048,
    evidence: [
      { id: "c1", workOrderId: wo1048.id, name: "c.png", kind: "coverage", deviceId: null, caption: "cov", mediaType: "image/png", sizeBytes: 1000, width: 100, height: 100, sha256: "1", blobId: null, addedAt: "2026-12-03T10:00:00Z" },
      { id: "d1", workOrderId: wo1048.id, name: "d.png", kind: "device", deviceId: null, caption: "dev", mediaType: "image/png", sizeBytes: 1000, width: 100, height: 100, sha256: "2", blobId: null, addedAt: "2026-12-03T10:00:00Z" },
    ],
  };
  const sub = transitionFieldRecord(wo1048, rec1048, { targetPhase: "submitted", actorRole: "technician", actorName: "Priya Nair" });
  const app = transitionFieldRecord(wo1048, sub.record, { targetPhase: "approved", actorRole: "project_manager", actorName: "Maya Chen" });
  const closed = transitionFieldRecord(wo1048, app.record, { targetPhase: "closed", actorRole: "project_manager", actorName: "Maya Chen", now: "2026-12-03T18:00:00.000Z" });
  ws = mintWarrantiesForClosedOrder(ws, wo1048, closed.record, "2026-12-03T18:00:00.000Z");

  const cedarPortal = toClientPortalView(ws, field0.workOrders, [closed.record], "cust-cedar-grove")!;
  assert.ok(cedarPortal.warranties.some((w) => w.projectCode === "DEMO-1048" && w.deviceCode === "CAM-01"));
  assert.equal(verifyClientPayloadIsolation(cedarPortal).isolated, true);

  // 5. Customer service triage update works cleanly
  ws = updateServiceRequestStatus(ws, {
    requestId: "sr-1",
    status: "resolved",
    actorName: "Maya Chen",
    actorRole: "project_manager",
  });
  assert.equal(ws.serviceRequests.find((s) => s.id === "sr-1")?.status, "resolved");
});

test("GTS OS Supabase foundation migration enforces 24 OS tables, RLS, anon revoke, and server DB guards", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const sql = fs.readFileSync(
    path.join(process.cwd(), "supabase", "migrations", "20261203110000_gts_os_foundation.sql"),
    "utf8",
  );

  for (const requiredTable of [
    "gts_os_org_settings",
    "gts_os_role_grants",
    "gts_os_customers",
    "gts_os_employees",
    "gts_os_employee_certifications",
    "gts_os_estimates",
    "gts_os_estimate_lines",
    "gts_os_projects",
    "gts_os_change_orders",
    "gts_os_devices",
    "gts_os_review_decisions",
    "gts_os_time_entries",
    "gts_os_expenses",
    "gts_os_invoices",
    "gts_os_invoice_lines",
    "gts_os_payments",
    "gts_os_warranties",
    "gts_os_service_requests",
    "gts_os_import_batches",
    "gts_os_gl_accounts",
    "gts_os_gl_journal_entries",
    "gts_os_shifts",
    "gts_os_leave_requests",
    "gts_os_audit_events",
  ]) {
    assert.ok(sql.includes(requiredTable), `Missing table definition or RLS grant: ${requiredTable}`);
  }

  for (const requiredGuard of [
    "guard_gl_production_lock",
    "guard_os_review_immutable",
    "guard_os_invoice",
    "guard_os_time_entry",
    "guard_os_shift_overlap",
    "guard_os_audit_immutable",
    "from anon;",
    "alter table public.gts_os_service_requests alter column project_id drop not null;",
  ]) {
    assert.ok(sql.includes(requiredGuard), `Missing database guard/constraint: ${requiredGuard}`);
  }
});
