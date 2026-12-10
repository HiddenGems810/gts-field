import { createDefaultDevicesForOrder } from "../domain/seed.ts";
import { CHECKLIST } from "../domain/checklist.ts";
import { createEmptyRecord } from "../domain/workflow.ts";
import type {
  DeviceVerification,
  FieldRecord,
  WorkOrder,
} from "../domain/types.ts";
import {
  OS_ROLE_PERMISSIONS,
  type ChangeOrderRecord,
  type CustomerRecord,
  type EstimateLine,
  type EstimateRecord,
  type ExpenseRecord,
  type GtsOsWorkspace,
  type InvoiceLine,
  type InvoiceRecord,
  type JournalEntryPreview,
  type MilestoneDefinition,
  type OsAuditEvent,
  type OsPermission,
  type OsRole,
  type PaymentRecord,
  type ProjectRecord,
  type WarrantyRecord,
} from "./types.ts";

export class OsDomainError extends Error {
  readonly code:
    | "UNAUTHORIZED_ROLE"
    | "INVALID_STATE"
    | "OPERATIONAL_APPROVAL_REQUIRED"
    | "BILLING_REVIEW_REQUIRED"
    | "DUPLICATE_INVOICE"
    | "OVER_BILLING"
    | "VALIDATION_FAILED"
    | "GL_LOCKED_PRODUCTION";

  constructor(code: OsDomainError["code"], message: string) {
    super(message);
    this.name = "OsDomainError";
    this.code = code;
  }
}

export function assertOsPermission(role: OsRole, permission: OsPermission): void {
  const allowed = OS_ROLE_PERMISSIONS[role];
  if (!allowed.includes(permission)) {
    throw new OsDomainError(
      "UNAUTHORIZED_ROLE",
      `Role "${role}" is not permitted to perform "${permission}".`,
    );
  }
}

export function formatUsdFromCents(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${negative ? "-" : ""}$${dollars.toLocaleString("en-US")}.${String(rem).padStart(2, "0")}`;
}

export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  const raw = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(neutralized) ? `"${neutralized.replace(/"/g, '""')}"` : neutralized;
}

export function computeEstimateTotals(lines: EstimateLine[], taxRateBps: number, taxExempt = false) {
  let subtotalCents = 0;
  let taxableCents = 0;
  let internalCostCents = 0;

  for (const line of lines) {
    const qty = Math.max(0, Number.isFinite(line.quantity) ? line.quantity : 0);
    const unit = Math.max(0, Math.round(line.unitPriceCents));
    const costUnit = Math.max(0, Math.round(line.costUnitCents));
    const lineAmount = Math.round(qty * unit);
    subtotalCents += lineAmount;
    internalCostCents += Math.round(qty * costUnit);
    if (line.taxable && !taxExempt) {
      taxableCents += lineAmount;
    }
  }

  const effectiveBps = taxExempt ? 0 : Math.max(0, Math.round(taxRateBps));
  const taxCents = Math.round((taxableCents * effectiveBps) / 10000);
  const totalCents = subtotalCents + taxCents;

  return { subtotalCents, taxCents, totalCents, internalCostCents };
}

export function computeAuthorizedContractCents(
  project: ProjectRecord,
  changeOrders: ChangeOrderRecord[],
  customerTaxExempt = false,
) {
  const approvedCoCents = changeOrders
    .filter((co) => co.projectId === project.id && co.status === "approved")
    .reduce((sum, co) => sum + co.amountCents, 0);

  const subtotalCents = project.contractBaseCents + approvedCoCents;
  const taxCents = customerTaxExempt
    ? 0
    : Math.round((subtotalCents * Math.max(0, project.taxRateBps)) / 10000);
  return {
    baseCents: project.contractBaseCents,
    approvedCoCents,
    subtotalCents,
    taxCents,
    authorizedTotalCents: subtotalCents + taxCents,
  };
}

