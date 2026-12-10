-- GTS OS — Project Omega Phase 1: Core Operations & Scheduling
-- Additive, backward-compatible migration extending the 35-table GTS foundation:
-- 1. Expanded 6-role RBAC (account_manager, service_manager) + customizable employee permissions & deactivation
-- 2. Multi-contact & multi-location Customer Management
-- 3. Independent Service Call Management (SVC-YYYY-XXXX) with full lifecycle & dispatch
-- 4. Master Company Scheduling Calendar (crews, multi-day, confirmed vs tentative, employee availability, PTO approvals)
-- 5. Project / Service-Call / Shop Timekeeping with opt-in clock-in/out location disclosure & manager adjustments
-- 6. Daily Job Reports with electronic technician signatures
-- 7. Centralized 12-Folder Project Documentation (field-access vs restricted RLS + private gts-project-docs bucket)
-- 8. User-scoped Operational & Scheduling Notifications

-- 1. Expanded Roles & Customizable Employee Permissions
do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gts_os_role_grants'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%os_role%'
  loop
    execute format('alter table public.gts_os_role_grants drop constraint %I', cname);
  end loop;
  alter table public.gts_os_role_grants
    add constraint gts_os_role_grants_os_role_check
    check (os_role in (
      'admin', 'executive', 'account_manager', 'project_manager',
      'service_manager', 'billing_manager', 'technician', 'customer_viewer'
    ));
end;
$$;

alter table public.gts_field_members
  add column if not exists custom_permissions jsonb not null default '{}'::jsonb;

create or replace function public.gts_os_update_member_access(
  target_organization_id uuid,
  target_user_id uuid,
  target_role text,
  target_active boolean,
  target_os_roles text[] default array[]::text[],
  target_custom_permissions jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  active_admin_count integer;
  r text;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin']) then
    raise exception 'Only an administrator can modify employee accounts and permissions' using errcode = '42501';
  end if;

  if target_role not in ('technician', 'project_manager', 'admin') then
    raise exception 'Base team role must be technician, project_manager, or admin' using errcode = '23514';
  end if;

  if not target_active or target_role <> 'admin' then
    select count(*) into active_admin_count
    from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.role = 'admin'
      and m.active = true
      and m.user_id <> target_user_id;
    if active_admin_count = 0 then
      raise exception 'Organization must retain at least one active administrator' using errcode = '23514';
    end if;
  end if;

  update public.gts_field_members
  set
    role = target_role,
    active = target_active,
    custom_permissions = coalesce(target_custom_permissions, '{}'::jsonb)
  where organization_id = target_organization_id
    and user_id = target_user_id;

  if not found then
    raise exception 'Team member not found in active organization' using errcode = '42501';
  end if;

  update public.gts_os_role_grants
  set active = false
  where organization_id = target_organization_id
    and user_id = target_user_id
    and os_role <> 'customer_viewer';

  if target_active and target_os_roles is not null then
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
  end if;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', target_user_id, 'member_access_updated', null, null,
    jsonb_build_object(
      'target_user_id', target_user_id,
      'role', target_role,
      'active', target_active,
      'os_roles', coalesce(target_os_roles, array[]::text[])
    ),
    null, null
  );

  return jsonb_build_object('user_id', target_user_id, 'role', target_role, 'active', target_active);
end;
$$;

