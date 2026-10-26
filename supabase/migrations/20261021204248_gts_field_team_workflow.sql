-- GTS Field team workflow: private team data, controlled review transitions, and immutable audit events.
create schema if not exists gts_field_private;
revoke all on schema gts_field_private from public, anon;
grant usage on schema gts_field_private to authenticated;

create table public.gts_field_organizations (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null check (length(trim(name)) between 1 and 160),
  created_at timestamptz not null default now()
);

insert into public.gts_field_organizations (slug, name)
values ('gts', 'Georgia Technology Systems')
on conflict (slug) do nothing;

create table public.gts_field_members (
  organization_id uuid not null references public.gts_field_organizations(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('technician', 'project_manager', 'admin')),
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);

create table public.gts_field_work_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  code text not null check (length(trim(code)) between 2 and 40),
  site_name text not null check (length(trim(site_name)) between 2 and 160),
  site_location text not null check (length(trim(site_location)) between 2 and 240),
  scope text not null check (length(trim(scope)) between 2 and 500),
  assigned_to uuid references auth.users(id) on delete set null,
  status text not null default 'active' check (status in ('active', 'complete', 'cancelled')),
  created_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);

create table public.gts_field_invites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  email text not null check (length(email) <= 254 and position('@' in email) > 1),
  display_name text not null check (length(trim(display_name)) between 1 and 120),
  role text not null check (role in ('technician', 'project_manager', 'admin')),
  invited_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  accepted_by uuid references auth.users(id),
  check ((accepted_at is null) = (accepted_by is null))
);

create table public.gts_field_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  work_order_id uuid not null unique references public.gts_field_work_orders(id),
  phase text not null default 'work' check (phase in ('work', 'submitted', 'changes-requested', 'approved', 'closed')),
  checked text[] not null default '{}',
  field_note text not null default '' check (length(field_note) <= 4000),
  manager_note text not null default '' check (length(manager_note) <= 2000),
  created_by uuid not null default auth.uid() references auth.users(id),
  submitted_by uuid references auth.users(id),
  submitted_at timestamptz,
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  closed_at timestamptz,
  closeout_snapshot jsonb,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (checked <@ array['coverage', 'mounting', 'labels', 'recording', 'handoff']::text[])
);

create index gts_field_records_queue on public.gts_field_records (organization_id, phase, updated_at desc);

create table public.gts_field_evidence (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  field_record_id uuid not null references public.gts_field_records(id),
  kind text not null check (kind in ('coverage', 'device', 'verification')),
  file_name text not null check (length(file_name) between 1 and 255),
  media_type text not null check (media_type in ('image/jpeg', 'image/png', 'image/webp')),
  byte_size bigint not null check (byte_size between 1 and 12582912),
  caption text not null default '' check (length(caption) <= 500),
  object_path text not null unique,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);

create index gts_field_evidence_record on public.gts_field_evidence (field_record_id, created_at);

create table public.gts_field_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  entity_type text not null check (entity_type in ('work_order', 'field_record', 'member', 'invitation')),
  entity_id uuid not null,
  field_record_id uuid references public.gts_field_records(id),
  work_order_id uuid references public.gts_field_work_orders(id),
  actor_user_id uuid references auth.users(id),
  action text not null,
  details jsonb not null default '{}'::jsonb,
  before_data jsonb,
  after_data jsonb,
  created_at timestamptz not null default now()
);

create index gts_field_audit_record on public.gts_field_audit_events (field_record_id, created_at desc);
create index gts_field_audit_work_order on public.gts_field_audit_events (work_order_id, created_at desc);

create or replace function gts_field_private.is_member(target_organization_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.user_id = (select auth.uid())
      and m.active
  );
$$;

create or replace function gts_field_private.has_role(target_organization_id uuid, accepted_roles text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.user_id = (select auth.uid())
      and m.active
      and m.role = any (accepted_roles)
  );
$$;

create or replace function gts_field_private.can_view_work_order(target_work_order_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_work_orders w
    where w.id = target_work_order_id
      and gts_field_private.is_member(w.organization_id)
      and (w.assigned_to = (select auth.uid()) or gts_field_private.has_role(w.organization_id, array['project_manager', 'admin']))
  );
$$;

