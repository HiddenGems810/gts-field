import type { DeviceCategory, WorkOrderPriority } from "../domain/types.ts";

export const OS_SCHEMA_VERSION = 1 as const;

export type OsRole =
  | "admin"
  | "project_manager"
  | "billing_manager"
  | "technician"
  | "customer";

export type OsPermission =
  | "manage_settings"
  | "manage_employees"
  | "approve_timesheets"
  | "clock_in_out"
  | "manage_estimates"
  | "convert_project"
  | "operational_approve"
  | "release_billing_review"
  | "prepare_issue_invoice"
  | "record_payment"
  | "approve_change_order"
  | "customer_decide_co"
  | "dispatch_shifts"
  | "record_expense"
  | "run_migrations"
  | "view_intelligence"
  | "submit_service_request";

export const OS_ROLE_PERMISSIONS: Record<OsRole, readonly OsPermission[]> = {
  admin: [
    "manage_settings",
    "manage_employees",
    "approve_timesheets",
    "clock_in_out",
    "manage_estimates",
    "convert_project",
    "operational_approve",
    "release_billing_review",
    "prepare_issue_invoice",
    "record_payment",
    "approve_change_order",
    "customer_decide_co",
    "dispatch_shifts",
    "record_expense",
    "run_migrations",
    "view_intelligence",
    "submit_service_request",
  ],
  project_manager: [
    "approve_timesheets",
    "manage_estimates",
    "convert_project",
    "operational_approve",
    "approve_change_order",
    "dispatch_shifts",
    "record_expense",
    "view_intelligence",
  ],
  billing_manager: [
    "manage_estimates",
    "release_billing_review",
    "prepare_issue_invoice",
    "record_payment",
    "approve_change_order",
    "record_expense",
    "run_migrations",
    "view_intelligence",
  ],
  technician: ["clock_in_out", "record_expense"],
  customer: ["submit_service_request", "customer_decide_co"],
};

export type CustomerRecord = {
  id: string;
  name: string;
  contactName: string;
  contactEmail: string;
  billingAddress: string;
  paymentTerms: "Due on receipt" | "Net 15" | "Net 30";
  taxExempt: boolean;
  externalQuickBooksId?: string;
  importBatchId?: string;
  createdAt: string;
};

export type EstimateLine = {
  id: string;
  category: "hardware" | "labor" | "cabling" | "service";
  description: string;
  quantity: number;
  unitPriceCents: number;
  costUnitCents: number; // INTERNAL ONLY - never projected to Client Portal
  taxable: boolean;
  deviceCodePrefix?: string;
  deviceCategory?: DeviceCategory;
  deviceModel?: string;
  zone?: string;
};

export type MilestoneDefinition = {
  id: string;
  label: string;
  percent: number;
  trigger: "estimate_approved" | "rough_in_verified" | "operational_approval";
  status: "pending" | "ready" | "invoiced";
  invoiceId?: string | null;
};

export type EstimateStatus = "draft" | "sent" | "approved" | "converted" | "declined";