-- Helper: ensure a gts_os_employees record exists for any active org member (zero FK friction for scheduling/timekeeping)
create or replace function gts_field_private.ensure_os_employee(
  target_organization_id uuid,
  target_user_id uuid
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  emp_id uuid;
  mem_name text;
  mem_role text;
begin
  select e.id into emp_id
  from public.gts_os_employees e
  where e.organization_id = target_organization_id
    and e.user_id = target_user_id
  limit 1;

  if emp_id is not null then
    return emp_id;
  end if;

  select m.display_name, m.role into mem_name, mem_role
  from public.gts_field_members m
  where m.organization_id = target_organization_id
    and m.user_id = target_user_id
  limit 1;

  if mem_name is null then
    raise exception 'User is not a member of the active organization' using errcode = '42501';
  end if;

  insert into public.gts_os_employees (
    organization_id, user_id, display_name, title, email, loaded_hourly_cost_cents, billable_rate_cents, active
  ) values (
    target_organization_id,
    target_user_id,
    mem_name,
    initcap(replace(mem_role, '_', ' ')),
    coalesce((select u.email from auth.users u where u.id = target_user_id), target_user_id::text || '@gts.local'),
    4500,
    12500,
    true
  ) returning id into emp_id;

  return emp_id;
end;
$$;

-- 2. Multi-Contact & Multi-Location Customer Management
create table if not exists public.gts_os_customer_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id) on delete cascade,
  full_name text not null check (length(trim(full_name)) between 2 and 140),
  title text not null default '',
  email text not null default '',
  phone text not null default '',
  is_primary boolean not null default false,
  notes text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists gts_os_cust_contacts_idx on public.gts_os_customer_contacts (organization_id, customer_id);

alter table public.gts_os_customer_contacts enable row level security;
revoke all on public.gts_os_customer_contacts from public, anon;
grant select, insert, update, delete on public.gts_os_customer_contacts to authenticated;

drop policy if exists os_cust_contacts_read on public.gts_os_customer_contacts;
create policy os_cust_contacts_read on public.gts_os_customer_contacts
  for select to authenticated using (gts_field_private.is_member(organization_id));

drop policy if exists os_cust_contacts_write on public.gts_os_customer_contacts;
create policy os_cust_contacts_write on public.gts_os_customer_contacts
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']));

create table if not exists public.gts_os_customer_locations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id) on delete cascade,
  label text not null check (length(trim(label)) between 2 and 140),
  address text not null check (length(trim(address)) between 2 and 240),
  city text not null default '',
  state text not null default '',
  postal_code text not null default '',
  site_notes text not null default '',
  is_primary boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists gts_os_cust_locations_idx on public.gts_os_customer_locations (organization_id, customer_id);

alter table public.gts_os_customer_locations enable row level security;
revoke all on public.gts_os_customer_locations from public, anon;
grant select, insert, update, delete on public.gts_os_customer_locations to authenticated;

drop policy if exists os_cust_locations_read on public.gts_os_customer_locations;
create policy os_cust_locations_read on public.gts_os_customer_locations
  for select to authenticated using (gts_field_private.is_member(organization_id));

drop policy if exists os_cust_locations_write on public.gts_os_customer_locations;
create policy os_cust_locations_write on public.gts_os_customer_locations
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']));

-- 3. Operational & Scheduling Notifications (strictly user-scoped!)
create table if not exists public.gts_os_notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('schedule', 'time_off', 'service_call', 'daily_report', 'material_request', 'billing', 'approval')),
  title text not null,
  body text not null default '',
  link_href text not null default '/workspace',
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists gts_os_notifications_user_idx on public.gts_os_notifications (user_id, read_at, created_at desc);

alter table public.gts_os_notifications enable row level security;
revoke all on public.gts_os_notifications from public, anon;
grant select, update on public.gts_os_notifications to authenticated;

drop policy if exists os_notifications_self_read on public.gts_os_notifications;
create policy os_notifications_self_read on public.gts_os_notifications
  for select to authenticated using (user_id = (select auth.uid()));

