import { createDefaultDevicesForOrder, createSeedWorkspace } from "../domain/seed.ts";
import {
  SCHEMA_VERSION,
  type EvidenceItem,
  type FieldRecord,
  type WorkOrder,
  type WorkspaceStateSnapshot,
} from "../domain/types.ts";

const DB_NAME = "gts-field-v2";
const DB_VERSION = 2;
const STORE_ORDERS = "workOrders";
const STORE_RECORDS = "records";
const STORE_BLOBS = "blobs";
const STORE_META = "meta";

const LEGACY_DB_NAME = "gts-field-demo";
const LEGACY_STORE_NAME = "records";
const LEGACY_RECORD_KEY = "DEMO-1048";

export type PersistResult =
  | { ok: true }
  | {
      ok: false;
      reason: "unavailable" | "quota" | "aborted" | "corrupt";
      message: string;
    };

export type StorageDiagnostics = {
  available: boolean;
  usedBytes: number | null;
  quotaBytes: number | null;
  percentUsed: number | null;
  evidenceBytesStored: number;
  workOrderCount: number;
  blobCount: number;
};

type LegacyEvidenceItem = {
  id: string;
  name: string;
  kind: "coverage" | "device" | "verification";
  caption: string;
  blob: Blob | null;
  sizeBytes?: number;
  mediaType?: string;
  imageUrl?: string;
  addedAt: string;
};

type LegacyFieldRecord = {
  phase: FieldRecord["phase"];
  checked: string[];
  note: string;
  evidence: LegacyEvidenceItem[];
  managerNote: string;
  submittedAt: string | null;
  reviewedAt: string | null;
  closedAt: string | null;
};

let cachedDb: IDBDatabase | null = null;
const writeChains = new Map<string, Promise<unknown>>();

function enqueueWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = writeChains.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  writeChains.set(key, next.catch(() => undefined));
  return next;
}

function openDatabase(): Promise<IDBDatabase> {
  if (cachedDb) return Promise.resolve(cachedDb);

  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is unavailable in this browser."));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ORDERS)) {
        db.createObjectStore(STORE_ORDERS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: "workOrderId" });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: "key" });
      }
    };

    request.onblocked = () => {
      reject(new Error("Local database upgrade is blocked by another open tab."));
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        if (cachedDb === db) cachedDb = null;
      };
      db.onclose = () => {
        if (cachedDb === db) cachedDb = null;
      };
      cachedDb = db;
      resolve(db);
    };

    request.onerror = () => {
      reject(request.error ?? new Error("Could not open GTS Field local database."));
    };
  });
}

function classifyPersistError(err: unknown): PersistResult {
  if (err && typeof err === "object") {
    const name = "name" in err ? String((err as { name: unknown }).name) : "";
    const message = "message" in err ? String((err as { message: unknown }).message) : "";
    if (name === "QuotaExceededError" || message.toLowerCase().includes("quota")) {
      return {
        ok: false,
        reason: "quota",
        message: "Browser storage quota is full. Remove large unused photos or export and clear older work orders.",
      };
    }
    if (name === "AbortError") {
      return {
        ok: false,
        reason: "aborted",
        message: "Local save was interrupted before finishing. Your in-memory edits remain visible; retry saving.",
      };
    }
  }
  return {
    ok: false,
    reason: "unavailable",
    message: err instanceof Error ? err.message : "Local browser storage is unavailable.",
  };
}

