import type { FieldRecord, WorkOrder } from "../domain/types.ts";
import { computeAuthorizedContractCents } from "./finance-engine.ts";
import type {
  GtsOsWorkspace,
  ServiceRequestRecord,
} from "./types.ts";

/**
 * Customer-facing strict Data Transfer Object.
 * SECURITY BOUNDARY: Never includes internal wages, costUnitCents, expense bills,
 * profit margins, internal PM correction notes, or unverified field drafts/photos.
 */
export type ClientPortalView = {
  customer: {
    id: string;
    name: string;
    contactName: string;
    billingAddress: string;
    paymentTerms: string;
  };
  summary: {
    activeProjectCount: number;
    openBalanceCents: number;
    activeWarrantyCount: number;
    openServiceRequestCount: number;
  };
  projects: Array<{
    id: string;
    code: string;
    siteName: string;
    siteLocation: string;
    scope: string;
    customerStageLabel: string;
    scheduledDate: string;
    authorizedTotalCents: number;
    billedTotalCents: number;
    paidCents: number;
    remainingBalanceCents: number;
    approvedSitePlanRevision: string | null;
    closeoutDocumentId: string | null;
    closeoutDigest: string | null;
  }>;
  estimates: Array<{
    id: string;
    number: string;
    siteName: string;
    scope: string;
    status: string;
    customerTotalCents: number;
    approvedAt: string | null;
  }>;
  changeOrders: Array<{
    id: string;
    number: string;
    projectCode: string;
    title: string;
    reason: string;
    status: string;
    customerAmountCents: number;
    customerApprovedAt: string | null;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    projectCode: string;
    milestoneLabel: string;
    status: string;
    totalCents: number;
    paidCents: number;
    balanceCents: number;
    issuedAt: string | null;
    dueOn: string;
  }>;
  warranties: Array<{
    id: string;
    projectCode: string;
    deviceCode: string;
    deviceModel: string;
    serialNumber: string;
    zone: string;
    installedOn: string;
    warrantyExpiresOn: string;
    coverageTerms: string;
  }>;
  serviceRequests: ServiceRequestRecord[];
};

const FORBIDDEN_CLIENT_KEYS = [
  "loadedHourlyCostCents",
  "costUnitCents",
  "costCents",
  "laborCostCents",
  "verifiedDirectCostCents",
  "realizedGrossProfitCents",
  "margin",
  "managerNote",
  "supervisorNote",
  "billingReviewedBy",
  "externalConnecteamId",
  "externalQuickBooksId",
];

function customerStageLabel(status: string, fieldPhase?: string): string {
  if (fieldPhase === "closed" || status === "closed") return "Commissioned & Closed Out";
  if (fieldPhase === "approved") return "Quality Verified";
  if (status === "invoiced") return "Active · Billed Milestone";
  if (status === "in_field" || status === "awaiting_ops_approval") return "Installation in Progress";
  if (status === "scheduled") return "Scheduled for Crew Visit";
  if (status === "cancelled") return "Cancelled";
  return "Engineering & Planning";
}

