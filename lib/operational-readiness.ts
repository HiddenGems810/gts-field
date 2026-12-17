/**
 * REQ-CL-13 / 13A / 13B / 13C / 13D — Centralized Operational Readiness Policy
 *
 * Mirrors the authoritative PostgreSQL validation functions in Migration #25
 * (`gts_field_private.is_meaningful_text`, `is_valid_contact_method`,
 * `assert_shift_publish_ready`, etc.) so UI pre-flight feedback and database
 * enforcement stay 100% consistent without duplicating validation rules.
 */

export const INTERNAL_ASSIGNMENT_TYPES = [
  "shop",
  "training",
  "warehouse",
  "office",
  "pto",
] as const;

export const CUSTOMER_FACING_ASSIGNMENT_TYPES = [
  "project",
  "service_call",
] as const;

export type InternalAssignmentType = (typeof INTERNAL_ASSIGNMENT_TYPES)[number];
export type CustomerFacingAssignmentType = (typeof CUSTOMER_FACING_ASSIGNMENT_TYPES)[number];
export type ShiftAssignmentType = InternalAssignmentType | CustomerFacingAssignmentType | "tentative";

const PLACEHOLDER_TOKENS = new Set([
  "tbd",
  "n/a",
  "na",
  "none",
  "null",
  "nil",
  "unknown",
  "pending",
  "todo",
  "to be determined",
  "xxx",
  "xxxx",
  "asdf",
  "test",
  "testing",
  "-",
  "--",
  "---",
  ".",
  "..",
  "...",
]);

export function isMeaningfulText(value: string | null | undefined, minLength = 2): boolean {
  const cleaned = (value ?? "").trim();
  if (cleaned.length < minLength) return false;
  if (PLACEHOLDER_TOKENS.has(cleaned.toLowerCase())) return false;
  if (/^[-_.*?\s]+$/.test(cleaned)) return false;
  return true;
}

export function isValidEmail(value: string | null | undefined): boolean {
  const cleaned = (value ?? "").trim();
  if (cleaned.length < 5 || cleaned.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned);
}

export function isValidPhone(value: string | null | undefined): boolean {
  const digits = (value ?? "").replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return false;
  // Reject all-identical repeating digits such as 000-000-0000 or 111-1111
  if (/^(\d)\1+$/.test(digits)) return false;
  return true;
}

export function hasValidContactMethod(
  phone: string | null | undefined,
  email: string | null | undefined,
): boolean {
  return isValidPhone(phone) || isValidEmail(email);
}

export function isInternalAssignmentType(type: string | null | undefined): boolean {
  return INTERNAL_ASSIGNMENT_TYPES.includes((type ?? "").toLowerCase() as InternalAssignmentType);
}

export type ContactCandidate = {
  name?: string | null;
  phone?: string | null;
  email?: string | null;
};

export type ResolvedContact = {
  name: string;
  phone: string;
  email: string;
  source: "assignment" | "ticket_or_order" | "location" | "customer" | "missing";
  complete: boolean;
};

/**
 * 4-tier Point-of-Contact resolution hierarchy (REQ-CL-13A):
 * 1. Explicit assignment-specific contact
 * 2. Applicable service-ticket or work-order contact
 * 3. Saved physical location contact
 * 4. Explicitly confirmed customer-level contact
 *
 * Contact identity integrity rule: NEVER mix a name from one person/layer with
 * a phone or email from a different person/layer. Partial fields may only be
 * combined when the normalized names match (same authoritative person).
 */