async function readLegacyDemo1048(): Promise<LegacyFieldRecord | null> {
  if (typeof indexedDB === "undefined") return null;
  try {
    return await new Promise<LegacyFieldRecord | null>((resolve) => {
      const req = indexedDB.open(LEGACY_DB_NAME, 1);
      req.onupgradeneeded = () => {
        // Do not accidentally treat a brand-new empty DB as legacy data
        req.transaction?.abort();
      };
      req.onsuccess = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(LEGACY_STORE_NAME)) {
          db.close();
          resolve(null);
          return;
        }
        const tx = db.transaction(LEGACY_STORE_NAME, "readonly");
        const getReq = tx.objectStore(LEGACY_STORE_NAME).get(LEGACY_RECORD_KEY);
        getReq.onsuccess = () => {
          const val = (getReq.result as LegacyFieldRecord | undefined) ?? null;
          resolve(val);
        };
        getReq.onerror = () => resolve(null);
        tx.oncomplete = () => db.close();
        tx.onerror = () => db.close();
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

function sanitizeHydratedRecord(raw: FieldRecord, fallbackOrder: WorkOrder | undefined): FieldRecord {
  const devices =
    Array.isArray(raw.devices) && raw.devices.length > 0
      ? raw.devices
      : createDefaultDevicesForOrder(fallbackOrder?.code ?? "DEMO");
  return {
    schemaVersion: SCHEMA_VERSION,
    workOrderId: raw.workOrderId,
    phase: raw.phase ?? "work",
    revision: typeof raw.revision === "number" && raw.revision > 0 ? raw.revision : 1,
    checked: Array.isArray(raw.checked) ? raw.checked : [],
    devices,
    note: typeof raw.note === "string" ? raw.note : "",
    evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
    managerNote: typeof raw.managerNote === "string" ? raw.managerNote : "",
    reviewHistory: Array.isArray(raw.reviewHistory) ? raw.reviewHistory : [],
    sitePlanRevisionUsed: raw.sitePlanRevisionUsed ?? null,
    submittedAt: raw.submittedAt ?? null,
    reviewedAt: raw.reviewedAt ?? null,
    closedAt: raw.closedAt ?? null,
    updatedAt: raw.updatedAt ?? new Date().toISOString(),
    closeout: raw.closeout ?? null,
  };
}

export async function loadOrInitializeWorkspace(): Promise<{
  workOrders: WorkOrder[];
  records: FieldRecord[];
  blobs: Map<string, Blob>;
  migratedFromV1: boolean;
}> {
  const db = await openDatabase();

  const existingOrders = await new Promise<WorkOrder[]>((resolve, reject) => {
    const tx = db.transaction(STORE_ORDERS, "readonly");
    const req = tx.objectStore(STORE_ORDERS).getAll();
    req.onsuccess = () => resolve((req.result as WorkOrder[]) ?? []);
    req.onerror = () => reject(req.error ?? new Error("Failed reading work orders."));
  });

  if (existingOrders.length === 0) {
    const seed = createSeedWorkspace(new Date().toISOString());
    const migratedBlobs = new Map<string, Blob>();
    let migratedFromV1 = false;

    const legacy = await readLegacyDemo1048();
    if (legacy) {
      const idx = seed.records.findIndex((r) => r.workOrderId === "wo-1048");
      if (idx >= 0) {
        const migratedEvidence: EvidenceItem[] = [];
        for (const item of legacy.evidence ?? []) {
          const blobId = item.blob ? `blob-${item.id}` : null;
          if (blobId && item.blob) {
            migratedBlobs.set(blobId, item.blob);
          }
          migratedEvidence.push({
            id: item.id,
            workOrderId: "wo-1048",
            name: item.name,
            kind: item.kind ?? "coverage",
            deviceId: null,
            caption: item.caption ?? "",
            mediaType: item.mediaType ?? item.blob?.type ?? "image/jpeg",
            sizeBytes: item.sizeBytes ?? item.blob?.size ?? 0,
            width: null,
            height: null,
            sha256: null,
            blobId,
            previewUrl: item.imageUrl,
            isIllustrativeSample: false,
            addedAt: item.addedAt ?? new Date().toISOString(),
          });
        }
        seed.records[idx] = {
          ...seed.records[idx],
          phase: legacy.phase ?? "work",
          checked: Array.isArray(legacy.checked) ? legacy.checked : [],
          note: legacy.note ?? "",
          managerNote: legacy.managerNote ?? "",
          submittedAt: legacy.submittedAt ?? null,
          reviewedAt: legacy.reviewedAt ?? null,
          closedAt: legacy.closedAt ?? null,
          evidence: migratedEvidence,
          revision: 2,
          updatedAt: new Date().toISOString(),
        };
        migratedFromV1 = true;
      }
    }

    await persistFullWorkspace(seed.workOrders, seed.records, migratedBlobs);
    return {
      workOrders: seed.workOrders,
      records: seed.records,
      blobs: migratedBlobs,
      migratedFromV1,
    };
  }

  const [rawRecords, rawBlobRows] = await Promise.all([
    new Promise<FieldRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_RECORDS, "readonly");
      const req = tx.objectStore(STORE_RECORDS).getAll();
      req.onsuccess = () => resolve((req.result as FieldRecord[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error("Failed reading records."));
    }),
    new Promise<Array<{ id: string; blob: Blob }>>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, "readonly");
      const req = tx.objectStore(STORE_BLOBS).getAll();
      req.onsuccess = () => resolve((req.result as Array<{ id: string; blob: Blob }>) ?? []);
      req.onerror = () => reject(req.error ?? new Error("Failed reading blobs."));
    }),
  ]);

  const ordersById = new Map(existingOrders.map((o) => [o.id, o]));
  const records = rawRecords.map((r) => sanitizeHydratedRecord(r, ordersById.get(r.workOrderId)));
  const blobs = new Map<string, Blob>();
  for (const row of rawBlobRows) {
    if (row?.id && row.blob instanceof Blob) {
      blobs.set(row.id, row.blob);
    }
  }

  return { workOrders: existingOrders, records, blobs, migratedFromV1: false };
}

