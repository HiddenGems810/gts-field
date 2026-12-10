export const PROPOSAL_DEFAULT_MAX_BYTES = 25 * 1024 * 1024;

export type ProposalEntryMode = "pdf_upload" | "manual";
export type ProposalPricingMode = "lump_sum" | "itemized";
export type ProposalTaxTreatment = "taxable" | "tax_exempt" | "custom";
export type ProposalStatus =
  | "draft"
  | "submitted"
  | "sent"
  | "accepted"
  | "approved"
  | "converted"
  | "declined"
  | "withdrawn"
  | "superseded";

export type ContractualMilestone = {
  id: string;
  label: string;
  amount_cents: number;
  requires_ops_approval: boolean;
};

export type ServiceTemplate = {
  code: string;
  name: string;
  description: string;
  default_revenue_category: string;
  requires_devices: boolean;
  requires_coverage_photos: boolean;
  requires_site_plan: boolean;
};

export const DEFAULT_SERVICE_TEMPLATES: ServiceTemplate[] = [
  {
    code: "general_service",
    name: "General / Custom Services",
    description: "Flexible technology services, installations, and custom deliverables.",
    default_revenue_category: "services",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "video_surveillance",
    name: "Video Surveillance",
    description: "Camera installation, mounting, recording, and coverage verification.",
    default_revenue_category: "surveillance",
    requires_devices: true,
    requires_coverage_photos: true,
    requires_site_plan: false,
  },
  {
    code: "access_control",
    name: "Access Control",
    description: "Badge readers, door controllers, maglocks, and credential testing.",
    default_revenue_category: "access_control",
    requires_devices: true,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "network_infrastructure",
    name: "Network Infrastructure",
    description: "Switching, routing, wireless access points, and rack commissioning.",
    default_revenue_category: "networking",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "structured_cabling",
    name: "Structured Cabling",
    description: "Low-voltage cabling, termination, testing, and pathway dress.",
    default_revenue_category: "cabling",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "technology_installation",
    name: "Technology Installation",
    description: "Commercial AV, workstations, and general equipment deployment.",
    default_revenue_category: "installation",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "maintenance_support",
    name: "Maintenance & Support",
    description: "Preventative maintenance, troubleshooting, and service calls.",
    default_revenue_category: "maintenance",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
  {
    code: "consulting",
    name: "Consulting & Advisory",
    description: "Assessments, architecture design, documentation, and project advisory.",
    default_revenue_category: "consulting",
    requires_devices: false,
    requires_coverage_photos: false,
    requires_site_plan: false,
  },
];

export const REVENUE_CLASSIFICATIONS = [
  { value: "services", label: "General Technology Services" },
  { value: "installation", label: "Technology Installation" },
  { value: "surveillance", label: "Video Surveillance" },
  { value: "access_control", label: "Access Control" },
  { value: "networking", label: "Network Infrastructure" },
  { value: "cabling", label: "Structured Cabling" },
  { value: "maintenance", label: "Maintenance & Support" },
  { value: "consulting", label: "Consulting & Advisory" },
  { value: "hardware", label: "Equipment & Hardware" },
] as const;

export const ACCEPTANCE_SOURCES = [
  { value: "signed_pdf", label: "Signed Proposal PDF" },
  { value: "client_email", label: "Client Email Approval" },
  { value: "po_received", label: "Customer Purchase Order (PO)" },
  { value: "portal_approval", label: "Customer Portal Acceptance" },
  { value: "verbal_confirmed", label: "Confirmed Written / Verbal Authorization" },
] as const;

export function sanitizeProposalFileName(rawName: string): string {
  const base = rawName
    .replace(/\\/g, "/")
    .split("/")
    .pop()
    ?.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, "")
    .replace(/\s+/g, "-")
    .trim() ?? "proposal.pdf";
  const withoutExt = base.replace(/\.pdf$/i, "").slice(0, 100) || "proposal";
  return `${withoutExt}.pdf`;
}

export function buildMilestonesFromPreset(
  preset: "single" | "deposit_50_50" | "progress_30_40_30",
  subtotalCents: number,
): ContractualMilestone[] {
  if (subtotalCents <= 0) return [];
  if (preset === "single") {
    return [
      {
        id: "completion",
        label: "Single Payment Upon Completion",
        amount_cents: subtotalCents,
        requires_ops_approval: true,
      },
    ];
  }
  if (preset === "deposit_50_50") {
    const first = Math.floor(subtotalCents / 2);
    return [
      { id: "deposit", label: "50% Mobilization Deposit", amount_cents: first, requires_ops_approval: false },
      { id: "final", label: "50% Final Completion", amount_cents: subtotalCents - first, requires_ops_approval: true },
    ];
  }
  const dep = Math.round(subtotalCents * 0.3);
  const mid = Math.round(subtotalCents * 0.4);
  const fin = Math.max(1, subtotalCents - dep - mid);
  return [
    { id: "deposit", label: "30% Mobilization Deposit", amount_cents: dep, requires_ops_approval: false },
    { id: "progress", label: "40% Mid-Project Progress", amount_cents: mid, requires_ops_approval: false },
    { id: "final", label: "30% Final Completion", amount_cents: fin, requires_ops_approval: true },
  ];
}

export async function validateProposalPdfFile(
  file: Pick<File, "name" | "type" | "size" | "arrayBuffer">,
  maxBytes = PROPOSAL_DEFAULT_MAX_BYTES,
): Promise<{ ok: true; sha256Hex: string; safeName: string } | { ok: false; error: string }> {
  const safeName = sanitizeProposalFileName(file.name || "");
  if (file.type && file.type !== "application/pdf") {
    return { ok: false, error: "Only PDF proposal documents (.pdf) are accepted." };
  }
  if (!file.name.toLowerCase().endsWith(".pdf")) {
    return { ok: false, error: "File must have a .pdf extension." };
  }
  if (file.size < 16) {
    return { ok: false, error: "This PDF file appears empty or truncated." };
  }
  if (file.size > maxBytes) {
    const mb = Math.round(maxBytes / (1024 * 1024));
    return { ok: false, error: `Proposal PDF exceeds the ${mb} MB limit.` };
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  // Verify %PDF- header signature
  const hasPdfHeader =
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d;
  if (!hasPdfHeader) {
    return { ok: false, error: "Invalid PDF signature. Upload a genuine PDF document." };
  }

  // Verify %%EOF trailer within last 2048 bytes to reject corrupted/truncated files
  const tailSlice = bytes.slice(Math.max(0, bytes.length - 2048));
  const tailText = new TextDecoder("latin1").decode(tailSlice);
  if (!tailText.includes("%%EOF")) {
    return { ok: false, error: "This PDF file appears incomplete or corrupted (missing EOF marker)." };
  }

  const digest = await crypto.subtle.digest("SHA-256", buffer);
  const sha256Hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return { ok: true, sha256Hex, safeName };
}

export function mergeWorkflowRequirements(
  selectedCodes: string[],
  templates: ServiceTemplate[] = DEFAULT_SERVICE_TEMPLATES,
) {
  const active = templates.filter((t) => selectedCodes.includes(t.code));
  return {
    requiresDevices: active.some((t) => t.requires_devices),
    requiresCoveragePhotos: active.some((t) => t.requires_coverage_photos),
    requiresSitePlan: active.some((t) => t.requires_site_plan),
    defaultRevenue: active[0]?.default_revenue_category ?? "services",
  };
}