create or replace function gts_field_private.can_change_field_record(target_record_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_records r
    join public.gts_field_work_orders w on w.id = r.work_order_id and w.organization_id = r.organization_id
    where r.id = target_record_id
      and gts_field_private.is_member(r.organization_id)
      and (w.assigned_to = (select auth.uid()) or gts_field_private.has_role(r.organization_id, array['project_manager', 'admin']))
  );
$$;

create or replace function gts_field_private.can_create_field_record(target_organization_id uuid, target_work_order_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_work_orders w
    where w.id = target_work_order_id and w.organization_id = target_organization_id
      and gts_field_private.is_member(w.organization_id)
      and w.assigned_to = (select auth.uid())
      and not exists (select 1 from public.gts_field_records r where r.work_order_id = w.id)
  );
$$;

create or replace function gts_field_private.can_edit_evidence(target_record_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.gts_field_records r
    join public.gts_field_work_orders w on w.id = r.work_order_id and w.organization_id = r.organization_id
    where r.id = target_record_id
      and gts_field_private.is_member(r.organization_id)
      and w.assigned_to = (select auth.uid())
      and r.phase in ('work', 'changes-requested')
  );
$$;

create or replace function gts_field_private.can_manage_work_orders(target_organization_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select gts_field_private.has_role(target_organization_id, array['project_manager', 'admin']);
$$;

create or replace function gts_field_private.can_invite(target_organization_id uuid, invited_role text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select gts_field_private.has_role(target_organization_id, array['admin'])
    or (invited_role = 'technician' and gts_field_private.has_role(target_organization_id, array['project_manager']));
$$;

create or replace function gts_field_private.can_read_evidence_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 2 then return false; end if;
  return exists (
    select 1 from public.gts_field_evidence e
    where e.organization_id = folders[1]::uuid
      and e.field_record_id = folders[2]::uuid
      and e.object_path = object_name
      and gts_field_private.can_change_field_record(e.field_record_id)
  );
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function gts_field_private.can_write_evidence_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 2 then return false; end if;
  if storage.extension(object_name) is null or storage.extension(object_name) not in ('jpg', 'jpeg', 'png', 'webp') then return false; end if;
  return exists (
    select 1 from public.gts_field_records r
    where r.id = folders[2]::uuid
      and r.organization_id = folders[1]::uuid
      and gts_field_private.can_edit_evidence(r.id)
  );
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function gts_field_private.audit_event(
  target_organization_id uuid,
  target_entity_type text,
  target_entity_id uuid,
  target_action text,
  target_field_record_id uuid default null,
  target_work_order_id uuid default null,
  target_details jsonb default '{}'::jsonb,
  target_before jsonb default null,
  target_after jsonb default null
)
returns void
language sql security definer set search_path = ''
as $$
  insert into public.gts_field_audit_events (
    organization_id, entity_type, entity_id, field_record_id, work_order_id,
    actor_user_id, action, details, before_data, after_data
  ) values (
    target_organization_id, target_entity_type, target_entity_id,
    target_field_record_id, target_work_order_id, (select auth.uid()),
    target_action, coalesce(target_details, '{}'::jsonb), target_before, target_after
  );
$$;

create or replace function gts_field_private.claim_invite()
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  current_email text := lower((select auth.jwt() ->> 'email'));
  pending public.gts_field_invites%rowtype;
begin
  if current_user_id is null or current_email is null then return false; end if;

  select * into pending
  from public.gts_field_invites i
  where lower(i.email) = current_email
    and i.accepted_at is null
    and i.expires_at > now()
  order by i.created_at
  limit 1
  for update;

  if not found then return false; end if;
  if exists (select 1 from public.gts_field_members m
    where m.organization_id = pending.organization_id and m.user_id = current_user_id) then
    return false;
  end if;

  insert into public.gts_field_members (organization_id, user_id, role, display_name)
  values (pending.organization_id, current_user_id, pending.role, pending.display_name)
  on conflict (organization_id, user_id) do nothing;

  update public.gts_field_invites
  set accepted_at = now(), accepted_by = current_user_id
  where id = pending.id;

  return true;
end;
$$;

create or replace function public.gts_field_claim_invite()
returns boolean
language sql security invoker set search_path = ''
as $$
  select gts_field_private.claim_invite();
$$;

create or replace function gts_field_private.guard_work_order()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not gts_field_private.can_manage_work_orders(new.organization_id) then
    raise exception 'Only an active project manager can change work orders' using errcode = '42501';
  end if;
  if new.assigned_to is not null and not exists (
    select 1 from public.gts_field_members m
    where m.organization_id = new.organization_id and m.user_id = new.assigned_to
      and m.active and m.role = 'technician'
  ) then
    raise exception 'Work orders must be assigned to an active technician in this organization' using errcode = '23514';
  end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
  else
    if new.organization_id is distinct from old.organization_id or new.created_by is distinct from old.created_by then
      raise exception 'Work order ownership fields are immutable' using errcode = '23514';
    end if;
    new.updated_at := clock_timestamp();
  end if;
  return new;
end;
$$;

create or replace function gts_field_private.guard_record()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  assigned_user_id uuid;
  manager_access boolean;
begin
  if current_user_id is null then
    raise exception 'An authenticated team member is required' using errcode = '42501';
  end if;

  select w.assigned_to into assigned_user_id
  from public.gts_field_work_orders w
  where w.id = new.work_order_id and w.organization_id = new.organization_id;
  if not found or not gts_field_private.is_member(new.organization_id) then
    raise exception 'Work order is outside the active team' using errcode = '42501';
  end if;
  manager_access := gts_field_private.has_role(new.organization_id, array['project_manager', 'admin']);

  if tg_op = 'INSERT' then
    if manager_access or assigned_user_id is distinct from current_user_id or new.phase <> 'work' then
      raise exception 'Only the assigned technician can start a field record' using errcode = '42501';
    end if;
    new.created_by := current_user_id;
    new.version := 1;
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id
     or new.work_order_id is distinct from old.work_order_id
     or new.created_by is distinct from old.created_by
     or old.phase = 'closed' then
    raise exception 'Record ownership is immutable and closed records cannot change' using errcode = '23514';
  end if;

  if manager_access then
    if new.checked is distinct from old.checked or new.field_note is distinct from old.field_note
       or new.submitted_by is distinct from old.submitted_by or new.submitted_at is distinct from old.submitted_at then
      raise exception 'Project managers cannot alter the technician submission' using errcode = '42501';
    end if;
    if new.closed_at is distinct from old.closed_at or new.closeout_snapshot is distinct from old.closeout_snapshot then
      raise exception 'Closeout fields are generated by the workflow and cannot be supplied by a client' using errcode = '42501';
    end if;
    if old.phase = 'submitted' and new.phase = 'changes-requested' then
      if length(trim(new.manager_note)) = 0 then
        raise exception 'A correction request requires a clear note' using errcode = '23514';
      end if;
      new.reviewed_by := current_user_id;
      new.reviewed_at := clock_timestamp();
    elsif old.phase = 'submitted' and new.phase = 'approved' then
      if new.manager_note is distinct from old.manager_note then
        raise exception 'Use a correction request to change the review note' using errcode = '23514';
      end if;
      new.reviewed_by := current_user_id;
      new.reviewed_at := clock_timestamp();
    elsif old.phase = 'approved' and new.phase = 'closed' then
      if new.manager_note is distinct from old.manager_note then
        raise exception 'The review note is immutable during closeout' using errcode = '23514';
      end if;
      new.closed_at := clock_timestamp();
      new.closeout_snapshot := jsonb_build_object(
        'generated_at', new.closed_at,
        'work_order', (select jsonb_build_object('code', w.code, 'site_name', w.site_name, 'site_location', w.site_location, 'scope', w.scope)
          from public.gts_field_work_orders w where w.id = new.work_order_id),
        'record', jsonb_build_object('phase', 'closed', 'checked', new.checked, 'field_note', new.field_note,
          'manager_note', new.manager_note, 'submitted_by', new.submitted_by, 'submitted_at', new.submitted_at,
          'reviewed_by', new.reviewed_by, 'reviewed_at', new.reviewed_at,
          'closed_by', (select auth.uid()), 'closed_at', new.closed_at),
        'evidence', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'file_name', e.file_name,
          'media_type', e.media_type, 'byte_size', e.byte_size, 'caption', e.caption, 'object_path', e.object_path,
          'uploaded_at', e.created_at) order by e.created_at)
          from public.gts_field_evidence e where e.field_record_id = new.id), '[]'::jsonb)
      );
    else
      raise exception 'Invalid project manager workflow transition' using errcode = '23514';
    end if;
  else
    if assigned_user_id is distinct from current_user_id then
      raise exception 'Only the assigned technician can update this record' using errcode = '42501';
    end if;
    if new.manager_note is distinct from old.manager_note
       or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
       or new.closed_at is distinct from old.closed_at or new.closeout_snapshot is distinct from old.closeout_snapshot then
      raise exception 'Technicians cannot alter review or closeout fields' using errcode = '42501';
    end if;
    if old.phase not in ('work', 'changes-requested') or new.phase not in (old.phase, 'submitted') then
      raise exception 'Invalid technician workflow transition' using errcode = '23514';
    end if;
    if new.phase = 'submitted' then
      if not (new.checked @> array['coverage', 'mounting', 'labels', 'recording', 'handoff']::text[])
         or length(trim(new.field_note)) = 0
         or not exists (select 1 from public.gts_field_evidence e where e.field_record_id = new.id and e.kind = 'coverage')
         or not exists (select 1 from public.gts_field_evidence e where e.field_record_id = new.id and e.kind = 'device') then
        raise exception 'Complete all checks, required photos, and the field note before submission' using errcode = '23514';
      end if;
      new.submitted_by := current_user_id;
      new.submitted_at := clock_timestamp();
    else
      new.submitted_by := old.submitted_by;
      new.submitted_at := old.submitted_at;
    end if;
  end if;

  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create or replace function gts_field_private.audit_record_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  event_action text;
  event_details jsonb := '{}'::jsonb;