export function resolveContactHierarchy(layers: {
  explicit?: ContactCandidate | null;
  ticketOrOrder?: ContactCandidate | null;
  location?: ContactCandidate | null;
  customer?: ContactCandidate | null;
}): ResolvedContact {
  const ordered: Array<[ResolvedContact["source"], ContactCandidate | null | undefined]> = [
    ["assignment", layers.explicit],
    ["ticket_or_order", layers.ticketOrOrder],
    ["location", layers.location],
    ["customer", layers.customer],
  ];

  const normalized = ordered
    .filter((entry): entry is [ResolvedContact["source"], ContactCandidate] => Boolean(entry[1]))
    .map(([source, c]) => ({
      source,
      name: (c.name ?? "").trim(),
      phone: (c.phone ?? "").trim(),
      email: (c.email ?? "").trim(),
    }));

  // If the highest-priority layer specifies an explicit person name, treat THAT person as authoritative.
  // Only merge phone/email from lower layers if their normalized name matches the same person.
  const firstNamed = normalized.find((layer) => isMeaningfulText(layer.name, 2));
  if (firstNamed) {
    let phone = isValidPhone(firstNamed.phone) ? firstNamed.phone : "";
    let email = isValidEmail(firstNamed.email) ? firstNamed.email : "";
    const targetNameKey = firstNamed.name.toLowerCase();

    for (const layer of normalized) {
      if (layer === firstNamed) continue;
      if (layer.name.toLowerCase() !== targetNameKey) continue;
      if (!phone && isValidPhone(layer.phone)) phone = layer.phone;
      if (!email && isValidEmail(layer.email)) email = layer.email;
    }

    if (hasValidContactMethod(phone, email)) {
      return {
        name: firstNamed.name,
        phone,
        email,
        source: firstNamed.source,
        complete: true,
      };
    }

    // If the explicit/assignment layer named a specific person without contact details,
    // do NOT silently fall back to a different person (e.g., corporate billing) — require completion!
    if (firstNamed.source === "assignment") {
      return {
        name: firstNamed.name,
        phone,
        email,
        source: firstNamed.source,
        complete: false,
      };
    }
  }

  // Otherwise, select the highest-priority layer that has a complete coherent contact identity
  for (const layer of normalized) {
    if (isMeaningfulText(layer.name, 2) && hasValidContactMethod(layer.phone, layer.email)) {
      return {
        name: layer.name,
        phone: isValidPhone(layer.phone) ? layer.phone : "",
        email: isValidEmail(layer.email) ? layer.email : "",
        source: layer.source,
        complete: true,
      };
    }
  }

  return {
    name: firstNamed?.name ?? "",
    phone: firstNamed && isValidPhone(firstNamed.phone) ? firstNamed.phone : "",
    email: firstNamed && isValidEmail(firstNamed.email) ? firstNamed.email : "",
    source: firstNamed ? firstNamed.source : "missing",
    complete: false,
  };
}

export type ReadinessResult = {
  ready: boolean;
  missing: string[];
};

export function evaluateCustomerReadiness(input: {
  name?: string | null;
  contactName?: string | null;
  contactPhone?: string | null;
  contactEmail?: string | null;
}): ReadinessResult {
  const missing: string[] = [];
  if (!isMeaningfulText(input.name, 2)) missing.push("Customer or company name");
  if (!isMeaningfulText(input.contactName, 2)) missing.push("Primary point-of-contact name");
  if (!hasValidContactMethod(input.contactPhone, input.contactEmail)) {
    missing.push("At least one valid contact method (phone or email)");
  }
  return { ready: missing.length === 0, missing };
}

export function evaluateProposalReadiness(input: {
  customerId?: string | null;
  title?: string | null;
  siteAddress?: string | null;
  pocName?: string | null;
  pocPhone?: string | null;
  pocEmail?: string | null;
  scope?: string | null;
}): ReadinessResult {
  const missing: string[] = [];
  if (!input.customerId) missing.push("Customer account");
  if (!isMeaningfulText(input.title, 2)) missing.push("Proposal title");
  if (!isMeaningfulText(input.siteAddress, 4)) missing.push("Physical service location or address");
  if (!isMeaningfulText(input.pocName, 2)) missing.push("Point-of-contact name");
  if (!hasValidContactMethod(input.pocPhone, input.pocEmail)) {
    missing.push("Valid contact phone or email");
  }
  if (!isMeaningfulText(input.scope, 4)) missing.push("Meaningful scope of work");
  return { ready: missing.length === 0, missing };
}

export function evaluateServiceTicketReadiness(input: {
  customerId?: string | null;
  siteAddress?: string | null;
  title?: string | null;
  pocName?: string | null;
  pocPhone?: string | null;
  pocEmail?: string | null;
  description?: string | null;
  tasks?: string[] | null;
}): ReadinessResult {
  const missing: string[] = [];
  if (!input.customerId) missing.push("Customer account");
  if (!isMeaningfulText(input.siteAddress, 4)) missing.push("Physical service address");
  if (!isMeaningfulText(input.title, 3)) missing.push("Issue summary / service title");
  if (!isMeaningfulText(input.pocName, 2)) missing.push("Point-of-contact name");
  if (!hasValidContactMethod(input.pocPhone, input.pocEmail)) {
    missing.push("Valid contact phone or email");
  }
  const hasTasks = (input.tasks ?? []).some((t) => isMeaningfulText(t, 2));
  if (!isMeaningfulText(input.description, 4) && !hasTasks) {
    missing.push("Meaningful scope of work, issue description, or at least one actionable task");
  }
  return { ready: missing.length === 0, missing };
}

