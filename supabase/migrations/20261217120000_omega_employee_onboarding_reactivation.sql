-- ============================================================================
-- PROJECT OMEGA — EMPLOYEE ONBOARDING & ACCOUNT REACTIVATION
-- Additive Migration #23 (preserves Migrations #1–#22 untouched)
--   * Adds revoked_at / revoked_by on gts_field_invites for clean invite lifecycle
--   * Hardens gts_os_update_member_access() to preserve custom_permissions on
--     reactivation, enforce last-admin protection, and reconcile redundant
--     pending invitations upon reactivation
--   * Adds gts_os_list_team_directory(), gts_os_check_invite_candidate(), and
--     gts_os_manage_invite() for full Active / Pending / Deactivated management
-- ============================================================================

alter table public.gts_field_invites
  add column if not exists revoked_at timestamptz,
  add column if not exists revoked_by uuid references auth.users(id) on delete set null;

-- Update gts_os_update_member_access() — preserves custom_permissions when null,
-- enforces last-admin protection, and reconciles redundant pending invites on reactivation.
create or replace function public.gts_os_update_member_access(
  target_organization_id uuid,
  target_user_id uuid,
  target_role text,
  target_active boolean,
  target_os_roles text[] default array[]::text[],
  target_custom_permissions jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.gts_field_members%rowtype;
  v_active_admin_count integer;
  v_member_email text;
  v_reconciled_invites integer := 0;
  v_action_kind text;
  r text;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin']) then
    raise exception 'Only an administrator can modify employee accounts and permissions' using errcode = '42501';
  end if;

  if target_role not in ('technician', 'project_manager', 'admin') then
    raise exception 'Base team role must be technician, project_manager, or admin' using errcode = '23514';
  end if;

  select * into v_existing
  from public.gts_field_members
  where organization_id = target_organization_id
    and user_id = target_user_id
  for update;

  if not found then
    raise exception 'Team member not found in active organization' using errcode = '42501';
  end if;

  if not target_active or target_role <> 'admin' then
    select count(*) into v_active_admin_count
    from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.role = 'admin'
      and m.active = true
      and m.user_id <> target_user_id;

    if v_active_admin_count = 0 then
      raise exception 'Organization must retain at least one active administrator' using errcode = '23514';
    end if;
  end if;

  v_action_kind := case
    when v_existing.active = false and target_active = true then 'reactivated'
    when v_existing.active = true and target_active = false then 'deactivated'
    else 'role_updated'
  end;

  update public.gts_field_members
  set
    role = target_role,
    active = target_active,
    custom_permissions = coalesce(target_custom_permissions, custom_permissions)
  where organization_id = target_organization_id
    and user_id = target_user_id;

  update public.gts_os_role_grants
  set active = false
  where organization_id = target_organization_id
    and user_id = target_user_id
    and os_role <> 'customer_viewer';

  if target_active then
    if target_os_roles is not null and coalesce(array_length(target_os_roles, 1), 0) > 0 then
      foreach r in array target_os_roles loop
        if r in ('admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager', 'technician') then
          insert into public.gts_os_role_grants (organization_id, user_id, os_role, active)
          values (target_organization_id, target_user_id, r, true)
          on conflict do nothing;
          update public.gts_os_role_grants
          set active = true
          where organization_id = target_organization_id
            and user_id = target_user_id
            and os_role = r;
        end if;
      end loop;
    else
      insert into public.gts_os_role_grants (organization_id, user_id, os_role, active)
      values (target_organization_id, target_user_id, target_role, true)
      on conflict do nothing;
      update public.gts_os_role_grants
      set active = true
      where organization_id = target_organization_id
        and user_id = target_user_id
        and os_role = target_role;
    end if;

    -- Reconcile any redundant pending invitations for this reactivated member
    select lower(trim(u.email)) into v_member_email
    from auth.users u
    where u.id = target_user_id;

    if v_member_email is not null then
      update public.gts_field_invites
      set revoked_at = now(),
          revoked_by = v_uid
      where organization_id = target_organization_id
        and lower(trim(email)) = v_member_email
        and accepted_at is null
        and revoked_at is null;
      get diagnostics v_reconciled_invites = row_count;
    end if;
  end if;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', target_user_id, 'member_access_updated', null, null,
    jsonb_build_object(
      'target_user_id', target_user_id,
      'action_kind', v_action_kind,
      'previous_role', v_existing.role,
      'role', target_role,
      'previous_active', v_existing.active,
      'active', target_active,
      'os_roles', coalesce(target_os_roles, array[target_role]::text[]),
      'reconciled_pending_invites', v_reconciled_invites
    ),
    null, null
  );

  return jsonb_build_object(
    'user_id', target_user_id,
    'role', target_role,
    'active', target_active,
    'action_kind', v_action_kind,
    'reconciled_pending_invites', v_reconciled_invites
  );
