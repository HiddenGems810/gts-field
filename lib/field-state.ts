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
  blob: Blob;
  addedAt: string;
};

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

export async function loadRecord(): Promise<FieldRecord | null> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(RECORD_KEY);
    request.onsuccess = () => {
      database.close();
      resolve((request.result as FieldRecord | undefined) ?? null);
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error("Could not read the saved draft."));
    };
  });
}

export async function saveRecord(record: FieldRecord): Promise<void> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(record, RECORD_KEY);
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

export async function clearRecord(): Promise<void> {
  const database = await openStore();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(RECORD_KEY);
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

export function validateForSubmission(record: FieldRecord): string[] {
  const missing: string[] = [];
  const checked = new Set(record.checked);

  if (CHECKLIST.some((item) => !checked.has(item.id))) {
    missing.push("complete every installation check");
  }
  if (!record.evidence.some((item) => item.kind === "coverage")) {
    missing.push("add a coverage photo");
  }
  if (!record.evidence.some((item) => item.kind === "device")) {
    missing.push("add an installed-device photo");
  }
  if (!record.note.trim()) {
    missing.push("write a field note");
  }

  return missing;
}
