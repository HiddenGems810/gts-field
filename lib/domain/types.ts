export const SCHEMA_VERSION = 2 as const;

export type RoleMode = "technician" | "project_manager";

export type RecordPhase =
  | "work"
  | "submitted"
  | "changes-requested"
  | "approved"
  | "closed";

export type WorkOrderPriority = "routine" | "priority" | "critical";

export type OperationalStatus = "active" | "cancelled";

export type DerivedWorkOrderStatus =
  | "upcoming"
  | "active"
  | "review"
  | "correction"
  | "approved"
  | "complete"
  | "cancelled";

export type WorkOrderFilter =
  | "all"
  | "active"
  | "upcoming"
  | "review"
  | "correction"
  | "approved"
  | "complete"
  | "cancelled";

export type EvidenceKind = "coverage" | "device" | "verification" | "rack";

export type SitePlanStatus = "pending" | "approved" | "superseded";

export type ChecklistDefinition = {
  id: string;
  group: "Placement" | "Infrastructure" | "Commissioning";
  title: string;
  detail: string;
  requiredForApproval: boolean;
};

export type DeviceCategory = "camera" | "nvr" | "switch";

export type DeviceVerification = {
  id: string;
  code: string;
  name: string;
  category: DeviceCategory;
  model: string;
  zone: string;
  mountType: string;
  ipOrChannel: string;
  cableLabel: string;
  verified: boolean;
  verifiedAt: string | null;
  note: string;
  planX: number;
  planY: number;
  fovAngle?: number;
};

export type SitePlanRevision = {
  id: string;
  revision: string;
  fileName: string;
  mediaType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  byteSize: number;
  status: SitePlanStatus;
  uploadedBy: string;
  uploadedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  notes: string;
};

export type FloorPlanZone = {
  label: string;
  x: number;
  y: number;
};

export type FloorPlanLayout = {
  floorLabel: string;
  outlinePath: string;
  interiorWallsPath: string;
  zones: FloorPlanZone[];
};

export type WorkOrder = {
  id: string;
  code: string;
  siteName: string;
  siteLocation: string;
  clientLabel: string;
  priority: WorkOrderPriority;
  scope: string;
  assignedTech: string;
  projectManager: string;
  scheduledFor: string;
  sitePlanRequired: boolean;
  sitePlans: SitePlanRevision[];
  operationalStatus: OperationalStatus;
  contextInstructions: string;
  floorPlan: FloorPlanLayout;
  createdAt: string;
};

export type EvidenceItem = {
  id: string;
  workOrderId: string;
  name: string;
  kind: EvidenceKind;
  deviceId: string | null;
  caption: string;
  mediaType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  sha256: string | null;
  blobId: string | null;
  previewUrl?: string;
  isIllustrativeSample?: boolean;
  addedAt: string;
};

export type ReviewAction =
  | "submitted"
  | "correction_requested"
  | "approved"
  | "closed";

export type ReviewDecision = {
  id: string;
  round: number;
  action: ReviewAction;
  actorName: string;
  actorRole: RoleMode;
  timestamp: string;
  note: string;
  targetDeviceIds: string[];
  targetCheckIds: string[];
  resolvedAt?: string | null;
  snapshotSummary: {
    checksCompleted: number;
    checksTotal: number;
    devicesVerified: number;
    devicesTotal: number;
    evidenceCount: number;
    sitePlanRevision: string | null;
    fieldNoteExcerpt: string;
  };
};

export type CloseoutPackage = {
  documentId: string;
  schemaVersion: number;
  generatedAt: string;
  generatedBy: string;
  workOrderCode: string;
  siteName: string;
  siteLocation: string;
  clientLabel: string;
  priority: WorkOrderPriority;
  scope: string;
  scheduledFor: string;
  fieldLead: string;
  projectManager: string;
  sitePlanRevision: string | null;
  sitePlanFileName: string | null;
  sitePlanApprovedAt: string | null;
  checklistResults: Array<{
    id: string;
    group: string;
    title: string;
    verified: boolean;
  }>;
  deviceResults: Array<{
    code: string;
    name: string;
    category: DeviceCategory;
    model: string;
    zone: string;
    ipOrChannel: string;
    cableLabel: string;
    verified: boolean;
    verifiedAt: string | null;
    note: string;
  }>;
  evidenceManifest: Array<{
    id: string;
    kind: EvidenceKind;
    deviceCode: string | null;
    fileName: string;
    mediaType: string;
    sizeBytes: number;
    width: number | null;
    height: number | null;
    sha256: string | null;
    caption: string;
    addedAt: string;
    isIllustrativeSample: boolean;
  }>;
  fieldNote: string;
  reviewHistory: ReviewDecision[];
  approvalDecision: {
    approvedBy: string;
    approvedAt: string;
    note: string;
  };
  integrityDigest: string;
  syntheticDisclaimer: string;
};

export type FieldRecord = {
  schemaVersion: number;
  workOrderId: string;
  phase: RecordPhase;
  revision: number;
  checked: string[];
  devices: DeviceVerification[];
  note: string;
  evidence: EvidenceItem[];
  managerNote: string;
  reviewHistory: ReviewDecision[];
  sitePlanRevisionUsed: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
  closedAt: string | null;
  updatedAt: string;
  closeout: CloseoutPackage | null;
};

export type WorkspaceStateSnapshot = {
  schemaVersion: number;
  exportedAt: string;
  workOrders: WorkOrder[];
  records: FieldRecord[];
};
