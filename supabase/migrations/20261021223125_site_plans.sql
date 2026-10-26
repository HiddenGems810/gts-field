-- Private, versioned site plans tied to work orders and installation closeouts.
alter table public.gts_field_work_orders
  add column site_plan_required boolean not null default false;

create table public.gts_field_site_plans (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  work_order_id uuid not null references public.gts_field_work_orders(id),
  revision text not null check (length(trim(revision)) between 1 and 40),
  file_name text not null check (length(trim(file_name)) between 1 and 255),
  media_type text not null check (media_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  byte_size bigint not null check (byte_size between 1 and 26214400),
  object_path text not null unique,
  status text not null default 'pending' check (status in ('pending', 'approved', 'superseded')),
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  uploaded_at timestamptz not null default now(),
  approved_by uuid references auth.users(id),
  approved_at timestamptz,
  unique (work_order_id, revision),
  check ((status = 'pending' and approved_by is null and approved_at is null)
    or (status in ('approved', 'superseded') and approved_by is not null and approved_at is not null))
);

create index gts_field_site_plans_order on public.gts_field_site_plans (work_order_id, uploaded_at desc);
create unique index gts_field_site_plans_one_approved on public.gts_field_site_plans (work_order_id) where status = 'approved';

alter table public.gts_field_records
  add column site_plan_id uuid references public.gts_field_site_plans(id);

create or replace function gts_field_private.can_read_site_plan_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 3 then return false; end if;
  return exists (
    select 1 from public.gts_field_site_plans p
    where p.organization_id = folders[1]::uuid
      and p.work_order_id = folders[2]::uuid
      and p.id = folders[3]::uuid
      and p.object_path = object_name
      and gts_field_private.can_view_work_order(p.work_order_id)
  );
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function gts_field_private.can_write_site_plan_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 3 then return false; end if;
  if storage.extension(object_name) is null or storage.extension(object_name) not in ('pdf', 'jpg', 'jpeg', 'png', 'webp') then return false; end if;
  return exists (
    select 1 from public.gts_field_work_orders w
    where w.id = folders[2]::uuid
      and w.organization_id = folders[1]::uuid
      and w.status = 'active'
      and gts_field_private.can_manage_work_orders(w.organization_id)
  );
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function gts_field_private.guard_site_plan()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  expected_extension text;
begin
  if tg_op = 'INSERT' then
    if auth.uid() is null or not gts_field_private.can_manage_work_orders(new.organization_id) then
      raise exception 'Only an active project manager can add a site plan' using errcode = '42501';
    end if;
    expected_extension := case new.media_type
      when 'application/pdf' then 'pdf'
      when 'image/jpeg' then 'jpg'
      when 'image/png' then 'png'
      when 'image/webp' then 'webp'
    end;
    if new.status <> 'pending' or new.approved_by is not null or new.approved_at is not null
       or new.object_path <> new.organization_id::text || '/' || new.work_order_id::text || '/' || new.id::text || '/plan.' || expected_extension
       or not exists (select 1 from public.gts_field_work_orders w where w.id = new.work_order_id
         and w.organization_id = new.organization_id and w.status = 'active')
       or not exists (select 1 from storage.objects o where o.bucket_id = 'gts-field-site-plans' and o.name = new.object_path) then
      raise exception 'Plan metadata must reference a valid private upload for this work order' using errcode = '23514';
    end if;
    new.uploaded_by := auth.uid();
    new.uploaded_at := clock_timestamp();
    return new;
  end if;

  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id
     or new.work_order_id is distinct from old.work_order_id or new.revision is distinct from old.revision
     or new.file_name is distinct from old.file_name or new.media_type is distinct from old.media_type
     or new.byte_size is distinct from old.byte_size or new.object_path is distinct from old.object_path
     or new.uploaded_by is distinct from old.uploaded_by or new.uploaded_at is distinct from old.uploaded_at
     or auth.uid() is null or not gts_field_private.can_manage_work_orders(old.organization_id) then
    raise exception 'Site plan file and revision details are immutable' using errcode = '42501';
  end if;

  if old.status = 'pending' and new.status = 'approved' then
    new.approved_by := auth.uid();
    new.approved_at := clock_timestamp();
  elsif old.status = 'approved' and new.status = 'superseded'
        and new.approved_by is not distinct from old.approved_by
        and new.approved_at is not distinct from old.approved_at then
    null;
  else
    raise exception 'Invalid site plan approval transition' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function gts_field_private.approve_site_plan(target_plan_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  target public.gts_field_site_plans%rowtype;
begin
  if auth.uid() is null then
    raise exception 'An authenticated project manager is required' using errcode = '42501';
  end if;
  select * into target from public.gts_field_site_plans where id = target_plan_id;
  if not found or not gts_field_private.can_manage_work_orders(target.organization_id) then
    raise exception 'Site plan is not available to this project manager' using errcode = '42501';
  end if;
  perform 1 from public.gts_field_work_orders w where w.id = target.work_order_id for update;
  select * into target from public.gts_field_site_plans where id = target_plan_id for update;
  if target.status <> 'pending' then
    raise exception 'Only a pending site plan revision can be approved' using errcode = '23514';
  end if;
  if not exists (select 1 from public.gts_field_work_orders w where w.id = target.work_order_id and w.status = 'active') then
    raise exception 'Plans can only be approved for active work orders' using errcode = '23514';
  end if;

  update public.gts_field_site_plans set status = 'superseded'
    where work_order_id = target.work_order_id and status = 'approved';
  update public.gts_field_site_plans set status = 'approved' where id = target.id;
  return target.id;
end;
$$;

create or replace function public.gts_field_approve_site_plan(target_plan_id uuid)
returns uuid
language sql security definer set search_path = ''
as $$
  select gts_field_private.approve_site_plan(target_plan_id);
$$;

create or replace function gts_field_private.audit_site_plan_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  event_action text;
begin
  event_action := case
    when tg_op = 'INSERT' then 'site_plan_uploaded'
    when new.status = 'approved' then 'site_plan_approved'
    else 'site_plan_superseded'
  end;
  perform gts_field_private.audit_event(new.organization_id, 'work_order', new.work_order_id, event_action,
    null, new.work_order_id,
    jsonb_build_object('plan_id', new.id, 'revision', new.revision, 'file_name', new.file_name, 'status', new.status),
    case when tg_op = 'INSERT' then null else to_jsonb(old) end, to_jsonb(new));
  return new;
end;
$$;

create or replace function gts_field_private.guard_record_site_plan()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  order_requires_plan boolean;
  current_plan_id uuid;
  assigned_user_id uuid;
begin
  select w.site_plan_required, w.assigned_to into order_requires_plan, assigned_user_id
  from public.gts_field_work_orders w where w.id = new.work_order_id and w.organization_id = new.organization_id;
  if not found then
    raise exception 'Work order is unavailable for this field record' using errcode = '42501';
  end if;
  if tg_op = 'INSERT' or new.phase = 'submitted' then
    perform 1 from public.gts_field_work_orders w where w.id = new.work_order_id for share;
  end if;

  if tg_op = 'INSERT' then
    if new.site_plan_id is not null then
      raise exception 'The plan used is recorded when the technician submits the field record' using errcode = '23514';
    end if;
    if order_requires_plan and not exists (
      select 1 from public.gts_field_site_plans p where p.work_order_id = new.work_order_id and p.status = 'approved'
    ) then
      raise exception 'A required site plan must be approved before field work starts' using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and assigned_user_id is distinct from auth.uid()
     and new.site_plan_id is distinct from old.site_plan_id then
    raise exception 'Only the assigned technician can record the plan used' using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and new.phase = 'submitted' and old.phase in ('work', 'changes-requested') then
    select p.id into current_plan_id from public.gts_field_site_plans p
    where p.work_order_id = new.work_order_id and p.status = 'approved';
    if order_requires_plan and current_plan_id is null then
      raise exception 'A required site plan must be approved before submission' using errcode = '23514';
    end if;
    if new.site_plan_id is distinct from current_plan_id then
      raise exception 'Refresh the assignment and submit against its current approved plan' using errcode = '23514';
    end if;
  elsif tg_op = 'UPDATE' and new.site_plan_id is distinct from old.site_plan_id then
    raise exception 'The plan used is recorded when the technician submits the field record' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and new.phase = 'closed' then
    new.closeout_snapshot := coalesce(new.closeout_snapshot, '{}'::jsonb) || jsonb_build_object(
      'site_plan', (select jsonb_build_object('id', p.id, 'revision', p.revision, 'file_name', p.file_name,
        'media_type', p.media_type, 'approved_by', p.approved_by, 'approved_at', p.approved_at)
        from public.gts_field_site_plans p where p.id = new.site_plan_id)
    );
  end if;
  return new;
end;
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
      and w.status = 'active'
      and not exists (select 1 from public.gts_field_records r where r.work_order_id = w.id)
      and (not w.site_plan_required or exists (
        select 1 from public.gts_field_site_plans p where p.work_order_id = w.id and p.status = 'approved'
      ))
  );
$$;

create trigger gts_field_site_plans_guard before insert or update on public.gts_field_site_plans
  for each row execute function gts_field_private.guard_site_plan();
create trigger gts_field_site_plans_audit after insert or update on public.gts_field_site_plans
  for each row execute function gts_field_private.audit_site_plan_change();
create trigger gts_field_records_site_plan_guard before insert or update on public.gts_field_records
  for each row execute function gts_field_private.guard_record_site_plan();

alter table public.gts_field_site_plans enable row level security;
revoke all on public.gts_field_site_plans from public, anon, authenticated;
grant select, insert on public.gts_field_site_plans to authenticated;
create policy gts_field_site_plans_read on public.gts_field_site_plans
  for select to authenticated using ((select gts_field_private.can_view_work_order(work_order_id)));
create policy gts_field_site_plans_create on public.gts_field_site_plans
  for insert to authenticated with check ((select gts_field_private.can_manage_work_orders(organization_id)));

create policy gts_field_site_plan_read on storage.objects
  for select to authenticated using (bucket_id = 'gts-field-site-plans'
    and (select gts_field_private.can_read_site_plan_path(name)));
create policy gts_field_site_plan_upload on storage.objects
  for insert to authenticated with check (bucket_id = 'gts-field-site-plans'
    and (select gts_field_private.can_write_site_plan_path(name)));
create policy gts_field_site_plan_orphan_cleanup on storage.objects
  for delete to authenticated using (bucket_id = 'gts-field-site-plans'
    and (select gts_field_private.can_write_site_plan_path(name))
    and not exists (select 1 from public.gts_field_site_plans p where p.object_path = name));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gts-field-site-plans', 'gts-field-site-plans', false, 26214400,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

do $$
begin
  if exists (select 1 from storage.buckets b where b.id = 'gts-field-site-plans'
    and (b.public or b.file_size_limit <> 26214400
      or b.allowed_mime_types is distinct from array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']::text[])) then
    raise exception 'Existing gts-field-site-plans bucket settings differ; inspect it before applying this migration';
  end if;
end;
$$;

revoke all on function gts_field_private.can_read_site_plan_path(text) from public, anon, authenticated;
revoke all on function gts_field_private.can_write_site_plan_path(text) from public, anon, authenticated;
revoke all on function gts_field_private.guard_site_plan() from public, anon, authenticated;
revoke all on function gts_field_private.approve_site_plan(uuid) from public, anon, authenticated;
revoke all on function gts_field_private.audit_site_plan_change() from public, anon, authenticated;
revoke all on function gts_field_private.guard_record_site_plan() from public, anon, authenticated;
revoke all on function public.gts_field_approve_site_plan(uuid) from public, anon;
grant execute on function gts_field_private.can_read_site_plan_path(text) to authenticated;
grant execute on function gts_field_private.can_write_site_plan_path(text) to authenticated;
grant execute on function public.gts_field_approve_site_plan(uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime'
       and schemaname = 'public' and tablename = 'gts_field_site_plans') then
    execute 'alter publication supabase_realtime add table public.gts_field_site_plans';
  end if;
end;
$$;
