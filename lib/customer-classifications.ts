export type CustomerBusinessClassification =
  | "end_user"
  | "general_contractor"
  | "electrical_contractor"
  | "subcontractor"
  | "uncategorized";

export type ClassificationOption = {
  code: CustomerBusinessClassification;
  label: string;
  singular: string;
};

export const CUSTOMER_CLASSIFICATIONS: readonly ClassificationOption[] = [
  { code: "end_user", label: "End Users", singular: "End User" },
  { code: "general_contractor", label: "General Contractors", singular: "General Contractor" },
  { code: "electrical_contractor", label: "Electrical Contractors", singular: "Electrical Contractor" },
  { code: "subcontractor", label: "Subcontractors", singular: "Subcontractor" },
  { code: "uncategorized", label: "Uncategorized", singular: "Uncategorized" },
] as const;

const VALID_CODES = new Set<string>(CUSTOMER_CLASSIFICATIONS.map((c) => c.code));

export function normalizeBusinessClassification(value: string | null | undefined): CustomerBusinessClassification {
  const clean = (value ?? "").trim().toLowerCase();
  if (VALID_CODES.has(clean)) return clean as CustomerBusinessClassification;
  return "uncategorized";
}

export function getClassificationLabel(value: string | null | undefined, singular = false): string {
  const code = normalizeBusinessClassification(value);
  const found = CUSTOMER_CLASSIFICATIONS.find((c) => c.code === code);
  if (!found) return "Uncategorized";
  return singular ? found.singular : found.label;
}

export function computeClassificationCounts<T extends { status?: string; business_classification?: string | null }>(
  customers: T[],
  statusFilter: "active" | "archived" | "merged" | "all" = "active",
): Record<"all" | CustomerBusinessClassification, number> {
  const counts: Record<"all" | CustomerBusinessClassification, number> = {
    all: 0,
    end_user: 0,
    general_contractor: 0,
    electrical_contractor: 0,
    subcontractor: 0,
    uncategorized: 0,
  };
  for (const c of customers) {
    const st = c.status ?? "active";
    if (statusFilter !== "all" && st !== statusFilter) continue;
    counts.all += 1;
    const cls = normalizeBusinessClassification(c.business_classification);
    counts[cls] += 1;
  }
  return counts;
}

export function formatLocationAddress(loc: {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  postal_code?: string | null;
}): string {
  const street = (loc.address ?? "").trim();
  const city = (loc.city ?? "").trim();
  const stateZip = [loc.state ?? "", loc.postal_code ?? ""].map((s) => s.trim()).filter(Boolean).join(" ");
  return [street, city, stateZip].filter(Boolean).join(", ");
}

export function filterCustomerLocations<
  T extends {
    id: string;
    customer_id: string;
    active: boolean;
    label: string;
    location_code?: string | null;
    address?: string | null;
    city?: string | null;
    state?: string | null;
  },
>(locations: T[], customerId: string, query: string): T[] {
  const q = query.trim().toLowerCase();
  return locations.filter((l) => {
    if (l.customer_id !== customerId || !l.active) return false;
    if (!q) return true;
    return (
      l.label.toLowerCase().includes(q) ||
      (l.location_code ?? "").toLowerCase().includes(q) ||
      (l.address ?? "").toLowerCase().includes(q) ||
      (l.city ?? "").toLowerCase().includes(q) ||
      (l.state ?? "").toLowerCase().includes(q)
    );
  });
}