drop policy if exists os_notifications_self_update on public.gts_os_notifications;
create policy os_notifications_self_update on public.gts_os_notifications
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create or replace function gts_field_private.notify_user(
  target_organization_id uuid,
  target_user_id uuid,
  target_category text,
  target_title text,
  target_body text,
  target_link text default '/workspace'
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if target_user_id is null then return; end if;
  insert into public.gts_os_notifications (
    organization_id, user_id, category, title, body, link_href
  ) values (
    target_organization_id, target_user_id, target_category, target_title, coalesce(target_body, ''), coalesce(target_link, '/workspace')
  );
end;
$$;

-- 4. Independent Service Call Management (Section 14)
alter table public.gts_os_service_requests
  add column if not exists ticket_number text not null default '',
  add column if not exists location_id uuid references public.gts_os_customer_locations(id) on delete set null,
  add column if not exists site_address text not null default '',
  add column if not exists title text not null default '',
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists scheduled_for date,
  add column if not exists is_warranty boolean not null default false,
  add column if not exists billable boolean not null default true,
  add column if not exists return_visit_required boolean not null default false,
  add column if not exists arrival_at timestamptz,
  add column if not exists departure_at timestamptz,
  add column if not exists materials_used text not null default '',
  add column if not exists resolution_summary text not null default '',
  add column if not exists customer_signature_name text not null default '',
  add column if not exists customer_signed_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gts_os_service_requests'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%status%'
  loop
    execute format('alter table public.gts_os_service_requests drop constraint %I', cname);
  end loop;
  alter table public.gts_os_service_requests
    add constraint gts_os_service_requests_status_check
    check (status in (
      'open', 'dispatched', 'resolved',
      'received', 'pending_scheduling', 'scheduled', 'in_progress',
      'pending_materials', 'return_visit', 'completed', 'ready_for_billing', 'billed_closed'
    ));
end;
$$;

drop policy if exists os_service_requests_team_read on public.gts_os_service_requests;
create policy os_service_requests_team_read on public.gts_os_service_requests
  for select to authenticated using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager', 'billing_manager'])
    or assigned_to = (select auth.uid())
  );

drop policy if exists os_service_requests_team_write on public.gts_os_service_requests;
create policy os_service_requests_team_write on public.gts_os_service_requests
  for all to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager'])
    or assigned_to = (select auth.uid())
  )
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager'])
    or assigned_to = (select auth.uid())
  );

create or replace function public.gts_os_create_service_call(
  target_organization_id uuid,
  target_customer_id uuid,
  target_title text,
  target_description text,
  target_severity text default 'routine',
  target_site_address text default '',
  target_location_id uuid default null,
  target_assigned_to uuid default null,
  target_scheduled_for date default null,
  target_is_warranty boolean default false,
  target_billable boolean default true
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  seq_num integer;
  generated_ticket text;
  new_id uuid;
  initial_status text;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can create service calls' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = target_customer_id and c.organization_id = target_organization_id
  ) then
    raise exception 'Customer not found in active organization' using errcode = '42501';
  end if;

  if target_severity not in ('routine', 'priority', 'urgent') then
    raise exception 'Severity must be routine, priority, or urgent' using errcode = '23514';
  end if;

  select count(*) + 1001 into seq_num
  from public.gts_os_service_requests
  where organization_id = target_organization_id;

  generated_ticket := 'SVC-' || to_char(clock_timestamp(), 'YYYY') || '-' || lpad(seq_num::text, 4, '0');
  initial_status := case when target_assigned_to is not null and target_scheduled_for is not null then 'scheduled' else 'pending_scheduling' end;

  insert into public.gts_os_service_requests (
    organization_id, customer_id, location_id, ticket_number, subject, title, description,
    severity, site_address, assigned_to, scheduled_for, is_warranty, billable, status
  ) values (
    target_organization_id, target_customer_id, target_location_id, generated_ticket,
    trim(target_title), trim(target_title), trim(target_description), target_severity, coalesce(trim(target_site_address), ''),
    target_assigned_to, target_scheduled_for, coalesce(target_is_warranty, false), coalesce(target_billable, true), initial_status
  ) returning id into new_id;

  if target_assigned_to is not null then
    perform gts_field_private.notify_user(
      target_organization_id, target_assigned_to, 'service_call',
      'New Service Call: ' || generated_ticket,
      trim(target_title) || case when target_scheduled_for is not null then ' · Scheduled ' || target_scheduled_for::text else '' end,
      '/workspace'
    );
  end if;

  return jsonb_build_object(
    'service_request_id', new_id,
    'ticket_number', generated_ticket,
    'status', initial_status
  );
