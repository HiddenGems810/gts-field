"use client";

import ThemeToggle from "@/components/theme-toggle";
import ArrowIcon from "@/components/arrow-icon";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  approveSitePlanRevision,
  canEditRecord,
  createEmptyRecord,
  restoreEvidenceAt,
  toggleChecklistItem,
  toggleDeviceVerified,
  transitionFieldRecord,
  updateFieldNote,
  WorkflowTransitionError,
} from "@/lib/domain/workflow";
import { createDefaultDevicesForOrder, createSeedWorkspace } from "@/lib/domain/seed";
import type {
  EvidenceItem,
  EvidenceKind,
  FieldRecord,
  RoleMode,
  WorkOrder,
} from "@/lib/domain/types";
import { sanitizeCaption, validateAndPrepareEvidence } from "@/lib/evidence/image-validator";
import {
  broadcastWorkspaceMutation,
  buildWorkspaceExportSnapshot,
  loadOrInitializeWorkspace,
  persistWorkOrderAndRecord,
  readStorageDiagnostics,
  resetWorkspaceToSeed,
  type StorageDiagnostics,
  WORKSPACE_BROADCAST_CHANNEL,
} from "@/lib/storage/idb-store";
import CommandCenter from "./field-ops/CommandCenter";
import TechnicianWorkspace from "./field-ops/TechnicianWorkspace";
import ManagerReviewDesk from "./field-ops/ManagerReviewDesk";
import CloseoutDocument from "./field-ops/CloseoutDocument";
import TeamMessagesDemo from "./field-ops/TeamMessagesDemo";
import EvidenceLightbox from "./field-ops/EvidenceLightbox";
import StorageDiagnosticsModal from "./field-ops/StorageDiagnosticsModal";

type View = "workspace" | "field" | "review" | "messages" | "closeout";
type SaveState = "loading" | "saving" | "saved" | "error";
type SwState = "unsupported" | "registering" | "ready" | "update-available" | "error";