export function toClientPortalView(
  workspace: GtsOsWorkspace,
  fieldWorkOrders: WorkOrder[],
  fieldRecords: FieldRecord[],
  customerId: string,
): ClientPortalView | null {
  const customer = workspace.customers.find((c) => c.id === customerId);
  if (!customer) return null;

  const woMap = new Map(fieldWorkOrders.map((w) => [w.id, w]));
  const recMap = new Map(fieldRecords.map((r) => [r.workOrderId, r]));

  const custProjects = workspace.projects.filter((p) => p.customerId === customer.id);
  const projectCodeById = new Map(custProjects.map((p) => [p.id, p.code]));

  const projects = custProjects.map((project) => {
    const wo = woMap.get(project.workOrderId);
    const rec = recMap.get(project.workOrderId);
    const approvedPlan = wo?.sitePlans.find((s) => s.status === "approved") ?? null;
    const contract = computeAuthorizedContractCents(
      project,
      workspace.changeOrders,
      customer.taxExempt,
    );
    const projectInvoices = workspace.invoices.filter(
      (i) => i.projectId === project.id && i.status !== "void" && i.status !== "draft",
    );
    const billedTotalCents = projectInvoices.reduce((s, i) => s + i.totalCents, 0);
    const paidCents = projectInvoices.reduce((s, i) => s + i.paidCents, 0);
    const remainingBalanceCents = projectInvoices.reduce((s, i) => s + i.balanceCents, 0);

    // Closeout records only become customer-visible once PM closes the job
    const clientCloseout = rec?.phase === "closed" ? rec.closeout : null;

    return {
      id: project.id,
      code: project.code,
      siteName: project.siteName,
      siteLocation: project.siteLocation,
      scope: project.scope,
      customerStageLabel: customerStageLabel(project.status, rec?.phase),
      scheduledDate: project.scheduledDate,
      authorizedTotalCents: contract.authorizedTotalCents,
      billedTotalCents,
      paidCents,
      remainingBalanceCents,
      approvedSitePlanRevision: approvedPlan?.revision ?? null,
      closeoutDocumentId: clientCloseout?.documentId ?? null,
      closeoutDigest: clientCloseout?.integrityDigest ?? null,
    };
  });

  const estimates = workspace.estimates
    .filter((e) => e.customerId === customer.id)
    .map((e) => {
      const subtotal = e.lines.reduce(
        (s, l) => s + Math.round(l.quantity * l.unitPriceCents),
        0,
      );
      const taxable = e.lines
        .filter((l) => l.taxable && !customer.taxExempt)
        .reduce((s, l) => s + Math.round(l.quantity * l.unitPriceCents), 0);
      const tax = Math.round((taxable * e.taxRateBps) / 10000);
      return {
        id: e.id,
        number: e.number,
        siteName: e.siteName,
        scope: e.scope,
        status: e.status,
        customerTotalCents: subtotal + tax,
        approvedAt: e.approvedAt,
      };
    });

  const changeOrders = workspace.changeOrders
    .filter((co) => custProjects.some((p) => p.id === co.projectId))
    .map((co) => {
      const proj = custProjects.find((p) => p.id === co.projectId);
      const tax = customer.taxExempt
        ? 0
        : Math.round((co.amountCents * (proj?.taxRateBps ?? 0)) / 10000);
      return {
        id: co.id,
        number: co.number,
        projectCode: projectCodeById.get(co.projectId) ?? co.projectId,
        title: co.title,
        reason: co.reason,
        status: co.status,
        customerAmountCents: co.amountCents + tax,
        customerApprovedAt: co.customerApprovedAt,
      };
    });

  const invoices = workspace.invoices
    .filter(
      (i) =>
        i.customerId === customer.id &&
        i.status !== "draft" &&
        i.status !== "void",
    )
    .map((i) => ({
      id: i.id,
      invoiceNumber: i.invoiceNumber,
      projectCode: projectCodeById.get(i.projectId) ?? i.projectId,
      milestoneLabel: i.milestoneLabel,
      status: i.status,
      totalCents: i.totalCents,
      paidCents: i.paidCents,
      balanceCents: i.balanceCents,
      issuedAt: i.issuedAt,
      dueOn: i.dueOn,
    }));

  const warranties = workspace.warranties
    .filter((w) => w.customerId === customer.id)
    .map((w) => ({
      id: w.id,
      projectCode: projectCodeById.get(w.projectId) ?? w.projectId,
      deviceCode: w.deviceCode,
      deviceModel: w.deviceModel,
      serialNumber: w.serialNumber,
      zone: w.zone,
      installedOn: w.installedOn,
      warrantyExpiresOn: w.warrantyExpiresOn,
      coverageTerms: w.coverageTerms,
    }));

  const serviceRequests = workspace.serviceRequests.filter(
    (s) => s.customerId === customer.id,
  );

  return {
    customer: {
      id: customer.id,
      name: customer.name,
      contactName: customer.contactName,
      billingAddress: customer.billingAddress,
      paymentTerms: customer.paymentTerms,
    },
    summary: {
      activeProjectCount: projects.filter((p) => p.customerStageLabel !== "Cancelled").length,
      openBalanceCents: invoices.reduce((s, i) => s + i.balanceCents, 0),
      activeWarrantyCount: warranties.length,
      openServiceRequestCount: serviceRequests.filter((r) => r.status !== "resolved").length,
    },
    projects,
    estimates,
    changeOrders,
    invoices,
    warranties,
    serviceRequests,
  };
}

export function verifyClientPayloadIsolation(view: ClientPortalView): {
  isolated: boolean;
  leakedKeys: string[];
} {
  const serialized = JSON.stringify(view);
  const leakedKeys = FORBIDDEN_CLIENT_KEYS.filter((key) =>
    serialized.includes(`"${key}"`),
  );
  return { isolated: leakedKeys.length === 0, leakedKeys };
}
