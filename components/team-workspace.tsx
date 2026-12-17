"use client";

import { useRouter } from "next/navigation";
import { sendTeamInvitation } from "@/app/workspace/send-invitation";
import InviteLink from "@/components/invite-link";
import AuthenticatedHeader from "@/components/chrome/AuthenticatedHeader";
import AddressAutocomplete from "@/components/omega/AddressAutocomplete";

import { Fragment, type ReactNode, FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CHECKLIST, clearRecord, createDefaultRecord, EvidenceItem, FieldRecord, loadTeamDraft, saveTeamDraft, type SubmissionRequirements, TeamDraft, validateEvidenceFile, validateForSubmission } from "@/lib/field-state";
import { openCloseoutReport } from "@/lib/closeout-report";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { localDateKey, workOrderGroup } from "@/lib/workspace-state";
import type { WorkOrderGroup, WorkOrderStatus } from "@/lib/workspace-state";
import TeamMessages from "@/components/team-messages";
import SitePlanPanel from "@/components/site-plan-panel";
import TechnicianPortalTabs, { type TechPortalTab } from "@/components/omega/TechnicianPortalTabs";
import type { SitePlan } from "@/lib/site-plan";

type Role = "technician" | "project_manager" | "admin";
type WorkflowSnapshot = { requires_devices?: boolean; requires_coverage_photos?: boolean; requires_site_plan?: boolean; service_categories?: string[] };
type WorkOrder = { id: string; code: string; site_name: string; site_location: string; scope: string; assigned_to: string | null; scheduled_for: string | null; site_plan_required: boolean; status: WorkOrderStatus; workflow_snapshot?: WorkflowSnapshot | null };
type TeamMember = { user_id: string; role: Role; display_name: string };
type RemoteRecord = { id: string; work_order_id: string; site_plan_id: string | null; phase: FieldRecord["phase"]; checked: string[]; field_note: string; manager_note: string; submitted_at: string | null; reviewed_by: string | null; reviewed_at: string | null; closed_at: string | null; closeout_snapshot: Record<string, unknown> | null; version: number };
type AuditEvent = { id: string; actor_user_id: string | null; action: string; details: Record<string, unknown>; created_at: string };
type RemoteEvidence = { id: string; kind: EvidenceItem["kind"]; file_name: string; caption: string; byte_size: number; object_path: string; created_at: string; media_type?: string };

const TECH_STEPS = ["Assignment", "Installation", "Evidence", "Submission"];
const MANAGER_STEPS = ["Assignments", "Review", "Corrections", "Closeout"];
const RECORD_FIELDS = "id,work_order_id,site_plan_id,phase,checked,field_note,manager_note,submitted_at,reviewed_by,reviewed_at,closed_at,closeout_snapshot,version";
const ORDER_FIELDS = "id,code,site_name,site_location,scope,assigned_to,scheduled_for,site_plan_required,status";
const EMPTY_META: TeamDraft = { record: createDefaultRecord(), recordId: null, baseVersion: 0, pending: false };

function fromRemote(record: RemoteRecord, evidence: EvidenceItem[] = []): FieldRecord {
  return { phase: record.phase, checked: record.checked, note: record.field_note, evidence, managerNote: record.manager_note, submittedAt: record.submitted_at, reviewedAt: record.reviewed_at, closedAt: record.closed_at };
}

function initials(name: string) { return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "GT"; }
function prettyAction(action: string) { return action.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase()); }
function dateLabel(value: string | null) { return value ? new Date(value).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "Not recorded"; }
function scheduleLabel(value: string | null) { return value ? new Date(`${value}T12:00:00`).toLocaleDateString([], { dateStyle: "medium" }) : "No date set"; }