end;
$$;

-- 5. Master Company Scheduling Calendar & Employee Availability (Section 4)
alter table public.gts_os_shifts alter column project_id drop not null;
alter table public.gts_os_shifts
  add column if not exists assignment_type text not null default 'project' check (assignment_type in ('project', 'service_call', 'shop', 'tentative')),
  add column if not exists confirmation_status text not null default 'confirmed' check (confirmation_status in ('confirmed', 'tentative')),
  add column if not exists service_request_id uuid references public.gts_os_service_requests(id) on delete set null,
  add column if not exists crew_label text not null default '',
  add column if not exists recurrence_group_id uuid,
  add column if not exists notes text not null default '';

create table if not exists public.gts_os_employee_availability (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  unavailable_date date not null,
  all_day boolean not null default true,
  start_time text not null default '08:00',
  end_time text not null default '17:00',
  reason text not null default '',
  created_at timestamptz not null default now(),
  unique (organization_id, user_id, unavailable_date)
);

alter table public.gts_os_employee_availability enable row level security;
revoke all on public.gts_os_employee_availability from public, anon;
grant select, insert, delete on public.gts_os_employee_availability to authenticated;

drop policy if exists os_emp_avail_read on public.gts_os_employee_availability;
create policy os_emp_avail_read on public.gts_os_employee_availability
  for select to authenticated using (
    user_id = (select auth.uid())
    or gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager'])
  );