export function computeProjectJobCosting(
  workspace: GtsOsWorkspace,
  project: ProjectRecord,
) {
  const projectInvoices = workspace.invoices.filter(
    (inv) => inv.projectId === project.id && inv.status !== "void",
  );
  const projectExpenses = workspace.expenses.filter(
    (exp) => exp.projectId === project.id && exp.approved,
  );
  const approvedTime = workspace.timeEntries.filter(
    (t) => t.projectId === project.id && t.status === "approved",
  );
  const pendingTime = workspace.timeEntries.filter(
    (t) => t.projectId === project.id && (t.status === "submitted" || t.status === "active" || t.status === "on_break"),
  );
  const customer = workspace.customers.find((c) => c.id === project.customerId);
  const contract = computeAuthorizedContractCents(
    project,
    workspace.changeOrders,
    customer?.taxExempt ?? false,
  );

  const billedSubtotalCents = projectInvoices
    .filter((inv) => inv.status !== "draft")
    .reduce((sum, inv) => sum + inv.subtotalCents, 0);
  const billedTotalCents = projectInvoices
    .filter((inv) => inv.status !== "draft")
    .reduce((sum, inv) => sum + inv.totalCents, 0);
  const collectedCents = projectInvoices.reduce((sum, inv) => sum + inv.paidCents, 0);
  const arBalanceCents = projectInvoices
    .filter((inv) => inv.status === "issued" || inv.status === "partial")
    .reduce((sum, inv) => sum + inv.balanceCents, 0);

  const approvedLaborCostCents = approvedTime.reduce((sum, t) => sum + t.laborCostCents, 0);
  const pendingLaborCostCents = pendingTime.reduce((sum, t) => sum + t.laborCostCents, 0);
  const materialExpenseCents = projectExpenses.reduce((sum, e) => sum + e.amountCents, 0);

  const approvedCostCents = approvedLaborCostCents + materialExpenseCents;
  const recordedDirectCostCents = approvedCostCents > 0 ? approvedCostCents : null;
  const provisionalBilledSurplusCents =
    recordedDirectCostCents !== null && billedSubtotalCents > 0
      ? billedSubtotalCents - recordedDirectCostCents
      : null;
  const provisionalBilledMarginPercent =
    provisionalBilledSurplusCents === null
      ? null
      : Math.round((provisionalBilledSurplusCents / billedSubtotalCents) * 100);
  const estimatedContractMarginPercent =
    recordedDirectCostCents !== null && contract.subtotalCents > 0
      ? Math.round(((contract.subtotalCents - recordedDirectCostCents) / contract.subtotalCents) * 100)
      : null;

  return {
    contractBaseCents: contract.baseCents,
    approvedCoCents: contract.approvedCoCents,
    authorizedSubtotalCents: contract.subtotalCents,
    authorizedTotalCents: contract.authorizedTotalCents,
    billedSubtotalCents,
    billedTotalCents,
    collectedCents,
    arBalanceCents,
    unbilledAuthorizedCents: Math.max(0, contract.subtotalCents - billedSubtotalCents),
    approvedLaborMinutes: approvedTime.reduce((sum, t) => sum + t.computedMinutes, 0),
    approvedLaborCostCents,
    pendingLaborCostCents,
    materialExpenseCents,
    recordedDirectCostCents,
    provisionalBilledSurplusCents,
    provisionalBilledMarginPercent,
    estimatedContractMarginPercent,
  };
}

function makeAuditEvent(
  actorName: string,
  actorRole: OsRole,
  domain: OsAuditEvent["domain"],
  action: string,
  entityType: string,
  entityId: string,
  summary: string,
  timestamp: string,
): OsAuditEvent {
  return {
    id: `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp,
    actorName,
    actorRole,
    domain,
    action,
    entityType,
    entityId,
    summary,
  };
}

export function createEstimate(
  workspace: GtsOsWorkspace,
  input: {
    customerId: string;
    siteName: string;
    siteLocation: string;
    scope: string;
    priority: EstimateRecord["priority"];
    sitePlanRequired: boolean;
    lines: Omit<EstimateLine, "id">[];
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): { workspace: GtsOsWorkspace; estimate: EstimateRecord } {
  assertOsPermission(input.actorRole, "manage_estimates");
  const now = input.now ?? new Date().toISOString();
  const siteName = input.siteName.trim();
  const siteLocation = input.siteLocation.trim();
  const scope = input.scope.trim();

  if (!siteName || !siteLocation || !scope || input.lines.length === 0) {
    throw new OsDomainError("VALIDATION_FAILED", "Estimate requires customer, site, scope, and at least one line item.");
  }

  const nextNum = 2040 + workspace.estimates.length + 1;
  const estimate: EstimateRecord = {
    id: `est-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    number: `EST-${nextNum}`,
    customerId: input.customerId,
    siteName,
    siteLocation,
    priority: input.priority,
    scope,
    sitePlanRequired: input.sitePlanRequired,
    status: "sent",
    taxRateBps: workspace.settings.defaultTaxRateBps,
    lines: input.lines.map((line, index) => ({
      ...line,
      id: `el-${Date.now()}-${index + 1}`,
      description: line.description.trim(),
    })),
    milestones: [
      { id: "ms-deposit", label: "Deposit & Equipment Mobilization (30%)", percent: 30, trigger: "estimate_approved", status: "pending", invoiceId: null },
      { id: "ms-roughin", label: "Cabling & Mount Verification (40%)", percent: 40, trigger: "rough_in_verified", status: "pending", invoiceId: null },
      { id: "ms-final", label: "Commissioning & Operational Approval (30%)", percent: 30, trigger: "operational_approval", status: "pending", invoiceId: null },
    ],
    convertedProjectId: null,
    approvedAt: null,
    approvedByCustomer: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };

  const event = makeAuditEvent(
    input.actorName,
    input.actorRole,
    "finance",
    "estimate_created",
    "estimate",
    estimate.id,
    `Created estimate ${estimate.number} for ${estimate.siteName}`,
    now,
  );

  return {
    estimate,
    workspace: {
      ...workspace,
      updatedAt: now,
      estimates: [estimate, ...workspace.estimates],
      auditEvents: [event, ...workspace.auditEvents],
    },
  };
}