export default function TeamWorkspace({ userId, email, organizationId, displayName, role, workOrders: initialOrders, team }: { userId: string; email: string; organizationId: string; displayName: string; role: Role; workOrders: WorkOrder[]; team: TeamMember[] }) {
  const router = useRouter();
  const manager = role !== "technician";
  const steps = manager ? MANAGER_STEPS : TECH_STEPS;
  const [step, setStep] = useState(0);
  const [techPortalTab, setTechPortalTab] = useState<TechPortalTab>("jobs");
  const [workspaceView, setWorkspaceView] = useState<"workflow" | "messages">("workflow");
  const [workOrders, setWorkOrders] = useState(initialOrders);
  const [sitePlans, setSitePlans] = useState<SitePlan[]>([]);
  const [sitePlansOrderId, setSitePlansOrderId] = useState("");
  const [sitePlansLoading, setSitePlansLoading] = useState(false);
  const [sitePlansError, setSitePlansError] = useState("");
  const [sitePlanRefresh, setSitePlanRefresh] = useState(0);
  const [records, setRecords] = useState<RemoteRecord[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState("");
  const [orderFilter, setOrderFilter] = useState<WorkOrderGroup>("active");
  const [record, setRecord] = useState<FieldRecord>(createDefaultRecord());
  const [meta, setMeta] = useState<TeamDraft>(EMPTY_META);
  const [conflictDraft, setConflictDraft] = useState<TeamDraft | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const [syncState, setSyncState] = useState("Loading team record");
  const [syncError, setSyncError] = useState("");
  const [busy, setBusy] = useState(false);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [managerNote, setManagerNote] = useState("");
  const [orderMessage, setOrderMessage] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteMessage, setInviteMessage] = useState("");
  const [fileKind, setFileKind] = useState<EvidenceItem["kind"]>("coverage");
  const [selectedTab, setSelectedTab] = useState<"work" | "team">("work");
  const [online, setOnline] = useState(true);
  const [signedOut, setSignedOut] = useState(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const syncLock = useRef(false);
  const syncAgain = useRef(false);
  const syncLatest = useRef<() => void>(() => {});
  const restoringConflict = useRef(false);
  const revision = useRef(0);
  const savedRows = useRef(new Map<string, RemoteRecord>());
  const browser = useRef<ReturnType<typeof createSupabaseBrowserClient> | null>(null);
  const liveRecord = useRef(record);
  const liveMeta = useRef(meta);
  const conflictDraftRef = useRef(conflictDraft);
  useEffect(() => {
    liveRecord.current = record;
    liveMeta.current = meta;
    conflictDraftRef.current = conflictDraft;
  }, [record, meta, conflictDraft]);
  const currentOrder = workOrders.find((order) => order.id === selectedOrderId) ?? null;
  const visibleOrders = workOrders.filter((order) => workOrderGroup(order.status, order.scheduled_for) === orderFilter);
  const selectedRow = records.find((row) => row.work_order_id === selectedOrderId) ?? null;
  const storageKey = `team:${userId}:${selectedOrderId}`;
  const selectedSitePlans = sitePlansOrderId === selectedOrderId ? sitePlans : [];
  const selectedPlansLoading = sitePlansOrderId !== selectedOrderId || sitePlansLoading;
  const approvedSitePlan = selectedSitePlans.find((plan) => plan.status === "approved") ?? null;
  const submittedSitePlan = selectedRow?.site_plan_id ? selectedSitePlans.find((plan) => plan.id === selectedRow.site_plan_id) ?? null : null;
  const submissionRequirements = useMemo<SubmissionRequirements>(() => {
    const wf = currentOrder?.workflow_snapshot;
    if (wf && Object.keys(wf).length > 0) {
      return {
        requiresDevices: Boolean(wf.requires_devices),
        requiresCoveragePhotos: Boolean(wf.requires_coverage_photos),
      };
    }
    return { requiresDevices: true, requiresCoveragePhotos: true };
  }, [currentOrder?.workflow_snapshot]);
  const missing = useMemo(
    () => validateForSubmission(record, !currentOrder?.site_plan_required || !!approvedSitePlan, submissionRequirements),
    [record, currentOrder?.site_plan_required, approvedSitePlan, submissionRequirements],
  );

  useEffect(() => {
    queueMicrotask(() => setOnline(navigator.onLine));
    const onOnline = () => { setOnline(true); setSyncState("Connection restored · syncing draft"); };
    const onOffline = () => { setOnline(false); setSyncState("Offline · draft saved on this device"); };
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => { window.removeEventListener("online", onOnline); window.removeEventListener("offline", onOffline); };
  }, []);

  useEffect(() => {
    let live = true;
    browser.current = createSupabaseBrowserClient();
    async function refreshRecords() {
      const client = browser.current;
      if (!client) return;
      const [{ data: remoteOrders, error: ordersError }, { data: remoteProjects }] = await Promise.all([
        client.from("gts_field_work_orders").select(ORDER_FIELDS).eq("organization_id", organizationId).order("updated_at", { ascending: false }),
        client.from("gts_os_projects").select("work_order_id,workflow_snapshot").eq("organization_id", organizationId).not("work_order_id", "is", null),
      ]);
      if (ordersError) { if (live) setSyncError("Work orders could not refresh. Your saved draft remains on this device."); return; }
      const snapMap = new Map<string, WorkflowSnapshot>();
      for (const row of (remoteProjects ?? []) as Array<{ work_order_id: string | null; workflow_snapshot: WorkflowSnapshot | null }>) {
        if (row.work_order_id && row.workflow_snapshot && Object.keys(row.workflow_snapshot).length > 0) {
          snapMap.set(row.work_order_id, row.workflow_snapshot);
        }
      }
      const latestOrders = ((remoteOrders ?? []) as unknown as WorkOrder[]).map((o) => ({
        ...o,
        workflow_snapshot: snapMap.get(o.id) ?? null,
      }));
      if (live) setWorkOrders((current) => JSON.stringify(current) === JSON.stringify(latestOrders) ? current : latestOrders);
      if (!latestOrders.length) { if (live) { setRecords([]); setDraftReady(true); setSyncState("No active assignment"); } return; }
      const { data, error } = await client.from("gts_field_records").select(RECORD_FIELDS).in("work_order_id", latestOrders.map((order) => order.id));
      if (error) { if (live) setSyncError("Team records could not refresh. Your local draft remains saved."); return; }
      const rows = (data ?? []) as unknown as RemoteRecord[];
      rows.forEach((row) => savedRows.current.set(row.id, row));
      if (live) setRecords(rows);
    }
    void refreshRecords();
    const timer = window.setInterval(() => void refreshRecords(), 20_000);
    const onFocus = () => void refreshRecords();
    window.addEventListener("focus", onFocus);
    const channel = browser.current.channel(`gts-field-team:${userId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "gts_field_work_orders" }, () => void refreshRecords())
      .on("postgres_changes", { event: "*", schema: "public", table: "gts_field_records" }, () => void refreshRecords())
      .on("postgres_changes", { event: "*", schema: "public", table: "gts_field_evidence" }, () => void refreshRecords())
      .subscribe();
    return () => { live = false; window.clearInterval(timer); window.removeEventListener("focus", onFocus); void browser.current?.removeChannel(channel); };
  }, [organizationId, userId]);

  useEffect(() => {
    let live = true;
    if (!selectedOrderId) {
      queueMicrotask(() => {
        if (!live) return;
        setSitePlans([]);
        setSitePlansOrderId("");
        setSitePlansLoading(false);
        setSitePlansError("");
      });
      return () => { live = false; };
    }
    const client = browser.current ?? createSupabaseBrowserClient();
    browser.current = client;
    async function refreshPlans() {
      setSitePlansLoading(true);
      setSitePlansOrderId("");
      setSitePlansError("");
      const { data, error } = await client.from("gts_field_site_plans").select("id,organization_id,work_order_id,revision,file_name,media_type,byte_size,object_path,status,uploaded_by,uploaded_at,approved_by,approved_at").eq("work_order_id", selectedOrderId).order("uploaded_at", { ascending: false });
      if (!live) return;
      if (error) {
        setSitePlans([]);
        setSitePlansError("Site plans are unavailable. Check the team connection, permissions, and site-plan migration.");
      } else {
        setSitePlans((data ?? []) as unknown as SitePlan[]);
        setSitePlansError("");
      }
      setSitePlansOrderId(selectedOrderId);
      setSitePlansLoading(false);
    }
    void refreshPlans();
    const channel = client.channel(`gts-field-site-plans:${selectedOrderId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "gts_field_site_plans", filter: `work_order_id=eq.${selectedOrderId}` }, () => void refreshPlans())
      .subscribe();
    return () => { live = false; void client.removeChannel(channel); };
  }, [selectedOrderId, sitePlanRefresh]);

  useEffect(() => {
    let live = true;
    if (!selectedOrderId) {
      queueMicrotask(() => {
        if (!live) return;
        setSyncError("");
        setRecord(createDefaultRecord());
        setMeta(EMPTY_META);
        setDraftReady(true);
        setSyncState("Choose an assignment to begin");
      });
      return () => { live = false; };
    }
    async function load() {
      setDraftReady(false);
      setSyncError("");
      setRecord(createDefaultRecord());
      setMeta(EMPTY_META);
      try {
        const client = browser.current ?? createSupabaseBrowserClient();
        browser.current = client;
        const { data: remote, error: recordError } = await client.from("gts_field_records").select(RECORD_FIELDS).eq("work_order_id", selectedOrderId).maybeSingle();
        if (recordError) throw recordError;
        const row = remote as unknown as RemoteRecord | null;
        const local = await loadTeamDraft(`team:${userId}:${selectedOrderId}`);
        const savedConflict = await loadTeamDraft(`team:${userId}:${selectedOrderId}:conflict`);
        let remoteEvidence: EvidenceItem[] = [];
        if (row) {
          const { data } = await client.from("gts_field_evidence").select("id,kind,file_name,caption,byte_size,object_path,created_at,media_type").eq("field_record_id", row.id).order("created_at");
          remoteEvidence = await Promise.all(((data ?? []) as RemoteEvidence[]).map(async (item) => {
            const { data: signed } = await client.storage.from("gts-field-evidence").createSignedUrl(item.object_path, 3600);
            return { id: item.id, kind: item.kind, name: item.file_name, caption: item.caption, mediaType: item.media_type, sizeBytes: Number(item.byte_size), remotePath: item.object_path, imageUrl: signed?.signedUrl, blob: null, addedAt: item.created_at } as EvidenceItem;
          }));
        }
        if (!live) return;
        setConflictDraft(savedConflict);
        if (row) {
          savedRows.current.set(row.id, row);
          setRecords((current) => [...current.filter((item) => item.id !== row.id), row]);
        }
        if (local?.pending) {
          setRecord(local.record);
          setMeta({ ...local, record: local.record });
          setSyncState("Offline draft ready · checking team version");
        } else if (row) {
          const next = fromRemote(row, remoteEvidence);
          setRecord(next);
          setMeta({ record: next, recordId: row.id, baseVersion: row.version, pending: false });
          setSyncState("Synced with team");
        } else if (local) {
          setRecord(local.record);
          setMeta(local);
          setSyncState(local.pending ? "Draft saved on this device" : "Ready to begin");
        } else {
          setSyncState("Ready to begin");
        }
        setAudit([]);
        if (row) {
          const { data: events } = await client.from("gts_field_audit_events").select("id,actor_user_id,action,details,created_at").eq("work_order_id", selectedOrderId).order("created_at", { ascending: true });
          if (live) setAudit((events ?? []) as unknown as AuditEvent[]);
        }
        setDraftReady(true);
      } catch {
        if (live) { setSyncError("This device could not read the saved draft. Check browser storage and retry."); setDraftReady(true); }
      }
    }
    void load();
    return () => { live = false; };
  }, [selectedOrderId, userId]);

  useEffect(() => {
    if (!selectedRow || !browser.current) return;
    let live = true;
    async function refreshSelectedRecord() {
      const client = browser.current!;
      const [{ data: refreshed, error: rowError }, { data: photos }, { data: events }] = await Promise.all([
        client.from("gts_field_records").select(RECORD_FIELDS).eq("id", selectedRow!.id).single(),
        client.from("gts_field_evidence").select("id,kind,file_name,caption,byte_size,object_path,created_at,media_type").eq("field_record_id", selectedRow!.id).order("created_at"),
        client.from("gts_field_audit_events").select("id,actor_user_id,action,details,created_at").eq("work_order_id", selectedOrderId).order("created_at", { ascending: true }),
      ]);
      if (rowError || !refreshed) return;
      const row = refreshed as unknown as RemoteRecord;
      const evidence = await Promise.all(((photos ?? []) as RemoteEvidence[]).map(async (item) => {
        const { data: signed } = await client.storage.from("gts-field-evidence").createSignedUrl(item.object_path, 3600);
        return { id: item.id, kind: item.kind, name: item.file_name, caption: item.caption, mediaType: item.media_type, sizeBytes: Number(item.byte_size), remotePath: item.object_path, imageUrl: signed?.signedUrl, blob: null, addedAt: item.created_at } as EvidenceItem;
      }));
      if (!live) return;
      savedRows.current.set(row.id, row);
      setRecords((current) => current.map((item) => item.id === row.id ? row : item));
      setAudit((events ?? []) as unknown as AuditEvent[]);
      const currentMeta = liveMeta.current;
      const currentRecord = liveRecord.current;
      if (manager) setRecord(fromRemote(row, evidence));
      else if (currentMeta.recordId === row.id && currentMeta.pending && row.version !== currentMeta.baseVersion) {
        setSyncState("Version conflict · draft preserved");
        setSyncError("A different device updated this record. Your local draft remains safe; load the team copy before continuing.");
      } else if (currentMeta.recordId !== row.id || !currentMeta.pending) {
        const next = fromRemote(row, evidence);
        setRecord(next);
        setMeta({ record: next, recordId: row.id, baseVersion: row.version, pending: false });
        void saveTeamDraft(`team:${userId}:${selectedOrderId}`, { record: next, recordId: row.id, baseVersion: row.version, pending: false });
      } else {
        const merged = new Map(evidence.map((item) => [item.id, item]));
        currentRecord.evidence.forEach((item) => merged.set(item.id, item));
        const next = { ...currentRecord, evidence: [...merged.values()] };
        setRecord(next);
        setMeta({ ...currentMeta, record: next });
      }
    }
    void refreshSelectedRecord();
    const interval = window.setInterval(() => void refreshSelectedRecord(), 20_000);
    return () => { live = false; window.clearInterval(interval); };
  }, [manager, selectedRow, selectedOrderId, userId]);

  const syncDraft = useCallback(async (source: FieldRecord, sourceMeta: TeamDraft, orderId: string) => {
    if (!navigator.onLine || !browser.current || !orderId) return false;
    if (syncLock.current) { syncAgain.current = true; return false; }
    syncLock.current = true;
    setSyncState("Syncing to team");
    setSyncError("");
    const client = browser.current;
    const versionAtStart = revision.current;
    try {
      let recordId = sourceMeta.recordId;
      let baseVersion = sourceMeta.baseVersion;
      let row = recordId ? savedRows.current.get(recordId) : undefined;
      if (!recordId) {
        // The read policy can see the field record only after the insert commits.
        const { error: insertError } = await client
          .from("gts_field_records")
          .insert({ organization_id: organizationId, work_order_id: orderId, checked: source.checked, field_note: source.note });
        const { data: fetched, error: fetchError } = await client
          .from("gts_field_records")
          .select(RECORD_FIELDS)
          .eq("work_order_id", orderId)
          .maybeSingle();
        if (!fetched) throw insertError ?? fetchError ?? new Error("The team record could not be created.");
        row = fetched as unknown as RemoteRecord;
        recordId = row.id;
        baseVersion = row.version;
        savedRows.current.set(recordId, row);
        setMeta({ record: source, recordId, baseVersion, pending: true });
      }
      if (!recordId) throw new Error("The team record could not be created.");

      for (const item of source.evidence) {
        let objectPath = item.remotePath;
        if (item.blob && !objectPath) {
          const extension = item.blob.type === "image/png" ? "png" : item.blob.type === "image/webp" ? "webp" : "jpg";
          objectPath = `${organizationId}/${recordId}/${item.id}.${extension}`;
          // New files are unreadable until their evidence row exists. Create-only
          // uploads require no read access and reuse this draft's path on retry.
          const { error: uploadError } = await client.storage
            .from("gts-field-evidence")
            .upload(objectPath, item.blob, { contentType: item.blob.type, cacheControl: "3600", upsert: false });
          const uploadStatus = uploadError && "statusCode" in uploadError ? String(uploadError.statusCode) : "";
          const uploadCode = uploadError && "code" in uploadError ? String(uploadError.code) : "";
          const alreadyUploaded = uploadStatus === "409" || uploadCode === "Duplicate";
          if (uploadError && !alreadyUploaded) throw uploadError;
        }
        if (!objectPath) continue;
        const { data: known } = await client.from("gts_field_evidence").select("id").eq("object_path", objectPath).maybeSingle();
        if (!known) {
          const { error: evidenceError } = await client.from("gts_field_evidence").insert({ id: item.id, organization_id: organizationId, field_record_id: recordId, kind: item.kind, file_name: item.name, media_type: item.mediaType ?? item.blob?.type ?? "image/jpeg", byte_size: item.sizeBytes ?? item.blob?.size ?? 1, caption: item.caption, object_path: objectPath });
          if (evidenceError) throw evidenceError;
        }
      }

      row ??= savedRows.current.get(recordId);
      if (!row) {
        const { data, error } = await client.from("gts_field_records").select(RECORD_FIELDS).eq("id", recordId).single();
        if (error) throw error;
        row = data as unknown as RemoteRecord;
      }
      if (row.phase !== "closed" && (JSON.stringify(row.checked) !== JSON.stringify(source.checked) || row.field_note !== source.note)) {
        const { data, error } = await client.from("gts_field_records").update({ checked: source.checked, field_note: source.note }).eq("id", recordId).eq("version", baseVersion).select(RECORD_FIELDS).maybeSingle();
        if (error) throw error;
        if (!data) {
          restoringConflict.current = false;
          const conflict = { record: source, recordId, baseVersion, pending: true };
          await saveTeamDraft(`team:${userId}:${orderId}:conflict`, conflict);
          setConflictDraft(conflict);
          setSyncState("Version conflict · draft preserved");
          setSyncError("This work order changed on another device. Load its latest version, then choose whether to restore your device draft.");
          setMeta(conflict);
          return false;
        }
        row = data as unknown as RemoteRecord;
      }
      savedRows.current.set(recordId, row);
      setRecords((current) => [...current.filter((item) => item.id !== recordId), row!]);
      const syncedEvidence = await Promise.all(source.evidence.map(async (item) => {
        const path = item.remotePath || (item.blob ? `${organizationId}/${recordId}/${item.id}.${item.blob.type === "image/png" ? "png" : item.blob.type === "image/webp" ? "webp" : "jpg"}` : undefined);
        if (!path) return item;
        const { data: signed } = await client.storage.from("gts-field-evidence").createSignedUrl(path, 3600);
        return { ...item, remotePath: path, mediaType: item.mediaType ?? item.blob?.type, imageUrl: signed?.signedUrl, blob: null };
      }));
      const latest = { ...source, evidence: syncedEvidence };
      if (versionAtStart === revision.current) setRecord(latest);
      setMeta({ record: latest, recordId, baseVersion: row.version, pending: versionAtStart !== revision.current });
      await saveTeamDraft(`team:${userId}:${orderId}`, { record: latest, recordId, baseVersion: row.version, pending: versionAtStart !== revision.current });
      if (versionAtStart === revision.current && restoringConflict.current) {
        await clearRecord(`team:${userId}:${orderId}:conflict`);
        setConflictDraft(null);
        restoringConflict.current = false;
      }
      setSyncState(versionAtStart === revision.current ? "Synced with team" : "Saved locally · syncing latest changes");
      return versionAtStart === revision.current;
    } catch {
      setSyncState(navigator.onLine ? "Sync paused · draft kept safely" : "Offline · draft saved on this device");
      setSyncError("The team update did not finish. Your local draft is preserved and will retry when you are online.");
      return false;
    } finally {
      syncLock.current = false;
      if (navigator.onLine && (syncAgain.current || revision.current !== versionAtStart)) {
        syncAgain.current = false;
        window.setTimeout(() => syncLatest.current(), 250);
      }
    }
  }, [organizationId, userId]);

  useEffect(() => {
    syncLatest.current = () => {
      if (draftReady && selectedOrderId && !manager) void syncDraft(liveRecord.current, liveMeta.current, selectedOrderId);
    };
  }, [draftReady, selectedOrderId, manager, syncDraft]);

  useEffect(() => {
    if (manager || !draftReady || !selectedOrderId || (!meta.recordId && step === 0)) return;
    if (!meta.pending && meta.record === record) return;
    const snapshot = record;
    const nextMeta = { ...meta, record: snapshot, pending: true };
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      setMeta(nextMeta);
      setSyncState(online ? "Draft saved on this device" : "Offline · draft saved on this device");
    });
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => {
      void saveTeamDraft(`team:${userId}:${selectedOrderId}`, nextMeta).catch(() => setSyncError("Browser storage could not save this draft."));
      void syncDraft(snapshot, nextMeta, selectedOrderId);
    }, 500);
    return () => { active = false; if (syncTimer.current) clearTimeout(syncTimer.current); };
  }, [manager, record, draftReady, online, selectedOrderId, userId, step, meta, syncDraft]);

  useEffect(() => {
    if (manager || !online || !meta.pending || !selectedOrderId || !draftReady || syncState.startsWith("Version conflict")) return;
    const retry = window.setInterval(() => void syncDraft(record, meta, selectedOrderId), 12_000);
    return () => window.clearInterval(retry);
  }, [manager, online, meta.pending, selectedOrderId, draftReady, record, meta, syncState, syncDraft]);

  useEffect(() => {
    if (!selectedOrderId || !selectedRow) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      if (manager && selectedRow.phase === "closed") setStep(3);
      if (manager && selectedRow.phase === "approved") setStep(3);
      if (manager && selectedRow.phase === "changes-requested") setStep(2);
      if (!manager && selectedRow.phase === "submitted") setStep(3);
    });
    return () => { active = false; };
  }, [selectedRow, selectedOrderId, manager]);

  function updateRecord(change: Partial<FieldRecord>) { revision.current += 1; setRecord((current) => ({ ...current, ...change })); }

  async function chooseOrder(id: string) {
    setDraftReady(false);
    setRecord(createDefaultRecord());
    setMeta(EMPTY_META);
    setConflictDraft(null);
    setSelectedOrderId(id);
    setManagerNote("");
  }

  function changeOrderFilter(next: WorkOrderGroup) {
    setOrderFilter(next);
    if (currentOrder && workOrderGroup(currentOrder.status, currentOrder.scheduled_for) === next) return;
    void chooseOrder(workOrders.find((order) => workOrderGroup(order.status, order.scheduled_for) === next)?.id ?? "");
  }

  async function startRecord() {
    if (!currentOrder || workOrderGroup(currentOrder.status, currentOrder.scheduled_for) !== "active") return;
    if (selectedPlansLoading) { setSyncError("Loading the approved site plan for this assignment. Try again in a moment."); return; }
    if (currentOrder.site_plan_required && !approvedSitePlan) { setSyncError("The project manager must upload and approve a site plan before field work can start."); return; }
    if (selectedRow) { setStep(1); return; }
    setBusy(true);
    setSyncError("");
    try {
      const client = browser.current ?? createSupabaseBrowserClient();
      browser.current = client;
      // The read policy can see the field record only after the insert commits.
      const { error: insertError } = await client
        .from("gts_field_records")
        .insert({ organization_id: organizationId, work_order_id: currentOrder.id });
      const { data: fetched, error: fetchError } = await client
        .from("gts_field_records")
        .select(RECORD_FIELDS)
        .eq("work_order_id", currentOrder.id)
        .maybeSingle();
      if (!fetched) throw insertError ?? fetchError ?? new Error("The team record could not be created.");
      const row = fetched as unknown as RemoteRecord;
      if (row) {
        savedRows.current.set(row.id, row);
        setRecords((current) => [...current.filter((item) => item.id !== row!.id), row!]);
        if (!selectedRow) {
          const { data: photos } = await client.from("gts_field_evidence").select("id,kind,file_name,caption,byte_size,object_path,created_at,media_type").eq("field_record_id", row.id).order("created_at");
          const evidence = await Promise.all(((photos ?? []) as RemoteEvidence[]).map(async (item) => {
            const { data: signed } = await client.storage.from("gts-field-evidence").createSignedUrl(item.object_path, 3600);
            return { id: item.id, kind: item.kind, name: item.file_name, caption: item.caption, mediaType: item.media_type, sizeBytes: Number(item.byte_size), remotePath: item.object_path, imageUrl: signed?.signedUrl, blob: null, addedAt: item.created_at } as EvidenceItem;
          }));
          const next = fromRemote(row, evidence);
          setRecord(next);
          setMeta({ record: next, recordId: row.id, baseVersion: row.version, pending: false });
        }
      }
      setDraftReady(true);
      setStep(1);
    } catch { setSyncError("The assignment could not start. Check your connection and team access, then retry."); }
    finally { setBusy(false); }
  }

  async function handlePhotos(files: FileList | null) {
    if (!files) return;
    const incoming: EvidenceItem[] = [];
    const total = record.evidence.reduce((sum, item) => sum + (item.sizeBytes ?? item.blob?.size ?? 0), 0);
    let bytes = total;
    for (const file of Array.from(files)) {
      const issue = validateEvidenceFile(file, bytes);
      if (issue) { setSyncError(issue); continue; }
      bytes += file.size;
      incoming.push({ id: crypto.randomUUID(), kind: fileKind, name: file.name, caption: "", blob: file, sizeBytes: file.size, addedAt: new Date().toISOString() });
    }
    if (incoming.length) { setSyncError(""); updateRecord({ evidence: [...record.evidence, ...incoming] }); }
  }

  async function transition(phase: RemoteRecord["phase"], note?: string) {
    if (!selectedRow || !browser.current) return;
    const latest = savedRows.current.get(selectedRow.id) ?? selectedRow;
    setBusy(true); setSyncError("");
    try {
      const changes: { phase: RemoteRecord["phase"]; manager_note: string; site_plan_id?: string | null } = { phase, manager_note: note ?? latest.manager_note };
      if (phase === "submitted") changes.site_plan_id = approvedSitePlan?.id ?? null;
      const { data, error } = await browser.current.from("gts_field_records").update(changes).eq("id", latest.id).eq("version", latest.version).select(RECORD_FIELDS).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This review changed on another device. Refresh the queue and try again.");
      const row = data as unknown as RemoteRecord;
      savedRows.current.set(row.id, row);
      setRecords((current) => current.map((item) => item.id === row.id ? row : item));
      if (phase === "changes-requested") { setManagerNote(""); setStep(2); }
      if (phase === "approved") setStep(3);
      if (phase === "closed") {
        const { error: orderError } = await browser.current.from("gts_field_work_orders").update({ status: "complete" }).eq("id", latest.work_order_id);
        if (orderError) setSyncError("The closeout is saved. The work order status needs a project manager refresh.");
        else {
          setWorkOrders((current) => current.map((order) => order.id === latest.work_order_id ? { ...order, status: "complete" } : order));
          setOrderFilter("completed");
        }
      }
      setSyncState("Review recorded in team audit");
      const { data: events } = await browser.current.from("gts_field_audit_events").select("id,actor_user_id,action,details,created_at").eq("work_order_id", latest.work_order_id).order("created_at", { ascending: true });
      setAudit((events ?? []) as unknown as AuditEvent[]);
    } catch (error) { setSyncError(error instanceof Error ? error.message : "The review could not be recorded. Refresh and retry."); }
    finally { setBusy(false); }
  }

  async function createWorkOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setOrderMessage(""); setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const assignedRaw = String(form.get("assigned_to") || "").trim();
    try {
      const created: WorkOrder = {
        id: crypto.randomUUID(),
        code: String(form.get("code")).trim().toUpperCase(),
        site_name: String(form.get("site_name")).trim(),
        site_location: String(form.get("site_location")).trim(),
        scope: String(form.get("scope")).trim(),
        assigned_to: assignedRaw || null,
        scheduled_for: String(form.get("scheduled_for") || "") || null,
        site_plan_required: form.get("site_plan_required") === "on",
        status: "active",
      };
      if ([created.code, created.site_name, created.site_location, created.scope].some((value) => value.length < 2)) {
        setOrderMessage("Enter at least two characters for the code, site name, address, and installation scope.");
        return;
      }

      // The read policy can see the work order only after the insert commits.
      const { error } = await (browser.current ?? createSupabaseBrowserClient())
        .from("gts_field_work_orders")
        .insert({ ...created, organization_id: organizationId });
      if (error?.code === "23505") {
        setOrderMessage("A work order with that code already exists. Use a different code or check the work order list.");
        return;
      }
      if (error) throw error;
      setWorkOrders((current) => [created, ...current]);
      setOrderFilter(workOrderGroup(created.status, created.scheduled_for));
      setSelectedOrderId(created.id);
      setOrderMessage(
        created.assigned_to
          ? created.site_plan_required
            ? `${created.code} is assigned. Add and approve its site plan before the technician starts.`
            : `${created.code} is assigned and ready for the technician.`
          : `${created.code} created and staged. Assign a technician when onboarding finishes.`,
      );
      formElement.reset();
    } catch { setOrderMessage("The assignment could not be created. Check the code and team permissions, then try again."); }
    finally { setBusy(false); }
  }

  async function createInvite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setInviteMessage(""); setInviteLink(""); setBusy(true);
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    try {
      const result = await sendTeamInvitation(form);
      setInviteMessage(result.message);
      setInviteLink(result.link ?? "");
      if (result.ok) formElement.reset();
    } catch { setInviteMessage("The invitation request could not be completed. Try again shortly."); }
    finally { setBusy(false); }
  }

  async function reloadTeamCopy() {
    if (!selectedRow || !browser.current) return;
    setBusy(true);
    try {
      const { data, error } = await browser.current.from("gts_field_records").select(RECORD_FIELDS).eq("id", selectedRow.id).single();
      if (error) throw error;
      const row = data as unknown as RemoteRecord;
      const local = await loadTeamDraft(storageKey);
      if (local?.pending) {
        await saveTeamDraft(`${storageKey}:conflict`, local);
        setConflictDraft(local);
      }
      const { data: photos } = await browser.current.from("gts_field_evidence").select("id,kind,file_name,caption,byte_size,object_path,created_at").eq("field_record_id", row.id).order("created_at");
      const evidence = await Promise.all(((photos ?? []) as RemoteEvidence[]).map(async (item) => {
        const { data: signed } = await browser.current!.storage.from("gts-field-evidence").createSignedUrl(item.object_path, 3600);
        return { id: item.id, kind: item.kind, name: item.file_name, caption: item.caption, mediaType: item.media_type, sizeBytes: Number(item.byte_size), remotePath: item.object_path, imageUrl: signed?.signedUrl, blob: null, addedAt: item.created_at } as EvidenceItem;
      }));
      const next = fromRemote(row, evidence);
      savedRows.current.set(row.id, row); setRecords((current) => current.map((item) => item.id === row.id ? row : item)); setRecord(next); setMeta({ record: next, recordId: row.id, baseVersion: row.version, pending: false }); setSyncState("Team copy loaded"); setSyncError("");
      await saveTeamDraft(storageKey, { record: next, recordId: row.id, baseVersion: row.version, pending: false });
    } catch { setSyncError("The latest team copy could not be loaded. Your saved draft remains on this device."); }
    finally { setBusy(false); }
  }

  function restoreDeviceDraft() {
    if (!conflictDraft || meta.pending || !meta.recordId) return;
    const restored = conflictDraft.record;
    restoringConflict.current = true;
    revision.current += 1;
    setRecord(restored);
    setMeta({ record: restored, recordId: meta.recordId, baseVersion: meta.baseVersion, pending: true });
    setStep(2);
    setSyncError("");
    setSyncState("Device draft restored · saving a new version");
  }

  function downloadCloseout() {
    const snapshot = selectedRow?.closeout_snapshot;
    if (!snapshot) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a"); anchor.href = url; anchor.download = `${currentOrder?.code ?? "gts-field"}-closeout.json`; anchor.click(); URL.revokeObjectURL(url);
  }

  function exportCloseoutPdf() {
    if (!selectedRow || !currentOrder) return;
    const technician = team.find((member) => member.user_id === currentOrder.assigned_to);
    const reviewer = team.find((member) => member.user_id === selectedRow.reviewed_by);
    const sitePlanLabel = submittedSitePlan
      ? `${submittedSitePlan.revision} · ${submittedSitePlan.file_name}`
      : selectedRow.site_plan_id
        ? "Approved site plan on file"
        : currentOrder.site_plan_required
          ? "Site plan required"
          : "No site plan required";

    openCloseoutReport({
      workOrderCode: currentOrder.code,
      siteName: currentOrder.site_name,
      siteLocation: currentOrder.site_location,
      scope: currentOrder.scope,
      recordId: selectedRow.id,
      technicianName: technician?.display_name ?? "Assigned Technician",
      reviewerName: reviewer?.display_name ?? displayName,
      submittedAt: selectedRow.submitted_at,
      reviewedAt: selectedRow.reviewed_at,
      closedAt: selectedRow.closed_at,
      checked: selectedRow.checked,
      fieldNote: record.note || selectedRow.field_note,
      managerNote: selectedRow.manager_note,
      sitePlanLabel,
      evidence: record.evidence,
      origin: window.location.origin,
    });
  }

  async function signOut() {
    setSignedOut(true);
    const { error } = await (browser.current ?? createSupabaseBrowserClient()).auth.signOut();
    if (!error) router.push("/login"); else { setSignedOut(false); setSyncError("Sign out could not finish. Refresh the page and retry."); }
  }

  if (signedOut) return <main className="team-shell"><p className="team-loading">Closing your secure session…</p></main>;

  const sitePlanPanel = currentOrder && step === 0 ? (<SitePlanPanel manager={manager} organizationId={organizationId} order={currentOrder} plans={selectedSitePlans} loading={selectedPlansLoading} error={sitePlansError} team={team} onRefresh={() => setSitePlanRefresh((value) => value + 1)} />) : null;
  const reviewQueueCount = records.filter((row) => row.phase === "submitted").length;
  const openCorrectionsCount = records.filter((row) => row.phase === "changes-requested").length;
  const closeoutReadyCount = records.filter((row) => row.phase === "approved" || row.phase === "closed").length;

  return <main className="team-shell">
    <AuthenticatedHeader
      brandHref={manager ? "/workspace/pipeline" : "/workspace"}
      brandLabel="GTS Field"
      subtitle="FIELD JOBS"
      workspaceSwitch={manager ? { label: "Business Hub", href: "/workspace/pipeline" } : undefined}
      secondaryAction={{
        id: "messages",
        label: workspaceView === "messages" ? "Back to work" : "Messages",
        active: workspaceView === "messages",
        onClick: () => setWorkspaceView((current) => (current === "messages" ? "workflow" : "messages")),
      }}
      displayName={displayName}
      email={email}
      role={role}
      onSignOut={signOut}
    />
    <div id="gts-main-content" className={`team-layout${workspaceView === "messages" ? " is-messages" : ""}`}>
      {workspaceView === "messages" ? <TeamMessages userId={userId} organizationId={organizationId} team={team} onClose={() => setWorkspaceView("workflow")} /> : <>
      <aside className="onboarding-rail"><span className="team-kicker">YOUR WORKFLOW</span><div className="onboarding-progress" role="group" aria-label={`Workflow steps. ${steps[step]}, step ${step + 1} of ${steps.length}.`}>{steps.map((label, index) => {
        const managerBadge = index === 1 && reviewQueueCount > 0 ? `${reviewQueueCount} ready` : index === 2 && openCorrectionsCount > 0 ? `${openCorrectionsCount} open` : index === 3 && closeoutReadyCount > 0 ? `${closeoutReadyCount} total` : "";
        return <button type="button" key={label} className={`onboarding-step${step === index ? " is-current" : step > index ? " is-complete" : ""}`} onClick={() => (manager || index < step) && setStep(index)} aria-current={step === index ? "step" : undefined} disabled={!manager && index > step}><span className="onboarding-step-index">{!manager && step > index ? "✓" : `0${index + 1}`}</span><span><strong>{label}</strong><small>{index === 0 ? manager ? "Prepare the team" : "Confirm your assignment" : index === 1 ? manager ? "Review technician work" : "Complete install checks" : index === 2 ? manager ? "Track requested changes" : "Add photos and notes" : manager ? "Generate final closeout" : "Send for review"}</small></span><i aria-hidden="true">{step === index ? "Current" : manager ? managerBadge : step > index ? "Complete" : ""}</i></button>;
      })}</div><div className="team-rail-note"><span className="team-secure-icon" aria-hidden="true">✓</span><p><strong>Private team workspace</strong><span>Every change is tied to your account and recorded for review.</span></p></div><p className="team-rail-footer">{currentOrder ? `${currentOrder.code} · ${currentOrder.site_name}` : "Assignments are visible to your role"}</p></aside>
      <section className="onboarding-main">
        {!manager && (
          <nav className="tech-portal-tabs" aria-label="Technician portal sections">
            {(
              [
                ["jobs", "My Jobs"],
                ["schedule", "My Schedule"],
                ["clock", "Clock In / Out"],
                ["report", "Daily Report"],
                ["timeoff", "Time Off"],
              ] as Array<[TechPortalTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`hub-nav-btn${techPortalTab === id ? " is-active" : ""}`}
                aria-current={techPortalTab === id ? "page" : undefined}
                onClick={() => setTechPortalTab(id)}
              >
                {label}
              </button>
            ))}
          </nav>
        )}
        {!manager && techPortalTab !== "jobs" ? (
          <div className="onboarding-content">
            <TechnicianPortalTabs
              activeTab={techPortalTab}
              organizationId={organizationId}
              userId={userId}
              displayName={displayName}
              workOrders={workOrders.map((o) => ({ id: o.id, code: o.code, site_name: o.site_name }))}
            />
          </div>
        ) : (
        <>
        <div className="onboarding-topline"><span>{manager ? "PROJECT DELIVERY" : "FIELD INSTALLATION"}<i> / </i>{steps[step].toUpperCase()}</span><span className={`team-sync${online ? "" : " is-offline"}`}><i aria-hidden="true" />{syncState}</span></div>
        <div className="onboarding-mobile-progress"><span>STEP {String(step + 1).padStart(2, "0")} OF {String(steps.length).padStart(2, "0")}</span><div><i style={{ width: `${((step + 1) / steps.length) * 100}%` }} /></div></div>
        <div className="onboarding-content">
          <header className="onboarding-title" aria-live="polite" aria-atomic="true"><span className="team-kicker">{manager ? "TEAM WORKFLOW" : "TECHNICIAN WORKFLOW"} <i>·</i> STEP {String(step + 1).padStart(2, "0")}</span><h1>{manager ? ["Set the team up to deliver.", "Review the field record.", "Close the correction loop.", "Finish with a clear record."][step] : ["Know the work before you arrive.", "Confirm every installation detail.", "Document what the site will rely on.", "Review your record before handoff."][step]}</h1><p>{manager ? ["Assign the right technician and prepare secure team access.", "Review the submitted checks, evidence and field notes together.", "See every correction request and technician resubmission in sequence.", "Approve the final record and export a client-ready closeout report."][step] : ["Start with the site, scope and expectations for this visit.", "Work through each required installation check.", "Add the site evidence and notes that make the handoff useful.", "A final review keeps the submission complete and traceable."][step]}</p></header>
          {syncError && <div className="team-error" role="alert"><span>{syncError}</span>{syncState.startsWith("Version conflict") && <button type="button" onClick={reloadTeamCopy} disabled={busy}>Load team copy</button>}</div>}
          {conflictDraft && !meta.pending && <div className="team-conflict-backup" role="status"><span>Your earlier device draft is preserved on this device.</span><button type="button" onClick={restoreDeviceDraft}>Restore earlier draft</button></div>}
          {step === 0 && (!manager || selectedTab === "work") && <WorkOrderFilters orders={workOrders} selected={orderFilter} onSelect={changeOrderFilter} />}
          {!manager && step === 0 && sitePlanPanel}{manager ? <ManagerStep sitePlanPanel={sitePlanPanel} submittedSitePlanLabel={submittedSitePlan ? `${submittedSitePlan.revision} · ${submittedSitePlan.file_name}` : selectedRow?.site_plan_id ? "Approved revision on file" : currentOrder?.site_plan_required ? "Required plan reference missing" : "No site plan required"} step={step} role={role} workOrders={workOrders} team={team} records={records} selectedOrderId={selectedOrderId} currentOrder={currentOrder} selectedRow={selectedRow} record={record} audit={audit} managerNote={managerNote} setManagerNote={setManagerNote} selectedTab={selectedTab} setSelectedTab={setSelectedTab} orderFilter={orderFilter} orderMessage={orderMessage} inviteMessage={inviteMessage} inviteLink={inviteLink} busy={busy} onSelectOrder={chooseOrder} onJumpToStep={(nextStep, orderId) => { if (orderId && orderId !== selectedOrderId) void chooseOrder(orderId); setStep(nextStep); }} onCreateOrder={createWorkOrder} onCreateInvite={createInvite} onTransition={transition} onExportCloseoutPdf={exportCloseoutPdf} onDownloadCloseout={downloadCloseout} onNextOrder={() => { setSelectedTab("work"); setStep(0); setOrderFilter("active"); void chooseOrder(""); }} /> : <TechnicianStep step={step} workOrders={visibleOrders} orderFilter={orderFilter} currentOrder={currentOrder} selectedRow={selectedRow} record={record} team={team} audit={audit} missing={missing} requirements={submissionRequirements} fileKind={fileKind} setFileKind={setFileKind} onSelectOrder={chooseOrder} onChange={updateRecord} onFiles={handlePhotos} onSubmit={async () => { const synced = await syncDraft(record, meta, selectedOrderId); if (synced) await transition("submitted"); }} busy={busy} ready={draftReady} online={online} />}
          {manager && step === 1 && selectedRow && <div className="site-plan-review-summary"><span className="team-kicker">SITE PLAN USED</span><strong>{selectedPlansLoading ? "Loading plan reference…" : submittedSitePlan ? `${submittedSitePlan.revision} · ${submittedSitePlan.file_name}` : selectedRow.site_plan_id ? "Recorded revision retained in plan history" : currentOrder?.site_plan_required ? "Required plan reference missing" : "No plan required for this job"}</strong><small>The submitted revision is retained in the record and closeout snapshot.</small></div>}
          <div className="onboarding-actions"><button className="step-back" type="button" onClick={() => setStep((current) => Math.max(0, current - 1))} disabled={step === 0}>← <span>Back</span></button><span className="onboarding-action-note">{online ? "Changes sync securely as you work" : "Your draft stays on this device until connection returns"}</span>{manager ? <button className="step-next" type="button" onClick={() => { if (step === 3) { setSelectedTab("work"); setStep(0); return; } setStep((current) => Math.min(3, current + 1)); }} disabled={(step === 0 && workOrders.length === 0) || (step === 1 && !selectedOrderId)}>{step === 0 ? "Continue to review" : step === 1 ? "View corrections" : step === 2 ? "Continue to closeout" : "Back to assignments"}<span aria-hidden="true">→</span></button> : <button className="step-next" type="button" onClick={() => { if (step === 0) { void startRecord(); return; } setStep((current) => Math.min(3, current + 1)); }} disabled={step === 3 || (step === 0 && (!currentOrder || workOrderGroup(currentOrder.status, currentOrder.scheduled_for) !== "active" || !draftReady || !online || busy || selectedRow?.phase === "closed"))}>{step === 0 ? currentOrder?.status === "complete" ? "Job completed" : currentOrder?.status === "cancelled" ? "Job cancelled" : selectedRow?.phase === "closed" ? "Record closed" : currentOrder && workOrderGroup(currentOrder.status, currentOrder.scheduled_for) === "upcoming" ? `Available ${scheduleLabel(currentOrder.scheduled_for)}` : busy ? "Starting secure record…" : selectedRow ? "Open field record" : "Begin installation record" : step === 1 ? "Continue to evidence" : "Review submission"}<span aria-hidden="true">→</span></button>}</div>
          <div className="team-page-footer"><span>GTS FIELD <i>·</i> SECURE OPERATIONS <i>·</i> <a href="/demo/walkthrough" style={{ color: "inherit", textDecoration: "underline" }}>Workflow Guide</a></span><span>{email}</span></div>
        </div>
        </>
        )}
      </section>
      </>}
    </div>
  </main>;
}