export function evaluateWorkOrderReadiness(input: {
  siteName?: string | null;
  siteAddress?: string | null;
  pocName?: string | null;
  pocPhone?: string | null;
  pocEmail?: string | null;
  scope?: string | null;
  tasks?: string[] | null;
}): ReadinessResult {
  const missing: string[] = [];
  if (!isMeaningfulText(input.siteName, 2)) missing.push("Job title or site name");
  if (!isMeaningfulText(input.siteAddress, 4)) missing.push("Physical service address");
  if (!isMeaningfulText(input.pocName, 2)) missing.push("Point-of-contact name");
  if (!hasValidContactMethod(input.pocPhone, input.pocEmail)) {
    missing.push("Valid contact phone or email");
  }
  const hasTasks = (input.tasks ?? []).some((t) => isMeaningfulText(t, 2));
  if (!isMeaningfulText(input.scope, 4) && !hasTasks) {
    missing.push("Meaningful scope of work or actionable tasks");
  }
  return { ready: missing.length === 0, missing };
}

export type ShiftReadinessInput = {
  assignmentType: string;
  confirmationStatus: "confirmed" | "tentative" | string;
  projectId?: string | null;
  serviceRequestId?: string | null;
  siteAddress?: string | null;
  pocName?: string | null;
  pocPhone?: string | null;
  pocEmail?: string | null;
  scopeSummary?: string | null;
  notes?: string | null;
  tasks?: string[] | null;
  startTime?: string | null;
  endTime?: string | null;
  assignedUserCount?: number;
};

export type ShiftReadinessChecklist = {
  ready: boolean;
  isInternal: boolean;
  isDraft: boolean;
  missing: string[];
  checks: Array<{ key: string; label: string; ok: boolean }>;
};

export function evaluateShiftPublishReadiness(input: ShiftReadinessInput): ShiftReadinessChecklist {
  const type = (input.assignmentType || "project").toLowerCase();
  const isInternal = isInternalAssignmentType(type);
  const isDraft = input.confirmationStatus === "tentative" || type === "tentative";
  const timeValid = Boolean(input.startTime && input.endTime && input.startTime < input.endTime);
  const techValid = (input.assignedUserCount ?? 0) > 0;

  if (isInternal) {
    const missing: string[] = [];
    if (input.projectId || input.serviceRequestId) {
      missing.push("Internal activity types cannot be linked to a customer project or service ticket");
    }
    if (!timeValid) missing.push("Valid start and end time");
    if (!isDraft && !techValid) missing.push("Assigned employee");
    return {
      ready: missing.length === 0,
      isInternal: true,
      isDraft,
      missing,
      checks: [
        { key: "internal", label: "Internal activity classification (no customer site required)", ok: !input.projectId && !input.serviceRequestId },
        { key: "tech", label: "Employee assignment valid", ok: isDraft || techValid },
        { key: "schedule", label: "Schedule timing valid", ok: timeValid },
      ],
    };
  }

  const addressOk = isMeaningfulText(input.siteAddress, 4);
  const pocOk = isMeaningfulText(input.pocName, 2) && hasValidContactMethod(input.pocPhone, input.pocEmail);
  const hasTasks = (input.tasks ?? []).some((t) => isMeaningfulText(t, 2));
  const workOk = isMeaningfulText(input.scopeSummary, 4) || isMeaningfulText(input.notes, 4) || hasTasks;

  const missing: string[] = [];
  if (!isDraft) {
    if (!addressOk) missing.push("Physical service address");
    if (!isMeaningfulText(input.pocName, 2)) missing.push("Point-of-contact name");
    if (!hasValidContactMethod(input.pocPhone, input.pocEmail)) missing.push("Valid contact phone or email");
    if (!workOk) missing.push("Meaningful scope of work or actionable shift tasks");
    if (!techValid) missing.push("Assigned technician or crew");
  }
  if (!timeValid) missing.push("Valid start and end time");

  return {
    ready: missing.length === 0,
    isInternal: false,
    isDraft,
    missing,
    checks: [
      { key: "location", label: "Customer & physical service address verified", ok: addressOk },
      { key: "poc", label: "Point of contact & phone/email available", ok: pocOk },
      { key: "work", label: "Scope of work or actionable tasks provided", ok: workOk },
      { key: "tech", label: "Technician assignment valid", ok: isDraft || techValid },
      { key: "schedule", label: "Schedule timing confirmed", ok: timeValid },
    ],
  };
}