export function approveEstimateAndConvertProject(
  workspace: GtsOsWorkspace,
  input: {
    estimateId: string;
    customerApproverName: string;
    assignedLeadId: string;
    projectManagerName: string;
    scheduledDate: string;
    actorName: string;
    actorRole: OsRole;
    existingOrderCount: number;
    now?: string;
  },
): {
  workspace: GtsOsWorkspace;
  project: ProjectRecord;
  workOrder: WorkOrder;
  fieldRecord: FieldRecord;
} {
  assertOsPermission(input.actorRole, "convert_project");
  const now = input.now ?? new Date().toISOString();
  const est = workspace.estimates.find((item) => item.id === input.estimateId);
  if (!est) throw new OsDomainError("VALIDATION_FAILED", "Estimate not found.");
  if (est.status === "converted" && est.convertedProjectId) {
    throw new OsDomainError("INVALID_STATE", `Estimate ${est.number} is already converted to a project.`);
  }
  if (est.status === "declined") {
    throw new OsDomainError("INVALID_STATE", `Estimate ${est.number} was declined.`);
  }

  const customer = workspace.customers.find((c) => c.id === est.customerId);
  const lead = workspace.employees.find((e) => e.id === input.assignedLeadId);
  if (!customer || !lead) {
    throw new OsDomainError("VALIDATION_FAILED", "Valid customer and assigned technician are required.");
  }

  const totals = computeEstimateTotals(est.lines, est.taxRateBps, customer.taxExempt);
  const codeNumber = 1053 + input.existingOrderCount;
  const code = `DEMO-${codeNumber}`;
  const workOrderId = `wo-${codeNumber}`;
  const projectId = `prj-${codeNumber}`;

  const devicePins = [
    { x: 24, y: 24, angle: 45 },
    { x: 76, y: 24, angle: 135 },
    { x: 24, y: 76, angle: -45 },
    { x: 76, y: 76, angle: -135 },
    { x: 50, y: 50, angle: undefined },
  ];

  const hardwareLines = est.lines.filter((line) => line.deviceCategory);
  let seededDevices: DeviceVerification[] = [];
  if (hardwareLines.length > 0) {
    let idx = 0;
    for (const line of hardwareLines) {
      const count = Math.min(4, Math.max(1, Math.round(line.quantity)));
      for (let i = 0; i < count; i += 1) {
        const pin = devicePins[idx % devicePins.length];
        const prefix = line.deviceCodePrefix || (line.deviceCategory === "nvr" ? "NVR" : "CAM");
        const seq = String(idx + 1).padStart(2, "0");
        seededDevices.push({
          id: `${workOrderId}-dev-${idx + 1}`,
          code: `${prefix}-${seq}`,
          name: `${line.description}${count > 1 ? ` #${i + 1}` : ""}`,
          category: line.deviceCategory ?? "camera",
          model: line.deviceModel || line.description,
          zone: line.zone || "Primary Zone",
          mountType: line.deviceCategory === "nvr" ? "Locked MDF enclosure" : "Weatherproof wall bracket",
          ipOrChannel: line.deviceCategory === "nvr" ? "VLAN 40 · 10.40.20.10" : `CH-${seq} · 10.40.20.${101 + idx}`,
          cableLabel: `${code}-${prefix}-${seq}`,
          verified: false,
          verifiedAt: null,
          note: "",
          planX: pin.x,
          planY: pin.y,
          fovAngle: pin.angle,
        });
        idx += 1;
      }
    }
  } else {
    seededDevices = createDefaultDevicesForOrder(code);
  }

  const workOrder: WorkOrder = {
    id: workOrderId,
    code,
    siteName: est.siteName,
    siteLocation: est.siteLocation,
    clientLabel: customer.name,
    priority: est.priority,
    scope: est.scope,
    assignedTech: lead.name,
    projectManager: input.projectManagerName.trim() || "Maya Chen",
    scheduledFor: input.scheduledDate,
    sitePlanRequired: est.sitePlanRequired,
    sitePlans: est.sitePlanRequired
      ? [
          {
            id: `${workOrderId}-plan-1`,
            revision: "Rev 01",
            fileName: `${code.toLowerCase()}-coverage-rev01.pdf`,
            mediaType: "application/pdf",
            byteSize: 1843200,
            status: "approved",
            uploadedBy: input.projectManagerName,
            uploadedAt: now,
            approvedBy: input.projectManagerName,
            approvedAt: now,
            notes: `Auto-provisioned from approved estimate ${est.number}`,
          },
        ]
      : [],
    operationalStatus: "active",
    contextInstructions: `Converted from ${est.number} (${input.customerApproverName.trim() || customer.contactName}). Verify ${seededDevices.length} commissioned endpoints.`,
    floorPlan: {
      floorLabel: `${est.siteName.toUpperCase()} · LEVEL 01`,
      outlinePath: "M24 22 H276 V158 H24 Z",
      interiorWallsPath: "M24 90 H148 M148 22 V158 M148 112 H276",
      zones: [
        { label: "PRIMARY ENTRY", x: 40, y: 66 },
        { label: "OPERATIONS HALL", x: 162, y: 66 },
        { label: "MDF / HEAD-END", x: 162, y: 142 },
      ],
    },
    createdAt: now,
  };

  const fieldRecord = createEmptyRecord(workOrderId, seededDevices, now);

  const convertedMilestones: MilestoneDefinition[] = est.milestones.map((m) =>
    m.trigger === "estimate_approved" ? { ...m, status: "ready" } : { ...m },
  );

  const project: ProjectRecord = {
    id: projectId,
    code,
    customerId: est.customerId,
    estimateId: est.id,
    workOrderId,
    siteName: est.siteName,
    siteLocation: est.siteLocation,
    scope: est.scope,
    status: "scheduled",
    assignedLeadId: lead.id,
    projectManagerName: workOrder.projectManager,
    scheduledDate: input.scheduledDate,
    contractBaseCents: totals.subtotalCents,
    taxRateBps: est.taxRateBps,
    milestones: convertedMilestones,
    operationalApprovedAt: null,
    operationalApprovedBy: null,
    billingReviewedAt: null,
    billingReviewedBy: null,
    createdAt: now,
    updatedAt: now,
    version: 1,
  };

  const updatedEstimate: EstimateRecord = {
    ...est,
    status: "converted",
    approvedAt: est.approvedAt ?? now,
    approvedByCustomer: input.customerApproverName.trim() || customer.contactName,
    convertedProjectId: project.id,
    updatedAt: now,
    version: est.version + 1,
  };

  const event = makeAuditEvent(
    input.actorName,
    input.actorRole,
    "finance",
    "estimate_converted_to_project",
    "project",
    project.id,
    `Approved ${est.number} and seeded project ${project.code} with ${seededDevices.length} devices`,
    now,
  );

  return {
    project,
    workOrder,
    fieldRecord,
    workspace: {
      ...workspace,
      updatedAt: now,
      estimates: workspace.estimates.map((item) => (item.id === est.id ? updatedEstimate : item)),
      projects: [project, ...workspace.projects],
      auditEvents: [event, ...workspace.auditEvents],
    },
  };
}