end;
$$;

revoke all on function public.gts_os_update_member_access(uuid, uuid, text, boolean, text[], jsonb) from public, anon;
grant execute on function public.gts_os_update_member_access(uuid, uuid, text, boolean, text[], jsonb) to authenticated;

-- Admin-only full team & invitation directory (Active, Pending/Expired Invitations, Deactivated)
create or replace function public.gts_os_list_team_directory(
  target_organization_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_members jsonb := '[]'::jsonb;
  v_invites jsonb := '[]'::jsonb;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin']) then
    raise exception 'Only administrators can inspect the full employee access directory' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', m.user_id,
    'display_name', m.display_name,
    'email', coalesce(u.email, ''),
    'role', m.role,
    'active', m.active,
    'custom_permissions', coalesce(m.custom_permissions, '{}'::jsonb),
    'email_verified', (u.email_confirmed_at is not null),
    'has_signed_in', (u.last_sign_in_at is not null),
    'last_sign_in_at', u.last_sign_in_at,
    'employee_id', (select e.id from public.gts_os_employees e where e.organization_id = target_organization_id and e.user_id = m.user_id limit 1),
    'os_roles', coalesce((
      select array_agg(g.os_role order by g.os_role)
      from public.gts_os_role_grants g
      where g.organization_id = target_organization_id and g.user_id = m.user_id and g.active = true
    ), array[m.role]::text[])
  ) order by m.active desc, m.display_name asc), '[]'::jsonb)
  into v_members
  from public.gts_field_members m
  left join auth.users u on u.id = m.user_id
  where m.organization_id = target_organization_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'email', i.email,
    'role', i.role,
    'created_at', i.created_at,
    'expires_at', i.expires_at,
    'accepted_at', i.accepted_at,
    'revoked_at', i.revoked_at,
    'status', case
      when i.accepted_at is not null then 'accepted'
      when i.revoked_at is not null then 'revoked'
      when i.expires_at <= now() then 'expired'
      else 'pending'
    end
  ) order by i.created_at desc), '[]'::jsonb)
  into v_invites
  from public.gts_field_invites i
  where i.organization_id = target_organization_id;

  return jsonb_build_object('members', v_members, 'invites', v_invites);
end;
$$;

revoke all on function public.gts_os_list_team_directory(uuid) from public, anon;
grant execute on function public.gts_os_list_team_directory(uuid) to authenticated;

