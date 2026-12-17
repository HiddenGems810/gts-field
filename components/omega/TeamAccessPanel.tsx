"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

type DirectoryMember = {
  user_id: string;
  display_name: string;
  email: string;
  role: string;
  active: boolean;
  custom_permissions?: Record<string, unknown>;
  email_verified: boolean;
  has_signed_in: boolean;
  last_sign_in_at: string | null;
  employee_id: string | null;
  os_roles: string[];
};

type DirectoryInvite = {
  id: string;
  email: string;
  role: string;
  created_at: string;
  expires_at: string;
  accepted_at: string | null;
  revoked_at: string | null;
  status: "pending" | "expired" | "accepted" | "revoked";
};

type CandidateCheck = {
  state: "active_member" | "deactivated_member" | "pending_invitation" | "expired_invitation" | "existing_auth_user_no_membership" | "new_user";
  user_id?: string;
  display_name?: string;
  role?: string;
  invite_id?: string;
  expires_at?: string;
  email_verified?: boolean;
  has_signed_in?: boolean;
};

const ROLE_OPTIONS = [
  { value: "admin", label: "Administrator / Executive", base: "admin" },
  { value: "account_manager", label: "Account Manager", base: "project_manager" },
  { value: "project_manager", label: "Project Manager", base: "project_manager" },
  { value: "service_manager", label: "Service Manager", base: "project_manager" },
  { value: "billing_manager", label: "Billing / Accounting", base: "project_manager" },
  { value: "technician", label: "Field Technician", base: "technician" },
];

function toBaseRole(osRole: string): "admin" | "project_manager" | "technician" {
  if (osRole === "admin" || osRole === "executive") return "admin";
  if (osRole === "technician") return "technician";
  return "project_manager";
}