function TechnicianStep({ step, workOrders, orderFilter, currentOrder, selectedRow, record, team, audit, missing, requirements, fileKind, setFileKind, onSelectOrder, onChange, onFiles, onSubmit, busy, ready: _ready, online }: { step: number; workOrders: WorkOrder[]; orderFilter: WorkOrderGroup; currentOrder: WorkOrder | null; selectedRow: RemoteRecord | null; record: FieldRecord; team: TeamMember[]; audit: AuditEvent[]; missing: string[]; requirements: SubmissionRequirements; fileKind: EvidenceItem["kind"]; setFileKind: (kind: EvidenceItem["kind"]) => void; onSelectOrder: (id: string) => void; onChange: (change: Partial<FieldRecord>) => void; onFiles: (files: FileList | null) => void; onSubmit: () => void; busy: boolean; ready: boolean; online: boolean }) {
  const needsCoverage = requirements.requiresCoveragePhotos ?? true;
  const needsDevices = requirements.requiresDevices ?? true;
  if (step === 0) return <div className="step-panel">
    <div className="assignment-picker"><span className="team-kicker">YOUR WORK ORDERS</span>{workOrders.length ? workOrders.map((order, index) => {
      const group = workOrderGroup(order.status, order.scheduled_for);
      return <button className={`assignment-option${currentOrder?.id === order.id ? " is-selected" : ""}`} type="button" key={order.id} onClick={() => onSelectOrder(order.id)}><span className="assignment-option-index">{currentOrder?.id === order.id ? "✓" : String(index + 1).padStart(2, "0")}</span><span className="assignment-option-copy"><strong>{order.site_name}</strong><small>{order.site_location}</small><span>{order.code} <i>·</i> {order.scope}</span></span><span className="assignment-option-state">{group.toUpperCase()}{group === "upcoming" ? ` · ${scheduleLabel(order.scheduled_for)}` : ""}</span></button>;
    }) : <div className="team-empty"><strong>No {orderFilter} work orders are assigned to you.</strong><p>Your project manager can update your schedule or assignment from the work order list.</p></div>}</div>
    {currentOrder && <div className="assignment-summary"><div><span>SITE</span><strong>{currentOrder.site_name}</strong><small>{currentOrder.site_location}</small></div><div><span>WORK ORDER</span><strong>{currentOrder.code}</strong><small>{currentOrder.scope}</small></div><div><span>RECORD STATUS</span><strong>{selectedRow ? prettyAction(selectedRow.phase) : workOrderGroup(currentOrder.status, currentOrder.scheduled_for) === "upcoming" ? "Upcoming" : workOrderGroup(currentOrder.status, currentOrder.scheduled_for) === "active" ? "Not started" : prettyAction(workOrderGroup(currentOrder.status, currentOrder.scheduled_for))}</strong><small>{selectedRow ? `Last updated ${dateLabel(selectedRow.submitted_at)}` : workOrderGroup(currentOrder.status, currentOrder.scheduled_for) === "upcoming" ? `Scheduled for ${scheduleLabel(currentOrder.scheduled_for)}` : "A secure field record is created when you begin."}</small></div></div>}
    {selectedRow?.phase === "closed" && <div className="team-success-note">This work order is closed. Your approved closeout is available from the project manager.</div>}
  </div>;
  if (!currentOrder) return <div className="team-empty"><strong>Select an assignment first.</strong><p>Go back to the assignment step to choose the site visit you are working on.</p></div>;
  if (step === 1) return <div className="step-panel"><div className="step-panel-heading"><span className="team-kicker">{needsCoverage ? "INSTALLATION CHECKLIST" : "OPTIONAL SERVICE CHECKLIST"}</span><span className="step-count">{needsCoverage ? `${record.checked.length} / ${CHECKLIST.length} COMPLETE` : "OPTIONAL FOR THIS JOB"}</span></div><p className="step-guidance">{needsCoverage ? "Complete each check at the site. Your progress saves automatically, so you can return to this record at any time." : "This is a general service job — surveillance checks are not required. Continue to add your completion note and any helpful photos."}</p>{needsCoverage && <div className="onboarding-checklist">{CHECKLIST.map((item, index) => <label className={`onboarding-check${record.checked.includes(item.id) ? " is-checked" : ""}`} key={item.id}><input type="checkbox" checked={record.checked.includes(item.id)} disabled={record.phase === "submitted" || record.phase === "approved" || record.phase === "closed"} onChange={(event) => onChange({ checked: event.target.checked ? [...record.checked, item.id] : record.checked.filter((id) => id !== item.id) })} /><span className="onboarding-check-number">{record.checked.includes(item.id) ? "✓" : String(index + 1).padStart(2, "0")}</span><span className="onboarding-check-copy"><small>{item.group}</small><strong>{item.title}</strong><span>{item.detail}</span></span><i aria-hidden="true">{record.checked.includes(item.id) ? "DONE" : ""}</i></label>)}</div>}<div className="step-note">Checks are verified again when you submit. A project manager cannot edit your field responses.</div></div>;
  if (step === 2) return <div className="step-panel"><div className="step-panel-heading"><span className="team-kicker">SITE EVIDENCE &amp; COMPLETION NOTE</span><span className="step-count">{record.evidence.length} FILE{record.evidence.length === 1 ? "" : "S"} · {Math.round(record.evidence.reduce((sum, item) => sum + (item.sizeBytes ?? item.blob?.size ?? 0), 0) / 1024 / 1024)} MB</span></div><p className="step-guidance">{needsCoverage ? "Show the installed camera view and one installed device. Photos stay private to your organization and this work order." : needsDevices ? "Add at least one installed equipment photo and a clear completion note. Photos stay private to your organization." : "Add a clear completion note describing the completed work. Supporting photos are optional for this job and stay private to your organization."}</p><div className="evidence-category-row"><div><span>REQUIRED</span><strong>{needsCoverage && needsDevices ? "Coverage + device" : needsDevices ? "Installed device photo" : "Completion note only"}</strong></div><div><span>OPTIONAL</span><strong>{needsCoverage ? "Verification photo" : "Supporting photos"}</strong></div></div><div className="onboarding-evidence-grid">{record.evidence.map((item) => <figure className="onboarding-evidence" key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt={item.caption || item.name} /> : item.blob ? <LocalPhoto blob={item.blob} alt={item.caption || item.name} /> : <span className="evidence-placeholder">PHOTO</span>}<figcaption><strong>{prettyAction(item.kind)}</strong><span>{item.name}</span>{!item.remotePath && <small>Waiting to sync</small>}</figcaption></figure>)}</div><div className="onboarding-upload-row"><label className="onboarding-field"><span>PHOTO TYPE</span><select value={fileKind} onChange={(event) => setFileKind(event.target.value as EvidenceItem["kind"])}><option value="coverage">Coverage</option><option value="device">Installed device</option><option value="verification">Verification</option></select></label><label className="onboarding-upload"><input type="file" accept="image/jpeg,image/png,image/webp" capture="environment" multiple onChange={(event) => { onFiles(event.currentTarget.files); event.currentTarget.value = ""; }} disabled={record.phase === "submitted" || record.phase === "approved" || record.phase === "closed"} /><span aria-hidden="true">＋</span><strong>Add site photos</strong><small>JPEG, PNG or WebP · 12 MB each · 40 MB per record</small></label></div><label className="onboarding-field field-notes"><span>COMPLETION NOTE <i>·</i> REQUIRED</span><textarea value={record.note} maxLength={4000} placeholder="Describe the completed installation, any site conditions, and the handoff with the site contact." onChange={(event) => onChange({ note: event.target.value })} disabled={record.phase === "submitted" || record.phase === "approved" || record.phase === "closed"} /><small>{record.note.length} / 4,000</small></label><div className="step-note">{online ? "Photos and notes sync to the team workspace as your connection allows." : "The current draft is stored in this browser and uploads after the connection returns."}</div></div>;
  return <div className="step-panel"><div className="step-panel-heading"><span className="team-kicker">FINAL REVIEW</span><span className={`record-phase phase-${record.phase}`}>{prettyAction(record.phase)}</span></div><p className="step-guidance">Confirm that the record tells the full story. Submission locks the technician response for project manager review.</p><div className="submission-summary"><div><span>WORK ORDER</span><strong>{currentOrder.code} · {currentOrder.site_name}</strong><small>{currentOrder.site_location}</small></div><div><span>CHECKS</span><strong>{needsCoverage ? `${record.checked.length} of ${CHECKLIST.length} complete` : "Standard service deliverable"}</strong></div><div><span>EVIDENCE</span><strong>{needsCoverage ? (record.evidence.filter((item) => item.kind === "coverage").length ? "Coverage photo added" : "Coverage photo missing") : `${record.evidence.length} supporting photo${record.evidence.length === 1 ? "" : "s"}`}</strong><small>{needsDevices ? (record.evidence.filter((item) => item.kind === "device").length ? "Device photo added" : "Device photo missing") : "No camera or device photos required"}</small></div><div><span>FIELD NOTE</span><strong>{record.note.trim() ? "Ready for review" : "Required before submission"}</strong><small>{record.note.trim() ? record.note : "Add a short site handoff note in the previous step."}</small></div></div>{missing.length > 0 && <div className="submission-issues"><strong>Still needed before submission</strong><ul>{missing.map((item) => <li key={item}>{item}</li>)}</ul></div>}{record.managerNote && <div className="correction-instructions"><span>PROJECT MANAGER REQUEST</span><p>{record.managerNote}</p></div>}{selectedRow?.phase === "submitted" ? <div className="team-success-note">Submitted for project manager review on {dateLabel(selectedRow.submitted_at)}. Changes are locked until a correction is requested.</div> : selectedRow?.phase === "approved" || selectedRow?.phase === "closed" ? <div className="team-success-note">This record has been approved by the project manager.</div> : <button className="inline-primary" type="button" disabled={busy || missing.length > 0 || !online || record.evidence.some((item) => !item.remotePath)} onClick={onSubmit}>{busy ? "Sending for review…" : "Submit installation record"}<span>→</span></button>}<AuditList audit={audit} team={team} /></div>;
}

