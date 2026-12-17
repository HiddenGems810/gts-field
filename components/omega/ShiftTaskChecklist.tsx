"use client";

import { useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  parseMultilineTaskPaste,
  summarizeShiftTasks,
  type ShiftTaskDraft,
  type ShiftTaskRow,
} from "@/lib/shift-tasks";

function formatShortTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

/**
 * Apple Notes–simple interactive Shift Tasks checklist.
 * - `mode="technician"`: large accessible checkboxes, server-persisted toggle with attribution & retryable errors.
 * - `mode="manager"`: live completion visibility + add, multiline paste, edit, reorder, remove, reopen.
 */
export default function ShiftTaskChecklist({
  mode,
  organizationId,
  assignmentGroupId,
  initialTasks,
  locked = false,
  lockReason,
  currentUserId,
  onTasksChanged,
}: {
  mode: "technician" | "manager";
  organizationId: string;
  assignmentGroupId: string;
  initialTasks: ShiftTaskRow[];
  locked?: boolean;
  lockReason?: string;
  currentUserId?: string;
  onTasksChanged?: (next: ShiftTaskRow[]) => void;
}) {
  const [tasks, setTasks] = useState<ShiftTaskRow[]>(() =>
    [...initialTasks].sort((a, b) => a.sort_order - b.sort_order),
  );
  const [pendingTaskId, setPendingTaskId] = useState<string | null>(null);
  const [savingList, setSavingList] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  // Manager editing state
  const [singleInput, setSingleInput] = useState("");
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteRaw, setPasteRaw] = useState("");
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState("");

  const [prevInitialTasks, setPrevInitialTasks] = useState(initialTasks);
  if (prevInitialTasks !== initialTasks) {
    setPrevInitialTasks(initialTasks);
    setTasks([...initialTasks].sort((a, b) => a.sort_order - b.sort_order));
  }

  const progress = summarizeShiftTasks(tasks);

  async function persistManagerDrafts(drafts: (ShiftTaskDraft & { expected_revision?: number })[], successLabel: string) {
    setSavingList(true);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const payload = drafts.map((d, idx) => ({
        ...(d.id ? { id: d.id } : {}),
        ...(d.expected_revision !== undefined ? { expected_revision: d.expected_revision } : {}),
        description: d.description.trim(),
        sort_order: idx,
        is_removed: Boolean(d.is_removed),
      }));
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_upsert_shift_tasks", {
        target_organization_id: organizationId,
        target_assignment_group_id: assignmentGroupId,
        target_tasks: payload,
      });
      if (error) throw new Error(error.message);
      const updated = (Array.isArray(data) ? data : []) as ShiftTaskRow[];
      setTasks(updated);
      onTasksChanged?.(updated);
      setSyncNotice(successLabel);
    } catch (ex) {
      setSyncError(ex instanceof Error ? ex.message : "Could not save shift tasks. Your previous state is preserved.");
    } finally {
      setSavingList(false);
    }
  }

  async function handleToggle(task: ShiftTaskRow) {
    if (locked || pendingTaskId) return;
    const nextCompleted = !task.is_completed;
    setPendingTaskId(task.id);
    setSyncError(null);
    setSyncNotice(null);
    try {
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_toggle_shift_task", {
        target_organization_id: organizationId,
        target_task_id: task.id,
        target_completed: nextCompleted,
        target_expected_revision: task.revision,
      });
      if (error) throw new Error(error.message);
      const res = (data ?? {}) as { task?: ShiftTaskRow; already_completed?: boolean };
      if (res.task) {
        const updated = tasks.map((t) => (t.id === task.id ? res.task! : t));
        setTasks(updated);
        onTasksChanged?.(updated);
        if (res.already_completed) {
          setSyncNotice(`Already completed by ${res.task.completed_by_name || "another crew member"}.`);
        }
      }
    } catch (ex) {
      // Never mark task completed if persistence failed
      setSyncError(ex instanceof Error ? ex.message : "Save failed — check your connection and tap again.");
    } finally {
      setPendingTaskId(null);
    }
  }

  async function handleAddSingle() {
    const parsed = parseMultilineTaskPaste(singleInput);
    if (parsed.length === 0) return;
    const drafts = [
      ...tasks.map((t, idx) => ({ id: t.id, tempKey: t.id, description: t.description, sort_order: idx, expected_revision: t.revision })),
      ...parsed.map((desc, idx) => ({
        tempKey: `new-${Date.now()}-${idx}`,
        description: desc,
        sort_order: tasks.length + idx,
      })),
    ];
    setSingleInput("");
    await persistManagerDrafts(drafts, parsed.length === 1 ? "Task added." : `Added ${parsed.length} tasks.`);
  }

  async function handlePasteImport() {
    const parsed = parseMultilineTaskPaste(pasteRaw);
    if (parsed.length === 0) {
      setSyncError("Paste at least one non-empty task line.");
      return;
    }
    const drafts = [
      ...tasks.map((t, idx) => ({ id: t.id, tempKey: t.id, description: t.description, sort_order: idx, expected_revision: t.revision })),
      ...parsed.map((desc, idx) => ({
        tempKey: `paste-${Date.now()}-${idx}`,
        description: desc,
        sort_order: tasks.length + idx,
      })),
    ];
    setPasteRaw("");
    setShowPasteBox(false);
    await persistManagerDrafts(drafts, `Added ${parsed.length} task(s) from checklist.`);
  }

  async function handleReorder(index: number, direction: -1 | 1) {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= tasks.length) return;
    const reordered = [...tasks];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    const drafts = reordered.map((t, idx) => ({
      id: t.id,
      tempKey: t.id,
      description: t.description,
      sort_order: idx,
      expected_revision: t.revision,
    }));
    await persistManagerDrafts(drafts, "Task order updated.");
  }

  async function handleSaveInlineEdit(taskId: string) {
    const trimmed = editingText.trim();
    if (!trimmed) {
      setSyncError("Task description cannot be empty.");
      return;
    }
    const drafts = tasks.map((t, idx) => ({
      id: t.id,
      tempKey: t.id,
      description: t.id === taskId ? trimmed : t.description,
      sort_order: idx,
      expected_revision: t.revision,
    }));
    setEditingTaskId(null);
    setEditingText("");
    await persistManagerDrafts(drafts, "Task updated.");
  }

  async function handleRemoveTask(task: ShiftTaskRow) {
    const drafts = tasks.map((t, idx) => ({
      id: t.id,
      tempKey: t.id,
      description: t.description,
      sort_order: idx,
      expected_revision: t.revision,
      is_removed: t.id === task.id,
    }));
    await persistManagerDrafts(
      drafts,
      task.is_completed ? "Completed task archived (completion history preserved)." : "Task removed.",
    );
  }

  return (
    <div className="shift-tasks-box" style={{ display: "grid", gap: 10 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}>
        <span className="team-kicker">SHIFT TASKS</span>
        {progress.total > 0 && (
          <span
            className="step-count"
            style={{
              color: progress.completed === progress.total ? "var(--light-green, #7ae568)" : undefined,
            }}
          >
            {progress.label}
          </span>
        )}
      </div>

      {locked && (
        <div className="pipeline-subcard" style={{ fontSize: 12.5, color: "var(--muted)", padding: "8px 10px" }}>
          {lockReason || "This shift is canceled or closed. Task history is preserved in read-only mode."}
        </div>
      )}

      {syncError && (
        <div className="team-error" role="alert" style={{ padding: "8px 10px", fontSize: 12.5 }}>
          <span>{syncError}</span>
        </div>
      )}
      {syncNotice && (
        <div className="team-success-note" role="status" style={{ padding: "8px 10px", fontSize: 12.5 }}>
          {syncNotice}
        </div>
      )}

      {tasks.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>
          {mode === "manager"
            ? "No shift tasks yet. Add tasks below or paste a checklist (one task per line)."
            : "No specific shift tasks assigned for this shift."}
        </p>
      ) : (
        <ul
          style={{
            listStyle: "none",
            margin: 0,
            padding: 0,
            display: "grid",
            gap: 6,
          }}
        >
          {tasks.map((task, idx) => {
            const isSavingThis = pendingTaskId === task.id;
            const canTechUncheck =
              mode === "manager" ||
              !task.is_completed ||
              !currentUserId ||
              task.completed_by_user_id === currentUserId;

            return (
              <li
                key={task.id}
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "8px 10px",
                  borderRadius: "var(--radius-sm, 4px)",
                  border: "1px solid var(--line, #1c231d)",
                  background: task.is_completed ? "var(--raised, rgba(255,255,255,0.02))" : "var(--panel, transparent)",
                }}
              >
                <div style={{ display: "flex", alignItems: "flex-start", gap: 10, flex: 1, minWidth: 0 }}>
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={task.is_completed}
                    aria-label={`${task.is_completed ? "Mark incomplete" : "Mark complete"}: ${task.description}`}
                    disabled={locked || isSavingThis || !canTechUncheck}
                    onClick={() => handleToggle(task)}
                    style={{
                      width: 28,
                      height: 28,
                      minWidth: 28,
                      minHeight: 28,
                      marginTop: -2,
                      borderRadius: "999px",
                      border: `2px solid ${task.is_completed ? "var(--light-green, #67c45a)" : "var(--muted, #7a867b)"}`,
                      background: task.is_completed ? "var(--light-green, #67c45a)" : "transparent",
                      color: "#050805",
                      display: "inline-grid",
                      placeItems: "center",
                      fontWeight: 700,
                      fontSize: 13,
                      cursor: locked || !canTechUncheck ? "not-allowed" : "pointer",
                      opacity: isSavingThis ? 0.5 : 1,
                    }}
                  >
                    {isSavingThis ? "…" : task.is_completed ? "✓" : ""}
                  </button>

                  <div style={{ display: "grid", gap: 2, flex: 1, minWidth: 0 }}>
                    {editingTaskId === task.id ? (
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <input
                          value={editingText}
                          onChange={(e) => setEditingText(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              void handleSaveInlineEdit(task.id);
                            } else if (e.key === "Escape") {
                              setEditingTaskId(null);
                            }
                          }}
                          style={{ flex: 1, minWidth: 160 }}
                          aria-label="Edit task description"
                        />
                        <button type="button" className="inline-primary" style={{ width: "auto" }} onClick={() => handleSaveInlineEdit(task.id)} disabled={savingList}>
                          Save
                        </button>
                        <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setEditingTaskId(null)}>
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span
                        style={{
                          fontSize: 14,
                          lineHeight: 1.4,
                          textDecoration: task.is_completed ? "line-through" : "none",
                          color: task.is_completed ? "var(--muted, #8b978c)" : "var(--ink, inherit)",
                          wordBreak: "break-word",
                        }}
                      >
                        {task.description}
                      </span>
                    )}

                    {task.is_completed && (
                      <small style={{ fontSize: 11.5, color: "var(--muted, #8b978c)" }}>
                        Completed by <strong>{task.completed_by_name || "Crew member"}</strong>
                        {task.completed_at ? ` · ${formatShortTime(task.completed_at)}` : ""}
                      </small>
                    )}
                  </div>
                </div>

                {mode === "manager" && !locked && editingTaskId !== task.id && (
                  <div style={{ display: "flex", gap: 4, flexShrink: 0 }}>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto", padding: "0 7px", height: 28, minHeight: 28, fontSize: 11 }}
                      onClick={() => handleReorder(idx, -1)}
                      disabled={savingList || idx === 0}
                      title="Move up"
                      aria-label={`Move "${task.description}" up`}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto", padding: "0 7px", height: 28, minHeight: 28, fontSize: 11 }}
                      onClick={() => handleReorder(idx, 1)}
                      disabled={savingList || idx === tasks.length - 1}
                      title="Move down"
                      aria-label={`Move "${task.description}" down`}
                    >
                      ↓
                    </button>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto", padding: "0 8px", height: 28, minHeight: 28, fontSize: 11 }}
                      onClick={() => {
                        setEditingTaskId(task.id);
                        setEditingText(task.description);
                      }}
                      disabled={savingList || task.is_completed}
                      title={task.is_completed ? "Reopen task first to revise completed description with audit history" : "Edit task description"}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto", padding: "0 8px", height: 28, minHeight: 28, fontSize: 11, color: "#e57373" }}
                      onClick={() => handleRemoveTask(task)}
                      disabled={savingList}
                      title={task.is_completed ? "Archive completed task (preserves history)" : "Remove task"}
                    >
                      ×
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {mode === "manager" && !locked && (
        <div style={{ display: "grid", gap: 8, paddingTop: 6, borderTop: "1px solid var(--line, #1c231d)" }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <input
              value={singleInput}
              onChange={(e) => setSingleInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleAddSingle();
                }
              }}
              placeholder="Add shift task (e.g. Pull cable C17 to DMARC Location)…"
              aria-label="New shift task"
              style={{ flex: 1, minWidth: 200 }}
            />
            <button
              type="button"
              className="inline-primary"
              style={{ width: "auto" }}
              onClick={handleAddSingle}
              disabled={savingList || !singleInput.trim()}
            >
              + Add Task
            </button>
            <button
              type="button"
              className="secondary-inline-btn"
              style={{ width: "auto" }}
              onClick={() => setShowPasteBox((v) => !v)}
              disabled={savingList}
            >
              {showPasteBox ? "Close Paste" : "Paste Checklist"}
            </button>
          </div>

          {showPasteBox && (
            <div style={{ display: "grid", gap: 8 }}>
              <textarea
                rows={4}
                value={pasteRaw}
                onChange={(e) => setPasteRaw(e.target.value)}
                placeholder={"Paste one task per line:\nPull cable C17 to DMARC Location\nTest & Label all cables\nGenerate Asbuilt, return to office\nMount 98\" TV in main conference room"}
                aria-label="Paste multiple shift tasks"
              />
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setShowPasteBox(false)}>
                  Cancel
                </button>
                <button type="button" className="inline-primary" style={{ width: "auto" }} onClick={handlePasteImport} disabled={savingList || !pasteRaw.trim()}>
                  Add {parseMultilineTaskPaste(pasteRaw).length} Task(s)
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