export function approveChangeOrder(
  workspace: GtsOsWorkspace,
  input: {
    changeOrderId: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  if (input.actorRole === "customer") {
    assertOsPermission(input.actorRole, "customer_decide_co");
  } else {
    assertOsPermission(input.actorRole, "approve_change_order");
  }
  const now = input.now ?? new Date().toISOString();
  const co = workspace.changeOrders.find((c) => c.id === input.changeOrderId);
  if (!co) throw new OsDomainError("VALIDATION_FAILED", "Change order not found.");
  if (co.status === "approved") {
    throw new OsDomainError("INVALID_STATE", `Change order ${co.number} is already approved.`);
  }
  if (co.status === "rejected") {
    throw new OsDomainError("INVALID_STATE", `Change order ${co.number} was declined.`);
  }
  const updated: ChangeOrderRecord = {
    ...co,
    status: "approved",
    approvedBy: input.actorName,
    customerApprovedAt: now,
  };
  return {
    ...workspace,
    updatedAt: now,
    changeOrders: workspace.changeOrders.map((item) => (item.id === co.id ? updated : item)),
    auditEvents: [
      makeAuditEvent(
        input.actorName,
        input.actorRole,
        "finance",
        "change_order_approved",
        "change_order",
        co.id,
        `Approved change order ${co.number} (+${formatUsdFromCents(co.amountCents)})`,
        now,
      ),
      ...workspace.auditEvents,
    ],
  };
}

export function rejectChangeOrder(
  workspace: GtsOsWorkspace,
  input: {
    changeOrderId: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  if (input.actorRole === "customer") {
    assertOsPermission(input.actorRole, "customer_decide_co");
  } else {
    assertOsPermission(input.actorRole, "approve_change_order");
  }
  const now = input.now ?? new Date().toISOString();
  const co = workspace.changeOrders.find((c) => c.id === input.changeOrderId);
  if (!co) throw new OsDomainError("VALIDATION_FAILED", "Change order not found.");
  if (co.status === "approved") {
    throw new OsDomainError("INVALID_STATE", `Change order ${co.number} is already approved.`);
  }
  const updated: ChangeOrderRecord = { ...co, status: "rejected" };
  return {
    ...workspace,
    updatedAt: now,
    changeOrders: workspace.changeOrders.map((item) => (item.id === co.id ? updated : item)),
    auditEvents: [
      makeAuditEvent(
        input.actorName,
        input.actorRole,
        "finance",
        "change_order_rejected",
        "change_order",
        co.id,
        `Declined change order ${co.number}`,
        now,
      ),
      ...workspace.auditEvents,
    ],
  };
}

export function createCustomer(
  workspace: GtsOsWorkspace,
  input: {
    name: string;
    contactName: string;
    contactEmail: string;
    billingAddress: string;
    paymentTerms: CustomerRecord["paymentTerms"];
    taxExempt: boolean;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): { workspace: GtsOsWorkspace; customer: CustomerRecord } {
  assertOsPermission(input.actorRole, "manage_estimates");
  const now = input.now ?? new Date().toISOString();
  const cleanName = input.name.trim();
  const cleanEmail = input.contactEmail.trim().toLowerCase();
  if (cleanName.length < 2 || !cleanEmail.includes("@")) {
    throw new OsDomainError("VALIDATION_FAILED", "Provide a customer company name and valid email.");
  }
  if (workspace.customers.some((c) => c.name.toLowerCase() === cleanName.toLowerCase())) {
    throw new OsDomainError("INVALID_STATE", `Customer "${cleanName}" already exists.`);
  }
  const customer: CustomerRecord = {
    id: `cust-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: cleanName,
    contactName: input.contactName.trim() || cleanName,
    contactEmail: cleanEmail,
    billingAddress: input.billingAddress.trim() || "Address pending confirmation",
    paymentTerms: input.paymentTerms,
    taxExempt: input.taxExempt,
    createdAt: now,
  };
  return {
    customer,
    workspace: {
      ...workspace,
      updatedAt: now,
      customers: [customer, ...workspace.customers],
      auditEvents: [
        makeAuditEvent(
          input.actorName,
          input.actorRole,
          "finance",
          "customer_created",
          "customer",
          customer.id,
          `Created customer account ${customer.name}`,
          now,
        ),
        ...workspace.auditEvents,
      ],
    },
  };
}

export function declineEstimate(
  workspace: GtsOsWorkspace,
  input: {
    estimateId: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "manage_estimates");
  const now = input.now ?? new Date().toISOString();
  const est = workspace.estimates.find((e) => e.id === input.estimateId);
  if (!est) throw new OsDomainError("VALIDATION_FAILED", "Estimate not found.");
  if (est.status === "converted") {
    throw new OsDomainError("INVALID_STATE", "Converted estimates cannot be declined.");
  }
  return {
    ...workspace,
    updatedAt: now,
    estimates: workspace.estimates.map((e) =>
      e.id === est.id ? { ...e, status: "declined", updatedAt: now, version: e.version + 1 } : e,
    ),
    auditEvents: [
      makeAuditEvent(
        input.actorName,
        input.actorRole,
        "finance",
        "estimate_declined",
        "estimate",
        est.id,
        `Marked estimate ${est.number} as declined`,
        now,
      ),
      ...workspace.auditEvents,
    ],
  };
}

export function recordAndApproveExpense(
  workspace: GtsOsWorkspace,
  input: {
    projectId: string;
    vendor: string;
    category: ExpenseRecord["category"];
    description: string;
    amountCents: number;
    receiptRef: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): { workspace: GtsOsWorkspace; expense: ExpenseRecord } {
  assertOsPermission(input.actorRole, "record_expense");
  const now = input.now ?? new Date().toISOString();
  const project = workspace.projects.find((p) => p.id === input.projectId);
  if (!project) throw new OsDomainError("VALIDATION_FAILED", "Project not found.");
  const amountCents = Math.round(input.amountCents);
  if (!input.vendor.trim() || !input.description.trim() || !Number.isFinite(amountCents) || amountCents <= 0) {
    throw new OsDomainError("VALIDATION_FAILED", "Expense requires vendor, description, and positive amount.");
  }
  const expense: ExpenseRecord = {
    id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    projectId: project.id,
    vendor: input.vendor.trim(),
    category: input.category,
    description: input.description.trim(),
    amountCents,
    incurredOn: now.slice(0, 10),
    receiptRef: input.receiptRef.trim() || `REC-${Date.now().toString().slice(-5)}`,
    approved: input.actorRole !== "technician",
  };
  return {
    expense,
    workspace: {
      ...workspace,
      updatedAt: now,
      expenses: [expense, ...workspace.expenses],
      auditEvents: [
        makeAuditEvent(
          input.actorName,
          input.actorRole,
          "finance",
          "expense_recorded",
          "expense",
          expense.id,
          `Logged ${expense.category} expense ${formatUsdFromCents(expense.amountCents)} on ${project.code} (${expense.vendor})`,
          now,
        ),
        ...workspace.auditEvents,
      ],
    },
  };
}

export function mintWarrantiesForClosedOrder(
  workspace: GtsOsWorkspace,
  workOrder: WorkOrder,
  fieldRecord: FieldRecord,
  now = new Date().toISOString(),
): GtsOsWorkspace {
  const project = workspace.projects.find((p) => p.workOrderId === workOrder.id);
  if (!project || fieldRecord.phase !== "closed") return workspace;

  const installedOn = (fieldRecord.closedAt ?? now).slice(0, 10);
  const expYear = Number(installedOn.slice(0, 4)) + 3;
  const warrantyExpiresOn = `${expYear}${installedOn.slice(4)}`;

  const newWarranties: WarrantyRecord[] = [];
  for (const dev of fieldRecord.devices) {
    if (!dev.verified) continue;
    const alreadyExists = workspace.warranties.some(
      (w) => w.projectId === project.id && w.deviceCode === dev.code,
    );
    if (alreadyExists) continue;
    newWarranties.push({
      id: `war-${project.id}-${dev.code.toLowerCase()}`,
      customerId: project.customerId,
      projectId: project.id,
      deviceCode: dev.code,
      deviceModel: dev.model,
      serialNumber: `GTS-${project.code}-${dev.code}`,
      zone: dev.zone,
      installedOn,
      warrantyExpiresOn,
      coverageTerms: "36-Month OEM Hardware + 12-Month GTS Seal & Termination Warranty",
    });
  }

  if (newWarranties.length === 0) return workspace;
  return {
    ...workspace,
    updatedAt: now,
    warranties: [...newWarranties, ...workspace.warranties],
  };
}

export function createAndApproveChangeOrder(
  workspace: GtsOsWorkspace,
  input: {
    projectId: string;
    title: string;
    reason: string;
    amountCents: number;
    costCents: number;
    actorName: string;
    actorRole: OsRole;
    approveImmediately?: boolean;
    now?: string;
  },
): { workspace: GtsOsWorkspace; changeOrder: ChangeOrderRecord } {
  assertOsPermission(input.actorRole, "approve_change_order");
  const now = input.now ?? new Date().toISOString();
  const project = workspace.projects.find((p) => p.id === input.projectId);
  if (!project) throw new OsDomainError("VALIDATION_FAILED", "Project not found.");
  if (!input.title.trim() || !input.reason.trim() || input.amountCents <= 0) {
    throw new OsDomainError("VALIDATION_FAILED", "Change order needs title, reason, and positive amount.");
  }

  const co: ChangeOrderRecord = {
    id: `co-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    number: `CO-${project.code}-${workspace.changeOrders.filter((c) => c.projectId === project.id).length + 1}`,
    projectId: project.id,
    title: input.title.trim(),
    reason: input.reason.trim(),
    status: input.approveImmediately ? "approved" : "pending_approval",
    amountCents: Math.round(input.amountCents),
    costCents: Math.max(0, Math.round(input.costCents)),
    requestedBy: input.actorName,
    approvedBy: input.approveImmediately ? input.actorName : null,
    customerApprovedAt: input.approveImmediately ? now : null,
    createdAt: now,
  };

  return {
    changeOrder: co,
    workspace: {
      ...workspace,
      updatedAt: now,
      changeOrders: [co, ...workspace.changeOrders],
      auditEvents: [
        makeAuditEvent(
          input.actorName,
          input.actorRole,
          "finance",
          input.approveImmediately ? "change_order_approved" : "change_order_created",
          "change_order",
          co.id,
          `${co.number}: ${co.title} (${formatUsdFromCents(co.amountCents)})`,
          now,
        ),
        ...workspace.auditEvents,
      ],
    },
  };
}

export function releaseBillingReview(
  workspace: GtsOsWorkspace,
  input: {
    projectId: string;
    fieldRecord: FieldRecord | null;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): GtsOsWorkspace {
  assertOsPermission(input.actorRole, "release_billing_review");
  const now = input.now ?? new Date().toISOString();
  const project = workspace.projects.find((p) => p.id === input.projectId);
  if (!project) throw new OsDomainError("VALIDATION_FAILED", "Project not found.");

  const opsApproved =
    Boolean(project.operationalApprovedAt) ||
    input.fieldRecord?.phase === "approved" ||
    input.fieldRecord?.phase === "closed";

  if (workspace.settings.requireOperationalApprovalBeforeFinalInvoice && !opsApproved) {
    throw new OsDomainError(
      "OPERATIONAL_APPROVAL_REQUIRED",
      `Cannot release Billing Review for ${project.code} until Operational PM Approval passes in GTS Field.`,
    );
  }

  const updated: ProjectRecord = {
    ...project,
    operationalApprovedAt: project.operationalApprovedAt ?? input.fieldRecord?.reviewedAt ?? now,
    operationalApprovedBy: project.operationalApprovedBy ?? project.projectManagerName,
    billingReviewedAt: now,
    billingReviewedBy: input.actorName,
    status: "billing_ready",
    milestones: project.milestones.map((m) =>
      m.status === "pending" ? { ...m, status: "ready" } : m,
    ),
    updatedAt: now,
    version: project.version + 1,
  };

  return {
    ...workspace,
    updatedAt: now,
    projects: workspace.projects.map((p) => (p.id === project.id ? updated : p)),
    auditEvents: [
      makeAuditEvent(
        input.actorName,
        input.actorRole,
        "finance",
        "billing_review_released",
        "project",
        project.id,
        `Billing review approved for ${project.code} after operational QC sign-off`,
        now,
      ),
      ...workspace.auditEvents,
    ],
  };
}

export function prepareMilestoneInvoice(
  workspace: GtsOsWorkspace,
  input: {
    projectId: string;
    milestoneId: string;
    fieldRecord: FieldRecord | null;
    includeApprovedChangeOrders?: boolean;
    idempotencyKey?: string;
    actorName: string;
    actorRole: OsRole;
    dueDays?: number;
    now?: string;
  },
): { workspace: GtsOsWorkspace; invoice: InvoiceRecord } {
  assertOsPermission(input.actorRole, "prepare_issue_invoice");
  const now = input.now ?? new Date().toISOString();
  const project = workspace.projects.find((p) => p.id === input.projectId);
  if (!project) throw new OsDomainError("VALIDATION_FAILED", "Project not found.");
  if (project.status === "cancelled") {
    throw new OsDomainError("INVALID_STATE", `Project ${project.code} is cancelled.`);
  }

  const customer = workspace.customers.find((c) => c.id === project.customerId);
  if (!customer) throw new OsDomainError("VALIDATION_FAILED", "Customer record missing.");

  const milestone = project.milestones.find((m) => m.id === input.milestoneId);
  if (!milestone) throw new OsDomainError("VALIDATION_FAILED", "Milestone not found on project.");

  const key = input.idempotencyKey || `${project.id}:${milestone.id}`;
  const duplicate = workspace.invoices.find(
    (inv) => inv.status !== "void" && (inv.idempotencyKey === key || (inv.projectId === project.id && inv.milestoneId === milestone.id)),
  );
  if (duplicate) {
    throw new OsDomainError(
      "DUPLICATE_INVOICE",
      `Invoice ${duplicate.invoiceNumber} has already been prepared for milestone "${milestone.label}".`,
    );
  }

  const isFinalOrPostInstall = milestone.trigger === "operational_approval";
  const opsApproved =
    Boolean(project.operationalApprovedAt) ||
    input.fieldRecord?.phase === "approved" ||
    input.fieldRecord?.phase === "closed";

  if (isFinalOrPostInstall && workspace.settings.requireOperationalApprovalBeforeFinalInvoice && !opsApproved) {
    throw new OsDomainError(
      "OPERATIONAL_APPROVAL_REQUIRED",
      `Milestone "${milestone.label}" requires PM operational approval before billing. Technician work submission alone cannot trigger invoicing.`,
    );
  }

  if (isFinalOrPostInstall && workspace.settings.requireBillingReviewBeforeInvoiceIssue && !project.billingReviewedAt) {
    throw new OsDomainError(
      "BILLING_REVIEW_REQUIRED",
      `Project ${project.code} requires explicit Billing Review release before preparing the final invoice.`,
    );
  }

  const baseMilestoneCents = Math.round((project.contractBaseCents * milestone.percent) / 100);
  const lines: InvoiceLine[] = [
    {
      id: `il-${Date.now()}-1`,
      description: `${project.siteName} — ${milestone.label}`,
      quantity: 1,
      unitPriceCents: baseMilestoneCents,
      amountCents: baseMilestoneCents,
      taxable: !customer.taxExempt,
    },
  ];

  const unbilledCos = input.includeApprovedChangeOrders
    ? workspace.changeOrders.filter(
        (co) =>
          co.projectId === project.id &&
          co.status === "approved" &&
          !workspace.invoices.some(
            (inv) =>
              inv.status !== "void" &&
              inv.lines.some((line) => line.description.includes(co.number)),
          ),
      )
    : [];

  for (const co of unbilledCos) {
    lines.push({
      id: `il-${Date.now()}-${co.number}`,
      description: `${co.number}: ${co.title}`,
      quantity: 1,
      unitPriceCents: co.amountCents,
      amountCents: co.amountCents,
      taxable: !customer.taxExempt,
    });
  }

  const subtotalCents = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const taxCents = customer.taxExempt
    ? 0
    : Math.round((subtotalCents * Math.max(0, project.taxRateBps)) / 10000);
  const totalCents = subtotalCents + taxCents;

  const contract = computeAuthorizedContractCents(project, workspace.changeOrders, customer.taxExempt);
  const alreadyBilledSubtotal = workspace.invoices
    .filter((inv) => inv.projectId === project.id && inv.status !== "void")
    .reduce((sum, inv) => sum + inv.subtotalCents, 0);

  if (alreadyBilledSubtotal + subtotalCents > contract.subtotalCents + 100) {
    throw new OsDomainError(
      "OVER_BILLING",
      `Cannot prepare ${formatUsdFromCents(subtotalCents)}; remaining authorized contract subtotal is ${formatUsdFromCents(Math.max(0, contract.subtotalCents - alreadyBilledSubtotal))}.`,
    );
  }

  const dueDate = new Date(Date.parse(now) + (input.dueDays ?? 15) * 86400000)
    .toISOString()
    .slice(0, 10);
  const seqNum = 4100 + workspace.invoices.length + 1;

  const invoice: InvoiceRecord = {
    id: `inv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    invoiceNumber: `INV-${seqNum}`,
    idempotencyKey: key,
    projectId: project.id,
    customerId: project.customerId,
    milestoneId: milestone.id,
    milestoneLabel: milestone.label,
    status: "issued",
    subtotalCents,
    taxCents,
    totalCents,
    paidCents: 0,
    balanceCents: totalCents,
    operationalApprovedRef: opsApproved
      ? `${project.code}-OPS-${(project.operationalApprovedAt ?? now).slice(0, 10)}`
      : null,
    billingApprovedBy: input.actorName,
    billingApprovedAt: now,
    issuedAt: now,
    dueOn: dueDate,
    lines,
    version: 1,
  };

  const updatedProject: ProjectRecord = {
    ...project,
    status: "invoiced",
    milestones: project.milestones.map((m) =>
      m.id === milestone.id ? { ...m, status: "invoiced", invoiceId: invoice.id } : m,
    ),
    updatedAt: now,
    version: project.version + 1,
  };

  return {
    invoice,
    workspace: {
      ...workspace,
      updatedAt: now,
      invoices: [invoice, ...workspace.invoices],
      projects: workspace.projects.map((p) => (p.id === project.id ? updatedProject : p)),
      auditEvents: [
        makeAuditEvent(
          input.actorName,
          input.actorRole,
          "finance",
          "invoice_issued",
          "invoice",
          invoice.id,
          `Issued ${invoice.invoiceNumber} (${formatUsdFromCents(invoice.totalCents)}) on ${project.code}`,
          now,
        ),
        ...workspace.auditEvents,
      ],
    },
  };
}

export function recordPayment(
  workspace: GtsOsWorkspace,
  input: {
    invoiceId: string;
    amountCents: number;
    method: PaymentRecord["method"];
    reference: string;
    actorName: string;
    actorRole: OsRole;
    now?: string;
  },
): { workspace: GtsOsWorkspace; payment: PaymentRecord } {
  assertOsPermission(input.actorRole, "record_payment");
  const now = input.now ?? new Date().toISOString();
  const invoice = workspace.invoices.find((inv) => inv.id === input.invoiceId);
  if (!invoice) throw new OsDomainError("VALIDATION_FAILED", "Invoice not found.");
  if (invoice.status === "void" || invoice.status === "paid") {
    throw new OsDomainError("INVALID_STATE", `Invoice ${invoice.invoiceNumber} cannot accept payments in status "${invoice.status}".`);
  }

  const amountCents = Math.round(input.amountCents);
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    throw new OsDomainError("VALIDATION_FAILED", "Payment amount must exceed $0.00.");
  }
  if (amountCents > invoice.balanceCents) {
    throw new OsDomainError(
      "OVER_BILLING",
      `Payment ${formatUsdFromCents(amountCents)} exceeds remaining balance ${formatUsdFromCents(invoice.balanceCents)}.`,
    );
  }

  const payment: PaymentRecord = {
    id: `pay-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    invoiceId: invoice.id,
    projectId: invoice.projectId,
    customerId: invoice.customerId,
    amountCents,
    method: input.method,
    reference: input.reference.trim() || `TXN-${Date.now().toString().slice(-6)}`,
    receivedAt: now,
    recordedBy: input.actorName,
  };

  const newPaidCents = invoice.paidCents + amountCents;
  const newBalanceCents = invoice.totalCents - newPaidCents;
  const updatedInvoice: InvoiceRecord = {
    ...invoice,
    paidCents: newPaidCents,
    balanceCents: newBalanceCents,
    status: newBalanceCents === 0 ? "paid" : "partial",
    version: invoice.version + 1,
  };

  return {
    payment,
    workspace: {
      ...workspace,
      updatedAt: now,
      invoices: workspace.invoices.map((inv) => (inv.id === invoice.id ? updatedInvoice : inv)),
      payments: [payment, ...workspace.payments],
      auditEvents: [
        makeAuditEvent(
          input.actorName,
          input.actorRole,
          "finance",
          "payment_reconciled",
          "payment",
          payment.id,
          `Reconciled ${formatUsdFromCents(amountCents)} against ${invoice.invoiceNumber} (Remaining: ${formatUsdFromCents(newBalanceCents)})`,
          now,
        ),
        ...workspace.auditEvents,
      ],
    },
  };
}

export function generateGlJournalPreview(workspace: GtsOsWorkspace): JournalEntryPreview[] {
  const entries: JournalEntryPreview[] = [];

  for (const inv of workspace.invoices) {
    if (inv.status === "void" || inv.status === "draft") continue;
    const projectCode =
      workspace.projects.find((p) => p.id === inv.projectId)?.code ?? inv.projectId;
    const date = (inv.issuedAt ?? workspace.updatedAt).slice(0, 10);

    entries.push({
      id: `je-${inv.id}-ar`,
      sourceType: "invoice",
      sourceId: inv.id,
      date,
      accountCode: "1200",
      accountName: "Accounts Receivable",
      projectCode,
      debitCents: inv.totalCents,
      creditCents: 0,
      memo: `${inv.invoiceNumber} — ${inv.milestoneLabel}`,
      mode: "ARCHITECTURAL_PREVIEW_ONLY",
    });
    entries.push({
      id: `je-${inv.id}-rev`,
      sourceType: "invoice",
      sourceId: inv.id,
      date,
      accountCode: "4010",
      accountName: "Surveillance Installation Revenue",
      projectCode,
      debitCents: 0,
      creditCents: inv.subtotalCents,
      memo: `${inv.invoiceNumber} subtotal`,
      mode: "ARCHITECTURAL_PREVIEW_ONLY",
    });
    if (inv.taxCents > 0) {
      entries.push({
        id: `je-${inv.id}-tax`,
        sourceType: "invoice",
        sourceId: inv.id,
        date,
        accountCode: "2150",
        accountName: "Sales Tax Payable",
        projectCode,
        debitCents: 0,
        creditCents: inv.taxCents,
        memo: `${inv.invoiceNumber} sales tax`,
        mode: "ARCHITECTURAL_PREVIEW_ONLY",
      });
    }
  }

  for (const pay of workspace.payments) {
    const projectCode =
      workspace.projects.find((p) => p.id === pay.projectId)?.code ?? pay.projectId;
    const date = pay.receivedAt.slice(0, 10);
    entries.push({
      id: `je-${pay.id}-cash`,
      sourceType: "payment",
      sourceId: pay.id,
      date,
      accountCode: "1010",
      accountName: "Operating Cash (Unreconciled Feed)",
      projectCode,
      debitCents: pay.amountCents,
      creditCents: 0,
      memo: `Payment ${pay.reference} (${pay.method.toUpperCase()})`,
      mode: "ARCHITECTURAL_PREVIEW_ONLY",
    });
    entries.push({
      id: `je-${pay.id}-ar-clr`,
      sourceType: "payment",
      sourceId: pay.id,
      date,
      accountCode: "1200",
      accountName: "Accounts Receivable",
      projectCode,
      debitCents: 0,
      creditCents: pay.amountCents,
      memo: `Clear AR — ${pay.reference}`,
      mode: "ARCHITECTURAL_PREVIEW_ONLY",
    });
  }

  return entries;
}

export function exportJournalPreviewCsv(workspace: GtsOsWorkspace): string {
  const rows = generateGlJournalPreview(workspace);
  const header = [
    "Date",
    "ProjectCode",
    "AccountCode",
    "AccountName",
    "DebitUSD",
    "CreditUSD",
    "Memo",
    "StatusMode",
  ];
  const lines = [
    header.map(escapeCsvCell).join(","),
    ...rows.map((r) =>
      [
        r.date,
        r.projectCode,
        r.accountCode,
        r.accountName,
        (r.debitCents / 100).toFixed(2),
        (r.creditCents / 100).toFixed(2),
        r.memo,
        r.mode,
      ]
        .map(escapeCsvCell)
        .join(","),
    ),
  ];
  return lines.join("\r\n");
}
