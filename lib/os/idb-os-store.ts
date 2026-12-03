import { createSeedOsWorkspace } from "./seed-os.ts";
import {
  OS_SCHEMA_VERSION,
  type GtsOsBackupBundle,
  type GtsOsWorkspace,
} from "./types.ts";

const OS_DB_NAME = "gts-os-v1";
const OS_DB_VERSION = 1;
const STORE_WORKSPACE = "workspace";
const WORKSPACE_KEY = "primary";

export type OsPersistResult =
  | { ok: true }
  | {
      ok: false;
      reason: "unavailable" | "quota" | "aborted" | "corrupt" | "conflict";
      message: string;
    };

let cachedOsDb: IDBDatabase | null = null;
const writeQueue = new Map<string, Promise<unknown>>();

function enqueueOsWrite<T>(task: () => Promise<T>): Promise<T> {
  const prev = writeQueue.get(WORKSPACE_KEY) ?? Promise.resolve();
  const next = prev.then(task, task);
  writeQueue.set(WORKSPACE_KEY, next.catch(() => undefined));
  return next;
}

function openOsDb(): Promise<IDBDatabase> {
  if (cachedOsDb) return Promise.resolve(cachedOsDb);
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable in this browser."));
      return;
    }
    const req = indexedDB.open(OS_DB_NAME, OS_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
        db.createObjectStore(STORE_WORKSPACE);
      }
    };
    req.onsuccess = () => {
      cachedOsDb = req.result;
      cachedOsDb.onclose = () => {
        cachedOsDb = null;
      };
      resolve(cachedOsDb);
    };
    req.onerror = () => reject(req.error ?? new Error("Failed opening GTS OS database."));
  });
}

function classifyError(error: unknown): OsPersistResult {
  if (error instanceof DOMException) {
    if (error.name === "QuotaExceededError") {
      return { ok: false, reason: "quota", message: "Browser storage quota exceeded." };
    }
    if (error.name === "AbortError") {
      return { ok: false, reason: "aborted", message: "IndexedDB transaction aborted before completion." };
    }
  }
  const msg = error instanceof Error ? error.message : String(error);
  if (msg.toLowerCase().includes("unavailable")) {
    return { ok: false, reason: "unavailable", message: msg };
  }
  return { ok: false, reason: "corrupt", message: msg || "Unknown IndexedDB persistence error." };
}

export async function loadOsWorkspace(): Promise<{
  workspace: GtsOsWorkspace;
  persistence: OsPersistResult;
}> {
  try {
    const db = await openOsDb();
    const tx = db.transaction(STORE_WORKSPACE, "readonly");
    const store = tx.objectStore(STORE_WORKSPACE);
    const existing = await new Promise<GtsOsWorkspace | undefined>((resolve, reject) => {
      const req = store.get(WORKSPACE_KEY);
      req.onsuccess = () => resolve(req.result as GtsOsWorkspace | undefined);
      req.onerror = () => reject(req.error);
    });
    if (existing && existing.schemaVersion === OS_SCHEMA_VERSION && Array.isArray(existing.projects)) {
      return { workspace: existing, persistence: { ok: true } };
    }
    const seed = createSeedOsWorkspace();
    const persist = await saveOsWorkspace(seed);
    return { workspace: seed, persistence: persist };
  } catch (error) {
    return { workspace: createSeedOsWorkspace(), persistence: classifyError(error) };
  }
}

