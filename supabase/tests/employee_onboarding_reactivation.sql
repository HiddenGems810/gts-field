-- ============================================================================
-- PROJECT OMEGA — EMPLOYEE ONBOARDING & ACCOUNT REACTIVATION SQL SUITE
-- Covers Matt Steele exact reproduction, last-admin protection, custom
-- permission preservation, redundant invite reconciliation, expired invite
-- recovery, deactivated-session denial, and cross-org / RBAC boundaries.
-- ============================================================================

begin;

do $$
declare
  v_org1 uuid := '99993001-0000-4000-8000-000000000001';
  v_org2 uuid := '99993001-0000-4000-8000-000000000002';
  v_admin1 uuid := '99993002-0000-4000-8000-000000000001';
  v_matt_synth uuid := '99993003-0000-4000-8000-000000000001';
  v_tech1 uuid := '99993004-0000-4000-8000-000000000001';
  v_verified_nomem uuid := '99993005-0000-4000-8000-000000000001';
  v_admin2 uuid := '99993006-0000-4000-8000-000000000002';
begin
  insert into auth.users (id, email) values
    (v_admin1, 'onb-admin1@gts.local'),
    (v_matt_synth, 'matt-synth@gts.local'),
    (v_tech1, 'onb-tech1@gts.local'),
    (v_verified_nomem, 'verified-nomem@gts.local'),
    (v_admin2, 'onb-admin2@gts.local')
  on conflict (id) do nothing;

  insert into public.gts_field_organizations (id, slug, name) values
    (v_org1, 'onb-org1', 'Onboarding Synthetic Org 1'),
    (v_org2, 'onb-org2', 'Onboarding Synthetic Org 2')
  on conflict (id) do nothing;

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active, custom_permissions) values
    (v_org1, v_admin1, 'admin', 'Owner Admin', true, '{}'::jsonb),
    (v_org1, v_matt_synth, 'admin', 'Matt Synth', false, '{"can_approve_po": true}'::jsonb),
    (v_org1, v_tech1, 'technician', 'Field Tech', true, '{}'::jsonb),
    (v_org2, v_admin2, 'admin', 'Foreign Admin', true, '{}'::jsonb)
  on conflict (organization_id, user_id) do nothing;

  insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
    (v_org1, v_admin1, 'admin', true),
    (v_org2, v_admin2, 'admin', true)
  on conflict do nothing;

  -- Redundant pending invite for Matt Synth (exact production scenario)
  insert into public.gts_field_invites (organization_id, email, display_name, role, invited_by, expires_at)
  values (v_org1, 'matt-synth@gts.local', 'Matt Synth', 'admin', v_admin1, now() + interval '7 days');

  -- Expired invite for another candidate
  insert into public.gts_field_invites (organization_id, email, display_name, role, invited_by, expires_at)
  values (v_org1, 'expired-emp@gts.local', 'Expired Candidate', 'technician', v_admin1, now() - interval '2 days');
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '99993002-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $$
declare
  v_org1 uuid := '99993001-0000-4000-8000-000000000001';
  v_org2 uuid := '99993001-0000-4000-8000-000000000002';
  v_admin1 uuid := '99993002-0000-4000-8000-000000000001';
  v_matt_synth uuid := '99993003-0000-4000-8000-000000000001';
  v_tech1 uuid := '99993004-0000-4000-8000-000000000001';
  v_admin2 uuid := '99993006-0000-4000-8000-000000000002';

  v_check jsonb;
  v_dir jsonb;
  v_react jsonb;
  v_exp_inv_id uuid;
  v_manage_res jsonb;
  v_failed boolean;