function ManagerStep({ sitePlanPanel, submittedSitePlanLabel, step, role, orderFilter, workOrders, team, records, selectedOrderId, currentOrder, selectedRow, record, audit, managerNote, setManagerNote, selectedTab, setSelectedTab, orderMessage, inviteMessage, inviteLink, busy, onSelectOrder, onJumpToStep, onCreateOrder, onCreateInvite, onTransition, onExportCloseoutPdf, onDownloadCloseout, onNextOrder }: { sitePlanPanel: ReactNode; submittedSitePlanLabel: string; step: number; role: Role; orderFilter: WorkOrderGroup; workOrders: WorkOrder[]; team: TeamMember[]; records: RemoteRecord[]; selectedOrderId: string; currentOrder: WorkOrder | null; selectedRow: RemoteRecord | null; record: FieldRecord; audit: AuditEvent[]; managerNote: string; setManagerNote: (value: string) => void; selectedTab: "work" | "team"; setSelectedTab: (value: "work" | "team") => void; orderMessage: string; inviteMessage: string; inviteLink: string; busy: boolean; onSelectOrder: (id: string) => void; onJumpToStep: (step: number, orderId?: string) => void; onCreateOrder: (event: FormEvent<HTMLFormElement>) => void; onCreateInvite: (event: FormEvent<HTMLFormElement>) => void; onTransition: (phase: RemoteRecord["phase"], note?: string) => void; onExportCloseoutPdf: () => void; onDownloadCloseout: () => void; onNextOrder: () => void }) {
  const [expandedOrderId, setExpandedOrderId] = useState("");
  const orderList = workOrders.filter((order) => workOrderGroup(order.status, order.scheduled_for) === orderFilter);
  const technicians = team.filter((member) => member.role === "technician");
  if (step === 0) return <div className="step-panel"><div className="manager-tabs" role="group" aria-label="Assignment setup"><button type="button" aria-pressed={selectedTab === "work"} className={selectedTab === "work" ? "is-active" : ""} onClick={() => setSelectedTab("work")}>Work orders <span>{workOrders.length}</span></button><button type="button" aria-pressed={selectedTab === "team"} className={selectedTab === "team" ? "is-active" : ""} onClick={() => setSelectedTab("team")}>Team access <span>{team.length}</span></button></div>{selectedTab === "work" ? <><div className="manager-order-list">{orderList.map((order) => {
      const expanded = expandedOrderId === order.id && selectedOrderId === order.id;
      const detailsId = `manager-work-order-${order.id}`;
      const technician = team.find((member) => member.user_id === order.assigned_to);
      const orderRecord = records.find((row) => row.work_order_id === order.id);
      return (
        <Fragment key={order.id}>
          <button
            type="button"
            className={`manager-order${expanded ? " is-selected" : ""}`}
            aria-expanded={expanded}
            aria-controls={expanded ? detailsId : undefined}
            onClick={() => {
              setExpandedOrderId(expanded ? "" : order.id);
              if (!expanded && selectedOrderId !== order.id) onSelectOrder(order.id);
            }}
          >
            <span><strong>{order.site_name}</strong><small>{order.code} · {order.site_location} · {order.scheduled_for ? scheduleLabel(order.scheduled_for) : "No date set"}</small></span>
            <i>{prettyAction(orderRecord?.phase ?? workOrderGroup(order.status, order.scheduled_for))} · {expanded ? "Hide details" : "View details"}</i>
          </button>
          {expanded && (
            <section id={detailsId} aria-label={`${order.code} · ${order.site_name}`} className="manager-order-details">
              <div className="assignment-summary">
                <div><span>SITE ADDRESS</span><strong>{order.site_location}</strong></div>
                <div><span>INSTALLATION SCOPE</span><strong style={{ whiteSpace: "pre-wrap" }}>{order.scope}</strong></div>
                <div><span>ASSIGNED TECHNICIAN</span><strong>{technician?.display_name ?? (order.assigned_to ? "Assigned technician unavailable" : "Unassigned")}</strong></div>
              </div>
              {orderRecord?.phase === "submitted" && (
                <div className="manager-quick-action">
                  <div>
                    <span>READY FOR REVIEW</span>
                    <strong>Technician submitted installation checks and site photos.</strong>
                  </div>
                  <button type="button" className="inline-primary" onClick={() => onJumpToStep(1, order.id)}>
                    Review submission <span>→</span>
                  </button>
                </div>
              )}
              {orderRecord?.phase === "changes-requested" && (
                <div className="manager-quick-action">
                  <div>
                    <span>CORRECTION OPEN</span>
                    <strong>Waiting on technician resubmission.</strong>
                  </div>
                  <button type="button" className="secondary-inline-btn" onClick={() => onJumpToStep(2, order.id)}>
                    View correction →
                  </button>
                </div>
              )}
              {(orderRecord?.phase === "approved" || orderRecord?.phase === "closed") && (
                <div className="manager-quick-action">
                  <div>
                    <span>{orderRecord.phase === "closed" ? "CLOSEOUT FINALIZED" : "READY TO CLOSE"}</span>
                    <strong>{orderRecord.phase === "closed" ? "Client closeout report is ready to view or export." : "Approved and ready for final closeout."}</strong>
                  </div>
                  <button type="button" className="inline-primary" onClick={() => onJumpToStep(3, order.id)}>
                    Open closeout <span>→</span>
                  </button>
                </div>
              )}
              {sitePlanPanel}
            </section>
          )}
        </Fragment>
      );
    })}{!orderList.length && <div className="team-empty"><strong>No {orderFilter} work orders yet.</strong><p>Use the schedule below and create a work order for the next site visit.</p></div>}</div><form className="onboarding-form" onSubmit={onCreateOrder}><span className="team-kicker">NEW WORK ORDER</span><div className="form-grid"><label className="onboarding-field"><span>WORK ORDER CODE</span><input name="code" required maxLength={40} placeholder="GTS-2026-1048" /></label><label className="onboarding-field"><span>ASSIGNED TECHNICIAN <i>·</i> OPTIONAL</span><select name="assigned_to" defaultValue=""><option value="">Unassigned — assign upon technician onboarding</option>{technicians.map((member) => <option key={member.user_id} value={member.user_id}>{member.display_name}</option>)}</select></label><label className="onboarding-field"><span>SITE NAME</span><input name="site_name" required maxLength={160} placeholder="North campus" /></label><label className="onboarding-field"><span>SITE ADDRESS (MAPS SEARCH)</span><AddressAutocomplete name="site_location" required maxLength={240} placeholder="Search school, business, or address (e.g. Banks County Middle School)..." /></label><label className="onboarding-field"><span>SCHEDULE DATE <i>·</i> OPTIONAL</span><input name="scheduled_for" type="date" min={localDateKey()} /></label><label className="onboarding-field field-wide"><span>SCOPE OF WORK (UP TO 20,000 CHARS)</span><textarea name="scope" required maxLength={20000} rows={6} style={{ minHeight: "140px", resize: "vertical" }} placeholder="Describe the full installation, service, or maintenance scope of work. Supports multiple paragraphs, lists, and detailed site instructions..." /></label></div><label className="site-plan-required-toggle"><input type="checkbox" name="site_plan_required" /><span>Require an approved floorplan / site drawing before work begins</span></label><button className="inline-primary" type="submit" disabled={busy}>{technicians.length > 0 ? "Create work order" : "Create unassigned work order"} <span>→</span></button>{orderMessage && <p className="form-message" role="status">{orderMessage}</p>}</form></> : <><div className="team-roster">{team.map((member) => <div key={member.user_id}><span className="team-avatar" aria-hidden="true">{initials(member.display_name)}</span><span><strong>{member.display_name}</strong><small>{member.role.replaceAll("_", " ")}</small></span><i>ACTIVE</i></div>)}</div><form className="onboarding-form" onSubmit={onCreateInvite}><span className="team-kicker">INVITE A TEAM MEMBER</span><div className="form-grid"><label className="onboarding-field"><span>WORK EMAIL</span><input name="email" type="email" autoComplete="email" required maxLength={254} placeholder="technician@company.com" /></label><label className="onboarding-field"><span>DISPLAY NAME</span><input name="display_name" required maxLength={120} placeholder="Team member name" /></label><label className="onboarding-field"><span>TEAM ROLE</span><select name="role" defaultValue="technician"><option value="technician">Technician</option>{role === "admin" && <><option value="project_manager">Project manager</option><option value="admin">Administrator</option></>}</select></label></div><button className="inline-primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create invite link"} <span>→</span></button>{inviteMessage && <p className="form-message" role="status">{inviteMessage}</p>}{inviteLink && <InviteLink key={inviteLink} link={inviteLink} />}<p className="step-note">Share the one-time link privately with the recipient.</p></form></>}</div>;
  if (step === 1) {
    const queue = records.filter((row) => row.phase === "submitted" || row.phase === "changes-requested");
    return <div className="step-panel"><div className="step-panel-heading"><span className="team-kicker">REVIEW QUEUE</span><span className="step-count">{queue.length} RECORD{queue.length === 1 ? "" : "S"}</span></div><div className="manager-order-list">{queue.map((row) => { const order = workOrders.find((item) => item.id === row.work_order_id); return <button type="button" className={`manager-order${selectedRow?.id === row.id ? " is-selected" : ""}`} key={row.id} onClick={() => onSelectOrder(row.work_order_id)}><span><strong>{order?.site_name ?? "Work order"}</strong><small>{order?.code} · submitted {dateLabel(row.submitted_at)}</small></span><i>{prettyAction(row.phase)}</i></button>; })}{queue.length === 0 && <div className="team-empty"><strong>The review queue is clear.</strong><p>New technician submissions will appear here with their checks and site evidence.</p></div>}</div>{selectedRow && <div className="manager-record-view"><div className="review-facts"><div><span>WORK ORDER</span><strong>{currentOrder?.code} · {currentOrder?.site_name}</strong></div><div><span>TECHNICIAN SUBMISSION</span><strong>{dateLabel(selectedRow.submitted_at)}</strong></div><div><span>INSTALLATION CHECKS</span><strong>{selectedRow.checked.length} / {CHECKLIST.length} complete</strong></div></div><div className="manager-checks">{CHECKLIST.map((item) => <div key={item.id}><span className={selectedRow.checked.includes(item.id) ? "pass" : "miss"}>{selectedRow.checked.includes(item.id) ? "✓" : "!"}</span><p>{item.title}</p></div>)}</div><div className="manager-note-block"><span>FIELD NOTE</span><p>{selectedRow ? record.note || "Loading submitted field note…" : ""}</p></div><EvidenceGallery evidence={record.evidence} /><label className="onboarding-field field-notes"><span>REVIEW NOTE</span><textarea value={managerNote} maxLength={2000} placeholder="Required only when requesting a correction." onChange={(event) => setManagerNote(event.target.value)} /></label><div className="review-actions"><button type="button" className="review-return" disabled={busy || !managerNote.trim()} onClick={() => void onTransition("changes-requested", managerNote)}>Request correction</button><button type="button" className="inline-primary" disabled={busy || selectedRow.phase !== "submitted"} onClick={() => void onTransition("approved")}>Approve record <span>→</span></button></div><AuditList audit={audit} team={team} /></div>}</div>;
  }
  if (step === 2) {
    const corrections = audit.filter((event) => event.action === "correction_requested" || event.action === "submitted");
    const returned = records.filter((row) => row.phase === "changes-requested");
    return <div className="step-panel"><div className="step-panel-heading"><span className="team-kicker">CORRECTION TRACKING</span><span className="step-count">{returned.length} OPEN</span></div><p className="step-guidance">Every request and resubmission is time-stamped. Select an open correction to see the latest team record.</p><div className="manager-order-list">{returned.map((row) => { const order = workOrders.find((item) => item.id === row.work_order_id); return <button type="button" className={`manager-order${selectedRow?.id === row.id ? " is-selected" : ""}`} key={row.id} onClick={() => onSelectOrder(row.work_order_id)}><span><strong>{order?.site_name}</strong><small>{order?.code} · waiting on technician</small></span><i>Correction open</i></button>; })}{returned.length === 0 && <div className="team-empty"><strong>No corrections are waiting.</strong><p>Correction requests and technician resubmissions remain in each record’s audit history.</p></div>}</div>{selectedRow && <><div className="correction-instructions"><span>REQUESTED CORRECTION</span><p>{selectedRow.manager_note}</p></div><AuditList audit={corrections} team={team} /></>}</div>;
  }
  const closeoutTech = team.find((member) => member.user_id === currentOrder?.assigned_to);
  const closeoutReviewer = team.find((member) => member.user_id === selectedRow?.reviewed_by);
  const closeoutList = records.filter((row) => row.phase === "approved" || row.phase === "closed");
  return <div className="step-panel">
    <div className="step-panel-heading"><span className="team-kicker">CLOSEOUT REGISTER</span><span className="step-count">{closeoutList.length} READY OR CLOSED</span></div>
    <div className="manager-order-list">
      {closeoutList.map((row) => {
        const order = workOrders.find((item) => item.id === row.work_order_id);
        return <button type="button" className={`manager-order${selectedRow?.id === row.id ? " is-selected" : ""}`} key={row.id} onClick={() => onSelectOrder(row.work_order_id)}><span><strong>{order?.site_name ?? "Work order"}</strong><small>{order?.code} · {row.phase === "closed" ? `closed ${dateLabel(row.closed_at)}` : "approval complete"}</small></span><i>{prettyAction(row.phase)}</i></button>;
      })}
      {closeoutList.length === 0 && <div className="team-empty"><strong>No approved records are ready to close.</strong><p>Review and approve a complete installation record first.</p></div>}
    </div>
    {selectedRow?.phase === "approved" && (
      <div className="closeout-generate">
        <div>
          <span>READY TO CLOSE</span>
          <strong>{currentOrder?.code} · {currentOrder?.site_name}</strong>
          <p>Finalizing creates an immutable client closeout report with all verified checks, field notes, and site photos.</p>
        </div>
        <button type="button" className="inline-primary" disabled={busy} onClick={() => void onTransition("closed")}>Generate closeout <span>→</span></button>
      </div>
    )}
    {selectedRow?.phase === "closed" && (
      <>
        <div className="closeout-generate">
          <div>
            <span>CLIENT HANDOFF PACKAGE</span>
            <strong>{currentOrder?.code} · {currentOrder?.site_name}</strong>
            <p>Finalized {dateLabel(selectedRow.closed_at)}. Ready to share as a formatted PDF report or export raw data.</p>
          </div>
          <div className="closeout-export-actions">
            <button type="button" className="inline-primary" onClick={onExportCloseoutPdf}>Export Closeout Report (PDF) <span>↓</span></button>
            <button type="button" className="secondary-inline-btn" onClick={onDownloadCloseout}>Export raw JSON</button>
          </div>
        </div>
        <button type="button" className="closeout-next-order" onClick={onNextOrder}>Create next work order <span aria-hidden="true">→</span></button>
      </>
    )}
    {selectedRow && (selectedRow.phase === "approved" || selectedRow.phase === "closed") && (
      <div className="manager-record-view closeout-preview-card">
        <div className="step-panel-heading">
          <span className="team-kicker">CLOSEOUT SUMMARY</span>
          <span className="step-count">{selectedRow.checked.length} / {CHECKLIST.length} VERIFIED</span>
        </div>
        <div className="review-facts">
          <div><span>SITE &amp; ADDRESS</span><strong>{currentOrder?.site_name}</strong><small>{currentOrder?.site_location}</small></div>
          <div><span>TECHNICIAN</span><strong>{closeoutTech?.display_name ?? "Assigned Technician"}</strong><small>Submitted {dateLabel(selectedRow.submitted_at)}</small></div>
          <div><span>APPROVED BY</span><strong>{closeoutReviewer?.display_name ?? "Project Manager"}</strong><small>{selectedRow.closed_at ? `Closed ${dateLabel(selectedRow.closed_at)}` : "Awaiting closeout"}</small></div>
        </div>
        <div className="manager-checks">{CHECKLIST.map((item) => <div key={item.id}><span className={selectedRow.checked.includes(item.id) ? "pass" : "miss"}>{selectedRow.checked.includes(item.id) ? "✓" : "!"}</span><p>{item.title}</p></div>)}</div>
        <div className="manager-note-block">
          <span>TECHNICIAN HANDOFF NOTE</span>
          <p>{record.note || selectedRow.field_note || "No field note recorded."}</p>
        </div>
        <div className="site-plan-review-summary">
          <span className="team-kicker">SITE PLAN REFERENCE</span>
          <strong>{submittedSitePlanLabel}</strong>
        </div>
        <EvidenceGallery evidence={record.evidence} />
      </div>
    )}
    <AuditList audit={audit} team={team} />
  </div>;
}

