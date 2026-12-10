import type { FieldRecord, WorkOrder } from "../domain/types.ts";
import { computeProjectJobCosting } from "./finance-engine.ts";
import { detectScheduleConflicts, type ScheduleConflict } from "./operations-engine.ts";
import type { GtsOsWorkspace } from "./types.ts";

export type TraceableMetric = {
  id: string;
  label: string;
  amountCents?: number;
  count?: number;
  truthTag: "verified" | "estimated" | "forecast";
  explanation: string;
  contributingProjectCodes: string[];
};

export type BottleneckAlert = {
  id: string;
  severity: "critical" | "warning" | "info";
  category:
    | "missing_documentation"
    | "correction_rework"
    | "unbilled_approved"
    | "unapproved_change_order"
    | "schedule_conflict"
    | "pending_timesheets";
  projectCode: string | null;
  title: string;
  detail: string;
  recommendedModule: "pipeline" | "operations" | "finance" | "field";
};

export type IntelligenceSnapshot = {
  revenueAwaitingInvoicing: TraceableMetric;
  outstandingArBalances: TraceableMetric;
  provisionalBilledSurplus: TraceableMetric;
  estimatedContractPipeline: TraceableMetric;
  laborUtilizationPercent: number;
  pendingTimesheetCount: number;
  scheduleConflicts: ScheduleConflict[];
  bottlenecks: BottleneckAlert[];
  projectFinancials: Array<{
    projectId: string;
    projectCode: string;
    siteName: string;
    billedSubtotalCents: number;
    collectedCents: number;
    arBalanceCents: number;
    unbilledReadyCents: number;
    recordedDirectCostCents: number | null;
    provisionalBilledMarginPercent: number | null;
    estimatedContractMarginPercent: number | null;
    fieldPhase: string;
  }>;
};

