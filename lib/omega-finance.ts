export type ProjectProfitabilityInput = {
  originalContractCents: number;
  approvedChangeOrdersCents: number;
  invoicedCents: number;
  collectedCents: number;
  laborCostCents: number;
  expenseCostCents: number;
  committedPoCents: number;
  estimatedRemainingCents: number;
};

export type ProjectProfitabilityResult = {
  revisedContractCents: number;
  actualCostsCents: number;
  projectedFinalCostsCents: number;
  projectedGrossProfitCents: number;
  projectedGrossMarginPct: number | null; // null when zero costs recorded (never fake 100% profitability!)
  unbilledContractCents: number;
  arBalanceCents: number;
  costDataRecorded: boolean;
};

export function computeProjectProfitability(input: ProjectProfitabilityInput): ProjectProfitabilityResult {
  const revisedContractCents = input.originalContractCents + input.approvedChangeOrdersCents;
  const actualCostsCents = input.laborCostCents + input.expenseCostCents;
  const projectedFinalCostsCents = actualCostsCents + input.committedPoCents + input.estimatedRemainingCents;
  const projectedGrossProfitCents = revisedContractCents - projectedFinalCostsCents;
  const costDataRecorded = actualCostsCents > 0 || input.committedPoCents > 0;
  const projectedGrossMarginPct =
    costDataRecorded && revisedContractCents > 0
      ? Math.round((projectedGrossProfitCents / revisedContractCents) * 1000) / 10
      : null;

  return {
    revisedContractCents,
    actualCostsCents,
    projectedFinalCostsCents,
    projectedGrossProfitCents,
    projectedGrossMarginPct,
    unbilledContractCents: Math.max(0, revisedContractCents - input.invoicedCents),
    arBalanceCents: Math.max(0, input.invoicedCents - input.collectedCents),
    costDataRecorded,
  };
}

/**
 * Formula-injection-safe CSV cell escaper for Executive Financial & Operational exports (Section 17).
 */
export function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = String(raw ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replaceAll('"', '""')}"`;
  }
  return neutralized;
}

export function buildCsvDocument(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  return [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((row) => row.map(escapeCsvCell).join(",")),
  ].join("\n");
}