export default function TeamAccessPanel({ organizationId }: { organizationId: string }) {
  const [filterTab, setFilterTab] = useState<"active" | "pending" | "deactivated">("active");
  const [members, setMembers] = useState<DirectoryMember[]>([]);
  const [invites, setInvites] = useState<DirectoryInvite[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  // Invite form & candidate pre-check state
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("technician");
  const [candidate, setCandidate] = useState<CandidateCheck | null>(null);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_list_team_directory", {
        target_organization_id: organizationId,
      });
      if (error || !data) throw new Error(error?.message || "Could not load team directory.");
      const parsed = data as { members?: DirectoryMember[]; invites?: DirectoryInvite[] };
      setMembers(parsed.members ?? []);
      setInvites(parsed.invites ?? []);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load team directory.");
    } finally {
      setLoading(false);
    }
  }, [organizationId]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_list_team_directory", {
          target_organization_id: organizationId,
        });
        if (cancelled) return;
        if (error || !data) throw new Error(error?.message || "Could not load team directory.");
        const parsed = data as { members?: DirectoryMember[]; invites?: DirectoryInvite[] };
        setMembers(parsed.members ?? []);
        setInvites(parsed.invites ?? []);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Could not load team directory.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [organizationId]);

  const activeMembers = members.filter((m) => m.active);
  const deactivatedMembers = members.filter((m) => !m.active);
  const pendingInvites = invites.filter((i) => i.status === "pending" || i.status === "expired");

  async function handleUpdateAccess(member: DirectoryMember, nextOsRole: string, nextActive: boolean) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const baseRole = toBaseRole(nextOsRole);
      const { data, error } = await createSupabaseBrowserClient().rpc("gts_os_update_member_access", {
        target_organization_id: organizationId,
        target_user_id: member.user_id,
        target_role: baseRole,
        target_active: nextActive,
        target_os_roles: [nextOsRole],
        target_custom_permissions: null, // Preserve existing custom_permissions!
      });
      if (error) throw new Error(error.message);
      const res = (data ?? {}) as { action_kind?: string; reconciled_pending_invites?: number };
      await loadDirectory();
      setCandidate(null);
      if (res.action_kind === "reactivated") {
        const recNote = (res.reconciled_pending_invites ?? 0) > 0
          ? ` Reconciled ${res.reconciled_pending_invites} redundant pending invitation(s).`
          : "";
        setStatusMsg(`Reactivated ${member.display_name} (${nextOsRole.replaceAll("_", " ")}). Existing password and user ID preserved.${recNote}`);
      } else if (res.action_kind === "deactivated") {
        setStatusMsg(`Deactivated ${member.display_name}. Access is revoked immediately while preserving historical records.`);
      } else {
        setStatusMsg(`Updated ${member.display_name}'s role to ${nextOsRole.replaceAll("_", " ")}.`);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update member access.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendPasswordSetup(email: string, displayName: string) {
    if (!email) {
      setErrorMsg("No verified email address on file for this account.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const redirectTo = `${window.location.origin}/auth/set-password`;
      const { error } = await createSupabaseBrowserClient().auth.resetPasswordForEmail(email, { redirectTo });
      if (error) throw new Error(error.message);
      setStatusMsg(`Password setup / reset link sent to ${displayName} (${email}).`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not send password setup link.");
    } finally {
      setBusy(false);
    }
  }

  async function handleManageInvite(inviteId: string, action: "resend" | "revoke", email: string) {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const { error } = await createSupabaseBrowserClient().rpc("gts_os_manage_invite", {
        target_organization_id: organizationId,
        target_invite_id: inviteId,
        target_action: action,
      });
      if (error) throw new Error(error.message);
      await loadDirectory();
      setCandidate(null);
      setStatusMsg(
        action === "resend"
          ? `Invitation refreshed for ${email} (valid for 7 more days). Share the GTS sign-in / invite link with them.`
          : `Invitation revoked for ${email}.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not update invitation.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCheckOrInvite(e: FormEvent) {
    e.preventDefault();
    const cleanEmail = inviteEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      setErrorMsg("Enter a valid employee email address.");
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    setCandidate(null);
    try {
      const supabase = createSupabaseBrowserClient();
      const { data: checkData, error: checkErr } = await supabase.rpc("gts_os_check_invite_candidate", {
        target_organization_id: organizationId,
        target_email: cleanEmail,
      });
      if (checkErr || !checkData) throw new Error(checkErr?.message || "Could not check employee status.");
      const check = checkData as CandidateCheck;

      if (
        check.state === "deactivated_member" ||
        check.state === "active_member" ||
        check.state === "pending_invitation" ||
        check.state === "expired_invitation"
      ) {
        setCandidate(check);
        setBusy(false);
        return;
      }

      // New user or existing verified auth user without membership: create authorized invitation record
      const { data: authData } = await supabase.auth.getUser();
      const inviterId = authData.user?.id;
      if (!inviterId) throw new Error("Sign in again to send an invitation.");
      const baseRole = toBaseRole(inviteRole);
      const cleanName = inviteName.trim() || cleanEmail.split("@")[0];
      const { error: insErr } = await supabase.from("gts_field_invites").insert({
        organization_id: organizationId,
        email: cleanEmail,
        display_name: cleanName,
        role: baseRole,
        invited_by: inviterId,
      });
      if (insErr) throw new Error(insErr.message);

      setInviteName("");
      setInviteEmail("");
      await loadDirectory();
      setFilterTab("pending");
      setStatusMsg(
        check.state === "existing_auth_user_no_membership"
          ? `Authorized invitation created for existing verified account ${cleanEmail} (${baseRole}). Have them sign in at /login to accept their membership.`
          : `Invitation created for ${cleanEmail} (${baseRole}). Share the onboarding instructions below so they can verify their email and set a password.`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not invite employee.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="hub-stack">
      {errorMsg && <div className="team-error" role="alert"><span>{errorMsg}</span></div>}
      {statusMsg && <div className="team-success-note" role="status">{statusMsg}</div>}

      {/* Invite / Pre-Check Form */}
      <form className="pipeline-form" onSubmit={handleCheckOrInvite}>
        <div className="step-panel-heading">
          <span className="team-kicker">INVITE OR REACTIVATE EMPLOYEE (INVITATION-ONLY)</span>
        </div>
        <div className="onboarding-grid">
          <label className="onboarding-field">
            <span>EMPLOYEE FULL NAME</span>
            <input
              value={inviteName}
              onChange={(e) => setInviteName(e.target.value)}
              placeholder="e.g. Matt Steele"
            />
          </label>
          <label className="onboarding-field">
            <span>EMPLOYEE WORK EMAIL</span>
            <input
              type="email"
              value={inviteEmail}
              onChange={(e) => {
                setInviteEmail(e.target.value);
                setCandidate(null);
              }}
              placeholder="name@georgiatechnologysystems.com"
              required
            />
          </label>
          <label className="onboarding-field">
            <span>AUTHORIZED ROLE</span>
            <select value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
              {ROLE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>{opt.label}</option>
              ))}
            </select>
          </label>
        </div>
        <button type="submit" className="inline-primary" disabled={busy || !inviteEmail.trim()} style={{ width: "auto" }}>
          {busy ? "Checking…" : "Check & Invite Employee"}
        </button>

        {/* Contextual Resolution Banner when employee already exists */}
        {candidate && candidate.state === "deactivated_member" && candidate.user_id && (
          <div className="team-conflict-backup" role="status" style={{ display: "grid", gap: 8, marginTop: 8 }}>
            <strong>Deactivated Member Found: {candidate.display_name}</strong>
            <span>
              This employee already has an existing GTS account ({candidate.email_verified ? "email verified" : "unverified"}, previous role:{" "}
              <strong>{candidate.role}</strong>). Reactivate their existing membership instead of sending a duplicate invitation.
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="inline-primary"
                style={{ width: "auto" }}
                disabled={busy}
                onClick={() => {
                  const found = members.find((m) => m.user_id === candidate.user_id);
                  if (found) void handleUpdateAccess(found, inviteRole, true);
                }}
              >
                Reactivate Account ({inviteRole.replaceAll("_", " ")})
              </button>
              <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} onClick={() => setCandidate(null)}>
                Dismiss
              </button>
            </div>
          </div>
        )}

        {candidate && candidate.state === "active_member" && (
          <div className="workflow-activation-hint" role="status" style={{ marginTop: 8 }}>
            <strong>{candidate.display_name}</strong> is already an <strong>Active</strong> member ({candidate.role}). Update their role or send a password reset link below.
          </div>
        )}

        {candidate && (candidate.state === "pending_invitation" || candidate.state === "expired_invitation") && candidate.invite_id && (
          <div className="team-conflict-backup" role="status" style={{ display: "grid", gap: 8, marginTop: 8 }}>
            <strong>{candidate.state === "expired_invitation" ? "Expired Invitation Found" : "Pending Invitation Already Exists"}</strong>
            <span>
              An invitation for <strong>{inviteEmail}</strong> ({candidate.role}) already exists. Refresh it to extend for 7 days or revoke it below.
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className="inline-primary"
                style={{ width: "auto" }}
                disabled={busy}
                onClick={() => void handleManageInvite(candidate.invite_id!, "resend", inviteEmail)}
              >
                Resend / Refresh Invitation
              </button>
              <button
                type="button"
                className="secondary-inline-btn"
                style={{ width: "auto" }}
                disabled={busy}
                onClick={() => void handleManageInvite(candidate.invite_id!, "revoke", inviteEmail)}
              >
                Revoke Invitation
              </button>
            </div>
          </div>
        )}
      </form>

      {/* Management Filter Tabs: Active / Pending Invitations / Deactivated */}
      <div className="omega-subtabs" role="tablist" aria-label="Team access filter" style={{ margin: 0 }}>
        <button type="button" role="tab" aria-selected={filterTab === "active"} className={`hub-nav-btn${filterTab === "active" ? " is-active" : ""}`} onClick={() => setFilterTab("active")}>
          Active <em>{activeMembers.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={filterTab === "pending"} className={`hub-nav-btn${filterTab === "pending" ? " is-active" : ""}`} onClick={() => setFilterTab("pending")}>
          Pending Invitations <em>{pendingInvites.length}</em>
        </button>
        <button type="button" role="tab" aria-selected={filterTab === "deactivated"} className={`hub-nav-btn${filterTab === "deactivated" ? " is-active" : ""}`} onClick={() => setFilterTab("deactivated")}>
          Deactivated <em>{deactivatedMembers.length}</em>
        </button>
      </div>

      <section className="pipeline-section">
        {loading && <p style={{ margin: 0, fontSize: 13, color: "var(--muted)" }}>Loading employee directory…</p>}

        {!loading && filterTab === "active" && (
          <div className="manager-order-list">
            {activeMembers.map((member) => {
              const primaryOsRole = member.os_roles?.[0] || member.role;
              return (
                <div className="pipeline-row" key={member.user_id}>
                  <div>
                    <strong>{member.display_name}</strong>
                    <small>
                      {member.email || "No email"} · {primaryOsRole.replaceAll("_", " ")} ·{" "}
                      {member.email_verified ? "Verified" : "Verification pending"}
                      {!member.has_signed_in ? " · Password setup needed" : ""}
                    </small>
                  </div>
                  <div className="pipeline-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                    <select
                      aria-label={`Role for ${member.display_name}`}
                      value={primaryOsRole}
                      disabled={busy}
                      onChange={(e) => void handleUpdateAccess(member, e.target.value, true)}
                    >
                      {ROLE_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto" }}
                      disabled={busy || !member.email}
                      onClick={() => void handleSendPasswordSetup(member.email, member.display_name)}
                    >
                      Send Password Link
                    </button>
                    <button
                      type="button"
                      className="secondary-inline-btn"
                      style={{ width: "auto" }}
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(`Deactivate ${member.display_name}'s access?`)) {
                          void handleUpdateAccess(member, primaryOsRole, false);
                        }
                      }}
                    >
                      Deactivate Account
                    </button>
                  </div>
                </div>
              );
            })}
            {activeMembers.length === 0 && <div className="team-empty"><strong>No active members found.</strong></div>}
          </div>
        )}

        {!loading && filterTab === "pending" && (
          <div className="manager-order-list">
            {pendingInvites.map((inv) => (
              <div className="pipeline-row" key={inv.id}>
                <div>
                  <strong>{inv.email}</strong>
                  <small>
                    Role: {inv.role.replaceAll("_", " ")} · Status: {inv.status.toUpperCase()} · Expires{" "}
                    {new Date(inv.expires_at).toLocaleDateString()}
                  </small>
                </div>
                <div className="pipeline-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                  <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} disabled={busy} onClick={() => void handleManageInvite(inv.id, "resend", inv.email)}>
                    Resend Invitation
                  </button>
                  <button type="button" className="secondary-inline-btn" style={{ width: "auto" }} disabled={busy} onClick={() => void handleManageInvite(inv.id, "revoke", inv.email)}>
                    Revoke Invitation
                  </button>
                </div>
              </div>
            ))}
            {pendingInvites.length === 0 && <div className="team-empty"><strong>No pending or expired invitations.</strong></div>}
          </div>
        )}

        {!loading && filterTab === "deactivated" && (
          <div className="manager-order-list">
            {deactivatedMembers.map((member) => (
              <div className="pipeline-row" key={member.user_id}>
                <div>
                  <strong>{member.display_name}</strong>
                  <small>
                    {member.email || "No email"} · Previous role: {member.role.replaceAll("_", " ")} ·{" "}
                    {member.email_verified ? "Verified account" : "Unverified"} · DEACTIVATED
                  </small>
                </div>
                <div className="pipeline-row-actions" style={{ flexWrap: "wrap", gap: 6 }}>
                  <button
                    type="button"
                    className="inline-primary"
                    style={{ width: "auto" }}
                    disabled={busy}
                    onClick={() => void handleUpdateAccess(member, member.role, true)}
                  >
                    Reactivate Account
                  </button>
                  <button
                    type="button"
                    className="secondary-inline-btn"
                    style={{ width: "auto" }}
                    disabled={busy || !member.email}
                    onClick={() => void handleSendPasswordSetup(member.email, member.display_name)}
                  >
                    Send Password Link
                  </button>
                </div>
              </div>
            ))}
            {deactivatedMembers.length === 0 && <div className="team-empty"><strong>No deactivated employee accounts.</strong></div>}
          </div>
        )}
      </section>

      {/* Clear Employee Onboarding & Recovery Guide */}
      <details className="pipeline-advanced">
        <summary>Employee Onboarding &amp; Account Recovery Instructions</summary>
        <div style={{ display: "grid", gap: 6, marginTop: 10, fontSize: 13, color: "var(--muted)" }}>
          <p style={{ margin: 0 }}><strong>1. New Employee:</strong> Invite their work email above. They open the invitation email to verify their address, set a password at <code>/auth/set-password</code>, and sign in at <code>/login</code>.</p>
          <p style={{ margin: 0 }}><strong>2. Expired Invitation:</strong> Open <strong>Pending Invitations</strong> and click <strong>Resend Invitation</strong> to extend access for 7 days.</p>
          <p style={{ margin: 0 }}><strong>3. Previously Deactivated Employee:</strong> Open <strong>Deactivated</strong> and click <strong>Reactivate Account</strong>. Their existing password and user ID are preserved — do not create a duplicate account.</p>
        </div>
      </details>
    </div>
  );
}