begin
  if tg_op = 'INSERT' then
    event_action := 'record_created';
    event_details := jsonb_build_object('phase', new.phase, 'version', new.version);
    perform gts_field_private.audit_event(new.organization_id, 'field_record', new.id, event_action,
      new.id, new.work_order_id, event_details, null, to_jsonb(new));
    return new;
  end if;

  if old.phase is distinct from new.phase then
    event_action := case new.phase
      when 'submitted' then 'submitted'
      when 'changes-requested' then 'correction_requested'
      when 'approved' then 'approved'
      when 'closed' then 'closed'
      else 'phase_changed'
    end;
    event_details := jsonb_build_object('phase', new.phase, 'version', new.version);
  elsif old.checked is distinct from new.checked or old.field_note is distinct from new.field_note then
    event_action := 'field_draft_updated';
    event_details := jsonb_build_object('version', new.version, 'checked_changed', old.checked is distinct from new.checked,
      'field_note_changed', old.field_note is distinct from new.field_note);
  else
    return new;
  end if;

  perform gts_field_private.audit_event(new.organization_id, 'field_record', new.id, event_action,
    new.id, new.work_order_id, event_details, to_jsonb(old), to_jsonb(new));
  return new;
end;
$$;

create or replace function gts_field_private.audit_evidence_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  row_data public.gts_field_evidence%rowtype;
  event_action text;
