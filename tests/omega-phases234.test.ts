import assert from "node:assert/strict";
import test from "node:test";
import { buildCsvDocument, computeProjectProfitability, escapeCsvCell } from "../lib/omega-finance.ts";

test("profitability engine matches Section 13.3 illustrative dashboard ($105k / $65k / $70k / $35k / 33.3%)", () => {
  const res = computeProjectProfitability({
    originalContractCents: 9_500_000,
    approvedChangeOrdersCents: 1_000_000,
    invoicedCents: 5_250_000,
    collectedCents: 5_250_000,
    laborCostCents: 2_500_000,
    expenseCostCents: 4_000_000,
    committedPoCents: 0,
    estimatedRemainingCents: 500_000,
  });

  assert.equal(res.revisedContractCents, 10_500_000);
  assert.equal(res.actualCostsCents, 6_500_000);
  assert.equal(res.projectedFinalCostsCents, 7_000_000);
  assert.equal(res.projectedGrossProfitCents, 3_500_000);
  assert.equal(res.projectedGrossMarginPct, 33.3);
  assert.equal(res.unbilledContractCents, 5_250_000);
  assert.equal(res.arBalanceCents, 0);
  assert.equal(res.costDataRecorded, true);
});

test("missing cost data NEVER reports fake 100% profitability", () => {
  const res = computeProjectProfitability({
    originalContractCents: 5_000_000,
    approvedChangeOrdersCents: 0,
    invoicedCents: 2_500_000,
    collectedCents: 0,
    laborCostCents: 0,
    expenseCostCents: 0,
    committedPoCents: 0,
    estimatedRemainingCents: 0,
  });

  assert.equal(res.costDataRecorded, false);
  assert.equal(res.projectedGrossMarginPct, null);
  assert.equal(res.arBalanceCents, 2_500_000);
});

test("CSV report export neutralizes spreadsheet formula injection", () => {
  assert.equal(escapeCsvCell("=CMD|' /C calc'!A0"), "'=CMD|' /C calc'!A0");
  assert.equal(escapeCsvCell("+SUM(A1:A5)"), "'+SUM(A1:A5)");
  const csv = buildCsvDocument(["Job", "Total"], [["WO-100", 4500]]);
  assert.equal(csv, "Job,Total\nWO-100,4500");
});
