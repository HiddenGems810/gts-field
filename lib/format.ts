/**
 * Canonical integer-cent currency formatting and parsing helpers.
 * All monetary values in GTS OS are stored and calculated in integer cents
 * to avoid IEEE-754 floating-point drift.
 */

export function formatUsdCents(cents: number): string {
  const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  return `${negative ? "-" : ""}$${dollars.toLocaleString("en-US")}.${String(rem).padStart(2, "0")}`;
}

export function parseDollarsToCents(
  raw: string,
  options?: { allowNegative?: boolean },
): number {
  const parsed = Number.parseFloat(raw.replaceAll(",", "").trim());
  if (!Number.isFinite(parsed)) return 0;
  const cents = Math.round(parsed * 100);
  return options?.allowNegative ? cents : Math.max(0, cents);
}