export function computeIntelligenceSnapshot(
  workspace: GtsOsWorkspace,
  fieldWorkOrders: WorkOrder[],
  fieldRecords: FieldRecord[],
  referenceDate = "2026-12-03",
): IntelligenceSnapshot {
  const woMap = new Map(fieldWorkOrders.map((w) => [w.id, w]));
  const recMap = new Map(fieldRecords.map((r) => [r.workOrderId, r]));

  const conflicts = detectScheduleConflicts(workspace, referenceDate);
  const bottlenecks: BottleneckAlert[] = [];

  let awaitingInvoicingCents = 0;
  const awaitingCodes: string[] = [];
  let arCents = 0;
  const arCodes: string[] = [];
  let provisionalBilledSurplusCents = 0;
  const billedCodes: string[] = [];
  const billedCodesWithoutCosts: string[] = [];
  let pipelineForecastCents = 0;
  const pipelineCodes: string[] = [];

  const projectFinancials: IntelligenceSnapshot["projectFinancials"] = [];

  for (const project of workspace.projects) {
    if (project.status === "cancelled") continue;

    const wo = woMap.get(project.workOrderId);
    const rec = recMap.get(project.workOrderId);
    const costing = computeProjectJobCosting(workspace, project);

    const opsApproved =
      Boolean(project.operationalApprovedAt) ||
      rec?.phase === "approved" ||
      rec?.phase === "closed";

    const unbilledReadyCents = opsApproved ? costing.unbilledAuthorizedCents : 0;
    if (unbilledReadyCents > 0) {
      awaitingInvoicingCents += unbilledReadyCents;
      awaitingCodes.push(project.code);
      bottlenecks.push({
        id: `bot-unbilled-${project.id}`,
        severity: "warning",
        category: "unbilled_approved",
        projectCode: project.code,
        title: `Revenue awaiting billing review on ${project.code}`,
        detail: `Operational sign-off complete (${rec?.phase ?? "approved"}), awaiting financial invoice preparation.`,
        recommendedModule: "finance",
      });
    }

    if (costing.arBalanceCents > 0) {
      arCents += costing.arBalanceCents;
      arCodes.push(project.code);
    }

    if (costing.billedSubtotalCents > 0 && opsApproved) {
      billedCodes.push(project.code);
      if (costing.provisionalBilledSurplusCents === null) {
        billedCodesWithoutCosts.push(project.code);
      } else {
        provisionalBilledSurplusCents += costing.provisionalBilledSurplusCents;
      }
    }

    if (!opsApproved) {
      pipelineForecastCents += costing.authorizedSubtotalCents;
      pipelineCodes.push(project.code);
    }

    if (wo?.sitePlanRequired && !wo.sitePlans.some((p) => p.status === "approved")) {
      bottlenecks.push({
        id: `bot-plan-${project.id}`,
        severity: "critical",
        category: "missing_documentation",
        projectCode: project.code,
        title: `${project.code} blocked: approved site plan missing`,
        detail: `${wo.siteName} cannot finish commissioning without an approved site plan revision.`,
        recommendedModule: "field",
      });
    }

    if (rec?.phase === "changes-requested") {
      bottlenecks.push({
        id: `bot-corr-${project.id}`,
        severity: "critical",
        category: "correction_rework",
        projectCode: project.code,
        title: `Open PM correction blocking ${project.code}`,
        detail: rec.managerNote || "Field crew must resolve returned PM review punch-list items.",
        recommendedModule: "field",
      });
    }

    const roundCorrections =
      rec?.reviewHistory.filter((r) => r.action === "correction_requested").length ?? 0;
    if (roundCorrections >= 2) {
      bottlenecks.push({
        id: `bot-rework-${project.id}`,
        severity: "warning",
        category: "correction_rework",
        projectCode: project.code,
        title: `Recurring QC rework on ${project.code} (${roundCorrections} rounds)`,
        detail: "Inspect repeated field correction causes before closing batch.",
        recommendedModule: "field",
      });
    }

    projectFinancials.push({
      projectId: project.id,
      projectCode: project.code,
      siteName: project.siteName,
      billedSubtotalCents: costing.billedSubtotalCents,
      collectedCents: costing.collectedCents,
      arBalanceCents: costing.arBalanceCents,
      unbilledReadyCents,
      recordedDirectCostCents: costing.recordedDirectCostCents,
      provisionalBilledMarginPercent: costing.provisionalBilledMarginPercent,
      estimatedContractMarginPercent: costing.estimatedContractMarginPercent,
      fieldPhase: rec?.phase ?? "work",
    });
  }

  // Open estimates not yet converted contribute to forecast pipeline
  for (const est of workspace.estimates) {
    if (est.status === "sent" || est.status === "approved") {
      const subtotal = est.lines.reduce(
        (sum, l) => sum + Math.round(l.quantity * l.unitPriceCents),
        0,
      );
      pipelineForecastCents += subtotal;
      pipelineCodes.push(est.number);
    }
  }

  for (const co of workspace.changeOrders) {
    if (co.status === "pending_approval" || co.status === "draft") {
      const pCode =
        workspace.projects.find((p) => p.id === co.projectId)?.code ?? co.projectId;
      bottlenecks.push({
        id: `bot-co-${co.id}`,
        severity: "warning",
        category: "unapproved_change_order",
        projectCode: pCode,
        title: `Unapproved change order ${co.number}`,
        detail: `${co.title} — cannot bill until formally approved.`,
        recommendedModule: "finance",
      });
    }
  }

  for (const conflict of conflicts) {
    bottlenecks.push({
      id: `bot-${conflict.id}`,
      severity: "critical",
      category: "schedule_conflict",
      projectCode: null,
      title:
        conflict.severity === "overlap"
          ? `Schedule overlap for ${conflict.employeeName}`
          : `Expired cert on ${conflict.employeeName}`,
      detail: conflict.summary,
      recommendedModule: "operations",
    });
  }

  const pendingTimesheetCount = workspace.timeEntries.filter(
    (t) => t.status === "submitted" || t.status === "correction_requested",
  ).length;
  if (pendingTimesheetCount > 0) {
    bottlenecks.push({
      id: "bot-ts-pending",
      severity: "info",
      category: "pending_timesheets",
      projectCode: null,
      title: `${pendingTimesheetCount} timesheet(s) awaiting PM approval`,
      detail: "Job costing labor totals exclude unapproved timesheets until verified.",
      recommendedModule: "operations",
    });
  }

  const activeTechs = workspace.employees.filter((e) => e.active && e.role === "technician");
  const scheduledMin = workspace.shifts
    .filter((s) => s.status !== "cancelled")
    .reduce((sum, s) => {
      const [sh, sm] = s.startTime.split(":").map(Number);
      const [eh, em] = s.endTime.split(":").map(Number);
      return sum + Math.max(0, eh * 60 + em - (sh * 60 + sm));
    }, 0);
  const capacityMin = Math.max(1, activeTechs.length * 40 * 60);
  const laborUtilizationPercent = Math.min(100, Math.round((scheduledMin / capacityMin) * 100));

  return {
    revenueAwaitingInvoicing: {
      id: "metric-unbilled-approved",
      label: "Revenue Awaiting Invoicing",
      amountCents: awaitingInvoicingCents,
      truthTag: "verified",
      explanation: "Derived solely from operationally approved projects with remaining unbilled contract value.",
      contributingProjectCodes: awaitingCodes,
    },
    outstandingArBalances: {
      id: "metric-ar-open",
      label: "Outstanding Customer AR",
      amountCents: arCents,
      truthTag: "verified",
      explanation: "Sum of issued & partial invoices minus verified recorded payments.",
      contributingProjectCodes: arCodes,
    },
    provisionalBilledSurplus: {
      id: "metric-billed-surplus",
      label: "Billed Less Recorded Costs",
      amountCents: billedCodes.length > 0 && billedCodesWithoutCosts.length === 0
        ? provisionalBilledSurplusCents
        : undefined,
      truthTag: "estimated",
      explanation: billedCodesWithoutCosts.length > 0
        ? `Awaiting approved cost records for ${billedCodesWithoutCosts.join(", ")}.`
        : "Billed subtotal for operationally approved projects, less approved labor and expenses recorded so far.",
      contributingProjectCodes: billedCodes,
    },
    estimatedContractPipeline: {
      id: "metric-forecast-pipeline",
      label: "Active Backlog & Open Quotes",
      amountCents: pipelineForecastCents,
      truthTag: "forecast",
      explanation: "Estimated contract value on in-flight jobs & sent estimates prior to operational closeout.",
      contributingProjectCodes: pipelineCodes,
    },
    laborUtilizationPercent,
    pendingTimesheetCount,
    scheduleConflicts: conflicts,
    bottlenecks,
    projectFinancials,
  };
}