export async function persistFullWorkspace(
  workOrders: WorkOrder[],
  records: FieldRecord[],
  blobs?: Map<string, Blob>,
): Promise<PersistResult> {
  return enqueueWrite("workspace", async () => {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const storeNames = blobs
          ? [STORE_ORDERS, STORE_RECORDS, STORE_BLOBS, STORE_META]
          : [STORE_ORDERS, STORE_RECORDS, STORE_META];
        const tx = db.transaction(storeNames, "readwrite");
        const orderStore = tx.objectStore(STORE_ORDERS);
        const recordStore = tx.objectStore(STORE_RECORDS);
        const metaStore = tx.objectStore(STORE_META);

        orderStore.clear();
        for (const order of workOrders) orderStore.put(order);

        recordStore.clear();
        for (const rec of records) recordStore.put(rec);

        if (blobs) {
          const blobStore = tx.objectStore(STORE_BLOBS);
          blobStore.clear();
          for (const [id, blob] of blobs.entries()) {
            blobStore.put({ id, blob });
          }
        }

        metaStore.put({ key: "schemaVersion", value: SCHEMA_VERSION, updatedAt: new Date().toISOString() });

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Failed writing workspace."));
        tx.onabort = () => reject(tx.error ?? new Error("Workspace save aborted."));
      });
      return { ok: true };
    } catch (err) {
      return classifyPersistError(err);
    }
  });
}

export async function persistWorkOrderAndRecord(
  workOrder: WorkOrder,
  record: FieldRecord,
  addedBlobs: Array<{ id: string; blob: Blob }> = [],
  removedBlobIds: string[] = [],
): Promise<PersistResult> {
  return enqueueWrite(`order:${workOrder.id}`, async () => {
    try {
      const db = await openDatabase();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_ORDERS, STORE_RECORDS, STORE_BLOBS], "readwrite");
        tx.objectStore(STORE_ORDERS).put(workOrder);
        tx.objectStore(STORE_RECORDS).put(record);
        const blobStore = tx.objectStore(STORE_BLOBS);
        for (const entry of addedBlobs) {
          blobStore.put({ id: entry.id, blob: entry.blob });
        }
        for (const id of removedBlobIds) {
          blobStore.delete(id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error ?? new Error("Failed saving work order record."));
        tx.onabort = () => reject(tx.error ?? new Error("Work order save aborted."));
      });
      return { ok: true };
    } catch (err) {
      return classifyPersistError(err);
    }
  });
}

export async function resetWorkspaceToSeed(): Promise<{
  ok: boolean;
  workOrders: WorkOrder[];
  records: FieldRecord[];
  error?: string;
}> {
  const seed = createSeedWorkspace();
  const res = await persistFullWorkspace(seed.workOrders, seed.records, new Map());
  if (!res.ok) {
    return { ok: false, workOrders: seed.workOrders, records: seed.records, error: res.message };
  }
  return { ok: true, workOrders: seed.workOrders, records: seed.records };
}

export async function readStorageDiagnostics(
  workOrders: readonly WorkOrder[],
  records: readonly FieldRecord[],
): Promise<StorageDiagnostics> {
  const evidenceBytesStored = records.reduce(
    (sum, rec) => sum + rec.evidence.reduce((inner, item) => inner + (item.blobId ? item.sizeBytes : 0), 0),
    0,
  );
  const blobCount = records.reduce(
    (sum, rec) => sum + rec.evidence.filter((item) => Boolean(item.blobId)).length,
    0,
  );

  let usedBytes: number | null = null;
  let quotaBytes: number | null = null;
  let percentUsed: number | null = null;

  if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
    try {
      const estimate = await navigator.storage.estimate();
      usedBytes = typeof estimate.usage === "number" ? estimate.usage : null;
      quotaBytes = typeof estimate.quota === "number" ? estimate.quota : null;
      if (usedBytes !== null && quotaBytes && quotaBytes > 0) {
        percentUsed = Math.min(100, Math.round((usedBytes / quotaBytes) * 1000) / 10);
      }
    } catch {
      // Ignore quota estimation errors on restricted browsers
    }
  }

  return {
    available: typeof indexedDB !== "undefined",
    usedBytes,
    quotaBytes,
    percentUsed,
    evidenceBytesStored,
    workOrderCount: workOrders.length,
    blobCount,
  };
}

export function buildWorkspaceExportSnapshot(
  workOrders: WorkOrder[],
  records: FieldRecord[],
): WorkspaceStateSnapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    workOrders,
    records,
  };
}

export const WORKSPACE_BROADCAST_CHANNEL = "gts-field-v2-sync";

export function broadcastWorkspaceMutation(workOrderId: string, revision: number): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(WORKSPACE_BROADCAST_CHANNEL);
    channel.postMessage({ type: "record-updated", workOrderId, revision, at: Date.now() });
    channel.close();
  } catch {
    // Ignore channel errors on unsupported origins
  }
}