export type EstimateRecord = {
  id: string;
  number: string;
  customerId: string;
  siteName: string;
  siteLocation: string;
  priority: WorkOrderPriority;
  scope: string;
  sitePlanRequired: boolean;
  status: EstimateStatus;
  taxRateBps: number;
  lines: EstimateLine[];
  milestones: MilestoneDefinition[];
  convertedProjectId: string | null;
  approvedAt: string | null;
  approvedByCustomer: string | null;
  importBatchId?: string;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type ChangeOrderStatus = "draft" | "pending_approval" | "approved" | "rejected";

export type ChangeOrderRecord = {
  id: string;
  number: string;
  projectId: string;
  title: string;
  reason: string;
  status: ChangeOrderStatus;
  amountCents: number;
  costCents: number; // INTERNAL ONLY
  requestedBy: string;
  approvedBy: string | null;
  customerApprovedAt: string | null;
  createdAt: string;
};

export type ProjectLifecycleStatus =
  | "planning"
  | "scheduled"
  | "in_field"
  | "awaiting_ops_approval"
  | "billing_ready"
  | "invoiced"
  | "closed"
  | "cancelled";

export type ProjectRecord = {
  id: string;
  code: string;
  customerId: string;
  estimateId: string | null;
  workOrderId: string;
  siteName: string;
  siteLocation: string;
  scope: string;
  status: ProjectLifecycleStatus;
  assignedLeadId: string;
  projectManagerName: string;
  scheduledDate: string;
  contractBaseCents: number;
  taxRateBps: number;
  milestones: MilestoneDefinition[];
  operationalApprovedAt: string | null;
  operationalApprovedBy: string | null;
  billingReviewedAt: string | null;
  billingReviewedBy: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type EmployeeCertification = {
  id: string;
  name: string;
  issuer: string;
  expiresOn: string;
  requiredForField: boolean;
};

export type EmployeeRecord = {
  id: string;
  name: string;
  email: string;
  role: Exclude<OsRole, "customer">;
  title: string;
  loadedHourlyCostCents: number; // INTERNAL ONLY - never projected to Client Portal
  billableRateCents: number;
  active: boolean;
  certifications: EmployeeCertification[];
  locationConsentGranted: boolean;
  externalConnecteamId?: string;
  importBatchId?: string;
};

export type ShiftAssignment = {
  id: string;
  employeeId: string;
  projectId: string;
  workOrderCode: string;
  date: string;
  startTime: string; // HH:MM 24h
  endTime: string;   // HH:MM 24h
  zoneLabel: string;
  status: "scheduled" | "in_progress" | "completed" | "cancelled" | "called_out";
  calloutReason?: string;
  reassignedFromEmployeeId?: string;
};

export type LocationPolicyMode = "disabled" | "city_zone_only" | "site_radius_verified";

export type TimeEntryStatus =
  | "active"
  | "on_break"
  | "submitted"
  | "correction_requested"
  | "approved";

export type TimeEntry = {
  id: string;
  employeeId: string;
  projectId: string;
  workOrderCode: string;
  date: string;
  clockInIso: string;
  breakStartedIso: string | null;
  breakMinutes: number;
  clockOutIso: string | null;
  status: TimeEntryStatus;
  locationPolicy: LocationPolicyMode;
  locationSummary: string;
  note: string;
  supervisorNote: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  computedMinutes: number;
  laborCostCents: number; // INTERNAL ONLY
  importBatchId?: string;
};

export type LeaveRequest = {
  id: string;
  employeeId: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: "pending" | "approved" | "denied";
  decidedBy: string | null;
};

export type ExpenseRecord = {
  id: string;
  projectId: string;
  vendor: string;
  category: "hardware" | "cabling" | "subcontract" | "permit" | "other";
  description: string;
  amountCents: number; // INTERNAL ONLY
  incurredOn: string;
  receiptRef: string;
  approved: boolean;
};

export type InvoiceStatus = "draft" | "billing_review" | "issued" | "partial" | "paid" | "void";

export type InvoiceLine = {
  id: string;
  description: string;
  quantity: number;
  unitPriceCents: number;
  amountCents: number;
  taxable: boolean;
};

export type InvoiceRecord = {
  id: string;
  invoiceNumber: string;
  idempotencyKey: string;
  projectId: string;
  customerId: string;
  milestoneId: string;
  milestoneLabel: string;
  status: InvoiceStatus;
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  paidCents: number;
  balanceCents: number;
  operationalApprovedRef: string | null;
  billingApprovedBy: string | null;
  billingApprovedAt: string | null;
  issuedAt: string | null;
  dueOn: string;
  lines: InvoiceLine[];
  importBatchId?: string;
  version: number;
};

export type PaymentRecord = {
  id: string;
  invoiceId: string;
  projectId: string;
  customerId: string;
  amountCents: number;
  method: "ach" | "check" | "wire" | "sandbox_card_token";
  reference: string;
  receivedAt: string;
  recordedBy: string;
};

export type ServiceRequestRecord = {
  id: string;
  customerId: string;
  projectId: string;
  subject: string;
  severity: "routine" | "priority" | "urgent";
  description: string;
  status: "open" | "dispatched" | "resolved";
  createdAt: string;
};

export type WarrantyRecord = {
  id: string;
  customerId: string;
  projectId: string;
  deviceCode: string;
  deviceModel: string;
  serialNumber: string;
  zone: string;
  installedOn: string;
  warrantyExpiresOn: string;
  coverageTerms: string;
};

export type CustomChecklistTemplate = {
  id: string;
  name: string;
  applicableScope: string;
  stepsCount: number;
  active: boolean;
};

export type OrganizationSettings = {
  companyName: string;
  environmentMode: "local_sandbox" | "authenticated_db";
  locationPolicy: LocationPolicyMode;
  requireOperationalApprovalBeforeFinalInvoice: boolean;
  requireBillingReviewBeforeInvoiceIssue: boolean;
  formalGlProductionEnabled: false; // Locked until company CPA sign-off
  livePayrollDisbursementEnabled: false; // Explicitly locked
  defaultTaxRateBps: number;
  overtimeDailyMinutesThreshold: number;
};

export type GlAccountBlueprint = {
  code: string;
  name: string;
  type: "Asset" | "Liability" | "Equity" | "Revenue" | "COGS" | "Expense";
  quickBooksMapping: string;
};

export type JournalEntryPreview = {
  id: string;
  sourceType: "invoice" | "payment" | "expense" | "labor";
  sourceId: string;
  date: string;
  accountCode: string;
  accountName: string;
  projectCode: string;
  debitCents: number;
  creditCents: number;
  memo: string;
  mode: "ARCHITECTURAL_PREVIEW_ONLY";
};

export type OsAuditEvent = {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: OsRole;
  domain: "finance" | "operations" | "field" | "client" | "control" | "migration";
  action: string;
  entityType: string;
  entityId: string;
  summary: string;
};

export type ImportBatchRecord = {
  id: string;
  sourceSystem: "connecteam_timesheets" | "quickbooks_customers_invoices";
  fileName: string;
  importedAt: string;
  importedBy: string;
  createdCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
  rolledBackAt: string | null;
  createdEntityIds: {
    customers: string[];
    employees: string[];
    timeEntries: string[];
    invoices: string[];
  };
};

export type GtsOsWorkspace = {
  schemaVersion: typeof OS_SCHEMA_VERSION;
  updatedAt: string;
  settings: OrganizationSettings;
  customers: CustomerRecord[];
  estimates: EstimateRecord[];
  projects: ProjectRecord[];
  changeOrders: ChangeOrderRecord[];
  employees: EmployeeRecord[];
  shifts: ShiftAssignment[];
  timeEntries: TimeEntry[];
  leaveRequests: LeaveRequest[];
  expenses: ExpenseRecord[];
  invoices: InvoiceRecord[];
  payments: PaymentRecord[];
  serviceRequests: ServiceRequestRecord[];
  warranties: WarrantyRecord[];
  checklistTemplates: CustomChecklistTemplate[];
  glBlueprint: GlAccountBlueprint[];
  importBatches: ImportBatchRecord[];
  auditEvents: OsAuditEvent[];
};

export type GtsOsBackupBundle = {
  bundleVersion: number;
  exportedAt: string;
  checksumSha256Hint: string;
  osWorkspace: GtsOsWorkspace;
};
