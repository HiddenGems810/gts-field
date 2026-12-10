export const CHECKLIST = [
  {
    id: "coverage",
    group: "Placement",
    title: "Confirm camera coverage against the approved plan",
    detail: "Check every entry, circulation path and perimeter line for a clear view.",
  },
  {
    id: "mounting",
    group: "Placement",
    title: "Secure mounts and seal all cable entries",
    detail: "Verify hardware, weather seals and strain relief at each installed position.",
  },
  {
    id: "labels",
    group: "Infrastructure",
    title: "Label camera runs at the device and head-end",
    detail: "Match field labels to the rack schedule and patch-panel port.",
  },
  {
    id: "recording",
    group: "Commissioning",
    title: "Verify live view and recording in the video platform",
    detail: "Confirm each stream is named, recording and available to the control desk.",
  },
  {
    id: "handoff",
    group: "Commissioning",
    title: "Test remote view and confirm operator handoff",
    detail: "Check the approved viewing path with the site contact before leaving.",
  },
];

export type EvidenceKind = "coverage" | "device" | "verification";
export type RecordPhase =
  | "work"
  | "submitted"
  | "changes-requested"
  | "approved"
  | "closed";

export type EvidenceItem = {
  id: string;
  name: string;
  kind: EvidenceKind;
  caption: string;
  blob: Blob | null;
  sizeBytes?: number;
  mediaType?: string;
  remotePath?: string;
  imageUrl?: string;
  addedAt: string;
};

export function restoreEvidenceAt(evidence: EvidenceItem[], item: EvidenceItem, index: number): EvidenceItem[] {
  if (evidence.some((existing) => existing.id === item.id)) return evidence;
  const position = Math.max(0, Math.min(index, evidence.length));
  return [...evidence.slice(0, position), item, ...evidence.slice(position)];
}

const MAX_EVIDENCE_BYTES = 12 * 1024 * 1024;
const MAX_RECORD_EVIDENCE_BYTES = 40 * 1024 * 1024;

export function validateEvidenceFile(file: Pick<File, "type" | "size">, currentBytes: number): string | null {
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) return "Use a JPEG, PNG, or WebP photo.";
  if (file.size < 1 || file.size > MAX_EVIDENCE_BYTES) return "Each photo must be 12 MB or smaller.";
  if (currentBytes + file.size > MAX_RECORD_EVIDENCE_BYTES) return "Keep the total evidence under 40 MB per work order.";
  return null;
}

export type FieldRecord = {
  phase: RecordPhase;
  checked: string[];
  note: string;
  evidence: EvidenceItem[];
  managerNote: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  closedAt: string | null;
};

export function createDefaultRecord(): FieldRecord {
  return {
    phase: "work",
    checked: [],
    note: "",
    evidence: [],
    managerNote: "",
    submittedAt: null,
    reviewedAt: null,
    closedAt: null,
  };
}

const DB_NAME = "gts-field-demo";
const STORE_NAME = "records";
const RECORD_KEY = "DEMO-1048";

export type TeamDraft = {
  record: FieldRecord;
  recordId: string | null;
  baseVersion: number;
  pending: boolean;
};

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not support local draft storage."));
      return;
    }

    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open local draft storage."));
  });
}

async function readValue<T>(key: string): Promise<T | null> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(key);
    request.onsuccess = () => {
      database.close();
      resolve((request.result as T | undefined) ?? null);
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not read the saved draft."));
    };
  });
}

async function writeValue<T>(key: string, value: T): Promise<void> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(value, key);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not save the field record."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Saving the field record was interrupted."));
    };
  });
}

async function deleteValue(key: string): Promise<void> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(key);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error("Could not clear the local field record."));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error("Clearing the local field record was interrupted."));
    };
  });
}

export function loadRecord(key = RECORD_KEY): Promise<FieldRecord | null> {
  return readValue<FieldRecord>(key);
}

export function saveRecord(record: FieldRecord, key = RECORD_KEY): Promise<void> {
  return writeValue(key, record);
}

export function loadTeamDraft(key: string): Promise<TeamDraft | null> {
  return readValue<TeamDraft>(key);
}

export function saveTeamDraft(key: string, draft: TeamDraft): Promise<void> {
  return writeValue(key, draft);
}

export function clearRecord(key = RECORD_KEY): Promise<void> {
  return deleteValue(key);
}

export type SubmissionRequirements = {
  requiresDevices?: boolean;
  requiresCoveragePhotos?: boolean;
};

export function validateForSubmission(
  record: FieldRecord,
  planApproved = true,
  requirements?: SubmissionRequirements,
): string[] {
  const missing: string[] = [];
  const checked = new Set(record.checked);
  const needsCoverage = requirements?.requiresCoveragePhotos ?? true;
  const needsDevices = requirements?.requiresDevices ?? true;

  if (needsCoverage && CHECKLIST.some((item) => !checked.has(item.id))) {
    missing.push("complete every installation check");
  }
  if (needsCoverage && !record.evidence.some((item) => item.kind === "coverage")) {
    missing.push("add a coverage photo");
  }
  if (needsDevices && !record.evidence.some((item) => item.kind === "device")) {
    missing.push("add an installed-device photo");
  }
  if (!record.note.trim()) {
    missing.push("write a field note");
  }
  if (!planApproved) {
    missing.push("wait for the project manager to approve the site plan");
  }

  return missing;
}