drop policy if exists os_emp_avail_write on public.gts_os_employee_availability;
create policy os_emp_avail_write on public.gts_os_employee_availability
  for all to authenticated
  using (user_id = (select auth.uid()) or gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager']))
  with check (user_id = (select auth.uid()) or gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager']));

-- Authoritative Crew / Multi-Day / Tentative Schedule Assignment RPC
create or replace function public.gts_os_schedule_assignment(
  target_organization_id uuid,
  target_user_ids uuid[],
  target_start_date date,
  target_end_date date,
  target_start_time text default '08:00',
  target_end_time text default '16:00',
  target_assignment_type text default 'project',
  target_confirmation_status text default 'confirmed',
  target_project_id uuid default null,
  target_service_request_id uuid default null,
  target_label text default '',
  target_crew_label text default '',
  target_notes text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  u_id uuid;
  emp_id uuid;
  d date;
  group_id uuid := gen_random_uuid();
  created_count integer := 0;
  conflicts jsonb := '[]'::jsonb;
  effective_code text;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can create schedule assignments' using errcode = '42501';
  end if;

  if target_start_date > target_end_date or (target_end_date - target_start_date) > 60 then
    raise exception 'Date range must be valid and 60 days or fewer' using errcode = '23514';
  end if;

  if target_start_time >= target_end_time then
    raise exception 'Shift start time must be before end time' using errcode = '23514';
  end if;

  effective_code := coalesce(
    nullif(trim(target_label), ''),
    (select p.project_code from public.gts_os_projects p where p.id = target_project_id),
    (select s.ticket_number from public.gts_os_service_requests s where s.id = target_service_request_id),
    upper(target_assignment_type)
  );

  foreach u_id in array target_user_ids loop
    emp_id := gts_field_private.ensure_os_employee(target_organization_id, u_id);
    d := target_start_date;
    while d <= target_end_date loop
      -- Check approved PTO collision
      if exists (
        select 1 from public.gts_os_leave_requests lr
        where lr.organization_id = target_organization_id
          and lr.employee_id = emp_id
          and lr.status = 'approved'
          and d between lr.start_date and lr.end_date
      ) then
        conflicts := conflicts || jsonb_build_object('user_id', u_id, 'date', d, 'reason', 'Approved time off');
      else
        insert into public.gts_os_shifts (
          organization_id, employee_id, project_id, service_request_id, work_order_code,
          shift_date, start_time, end_time, zone_label, status,
          assignment_type, confirmation_status, crew_label, recurrence_group_id, notes
        ) values (
          target_organization_id, emp_id, target_project_id, target_service_request_id, effective_code,
          d, target_start_time, target_end_time, coalesce(trim(target_crew_label), ''), 'scheduled',
          target_assignment_type, target_confirmation_status, coalesce(trim(target_crew_label), ''), group_id, coalesce(trim(target_notes), '')
        );
        created_count := created_count + 1;
      end if;
      d := d + 1;
    end loop;

    perform gts_field_private.notify_user(
      target_organization_id, u_id, 'schedule',
      case when target_confirmation_status = 'tentative' then 'Tentative Schedule: ' else 'New Assignment: ' end || effective_code,
      target_start_date::text || case when target_end_date > target_start_date then ' to ' || target_end_date::text else '' end || ' (' || target_start_time || '–' || target_end_time || ')',
      '/workspace'
    );
  end loop;

  return jsonb_build_object(
    'created_count', created_count,
    'recurrence_group_id', group_id,
    'conflicts', conflicts
  );
end;
$$;

-- Authoritative Time-Off Request & Manager Review RPCs
create or replace function public.gts_os_submit_time_off(
  target_organization_id uuid,
  target_start_date date,
  target_end_date date,
  target_reason text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  emp_id uuid;
  new_req_id uuid;
  mgr record;
begin
  if caller_id is null or not gts_field_private.is_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;
  if target_start_date > target_end_date then
    raise exception 'Start date must be on or before end date' using errcode = '23514';
  end if;

  emp_id := gts_field_private.ensure_os_employee(target_organization_id, caller_id);

  insert into public.gts_os_leave_requests (
    organization_id, employee_id, start_date, end_date, reason, status
  ) values (
    target_organization_id, emp_id, target_start_date, target_end_date, coalesce(trim(target_reason), ''), 'pending'
  ) returning id into new_req_id;

  for mgr in
    select m.user_id from public.gts_field_members m
    where m.organization_id = target_organization_id and m.role in ('admin', 'project_manager') and m.active = true
  loop
    perform gts_field_private.notify_user(
      target_organization_id, mgr.user_id, 'time_off',
      'New Time-Off Request',
      target_start_date::text || ' to ' || target_end_date::text || case when length(trim(coalesce(target_reason, ''))) > 0 then ' · ' || trim(target_reason) else '' end,
      '/workspace/pipeline?section=schedule'
    );
  end loop;

  return jsonb_build_object('leave_request_id', new_req_id, 'status', 'pending');
end;
$$;

create or replace function public.gts_os_review_time_off(
  target_organization_id uuid,
  target_request_id uuid,
  target_decision text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  req public.gts_os_leave_requests%rowtype;
  emp_user_id uuid;
  conflict_shifts integer := 0;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can approve or deny time-off requests' using errcode = '42501';
  end if;

  if target_decision not in ('approved', 'denied') then
    raise exception 'Decision must be approved or denied' using errcode = '23514';
  end if;

  select * into req
  from public.gts_os_leave_requests
  where id = target_request_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Time-off request not found' using errcode = '42501';
  end if;

  update public.gts_os_leave_requests
  set status = target_decision, decided_by = (select auth.uid()), decided_at = clock_timestamp()
  where id = req.id;

  select e.user_id into emp_user_id from public.gts_os_employees e where e.id = req.employee_id;

  if target_decision = 'approved' then
    select count(*) into conflict_shifts
    from public.gts_os_shifts s
    where s.organization_id = target_organization_id
      and s.employee_id = req.employee_id
      and s.status <> 'called_out'
      and s.shift_date between req.start_date and req.end_date;
  end if;

  perform gts_field_private.notify_user(
    target_organization_id, emp_user_id, 'time_off',
    'Time-Off Request ' || initcap(target_decision),
    req.start_date::text || ' to ' || req.end_date::text || ' was ' || target_decision || '.',
    '/workspace'
  );

  return jsonb_build_object(
    'leave_request_id', req.id,
    'status', target_decision,
    'conflicting_shifts', conflict_shifts
  );
end;
$$;

-- 6. Timekeeping (Projects, Service Calls, Shop Labor + Opt-in Clock-In/Out Location Disclosure)
alter table public.gts_os_time_entries alter column project_id drop not null;
alter table public.gts_os_time_entries
  add column if not exists user_id uuid references auth.users(id),
  add column if not exists work_order_id uuid references public.gts_field_work_orders(id) on delete set null,
  add column if not exists service_request_id uuid references public.gts_os_service_requests(id) on delete set null,
  add column if not exists entry_type text not null default 'project' check (entry_type in ('project', 'service_call', 'shop')),
  add column if not exists job_reference text not null default '',
  add column if not exists clock_in_lat numeric(9,6),
  add column if not exists clock_in_lng numeric(9,6),
  add column if not exists clock_out_lat numeric(9,6),
  add column if not exists clock_out_lng numeric(9,6),
  add column if not exists location_consent_recorded boolean not null default false,
  add column if not exists adjustment_reason text not null default '';

create or replace function public.gts_os_clock_in(
  target_organization_id uuid,
  target_entry_type text default 'project',
  target_project_id uuid default null,
  target_work_order_id uuid default null,
  target_service_request_id uuid default null,
  target_job_reference text default '',
  target_lat numeric default null,
  target_lng numeric default null,
  target_location_consent boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  emp_id uuid;
  active_id uuid;
  new_id uuid;
begin
  if caller_id is null or not gts_field_private.is_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;

  emp_id := gts_field_private.ensure_os_employee(target_organization_id, caller_id);

  select id into active_id
  from public.gts_os_time_entries
  where organization_id = target_organization_id
    and employee_id = emp_id
    and clock_out_at is null
  limit 1;

  if active_id is not null then
    raise exception 'You are already clocked in. Clock out before starting another time entry.' using errcode = '23514';
  end if;

  insert into public.gts_os_time_entries (
    organization_id, employee_id, user_id, project_id, work_order_id, service_request_id,
    entry_type, job_reference, work_date, clock_in_at, status,
    clock_in_lat, clock_in_lng, location_consent_recorded
  ) values (
    target_organization_id, emp_id, caller_id, target_project_id, target_work_order_id, target_service_request_id,
    target_entry_type, coalesce(trim(target_job_reference), upper(target_entry_type)),
    current_date, clock_timestamp(), 'active',
    case when target_location_consent then target_lat else null end,
    case when target_location_consent then target_lng else null end,
    coalesce(target_location_consent, false)
  ) returning id into new_id;

  return jsonb_build_object('time_entry_id', new_id, 'status', 'active', 'clock_in_at', clock_timestamp());
end;
$$;

create or replace function public.gts_os_clock_out(
  target_organization_id uuid,
  target_time_entry_id uuid,
  target_break_minutes integer default 0,
  target_lat numeric default null,
  target_lng numeric default null,
  target_location_consent boolean default false
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  caller_id uuid := (select auth.uid());
  te public.gts_os_time_entries%rowtype;
  hourly_cents integer := 4500;
  total_mins integer;
  cost_cents integer;
begin
  select * into te
  from public.gts_os_time_entries
  where id = target_time_entry_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Time entry not found' using errcode = '42501';
  end if;

  if te.user_id is distinct from caller_id and not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'service_manager']) then
    raise exception 'Not authorized to clock out this time entry' using errcode = '42501';
  end if;

  if te.clock_out_at is not null then
    raise exception 'Time entry is already clocked out' using errcode = '23514';
  end if;

  select coalesce(e.loaded_hourly_cost_cents, 4500) into hourly_cents
  from public.gts_os_employees e where e.id = te.employee_id;

  total_mins := greatest(1, floor(extract(epoch from (clock_timestamp() - te.clock_in_at)) / 60)::integer - greatest(0, coalesce(target_break_minutes, 0)));
  cost_cents := round((total_mins::numeric / 60.0) * hourly_cents)::integer;

  update public.gts_os_time_entries
  set
    clock_out_at = clock_timestamp(),
    break_minutes = greatest(0, coalesce(target_break_minutes, 0)),
    computed_minutes = total_mins,
    labor_cost_cents = cost_cents,
    status = 'submitted',
    clock_out_lat = case when target_location_consent then target_lat else null end,
    clock_out_lng = case when target_location_consent then target_lng else null end
  where id = te.id;

  return jsonb_build_object(
    'time_entry_id', te.id,
    'computed_minutes', total_mins,
    'labor_cost_cents', cost_cents,
    'status', 'submitted'
  );
end;
$$;

-- 7. Daily Job Reports with Electronic Technician Signatures (Section 3.3)
create table if not exists public.gts_os_daily_reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  technician_name text not null,
  project_id uuid references public.gts_os_projects(id) on delete set null,
  work_order_id uuid references public.gts_field_work_orders(id) on delete set null,
  service_request_id uuid references public.gts_os_service_requests(id) on delete set null,
  job_reference text not null check (length(trim(job_reference)) >= 2),
  work_date date not null default current_date,
  work_summary text not null check (length(trim(work_summary)) >= 5),
  hours_worked numeric(5,2) not null check (hours_worked > 0 and hours_worked <= 24),
  issues_concerns text not null default '',
  materials_needed text not null default '',
  signature_name text not null check (length(trim(signature_name)) >= 2),
  signature_data_url text not null default '',
  submitted_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists gts_os_daily_reports_org_date_idx on public.gts_os_daily_reports (organization_id, work_date desc);

alter table public.gts_os_daily_reports enable row level security;
revoke all on public.gts_os_daily_reports from public, anon;
grant select, insert on public.gts_os_daily_reports to authenticated;

drop policy if exists os_daily_reports_read on public.gts_os_daily_reports;
create policy os_daily_reports_read on public.gts_os_daily_reports
  for select to authenticated using (
    user_id = (select auth.uid())
    or gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager'])
  );

drop policy if exists os_daily_reports_insert on public.gts_os_daily_reports;
create policy os_daily_reports_insert on public.gts_os_daily_reports
  for insert to authenticated with check (
    gts_field_private.is_member(organization_id)
    and user_id = (select auth.uid())
  );

create or replace function gts_field_private.after_daily_report_insert()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  mgr record;
begin
  for mgr in
    select m.user_id from public.gts_field_members m
    where m.organization_id = new.organization_id and m.role in ('admin', 'project_manager') and m.active = true
  loop
    perform gts_field_private.notify_user(
      new.organization_id, mgr.user_id,
      case when length(trim(new.materials_needed)) > 0 then 'material_request' else 'daily_report' end,
      'Daily Job Report: ' || new.job_reference,
      new.technician_name || ' logged ' || new.hours_worked::text || ' hrs on ' || new.work_date::text ||
        case when length(trim(new.materials_needed)) > 0 then ' · Materials requested' else '' end,
      '/workspace/pipeline?section=jobs'
    );
  end loop;
  return new;
end;
$$;

drop trigger if exists trg_after_daily_report_insert on public.gts_os_daily_reports;
create trigger trg_after_daily_report_insert
  after insert on public.gts_os_daily_reports
  for each row execute function gts_field_private.after_daily_report_insert();

-- 8. Centralized 12-Folder Project Documentation (Section 10) + Private Storage Bucket
create table if not exists public.gts_os_project_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  folder_code text not null check (folder_code in (
    '01_proposals_contracts', '02_scope_of_work', '03_drawings_specs',
    '04_materials_pos', '05_daily_reports', '06_project_photos',
    '07_change_orders', '08_expenses_receipts', '09_billing_invoices',
    '10_testing_commissioning', '11_closeout_docs', '12_warranty_service'
  )),
  field_accessible boolean not null default false,
  revision_number integer not null default 1 check (revision_number > 0),
  file_name text not null check (length(trim(file_name)) between 1 and 255),
  media_type text not null default 'application/pdf',
  byte_size bigint not null check (byte_size between 1 and 52428800),
  object_path text not null unique,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
create index if not exists gts_os_proj_docs_idx on public.gts_os_project_documents (project_id, folder_code, created_at desc);

alter table public.gts_os_project_documents enable row level security;
revoke all on public.gts_os_project_documents from public, anon;
grant select, insert on public.gts_os_project_documents to authenticated;

-- Enforce strict folder-level permission isolation: Technicians NEVER see restricted financial/commercial folders!
drop policy if exists os_proj_docs_read on public.gts_os_project_documents;
create policy os_proj_docs_read on public.gts_os_project_documents
  for select to authenticated using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or (
      field_accessible = true
      and folder_code in ('02_scope_of_work', '03_drawings_specs', '05_daily_reports', '06_project_photos', '10_testing_commissioning', '11_closeout_docs', '12_warranty_service')
      and exists (
        select 1 from public.gts_os_projects p
        where p.id = project_id
          and p.organization_id = organization_id
          and p.work_order_id is not null
          and gts_field_private.can_view_work_order(p.work_order_id)
      )
    )
  );

drop policy if exists os_proj_docs_insert on public.gts_os_project_documents;
create policy os_proj_docs_insert on public.gts_os_project_documents
  for insert to authenticated with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'service_manager', 'billing_manager'])
    or (
      field_accessible = true
      and folder_code in ('05_daily_reports', '06_project_photos', '10_testing_commissioning')
      and exists (
        select 1 from public.gts_os_projects p
        where p.id = project_id
          and p.organization_id = organization_id
          and p.work_order_id is not null
          and gts_field_private.can_view_work_order(p.work_order_id)
      )
    )
  );

insert into storage.buckets (id, name, public, file_size_limit)
values ('gts-project-docs', 'gts-project-docs', false, 52428800)
on conflict (id) do nothing;

-- 9. Function Grants
revoke all on function gts_field_private.ensure_os_employee(uuid, uuid) from public, anon, authenticated;
revoke all on function gts_field_private.notify_user(uuid, uuid, text, text, text, text) from public, anon, authenticated;
revoke all on function gts_field_private.after_daily_report_insert() from public, anon, authenticated;

revoke all on function public.gts_os_update_member_access(uuid, uuid, text, boolean, text[], jsonb) from public, anon;
revoke all on function public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean) from public, anon;
revoke all on function public.gts_os_schedule_assignment(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, text, text, text) from public, anon;
revoke all on function public.gts_os_submit_time_off(uuid, date, date, text) from public, anon;
revoke all on function public.gts_os_review_time_off(uuid, uuid, text) from public, anon;
revoke all on function public.gts_os_clock_in(uuid, text, uuid, uuid, uuid, text, numeric, numeric, boolean) from public, anon;
revoke all on function public.gts_os_clock_out(uuid, uuid, integer, numeric, numeric, boolean) from public, anon;

grant execute on function public.gts_os_update_member_access(uuid, uuid, text, boolean, text[], jsonb) to authenticated;
grant execute on function public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean) to authenticated;
grant execute on function public.gts_os_schedule_assignment(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, text, text, text) to authenticated;
grant execute on function public.gts_os_submit_time_off(uuid, date, date, text) to authenticated;
grant execute on function public.gts_os_review_time_off(uuid, uuid, text) to authenticated;
grant execute on function public.gts_os_clock_in(uuid, text, uuid, uuid, uuid, text, numeric, numeric, boolean) to authenticated;
grant execute on function public.gts_os_clock_out(uuid, uuid, integer, numeric, numeric, boolean) to authenticated;