begin
  if tg_op = 'DELETE' then row_data := old; else row_data := new; end if;
  event_action := case when tg_op = 'INSERT' then 'evidence_added'
    when tg_op = 'DELETE' then 'evidence_removed' else 'evidence_caption_updated' end;
  perform gts_field_private.audit_event(row_data.organization_id, 'field_record', row_data.field_record_id,
    event_action, row_data.field_record_id, null,
    jsonb_build_object('kind', row_data.kind, 'file_name', row_data.file_name, 'object_path', row_data.object_path),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end,
    case when tg_op = 'DELETE' then null else to_jsonb(new) end);
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create or replace function gts_field_private.audit_work_order_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform gts_field_private.audit_event(new.organization_id, 'work_order', new.id,
    case when tg_op = 'INSERT' then 'work_order_created' else 'work_order_updated' end,
    null, new.id, jsonb_build_object('code', new.code, 'assigned_to', new.assigned_to),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end, to_jsonb(new));
  return new;
end;
$$;

create or replace function gts_field_private.audit_invite()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform gts_field_private.audit_event(new.organization_id, 'invitation', new.id, 'member_invited', null, null,
      jsonb_build_object('email', lower(new.email), 'role', new.role, 'expires_at', new.expires_at), null, to_jsonb(new));
  elsif old.accepted_at is distinct from new.accepted_at then
    perform gts_field_private.audit_event(new.organization_id, 'invitation', new.id, 'invitation_accepted', null, null,
      jsonb_build_object('email', lower(new.email), 'role', new.role, 'accepted_by', new.accepted_by), to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end;
$$;

create or replace function gts_field_private.audit_member_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform gts_field_private.audit_event(new.organization_id, 'member', new.user_id, 'member_added', null, null,
      jsonb_build_object('role', new.role, 'display_name', new.display_name), null, to_jsonb(new));
  elsif new.role is distinct from old.role or new.active is distinct from old.active then
    perform gts_field_private.audit_event(new.organization_id, 'member', new.user_id, 'member_status_changed', null, null,
      jsonb_build_object('display_name', new.display_name), to_jsonb(old), to_jsonb(new));
  end if;
  return new;
end;
$$;

create or replace function gts_field_private.guard_member_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or not gts_field_private.has_role(old.organization_id, array['admin']) then
    raise exception 'Only an organization admin can change team access' using errcode = '42501';
  end if;
  perform 1 from public.gts_field_organizations where id = old.organization_id for update;
  if new.organization_id is distinct from old.organization_id or new.user_id is distinct from old.user_id then
    raise exception 'Member identity is immutable' using errcode = '23514';
  end if;
  if old.role = 'admin' and old.active and (new.role <> 'admin' or not new.active)
     and not exists (select 1 from public.gts_field_members m where m.organization_id = old.organization_id
       and m.user_id <> old.user_id and m.role = 'admin' and m.active) then
    raise exception 'The organization must keep at least one active admin' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function gts_field_private.require_uploaded_evidence()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.object_path <> (new.organization_id::text || '/' || new.field_record_id::text || '/' || split_part(new.object_path, '/', 3))
     or array_length(string_to_array(new.object_path, '/'), 1) <> 3
     or not exists (select 1 from storage.objects o where o.bucket_id = 'gts-field-evidence' and o.name = new.object_path) then
    raise exception 'Evidence metadata must refer to a successfully uploaded private object' using errcode = '23514';
  end if;
  if not gts_field_private.can_edit_evidence(new.field_record_id) then
    raise exception 'Evidence can only be added to an editable assigned work order' using errcode = '42501';
  end if;
  new.uploaded_by := auth.uid();
  return new;
end;
$$;

create or replace function gts_field_private.guard_evidence_update()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.field_record_id is distinct from old.field_record_id or new.kind is distinct from old.kind
     or new.file_name is distinct from old.file_name or new.media_type is distinct from old.media_type
     or new.byte_size is distinct from old.byte_size or new.object_path is distinct from old.object_path
     or new.uploaded_by is distinct from old.uploaded_by or new.created_at is distinct from old.created_at
     or not gts_field_private.can_edit_evidence(old.field_record_id) then
    raise exception 'Only an assigned technician can update a photo caption while work is editable' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger gts_field_work_orders_guard before insert or update on public.gts_field_work_orders
  for each row execute function gts_field_private.guard_work_order();
create trigger gts_field_work_orders_audit after insert or update on public.gts_field_work_orders
  for each row execute function gts_field_private.audit_work_order_change();
create trigger gts_field_records_guard before insert or update on public.gts_field_records
  for each row execute function gts_field_private.guard_record();
create trigger gts_field_records_audit after insert or update on public.gts_field_records
  for each row execute function gts_field_private.audit_record_change();
create trigger gts_field_evidence_require_upload before insert on public.gts_field_evidence
  for each row execute function gts_field_private.require_uploaded_evidence();
create trigger gts_field_evidence_guard_update before update on public.gts_field_evidence
  for each row execute function gts_field_private.guard_evidence_update();
create trigger gts_field_evidence_audit after insert or update or delete on public.gts_field_evidence
  for each row execute function gts_field_private.audit_evidence_change();
create trigger gts_field_invites_audit after insert or update on public.gts_field_invites
  for each row execute function gts_field_private.audit_invite();
create trigger gts_field_members_guard before update on public.gts_field_members
  for each row execute function gts_field_private.guard_member_change();
create trigger gts_field_members_audit after insert or update on public.gts_field_members
  for each row execute function gts_field_private.audit_member_change();

alter table public.gts_field_organizations enable row level security;
alter table public.gts_field_members enable row level security;
alter table public.gts_field_invites enable row level security;
alter table public.gts_field_work_orders enable row level security;
alter table public.gts_field_records enable row level security;
alter table public.gts_field_evidence enable row level security;
alter table public.gts_field_audit_events enable row level security;

revoke all on public.gts_field_organizations, public.gts_field_members, public.gts_field_invites,
  public.gts_field_work_orders, public.gts_field_records, public.gts_field_evidence,
  public.gts_field_audit_events from anon;
grant select on public.gts_field_organizations to authenticated;
grant select on public.gts_field_members to authenticated;
grant update (role, active) on public.gts_field_members to authenticated;
grant select, insert on public.gts_field_invites to authenticated;
grant select, insert, update on public.gts_field_work_orders to authenticated;
grant select, insert, update on public.gts_field_records to authenticated;
grant select, insert, update, delete on public.gts_field_evidence to authenticated;
grant select on public.gts_field_audit_events to authenticated;
grant update on storage.objects to authenticated;

create policy gts_field_organizations_read on public.gts_field_organizations
  for select to authenticated using ((select gts_field_private.is_member(id)));
create policy gts_field_members_read on public.gts_field_members
  for select to authenticated using ((select gts_field_private.is_member(organization_id))
    and (user_id = (select auth.uid()) or (select gts_field_private.has_role(organization_id, array['project_manager', 'admin']))));
create policy gts_field_members_admin_update on public.gts_field_members
  for update to authenticated using ((select gts_field_private.has_role(organization_id, array['admin'])))
  with check ((select gts_field_private.has_role(organization_id, array['admin'])));
create policy gts_field_invites_read on public.gts_field_invites
  for select to authenticated using ((select gts_field_private.has_role(organization_id, array['project_manager', 'admin'])));
create policy gts_field_invites_create on public.gts_field_invites
  for insert to authenticated with check ((select gts_field_private.can_invite(organization_id, role))
    and invited_by = (select auth.uid()) and accepted_at is null
    and not exists (select 1 from public.gts_field_invites i
      where i.organization_id = gts_field_invites.organization_id
        and lower(i.email) = lower(gts_field_invites.email)
        and i.accepted_at is null and i.expires_at > now()));
create policy gts_field_work_orders_read on public.gts_field_work_orders
  for select to authenticated using ((select gts_field_private.can_view_work_order(id)));
create policy gts_field_work_orders_create on public.gts_field_work_orders
  for insert to authenticated with check ((select gts_field_private.can_manage_work_orders(organization_id)));
create policy gts_field_work_orders_update on public.gts_field_work_orders
  for update to authenticated using ((select gts_field_private.can_manage_work_orders(organization_id)))
  with check ((select gts_field_private.can_manage_work_orders(organization_id)));
create policy gts_field_records_read on public.gts_field_records
  for select to authenticated using ((select gts_field_private.can_change_field_record(id)));
create policy gts_field_records_create on public.gts_field_records
  for insert to authenticated with check ((select gts_field_private.can_create_field_record(organization_id, work_order_id)));
create policy gts_field_records_update on public.gts_field_records
  for update to authenticated using ((select gts_field_private.can_change_field_record(id)))
  with check ((select gts_field_private.can_change_field_record(id)));
create policy gts_field_evidence_read on public.gts_field_evidence
  for select to authenticated using ((select gts_field_private.can_change_field_record(field_record_id)));
create policy gts_field_evidence_create on public.gts_field_evidence
  for insert to authenticated with check ((select gts_field_private.can_edit_evidence(field_record_id)));
create policy gts_field_evidence_update on public.gts_field_evidence
  for update to authenticated using ((select gts_field_private.can_edit_evidence(field_record_id)))
  with check ((select gts_field_private.can_edit_evidence(field_record_id)));
create policy gts_field_evidence_delete on public.gts_field_evidence
  for delete to authenticated using ((select gts_field_private.can_edit_evidence(field_record_id)));
create policy gts_field_audit_read on public.gts_field_audit_events
  for select to authenticated using (
    (field_record_id is not null and (select gts_field_private.can_change_field_record(field_record_id)))
    or (work_order_id is not null and (select gts_field_private.can_view_work_order(work_order_id)))
    or (entity_type in ('member', 'invitation') and (select gts_field_private.has_role(organization_id, array['project_manager', 'admin'])))
  );

create policy gts_field_storage_read on storage.objects
  for select to authenticated using (bucket_id = 'gts-field-evidence'
    and (select gts_field_private.can_read_evidence_path(name)));
create policy gts_field_storage_upload on storage.objects
  for insert to authenticated with check (bucket_id = 'gts-field-evidence'
    and (select gts_field_private.can_write_evidence_path(name)));
create policy gts_field_storage_replace on storage.objects
  for update to authenticated using (bucket_id = 'gts-field-evidence'
    and (select gts_field_private.can_write_evidence_path(name)))
  with check (bucket_id = 'gts-field-evidence'
    and (select gts_field_private.can_write_evidence_path(name)));
create policy gts_field_storage_delete on storage.objects
  for delete to authenticated using (bucket_id = 'gts-field-evidence'
    and (select gts_field_private.can_write_evidence_path(name)));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gts-field-evidence', 'gts-field-evidence', false, 12582912, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

do $$
begin
  if exists (
    select 1 from storage.buckets b where b.id = 'gts-field-evidence'
      and (b.public or b.file_size_limit <> 12582912
        or b.allowed_mime_types is distinct from array['image/jpeg', 'image/png', 'image/webp']::text[])
  ) then
    raise exception 'Existing gts-field-evidence bucket settings differ; inspect it before applying this migration';
  end if;
end;
$$;

do $$
declare
  target_table text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach target_table in array array['gts_field_work_orders', 'gts_field_records', 'gts_field_evidence'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = target_table) then
        execute format('alter publication supabase_realtime add table public.%I', target_table);
      end if;
    end loop;
  end if;
end;
$$;

revoke all on function gts_field_private.is_member(uuid) from public, anon;
revoke all on function gts_field_private.has_role(uuid, text[]) from public, anon;
revoke all on function gts_field_private.can_view_work_order(uuid) from public, anon;
revoke all on function gts_field_private.can_change_field_record(uuid) from public, anon;
revoke all on function gts_field_private.can_create_field_record(uuid, uuid) from public, anon;
revoke all on function gts_field_private.can_edit_evidence(uuid) from public, anon;
revoke all on function gts_field_private.can_manage_work_orders(uuid) from public, anon;
revoke all on function gts_field_private.can_invite(uuid, text) from public, anon;
revoke all on function gts_field_private.can_read_evidence_path(text) from public, anon;
revoke all on function gts_field_private.can_write_evidence_path(text) from public, anon;
revoke all on function gts_field_private.audit_event(uuid, text, uuid, text, uuid, uuid, jsonb, jsonb, jsonb) from public, anon, authenticated;
revoke all on function gts_field_private.claim_invite() from public, anon;
revoke all on function public.gts_field_claim_invite() from public, anon;
revoke all on function gts_field_private.guard_work_order() from public, anon, authenticated;
revoke all on function gts_field_private.guard_record() from public, anon, authenticated;
revoke all on function gts_field_private.audit_record_change() from public, anon, authenticated;
revoke all on function gts_field_private.audit_evidence_change() from public, anon, authenticated;
revoke all on function gts_field_private.audit_work_order_change() from public, anon, authenticated;
revoke all on function gts_field_private.audit_invite() from public, anon, authenticated;
revoke all on function gts_field_private.audit_member_change() from public, anon, authenticated;
revoke all on function gts_field_private.guard_member_change() from public, anon, authenticated;
revoke all on function gts_field_private.require_uploaded_evidence() from public, anon, authenticated;
revoke all on function gts_field_private.guard_evidence_update() from public, anon, authenticated;
grant execute on function gts_field_private.is_member(uuid) to authenticated;
grant execute on function gts_field_private.has_role(uuid, text[]) to authenticated;
grant execute on function gts_field_private.can_view_work_order(uuid) to authenticated;
grant execute on function gts_field_private.can_change_field_record(uuid) to authenticated;
grant execute on function gts_field_private.can_create_field_record(uuid, uuid) to authenticated;
grant execute on function gts_field_private.can_edit_evidence(uuid) to authenticated;
grant execute on function gts_field_private.can_manage_work_orders(uuid) to authenticated;
grant execute on function gts_field_private.can_invite(uuid, text) to authenticated;
grant execute on function gts_field_private.can_read_evidence_path(text) to authenticated;
grant execute on function gts_field_private.can_write_evidence_path(text) to authenticated;
grant execute on function gts_field_private.claim_invite() to authenticated;
grant execute on function public.gts_field_claim_invite() to authenticated;