export default function FieldConsole() {
  const [view, setView] = useState<View>("workspace");
  const [roleMode, setRoleMode] = useState<RoleMode>("technician");
  const [workOrders, setWorkOrders] = useState<WorkOrder[]>(() => createSeedWorkspace().workOrders);
  const [recordsByOrderId, setRecordsByOrderId] = useState<Record<string, FieldRecord>>(() => {
    const seed = createSeedWorkspace();
    return Object.fromEntries(seed.records.map((r) => [r.workOrderId, r]));
  });
  const [selectedOrderId, setSelectedOrderId] = useState<string>("wo-1048");
  const [techStep, setTechStep] = useState<number>(0);

  const [ready, setReady] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>("loading");
  const [saveMessage, setSaveMessage] = useState("Opening local storage…");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [removedPhoto, setRemovedPhoto] = useState<{ item: EvidenceItem; index: number } | null>(
    null,
  );
  const [lightboxId, setLightboxId] = useState<string | null>(null);
  const [diagOpen, setDiagOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState<StorageDiagnostics | null>(null);

  const [online, setOnline] = useState(true);
  const [swState, setSwState] = useState<SwState>("registering");
  const waitingWorkerRef = useRef<ServiceWorker | null>(null);

  const blobsRef = useRef<Map<string, Blob>>(new Map());
  const objectUrlsRef = useRef<Map<string, string>>(new Map());
  const pendingTimerRef = useRef<number | null>(null);
  const pendingFlushRef = useRef<(() => Promise<boolean>) | null>(null);
  const workOrdersRef = useRef(workOrders);
  const recordsRef = useRef(recordsByOrderId);
  useEffect(() => {
    workOrdersRef.current = workOrders;
    recordsRef.current = recordsByOrderId;
  }, [workOrders, recordsByOrderId]);

  const hydrateFromIdb = useCallback(async () => {
    try {
      const loaded = await loadOrInitializeWorkspace();
      blobsRef.current = loaded.blobs;
      const map: Record<string, FieldRecord> = {};
      for (const rec of loaded.records) {
        map[rec.workOrderId] = rec;
      }
      setWorkOrders(loaded.workOrders);
      setRecordsByOrderId(map);
      setSelectedOrderId((prev) =>
        loaded.workOrders.some((o) => o.id === prev) ? prev : loaded.workOrders[0]?.id ?? "",
      );
      setSaveState("saved");
      setSaveMessage(
        loaded.migratedFromV1
          ? "Migrated prior DEMO-1048 draft to IndexedDB v2"
          : "Saved on this device",
      );
      setReady(true);
    } catch {
      setSaveState("error");
      setSaveMessage("IndexedDB unavailable — session only");
      setReady(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void hydrateFromIdb();
    });
    return () => {
      active = false;
    };
  }, [hydrateFromIdb]);

  // Cross-tab BroadcastChannel listener
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel(WORKSPACE_BROADCAST_CHANNEL);
    channel.onmessage = () => {
      if (!pendingFlushRef.current) {
        void hydrateFromIdb();
      }
    };
    return () => channel.close();
  }, [hydrateFromIdb]);

  // Online / Offline listeners
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    queueMicrotask(update);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);

  // Scoped Service Worker registration for offline app shell loading
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      queueMicrotask(() => setSwState("unsupported"));
      return;
    }
    let active = true;
    navigator.serviceWorker
      .register("/sw.js", { scope: "/", updateViaCache: "none" })
      .then((registration) => {
        if (!active) return;
        if (registration.waiting) {
          waitingWorkerRef.current = registration.waiting;
          setSwState("update-available");
        } else {
          setSwState("ready");
        }
        registration.addEventListener("updatefound", () => {
          const installing = registration.installing;
          if (!installing) return;
          installing.addEventListener("statechange", () => {
            if (installing.state === "installed" && navigator.serviceWorker.controller) {
              waitingWorkerRef.current = installing;
              setSwState("update-available");
            } else if (installing.state === "activated") {
              setSwState("ready");
            }
          });
        });
      })
      .catch(() => {
        if (active) setSwState("error");
      });

    const onControllerChange = () => {
      if (active) setSwState("ready");
    };
    navigator.serviceWorker.addEventListener("controllerchange", onControllerChange);
    return () => {
      active = false;
      navigator.serviceWorker.removeEventListener("controllerchange", onControllerChange);
    };
  }, []);

  // Flush any queued autosave immediately on hide/unload
  useEffect(() => {
    function handleHide() {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      if (pendingFlushRef.current) {
        void pendingFlushRef.current();
      }
    }
    window.addEventListener("pagehide", handleHide);
    const onVis = () => {
      if (document.visibilityState === "hidden") handleHide();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("pagehide", handleHide);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  // Build and clean up Object URLs for attached Blob evidence
  const activeOrder = useMemo(
    () => workOrders.find((o) => o.id === selectedOrderId) ?? workOrders[0] ?? null,
    [workOrders, selectedOrderId],
  );
  const activeRecord = activeOrder ? recordsByOrderId[activeOrder.id] ?? null : null;

  const [previews, setPreviews] = useState<Record<string, string>>({});

  useEffect(() => {
    const urls: Record<string, string> = {};
    const neededBlobIds = new Set<string>();
    const objectUrls = objectUrlsRef.current;
    for (const rec of Object.values(recordsByOrderId)) {
      for (const item of rec.evidence) {
        if (item.previewUrl) {
          urls[item.id] = item.previewUrl;
        } else if (item.blobId) {
          neededBlobIds.add(item.blobId);
          let objUrl = objectUrls.get(item.blobId);
          if (!objUrl) {
            const blob = blobsRef.current.get(item.blobId);
            if (blob) {
              objUrl = URL.createObjectURL(blob);
              objectUrls.set(item.blobId, objUrl);
            }
          }
          if (objUrl) urls[item.id] = objUrl;
        }
      }
    }
    for (const [blobId, url] of objectUrls.entries()) {
      if (!neededBlobIds.has(blobId)) {
        URL.revokeObjectURL(url);
        objectUrls.delete(blobId);
      }
    }
    queueMicrotask(() => setPreviews(urls));
  }, [recordsByOrderId]);

  useEffect(() => {
    const objectUrls = objectUrlsRef.current;
    return () => {
      for (const url of objectUrls.values()) {
        URL.revokeObjectURL(url);
      }
      objectUrls.clear();
    };
  }, []);

  const persistImmediate = useCallback(
    async (
      order: WorkOrder,
      record: FieldRecord,
      addedBlobs: Array<{ id: string; blob: Blob }> = [],
      removedBlobIds: string[] = [],
    ): Promise<boolean> => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
      pendingFlushRef.current = null;
      setSaveState("saving");
      setSaveMessage("Writing to IndexedDB…");
      const res = await persistWorkOrderAndRecord(order, record, addedBlobs, removedBlobIds);
      if (res.ok) {
        setSaveState("saved");
        setSaveMessage("Saved on this device");
        broadcastWorkspaceMutation(order.id, record.revision);
        return true;
      }
      setSaveState("error");
      setSaveMessage(res.message);
      setNotice(res.message);
      return false;
    },
    [],
  );

  const scheduleDebouncedPersist = useCallback(
    (order: WorkOrder, record: FieldRecord) => {
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
      }
      setSaveState("saving");
      setSaveMessage("Saving draft…");
      const flush = () => persistImmediate(order, record);
      pendingFlushRef.current = flush;
      pendingTimerRef.current = window.setTimeout(() => {
        pendingTimerRef.current = null;
        void flush();
      }, 180);
    },
    [persistImmediate],
  );

  const flushPendingSaves = useCallback(async () => {
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
    if (pendingFlushRef.current) {
      return await pendingFlushRef.current();
    }
    return true;
  }, []);

  const selectOrder = useCallback(
    async (orderId: string) => {
      await flushPendingSaves();
      setSelectedOrderId(orderId);
      setNotice("");
      setRemovedPhoto(null);
      const rec = recordsRef.current[orderId];
      if (rec) {
        if (rec.phase === "changes-requested") setTechStep(1);
        else if (["submitted", "approved", "closed"].includes(rec.phase)) setTechStep(4);
        else setTechStep(0);
      }
    },
    [flushPendingSaves],
  );

  function applyMutatedRecord(nextOrder: WorkOrder, nextRecord: FieldRecord, immediate = false) {
    setWorkOrders((prev) => prev.map((o) => (o.id === nextOrder.id ? nextOrder : o)));
    setRecordsByOrderId((prev) => ({ ...prev, [nextOrder.id]: nextRecord }));
    if (immediate) {
      return persistImmediate(nextOrder, nextRecord);
    }
    scheduleDebouncedPersist(nextOrder, nextRecord);
    return Promise.resolve(true);
  }

  function handleToggleCheck(checkId: string) {
    if (!activeOrder || !activeRecord) return;
    try {
      const next = toggleChecklistItem(activeOrder, activeRecord, checkId);
      setNotice("");
      setRemovedPhoto(null);
      void applyMutatedRecord(activeOrder, next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update check.");
    }
  }

  function handleToggleDevice(deviceId: string, noteOverride?: string) {
    if (!activeOrder || !activeRecord) return;
    try {
      const next = toggleDeviceVerified(activeOrder, activeRecord, deviceId, noteOverride);
      setNotice("");
      setRemovedPhoto(null);
      void applyMutatedRecord(activeOrder, next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not update device verification.");
    }
  }

  function handleUpdateNote(note: string) {
    if (!activeOrder || !activeRecord) return;
    try {
      const next = updateFieldNote(activeOrder, activeRecord, note);
      setNotice("");
      void applyMutatedRecord(activeOrder, next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Field note is locked.");
    }
  }

  async function handleAddPhotos(
    files: File[],
    kind: EvidenceKind,
    deviceId: string | null,
  ) {
    if (!activeOrder || !activeRecord || !canEditRecord(activeOrder, activeRecord)) return;

    const workspaceTotalBytes = Object.values(recordsRef.current).reduce(
      (sum, rec) => sum + rec.evidence.reduce((inner, e) => inner + (e.blobId ? e.sizeBytes : 0), 0),
      0,
    );

    const accepted: EvidenceItem[] = [];
    const addedBlobs: Array<{ id: string; blob: Blob }> = [];
    const errors: string[] = [];
    let runningEvidence = [...activeRecord.evidence];
    let runningWorkspaceBytes = workspaceTotalBytes;

    for (const file of files) {
      const result = await validateAndPrepareEvidence(file, {
        workOrderId: activeOrder.id,
        kind,
        deviceId,
        existingEvidence: runningEvidence,
        workspaceTotalBytes: runningWorkspaceBytes,
      });
      if (!result.ok) {
        errors.push(`${file.name}: ${result.error}`);
      } else {
        accepted.push(result.item);
        if (result.item.blobId) {
          blobsRef.current.set(result.item.blobId, result.blob);
          addedBlobs.push({ id: result.item.blobId, blob: result.blob });
          runningWorkspaceBytes += result.item.sizeBytes;
        }
        runningEvidence = [...runningEvidence, result.item];
      }
    }

    if (accepted.length > 0) {
      const nextRecord: FieldRecord = {
        ...activeRecord,
        evidence: runningEvidence,
        revision: activeRecord.revision + 1,
        updatedAt: new Date().toISOString(),
      };
      setRecordsByOrderId((prev) => ({ ...prev, [activeOrder.id]: nextRecord }));
      setRemovedPhoto(null);
      const persisted = await persistImmediate(activeOrder, nextRecord, addedBlobs);
      if (persisted) {
        setNotice(
          `${accepted.length} verified photo${accepted.length === 1 ? "" : "s"} saved to local device.${errors.length ? ` Skipped: ${errors.join(" ")}` : ""}`,
        );
      }
    } else if (errors.length > 0) {
      setNotice(errors.join(" "));
    }
  }

  function handleUpdatePhotoCaption(photoId: string, caption: string) {
    if (!activeOrder || !activeRecord || !canEditRecord(activeOrder, activeRecord)) return;
    const clean = sanitizeCaption(caption);
    const nextRecord: FieldRecord = {
      ...activeRecord,
      evidence: activeRecord.evidence.map((e) => (e.id === photoId ? { ...e, caption: clean } : e)),
      revision: activeRecord.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    void applyMutatedRecord(activeOrder, nextRecord);
  }

  async function handleRemovePhoto(photoId: string) {
    if (!activeOrder || !activeRecord || !canEditRecord(activeOrder, activeRecord)) return;
    const index = activeRecord.evidence.findIndex((e) => e.id === photoId);
    if (index < 0) return;
    const item = activeRecord.evidence[index];
    const nextRecord: FieldRecord = {
      ...activeRecord,
      evidence: activeRecord.evidence.filter((e) => e.id !== photoId),
      revision: activeRecord.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    setRecordsByOrderId((prev) => ({ ...prev, [activeOrder.id]: nextRecord }));
    setRemovedPhoto({ item, index });
    // Keep blob in blobsRef briefly so 1-tap Undo works without losing binary
    await persistImmediate(activeOrder, nextRecord);
    setNotice("Photo removed from draft.");
  }

  async function handleUndoRemovePhoto() {
    if (!activeOrder || !activeRecord || !removedPhoto || !canEditRecord(activeOrder, activeRecord)) {
      return;
    }
    const { item, index } = removedPhoto;
    const restoredList = restoreEvidenceAt(activeRecord.evidence, item, index);
    const nextRecord: FieldRecord = {
      ...activeRecord,
      evidence: restoredList,
      revision: activeRecord.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    const addedBlobs: Array<{ id: string; blob: Blob }> = [];
    if (item.blobId && blobsRef.current.has(item.blobId)) {
      addedBlobs.push({ id: item.blobId, blob: blobsRef.current.get(item.blobId)! });
    }
    setRecordsByOrderId((prev) => ({ ...prev, [activeOrder.id]: nextRecord }));
    setRemovedPhoto(null);
    const persisted = await persistImmediate(activeOrder, nextRecord, addedBlobs);
    if (persisted) {
      setNotice("Photo restored to local draft.");
    }
  }

  async function handleCreateWorkOrder(
    order: WorkOrder,
    devices: ReturnType<typeof createDefaultDevicesForOrder>,
  ): Promise<boolean> {
    const newRecord = createEmptyRecord(order.id, devices, order.createdAt);
    setWorkOrders((prev) => [order, ...prev]);
    setRecordsByOrderId((prev) => ({ ...prev, [order.id]: newRecord }));
    return await persistImmediate(order, newRecord);
  }

  async function handleApproveSitePlan(orderId: string, planId: string) {
    const order = workOrdersRef.current.find((o) => o.id === orderId);
    const record = recordsRef.current[orderId];
    if (!order || !record) return;
    try {
      const nextOrder = approveSitePlanRevision(order, planId, order.projectManager, roleMode);
      const ok = await persistImmediate(nextOrder, record);
      if (ok) {
        setWorkOrders((prev) => prev.map((o) => (o.id === orderId ? nextOrder : o)));
        setNotice(`Site plan approved on ${order.code}.`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not approve site plan.");
    }
  }

  async function handleSubmitForReview() {
    if (!activeOrder || !activeRecord || busy) return;
    setBusy(true);
    try {
      const flushed = await flushPendingSaves();
      if (!flushed) return;

      const latestOrder = workOrdersRef.current.find((o) => o.id === activeOrder.id) ?? activeOrder;
      const latestRecord = recordsRef.current[activeOrder.id] ?? activeRecord;
      const { record: nextRecord } = transitionFieldRecord(latestOrder, latestRecord, {
        targetPhase: "submitted",
        actorRole: "technician",
        actorName: latestOrder.assignedTech,
      });

      const ok = await persistImmediate(latestOrder, nextRecord);
      if (ok) {
        setRecordsByOrderId((prev) => ({ ...prev, [latestOrder.id]: nextRecord }));
        setNotice(`${latestOrder.code} persisted and submitted to PM Review Queue.`);
        setRoleMode("project_manager");
        setView("review");
      }
    } catch (err) {
      setNotice(
        err instanceof WorkflowTransitionError
          ? err.message
          : "Submission validation failed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleApproveRecord(orderId: string) {
    const order = workOrdersRef.current.find((o) => o.id === orderId);
    const record = recordsRef.current[orderId];
    if (!order || !record || busy) return;
    setBusy(true);
    try {
      const { record: nextRecord } = transitionFieldRecord(order, record, {
        targetPhase: "approved",
        actorRole: "project_manager",
        actorName: order.projectManager,
      });
      const ok = await persistImmediate(order, nextRecord);
      if (ok) {
        setRecordsByOrderId((prev) => ({ ...prev, [orderId]: nextRecord }));
        setNotice(`${order.code} approved for closeout.`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Approval failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleRequestCorrection(
    orderId: string,
    note: string,
    targetDeviceIds: string[],
    targetCheckIds: string[],
  ): Promise<boolean> {
    const order = workOrdersRef.current.find((o) => o.id === orderId);
    const record = recordsRef.current[orderId];
    if (!order || !record || busy) return false;
    setBusy(true);
    try {
      const { record: nextRecord } = transitionFieldRecord(order, record, {
        targetPhase: "changes-requested",
        actorRole: "project_manager",
        actorName: order.projectManager,
        note,
        targetDeviceIds,
        targetCheckIds,
      });
      const ok = await persistImmediate(order, nextRecord);
      if (ok) {
        setRecordsByOrderId((prev) => ({ ...prev, [orderId]: nextRecord }));
        setNotice(`Correction Round returned to ${order.assignedTech}.`);
        return true;
      }
      return false;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not request correction.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerateCloseout(orderId: string) {
    const order = workOrdersRef.current.find((o) => o.id === orderId);
    const record = recordsRef.current[orderId];
    if (!order || !record || busy) return;
    setBusy(true);
    try {
      const { record: nextRecord } = transitionFieldRecord(order, record, {
        targetPhase: "closed",
        actorRole: "project_manager",
        actorName: order.projectManager,
      });
      const ok = await persistImmediate(order, nextRecord);
      if (ok) {
        setRecordsByOrderId((prev) => ({ ...prev, [orderId]: nextRecord }));
        setNotice(`Closeout package sealed for ${order.code}.`);
      }
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Could not seal closeout package.");
    } finally {
      setBusy(false);
    }
  }

  async function openDiagnosticsModal() {
    const diag = await readStorageDiagnostics(
      workOrdersRef.current,
      Object.values(recordsRef.current),
    );
    setDiagnostics(diag);
    setDiagOpen(true);
  }

  function handleExportWorkspace() {
    const snapshot = buildWorkspaceExportSnapshot(
      workOrdersRef.current,
      Object.values(recordsRef.current),
    );
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `gts-field-workspace-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function handleResetWorkspace() {
    if (
      !window.confirm(
        "Reset all sample work orders, device checks, photos, and review histories on this device to initial defaults?",
      )
    ) {
      return;
    }
    await flushPendingSaves();
    const res = await resetWorkspaceToSeed();
    if (res.ok) {
      blobsRef.current.clear();
      const map: Record<string, FieldRecord> = {};
      for (const r of res.records) map[r.workOrderId] = r;
      setWorkOrders(res.workOrders);
      setRecordsByOrderId(map);
      setSelectedOrderId("wo-1048");
      setTechStep(0);
      setView("workspace");
      setDiagOpen(false);
      setNotice("Workspace restored to sample defaults.");
      setSaveState("saved");
      setSaveMessage("Saved on this device");
    } else {
      setNotice(res.error ?? "Failed resetting local workspace.");
    }
  }

  function handleApplySwUpdate() {
    if (waitingWorkerRef.current) {
      waitingWorkerRef.current.postMessage({ type: "SKIP_WAITING" });
      waitingWorkerRef.current = null;
      setSwState("ready");
      setNotice("Updated offline shell activated.");
    }
  }

  const reviewQueueBadge = Object.values(recordsByOrderId).filter(
    (r) => r.phase === "submitted",
  ).length;

  return (
    <div className="app-shell">
      <aside className="rail">
        <a
          className="brand"
          href="#command"
          onClick={(e) => {
            e.preventDefault();
            setView("workspace");
          }}
          aria-label="GTS Field Command Center"
        >
          <img
            className="brand-logo"
            src="/brand/gts-field-wordmark.png"
            alt="GTS Field"
            width="493"
            height="105"
          />
        </a>

        <div className="rail-label">OPERATIONS</div>
        <nav className="rail-nav" aria-label="Workspace sections">
          <NavButton
            active={view === "workspace"}
            number="01"
            label="Command center"
            onClick={() => setView("workspace")}
          />
          <NavButton
            active={view === "field"}
            number="02"
            label="Field install"
            onClick={() => setView("field")}
          />
          <NavButton
            active={view === "review"}
            number="03"
            label="PM review"
            badge={reviewQueueBadge > 0 ? String(reviewQueueBadge) : undefined}
            onClick={() => setView("review")}
          />
          <NavButton
            active={view === "messages"}
            number="04"
            label="Messages"
            onClick={() => setView("messages")}
          />
          <NavButton
            active={view === "closeout"}
            number="05"
            label="Closeout"
            onClick={() => setView("closeout")}
          />
        </nav>

        <div className="rail-role-switch" role="group" aria-label="Workspace role preview">
          <span className="rail-label">ACTIVE ROLE</span>
          <div className="role-segmented">
            <button
              type="button"
              className={roleMode === "technician" ? "is-active" : ""}
              aria-pressed={roleMode === "technician"}
              onClick={() => setRoleMode("technician")}
            >
              Tech
            </button>
            <button
              type="button"
              className={roleMode === "project_manager" ? "is-active" : ""}
              aria-pressed={roleMode === "project_manager"}
              onClick={() => setRoleMode("project_manager")}
            >
              PM
            </button>
          </div>
        </div>

        {activeOrder && activeRecord && (
          <div className="rail-job">
            <div className="rail-label">ACTIVE WORK ORDER</div>
            <strong>{activeOrder.code}</strong>
            <span>{activeOrder.siteName}</span>
            <div className="rail-progress">
              <span
                style={{
                  width: `${Math.round(
                    ((activeRecord.checked.length +
                      activeRecord.devices.filter((d) => d.verified).length) /
                      Math.max(1, 5 + activeRecord.devices.length)) *
                      100,
                  )}%`,
                }}
              />
            </div>
            <small>
              {activeRecord.devices.filter((d) => d.verified).length}/
              {activeRecord.devices.length} devices · {activeRecord.checked.length}/5 checks
            </small>
          </div>
        )}

        <div className="rail-bottom">
          <span className="demo-lock">◎ OFFLINE WORKSPACE · LOCAL DATA</span>
          <p>
            Saved on this device · Team Cloud on /login
            <br />
            <button type="button" className="rail-diag-btn" onClick={() => void openDiagnosticsModal()}>
              Storage &amp; offline diagnostics <ArrowIcon />
            </button>
            <br />
            <Link className="rail-diag-btn" href="/os" prefetch={false}>
              Open GTS OS Platform <ArrowIcon />
            </Link>
          </p>
        </div>
      </aside>

      <div className="main-shell">
        <header className="topbar">
          <div className="crumb">
            <span>GTS FIELD OPERATIONS</span>
            <b>/</b>
            <strong>
              {view === "workspace"
                ? "COMMAND CENTER"
                : view === "field"
                  ? "FIELD INSTALLATION"
                  : view === "review"
                    ? "PM QUALITY REVIEW"
                    : view === "messages"
                      ? "TEAM MESSAGES"
                      : "CLOSEOUT RECORD"}
            </strong>
          </div>

          <div className="topbar-right">
            <ThemeToggle />
            <span
              className={`save-indicator${saveState === "error" ? " is-error" : ""}`}
              title={saveMessage}
            >
              <i />
              {saveMessage}
            </span>
            <button
              type="button"
              className={`connection${!online ? " is-offline" : ""}`}
              onClick={() => void openDiagnosticsModal()}
              title={
                online
                  ? "Browser network online — Local evaluation workspace (records stay on this device)"
                  : "Offline — edits continue saving on this device"
              }
            >
              <i />
              {online ? "LOCAL · ONLINE" : "LOCAL · OFFLINE"}
            </button>
            <div className="topbar-role-pill">
              <button
                type="button"
                className={roleMode === "technician" ? "is-active" : ""}
                onClick={() => setRoleMode("technician")}
              >
                Tech
              </button>
              <button
                type="button"
                className={roleMode === "project_manager" ? "is-active" : ""}
                onClick={() => setRoleMode("project_manager")}
              >
                PM
              </button>
            </div>
            <button
              type="button"
              className="reset-demo-action"
              onClick={() => void openDiagnosticsModal()}
              disabled={!ready}
            >
              Diagnostics
            </button>
          </div>
        </header>

        <div className="mobile-brand">
          <button
            type="button"
            className="mobile-demo"
            onClick={() => void openDiagnosticsModal()}
            disabled={!ready}
          >
            Storage
          </button>
          <a
            className="mobile-home"
            href="#command"
            onClick={(e) => {
              e.preventDefault();
              setView("workspace");
            }}
            aria-label="GTS Field home"
          >
            <span className="mobile-mark">
              <img
                className="brand-mark"
                src="/brand/gts-field-symbol.png"
                alt=""
                width="44"
                height="44"
              />
            </span>
          </a>
          <button
            type="button"
            className={`mobile-presence${!online ? " is-offline" : ""}`}
            onClick={() =>
              setRoleMode((prev) => (prev === "technician" ? "project_manager" : "technician"))
            }
          >
            <i />
            {roleMode === "project_manager" ? "PM" : "TECH"} · {online ? "LOCAL" : "OFFLINE"}
          </button>
        </div>

        <nav className="mobile-nav" aria-label="Workspace sections">
          <NavButton
            active={view === "workspace"}
            number="01"
            label="Jobs"
            onClick={() => setView("workspace")}
          />
          <NavButton
            active={view === "field"}
            number="02"
            label="Field"
            onClick={() => setView("field")}
          />
          <NavButton
            active={view === "review"}
            number="03"
            label="Review"
            badge={reviewQueueBadge > 0 ? String(reviewQueueBadge) : undefined}
            onClick={() => setView("review")}
          />
          <NavButton
            active={view === "messages"}
            number="04"
            label="Messages"
            onClick={() => setView("messages")}
          />
          <NavButton
            active={view === "closeout"}
            number="05"
            label="Closeout"
            onClick={() => setView("closeout")}
          />
        </nav>

        <main className="page-content">
          {!ready && (
            <div className="loading-strip" role="status">
              Loading work orders from device storage…
            </div>
          )}

          <div className="demo-notice">
            <span className="demo-symbol">i</span>
            <p>
              <strong>Offline evaluation workspace · Local browser records</strong>
              <span>
                Work orders, installation checks, photos, and role previews save locally in this
                browser without live customer sync.
              </span>
              <Link className="temporary-walkthrough-link" href="/demo/walkthrough" prefetch={false}>
                Operations walkthrough <span aria-hidden="true"><ArrowIcon /></span>
              </Link>
              <Link className="temporary-walkthrough-link" href="/os" prefetch={false}>
                GTS OS Platform <span aria-hidden="true"><ArrowIcon /></span>
              </Link>
              <Link className="temporary-walkthrough-link" href="/login" prefetch={false}>
                Team sign-in <span aria-hidden="true"><ArrowIcon /></span>
              </Link>
            </p>
            <span className="demo-pill">LOCAL MODE</span>
          </div>

          {view === "workspace" && (
            <CommandCenter
              roleMode={roleMode}
              workOrders={workOrders}
              recordsByOrderId={recordsByOrderId}
              selectedOrderId={selectedOrderId}
              onSelectOrder={(id) => void selectOrder(id)}
              onCreateWorkOrder={handleCreateWorkOrder}
              onApproveSitePlan={handleApproveSitePlan}
              onOpenField={(id) => {
                void selectOrder(id).then(() => {
                  setRoleMode("technician");
                  setView("field");
                });
              }}
              onOpenReview={(id) => {
                void selectOrder(id).then(() => {
                  setRoleMode("project_manager");
                  setView("review");
                });
              }}
              onOpenCloseout={(id) => {
                void selectOrder(id).then(() => {
                  setView("closeout");
                });
              }}
            />
          )}

          {view === "field" && activeOrder && activeRecord && (
            <TechnicianWorkspace
              workOrders={workOrders}
              activeOrder={activeOrder}
              record={activeRecord}
              previews={previews}
              step={techStep}
              setStep={setTechStep}
              saveLabel={saveMessage}
              notice={notice}
              removedPhoto={removedPhoto}
              busy={busy}
              onSelectOrder={(id) => void selectOrder(id)}
              onToggleCheck={handleToggleCheck}
              onToggleDevice={handleToggleDevice}
              onUpdateNote={handleUpdateNote}
              onAddPhotos={handleAddPhotos}
              onUpdatePhotoCaption={handleUpdatePhotoCaption}
              onRemovePhoto={(id) => void handleRemovePhoto(id)}
              onUndoRemovePhoto={() => void handleUndoRemovePhoto()}
              onEnlargePhoto={(id) => setLightboxId(id)}
              onSubmitForReview={handleSubmitForReview}
              onOpenReview={() => {
                setRoleMode("project_manager");
                setView("review");
              }}
              onOpenCloseout={() => setView("closeout")}
            />
          )}

          {view === "review" && (
            <ManagerReviewDesk
              workOrders={workOrders}
              recordsByOrderId={recordsByOrderId}
              selectedOrderId={selectedOrderId}
              previews={previews}
              busy={busy}
              notice={notice}
              onSelectOrder={(id) => void selectOrder(id)}
              onEnlargePhoto={(id) => setLightboxId(id)}
              onApprove={handleApproveRecord}
              onRequestCorrection={handleRequestCorrection}
              onOpenCloseout={(id) => {
                void selectOrder(id).then(() => setView("closeout"));
              }}
              onOpenField={(id) => {
                void selectOrder(id).then(() => {
                  setRoleMode("technician");
                  setView("field");
                });
              }}
            />
          )}

          {view === "messages" && (
            <TeamMessagesDemo
              roleMode={roleMode}
              workOrders={workOrders}
              activeOrder={activeOrder}
              onOpenOrder={(id) => {
                void selectOrder(id).then(() => setView("workspace"));
              }}
            />
          )}

          {view === "closeout" && activeOrder && activeRecord && (
            <CloseoutDocument
              workOrders={workOrders}
              activeOrder={activeOrder}
              record={activeRecord}
              previews={previews}
              busy={busy}
              onSelectOrder={(id) => void selectOrder(id)}
              onGenerateCloseout={handleGenerateCloseout}
              onOpenReview={() => {
                setRoleMode("project_manager");
                setView("review");
              }}
              onOpenWorkspace={() => setView("workspace")}
            />
          )}

          <footer className="app-footer">
            <span>GEORGIA TECHNOLOGY SYSTEMS · FIELD OPERATIONS</span>
            <Link href="/workspace" prefetch={false}>Authenticated team route <ArrowIcon /></Link>
            <button type="button" onClick={() => void openDiagnosticsModal()}>
              Storage &amp; offline status <ArrowIcon />
            </button>
          </footer>
        </main>
      </div>

      <EvidenceLightbox
        items={activeRecord?.evidence ?? []}
        previews={previews}
        devices={activeRecord?.devices ?? []}
        activeId={lightboxId}
        onClose={() => setLightboxId(null)}
        onSelect={(id) => setLightboxId(id)}
      />

      <StorageDiagnosticsModal
        open={diagOpen}
        onClose={() => setDiagOpen(false)}
        diagnostics={diagnostics}
        online={online}
        swStatus={swState}
        onApplySwUpdate={handleApplySwUpdate}
        onExportWorkspace={handleExportWorkspace}
        onResetWorkspace={() => void handleResetWorkspace()}
      />
    </div>
  );
}

function NavButton({
  active,
  number,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  number: string;
  label: string;
  badge?: string;
  onClick: () => void;
}) {
  const name = label.toLowerCase();
  const icon = name.includes("field") ? (
    <>
      <path d="M4 11 12 4l8 7" />
      <path d="M6.5 10v9h11v-9M9.5 19v-5h5v5" />
    </>
  ) : name.includes("review") ? (
    <>
      <path d="M5 4.5h14v15H5z" />
      <path d="m8 12 2.5 2.5L16 9" />
    </>
  ) : name.includes("message") ? (
    <>
      <path d="M5 5.5h14v11H9l-4 3z" />
      <path d="M8.5 9.5h7M8.5 12.5h5" />
    </>
  ) : name.includes("job") || name.includes("command") ? (
    <>
      <path d="M4 8h16v12H4z" />
      <path d="M9 8V5h6v3M4 12h16M10 12v2h4v-2" />
    </>
  ) : (
    <>
      <path d="M6 3.5h9l4 4V20H6z" />
      <path d="M14 3.5V8h5M9 12h7M9 15.5h7" />
    </>
  );

  return (
    <button
      type="button"
      className={`nav-button${active ? " active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <span className="nav-number">{number}</span>
      <svg
        className="nav-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        {icon}
      </svg>
      <span>{label}</span>
      {badge && <b className="nav-badge">{badge}</b>}
      <i aria-hidden="true"><ArrowIcon /></i>
    </button>
  );
}