function WorkOrderFilters({ orders, selected, onSelect }: { orders: WorkOrder[]; selected: WorkOrderGroup; onSelect: (group: WorkOrderGroup) => void }) {
  const groups: WorkOrderGroup[] = ["upcoming", "active", "completed", "cancelled"];
  return <div className="work-order-filters" role="group" aria-label="Filter work orders by status">{groups.map((group) => <button type="button" key={group} aria-pressed={selected === group} className={selected === group ? "is-active" : ""} onClick={() => onSelect(group)}>{prettyAction(group)}<span>{orders.filter((order) => workOrderGroup(order.status, order.scheduled_for) === group).length}</span></button>)}</div>;
}

function EvidenceGallery({ evidence }: { evidence: EvidenceItem[] }) { return <div className="manager-evidence"><span className="team-kicker">SUBMITTED EVIDENCE</span><div>{evidence.map((item) => <figure key={item.id}>{item.imageUrl ? <img src={item.imageUrl} alt={item.caption || item.name} /> : item.blob ? <LocalPhoto blob={item.blob} alt={item.caption || item.name} /> : <span className="evidence-placeholder">{item.name}</span>}<figcaption>{prettyAction(item.kind)} · {item.caption || item.name}</figcaption></figure>)}{!evidence.length && <p>No evidence uploaded.</p>}</div></div>; }
function LocalPhoto({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const objectUrl = URL.createObjectURL(blob);
    let active = true;
    queueMicrotask(() => { if (active) setUrl(objectUrl); });
    return () => { active = false; URL.revokeObjectURL(objectUrl); };
  }, [blob]);
  return url ? <img src={url} alt={alt} /> : <span className="evidence-placeholder">PHOTO</span>;
}