begin
  -- 1. Pre-invite candidate check distinguishes all 5 states cleanly
  v_check := public.gts_os_check_invite_candidate(v_org1, 'matt-synth@gts.local');
  if v_check->>'state' <> 'deactivated_member' or (v_check->>'user_id')::uuid <> v_matt_synth then
    raise exception 'ONB-01 FAIL: expected deactivated_member for matt-synth, got %', v_check;
  end if;

  v_check := public.gts_os_check_invite_candidate(v_org1, 'onb-admin1@gts.local');
  if v_check->>'state' <> 'active_member' then
    raise exception 'ONB-02 FAIL: expected active_member, got %', v_check;
  end if;

  v_check := public.gts_os_check_invite_candidate(v_org1, 'expired-emp@gts.local');
  if v_check->>'state' <> 'expired_invitation' then
    raise exception 'ONB-03 FAIL: expected expired_invitation, got %', v_check;
  end if;
  v_exp_inv_id := (v_check->>'invite_id')::uuid;

  v_check := public.gts_os_check_invite_candidate(v_org1, 'verified-nomem@gts.local');
  if v_check->>'state' <> 'existing_auth_user_no_membership' then
    raise exception 'ONB-04 FAIL: expected existing_auth_user_no_membership, got %', v_check;
  end if;

  v_check := public.gts_os_check_invite_candidate(v_org1, 'brandnew@gts.local');
  if v_check->>'state' <> 'new_user' then
    raise exception 'ONB-05 FAIL: expected new_user, got %', v_check;
  end if;

  -- 2. Expired invitation recovery (resend -> pending) & revoke
  v_manage_res := public.gts_os_manage_invite(v_org1, v_exp_inv_id, 'resend');
  if v_manage_res->>'status' <> 'pending' then
    raise exception 'ONB-06 FAIL: resend did not restore pending status: %', v_manage_res;
  end if;
  v_manage_res := public.gts_os_manage_invite(v_org1, v_exp_inv_id, 'revoke');
  if v_manage_res->>'status' <> 'revoked' then
    raise exception 'ONB-07 FAIL: revoke did not mark invite revoked: %', v_manage_res;
  end if;

  -- 3. Last-admin protection: cannot deactivate v_admin1 while Matt Synth is still inactive!
  v_failed := false;
  begin
    perform public.gts_os_update_member_access(v_org1, v_admin1, 'admin', false, array[]::text[], null);
  exception when sqlstate '23514' then v_failed := true;
  end;
  if not v_failed then
    raise exception 'ONB-08 FAIL: last active administrator must not be deactivatable';
  end if;

  -- 4. Deactivated session cannot bypass deactivation!
  perform set_config('request.jwt.claim.sub', v_matt_synth::text, true);
  v_failed := false;
  begin
    perform public.gts_os_list_team_directory(v_org1);
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then
    raise exception 'ONB-09 FAIL: deactivated admin session must be denied directory access (42501)';
  end if;

  -- 5. Reactivate Matt Synth as Admin -> preserves custom_permissions AND reconciles redundant pending invite!
  perform set_config('request.jwt.claim.sub', v_admin1::text, true);
  v_react := public.gts_os_update_member_access(v_org1, v_matt_synth, 'admin', true, array['admin']::text[], null);
  if v_react->>'action_kind' <> 'reactivated'
     or (v_react->>'reconciled_pending_invites')::int <> 1 then
    raise exception 'ONB-10 FAIL: expected reactivated + 1 reconciled pending invite, got %', v_react;
  end if;

  if (select custom_permissions->>'can_approve_po' from public.gts_field_members where organization_id = v_org1 and user_id = v_matt_synth) <> 'true' then
    raise exception 'ONB-11 FAIL: reactivation unintentionally reset custom_permissions!';
  end if;

  -- Verify reactivated Matt Synth now has full admin directory access
  perform set_config('request.jwt.claim.sub', v_matt_synth::text, true);
  v_dir := public.gts_os_list_team_directory(v_org1);
  if jsonb_array_length(v_dir->'members') <> 3 then
    raise exception 'ONB-12 FAIL: reactivated admin should see all 3 members, got %', v_dir;
  end if;

  -- 6. Technician & Cross-Org Admin privilege escalation denial (42501)
  perform set_config('request.jwt.claim.sub', v_tech1::text, true);
  v_failed := false;
  begin
    perform public.gts_os_update_member_access(v_org1, v_tech1, 'admin', true, array['admin']::text[], null);
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then raise exception 'ONB-13 FAIL: technician must not self-escalate to admin'; end if;

  perform set_config('request.jwt.claim.sub', v_admin2::text, true);
  v_failed := false;
  begin
    perform public.gts_os_list_team_directory(v_org1);
  exception when sqlstate '42501' then v_failed := true;
  end;
  if not v_failed then raise exception 'ONB-14 FAIL: cross-organization admin must be denied access'; end if;

  raise notice 'ALL EMPLOYEE ONBOARDING & ACCOUNT REACTIVATION SQL GATES PASSED (ONB-01..ONB-14)';
end $$;

rollback;