export async function saveOsWorkspace(
  workspace: GtsOsWorkspace,
  expectedUpdatedAt?: string,
): Promise<OsPersistResult> {
  return enqueueOsWrite(async () => {
    try {
      const db = await openOsDb();
      let conflictDetected = false;
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_WORKSPACE, "readwrite");
        const store = tx.objectStore(STORE_WORKSPACE);
        if (expectedUpdatedAt) {
          const checkReq = store.get(WORKSPACE_KEY);
          checkReq.onsuccess = () => {
            const current = checkReq.result as GtsOsWorkspace | undefined;
            if (current && current.updatedAt && current.updatedAt !== expectedUpdatedAt) {
              conflictDetected = true;
              tx.abort();
              return;
            }
            store.put(workspace, WORKSPACE_KEY);
          };
          checkReq.onerror = () => reject(checkReq.error ?? new Error("Failed reading concurrency stamp"));
        } else {
          store.put(workspace, WORKSPACE_KEY);
        }
        tx.oncomplete = () => resolve();
        tx.onabort = () => {
          if (conflictDetected) resolve();
          else reject(tx.error ?? new DOMException("Aborted", "AbortError"));
        };
        tx.onerror = () => reject(tx.error ?? new Error("Failed writing GTS OS state"));
      });
      if (conflictDetected) {
        return {
          ok: false,
          reason: "conflict",
          message: "Concurrent edit detected in another browser tab. Refreshing latest state cleanly.",
        } as const;
      }
      broadcastOsSync();
      return { ok: true } as const;
    } catch (error) {
      return classifyError(error);
    }
  });
}

export async function resetOsWorkspace(): Promise<{
  workspace: GtsOsWorkspace;
  persistence: OsPersistResult;
}> {
  const fresh = createSeedOsWorkspace(new Date().toISOString());
  const persistence = await saveOsWorkspace(fresh);
  return { workspace: fresh, persistence };
}

export function buildOsBackupBundle(workspace: GtsOsWorkspace): GtsOsBackupBundle {
  const serialized = JSON.stringify(workspace);
  let hash = 2166136261;
  for (let i = 0; i < serialized.length; i += 1) {
    hash ^= serialized.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const digestHex = (hash >>> 0).toString(16).padStart(8, "0").toUpperCase();

  return {
    bundleVersion: OS_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    checksumSha256Hint: `FNV32-${digestHex}-${serialized.length}`,
    osWorkspace: workspace,
  };
}

export function parseAndValidateOsBackup(rawJson: string): GtsOsWorkspace {
  const parsed = JSON.parse(rawJson) as Partial<GtsOsBackupBundle>;
  if (
    !parsed ||
    typeof parsed !== "object" ||
    parsed.bundleVersion !== OS_SCHEMA_VERSION ||
    !parsed.osWorkspace ||
    typeof parsed.osWorkspace !== "object"
  ) {
    throw new Error("Invalid backup bundle header or unsupported OS schema version.");
  }
  const ws = parsed.osWorkspace;
  if (
    ws.schemaVersion !== OS_SCHEMA_VERSION ||
    !Array.isArray(ws.customers) ||
    !Array.isArray(ws.estimates) ||
    !Array.isArray(ws.projects) ||
    !Array.isArray(ws.invoices) ||
    !Array.isArray(ws.employees) ||
    !Array.isArray(ws.timeEntries)
  ) {
    throw new Error("Corrupt backup bundle: required GTS OS collections are missing.");
  }
  if (parsed.checksumSha256Hint) {
    const recomputed = buildOsBackupBundle(ws).checksumSha256Hint;
    if (recomputed !== parsed.checksumSha256Hint) {
      throw new Error(`Backup checksum mismatch (${recomputed} !== ${parsed.checksumSha256Hint}). Refusing corrupt restore.`);
    }
  }
  return {
    ...ws,
    settings: {
      ...ws.settings,
      formalGlProductionEnabled: false,
      livePayrollDisbursementEnabled: false,
    },
  };
}

export function broadcastOsSync(): void {
  if (typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel("gts-os-sync");
    channel.postMessage({ type: "os-updated", at: Date.now() });
    channel.close();
  } catch {
    // Ignore restricted contexts
  }
}

export function subscribeOsSync(onExternalUpdate: () => void): () => void {
  if (typeof BroadcastChannel === "undefined") return () => {};
  try {
    const channel = new BroadcastChannel("gts-os-sync");
    channel.onmessage = () => onExternalUpdate();
    return () => channel.close();
  } catch {
    return () => {};
  }
}