const AUDIT_LABELS: Record<string, string> = {
  record_created: "Installation started",
  field_draft_updated: "Field progress saved",
  evidence_added: "Site photo uploaded",
  evidence_removed: "Site photo removed",
  evidence_caption_updated: "Photo caption updated",
  submitted: "Submitted for review",
  correction_requested: "Correction requested",
  approved: "Approved for closeout",
  closed: "Closeout finalized",
  work_order_created: "Work order created",
  work_order_updated: "Work order updated",
  site_plan_uploaded: "Site plan uploaded",
  site_plan_approved: "Site plan approved",
};

function AuditList({ audit, team }: { audit: AuditEvent[]; team: TeamMember[] }) {
  if (!audit.length) return null;
  return (
    <section className="audit-list">
      <span className="team-kicker">ACTIVITY HISTORY</span>
      {audit.slice(-8).reverse().map((event) => {
        const actor = event.actor_user_id ? team.find((member) => member.user_id === event.actor_user_id) : null;
        const actorLabel = actor
          ? `${actor.display_name} (${prettyAction(actor.role)})`
          : event.actor_user_id
            ? "Team member"
            : "System";
        return (
          <div key={event.id}>
            <i aria-hidden="true" />
            <span>
              <strong>{AUDIT_LABELS[event.action] ?? prettyAction(event.action)}</strong>
              <small>{dateLabel(event.created_at)} · {actorLabel}</small>
            </span>
            {typeof event.details.phase === "string" && <em>{prettyAction(event.details.phase)}</em>}
          </div>
        );
      })}
    </section>
  );
}