-- Pre-invite candidate check: distinguishes deactivated members, active members, pending/expired invites, and existing auth accounts
create or replace function public.gts_os_check_invite_candidate(
  target_organization_id uuid,
  target_email text
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_email text := lower(trim(coalesce(target_email, '')));
  v_auth_user record;
  v_member public.gts_field_members%rowtype;
  v_invite public.gts_field_invites%rowtype;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager']) then
    raise exception 'Not authorized to check employee invitation status' using errcode = '42501';
  end if;

  if length(v_clean_email) < 3 or position('@' in v_clean_email) < 2 then
    raise exception 'Enter a valid employee email address' using errcode = '22023';
  end if;

  select id, email, email_confirmed_at, last_sign_in_at
  into v_auth_user
  from auth.users
  where lower(trim(email)) = v_clean_email
  limit 1;

  if found then
    select * into v_member
    from public.gts_field_members
    where organization_id = target_organization_id and user_id = v_auth_user.id
    limit 1;

    if found then
      if v_member.active then
        return jsonb_build_object(
          'state', 'active_member',
          'user_id', v_member.user_id,
          'display_name', v_member.display_name,
          'role', v_member.role,
          'email_verified', (v_auth_user.email_confirmed_at is not null),
          'has_signed_in', (v_auth_user.last_sign_in_at is not null)
        );
      else
        return jsonb_build_object(
          'state', 'deactivated_member',
          'user_id', v_member.user_id,
          'display_name', v_member.display_name,
          'role', v_member.role,
          'email_verified', (v_auth_user.email_confirmed_at is not null),
          'has_signed_in', (v_auth_user.last_sign_in_at is not null)
        );
      end if;
    end if;
  end if;

  select * into v_invite
  from public.gts_field_invites
  where organization_id = target_organization_id
    and lower(trim(email)) = v_clean_email
    and accepted_at is null
    and revoked_at is null
  order by created_at desc
  limit 1;

  if found then
    return jsonb_build_object(
      'state', case when v_invite.expires_at > now() then 'pending_invitation' else 'expired_invitation' end,
      'invite_id', v_invite.id,
      'role', v_invite.role,
      'expires_at', v_invite.expires_at
    );
  end if;

  if v_auth_user.id is not null then
    return jsonb_build_object(
      'state', 'existing_auth_user_no_membership',
      'email_verified', (v_auth_user.email_confirmed_at is not null),
      'has_signed_in', (v_auth_user.last_sign_in_at is not null)
    );
  end if;

  return jsonb_build_object('state', 'new_user');
end;
$$;

revoke all on function public.gts_os_check_invite_candidate(uuid, text) from public, anon;
grant execute on function public.gts_os_check_invite_candidate(uuid, text) to authenticated;

-- Admin invitation management RPC (revoke / resend)
create or replace function public.gts_os_manage_invite(
  target_organization_id uuid,
  target_invite_id uuid,
  target_action text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_action text := lower(trim(coalesce(target_action, '')));
  v_inv public.gts_field_invites%rowtype;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin']) then
    raise exception 'Only administrators can revoke or resend employee invitations' using errcode = '42501';
  end if;

  if v_clean_action not in ('revoke', 'resend') then
    raise exception 'Invalid invitation action "%"', v_clean_action using errcode = '22023';
  end if;

  select * into v_inv
  from public.gts_field_invites
  where id = target_invite_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Invitation not found in active organization' using errcode = 'P0002';
  end if;

  if v_inv.accepted_at is not null then
    raise exception 'Accepted invitations cannot be modified' using errcode = '23514';
  end if;

  if v_clean_action = 'revoke' then
    update public.gts_field_invites
    set revoked_at = now(),
        revoked_by = v_uid
    where id = v_inv.id
    returning * into v_inv;
  else
    update public.gts_field_invites
    set revoked_at = null,
        revoked_by = null,
        expires_at = now() + interval '7 days'
    where id = v_inv.id
    returning * into v_inv;
  end if;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'invite', v_inv.id, v_uid,
    case when v_clean_action = 'revoke' then 'invite_revoked' else 'invite_resent' end,
    jsonb_build_object('email', v_inv.email, 'role', v_inv.role, 'expires_at', v_inv.expires_at)
  );

  return jsonb_build_object(
    'id', v_inv.id,
    'email', v_inv.email,
    'role', v_inv.role,
    'expires_at', v_inv.expires_at,
    'revoked_at', v_inv.revoked_at,
    'status', case when v_inv.revoked_at is not null then 'revoked' else 'pending' end
  );
end;
$$;

revoke all on function public.gts_os_manage_invite(uuid, uuid, text) from public, anon;
grant execute on function public.gts_os_manage_invite(uuid, uuid, text) to authenticated;
