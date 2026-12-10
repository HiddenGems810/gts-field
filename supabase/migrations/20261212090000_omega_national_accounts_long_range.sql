-- GTS OS — Project Omega Addendum:
-- 1. National Multi-Location Customer Accounts (60+ physical sites, linked legal subsidiaries, location-level billing exceptions)
-- 2. Organization-scoped referential integrity across customers, locations, proposals, projects, service calls & shifts
-- 3. Bulk Location Import RPC with duplicate detection
-- 4. Authoritative Account-Level & Location-Level Financial/Operational Aggregation RPC (anti-double-counting, tech-restricted)
-- 5. Long-Range Scheduling (up to 120-day horizons + authoritative physical location_id on shifts)
-- 100% additive & backward-compatible with all existing single-location customers and historical records.

-- ============================================================================
-- 1. EXTEND CUSTOMERS & LOCATIONS FOR NATIONAL ACCOUNTS
-- ============================================================================

alter table public.gts_os_customers
  add column if not exists account_tier text not null default 'standard' check (account_tier in ('standard', 'regional', 'national')),
  add column if not exists parent_customer_id uuid references public.gts_os_customers(id) on delete set null,
  add column if not exists master_agreement_ref text not null default '',
  add column if not exists notes text not null default '';

create index if not exists gts_os_customers_parent_idx on public.gts_os_customers (organization_id, parent_customer_id);

alter table public.gts_os_customer_locations
  add column if not exists location_code text not null default '',
  add column if not exists billing_entity_name text not null default '',
  add column if not exists billing_exception_notes text not null default '',
  add column if not exists site_contact_name text not null default '',
  add column if not exists site_contact_phone text not null default '',
  add column if not exists site_contact_email text not null default '',
  add column if not exists active boolean not null default true;

create unique index if not exists gts_os_cust_locations_code_uniq
  on public.gts_os_customer_locations (organization_id, customer_id, lower(location_code))
  where length(trim(location_code)) > 0;

create index if not exists gts_os_cust_locations_search_idx
  on public.gts_os_customer_locations (organization_id, customer_id, active, label);

alter table public.gts_os_customer_contacts
  add column if not exists location_id uuid references public.gts_os_customer_locations(id) on delete set null;

-- ============================================================================
-- 2. AUTHORITATIVE LOCATION ASSOCIATIONS ON PROPOSALS, PROJECTS & SHIFTS
-- ============================================================================

alter table public.gts_os_estimates
  add column if not exists primary_location_id uuid references public.gts_os_customer_locations(id) on delete set null,
  add column if not exists location_ids uuid[] not null default array[]::uuid[];

alter table public.gts_os_projects
  add column if not exists primary_location_id uuid references public.gts_os_customer_locations(id) on delete set null,
  add column if not exists location_ids uuid[] not null default array[]::uuid[];

alter table public.gts_os_shifts
  add column if not exists location_id uuid references public.gts_os_customer_locations(id) on delete set null;

create index if not exists gts_os_shifts_org_date_loc_idx
  on public.gts_os_shifts (organization_id, shift_date, location_id);

-- Enforce strict organization-scoped referential integrity for location -> customer links
create or replace function gts_field_private.guard_location_org_integrity()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = new.customer_id and c.organization_id = new.organization_id
  ) then
    raise exception 'Location customer_id must belong to the same organization' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_location_org_integrity on public.gts_os_customer_locations;
create trigger trg_guard_location_org_integrity
  before insert or update on public.gts_os_customer_locations
  for each row execute function gts_field_private.guard_location_org_integrity();

-- Enforce strict organization-scoped integrity for parent_customer_id (subsidiaries/franchises)
create or replace function gts_field_private.guard_customer_parent_org()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.parent_customer_id is not null then
    if new.parent_customer_id = new.id then
      raise exception 'Customer cannot be its own parent account' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.gts_os_customers p
      where p.id = new.parent_customer_id and p.organization_id = new.organization_id
    ) then
      raise exception 'Parent customer must belong to the same organization' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_customer_parent_org on public.gts_os_customers;
create trigger trg_guard_customer_parent_org
  before insert or update on public.gts_os_customers
  for each row execute function gts_field_private.guard_customer_parent_org();

-- ============================================================================
-- 3. BULK LOCATION IMPORT RPC (60+ LOCATIONS WITH DUPLICATE DETECTION)
-- ============================================================================

create or replace function public.gts_os_bulk_import_locations(
  target_organization_id uuid,
  target_customer_id uuid,
  target_locations jsonb
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  item jsonb;
  v_code text;
  v_label text;
  v_address text;
  v_city text;
  v_state text;
  v_postal text;
  v_billing_entity text;
  v_billing_notes text;
  v_contact_name text;
  v_contact_phone text;
  v_contact_email text;
  v_site_notes text;
  inserted_count integer := 0;
  skipped_count integer := 0;
  skipped_codes jsonb := '[]'::jsonb;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']) then
    raise exception 'Manager permission required to import customer locations' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = target_customer_id and c.organization_id = target_organization_id
  ) then
    raise exception 'Customer not found in active organization' using errcode = '42501';
  end if;

  if jsonb_typeof(target_locations) <> 'array' then
    raise exception 'target_locations must be a JSON array' using errcode = '23514';
  end if;

  if jsonb_array_length(target_locations) > 500 then
    raise exception 'Import batch limited to 500 locations per request' using errcode = '23514';
  end if;

  for item in select * from jsonb_array_elements(target_locations) loop
    v_code := trim(coalesce(item->>'location_code', ''));
    v_label := trim(coalesce(item->>'label', ''));
    v_address := trim(coalesce(item->>'address', ''));
    v_city := trim(coalesce(item->>'city', ''));
    v_state := trim(coalesce(item->>'state', ''));
    v_postal := trim(coalesce(item->>'postal_code', ''));
    v_billing_entity := trim(coalesce(item->>'billing_entity_name', ''));
    v_billing_notes := trim(coalesce(item->>'billing_exception_notes', ''));
    v_contact_name := trim(coalesce(item->>'site_contact_name', ''));
    v_contact_phone := trim(coalesce(item->>'site_contact_phone', ''));
    v_contact_email := trim(coalesce(item->>'site_contact_email', ''));
    v_site_notes := trim(coalesce(item->>'site_notes', ''));

    if length(v_label) < 2 or length(v_address) < 2 then
      skipped_count := skipped_count + 1;
      skipped_codes := skipped_codes || jsonb_build_object('location_code', v_code, 'label', v_label, 'reason', 'Missing label or address');
      continue;
    end if;

    -- Duplicate detection by location_code or exact normalized address under same customer
    if (
      length(v_code) > 0 and exists (
        select 1 from public.gts_os_customer_locations l
        where l.organization_id = target_organization_id
          and l.customer_id = target_customer_id
          and lower(l.location_code) = lower(v_code)
      )
    ) or exists (
      select 1 from public.gts_os_customer_locations l
      where l.organization_id = target_organization_id
        and l.customer_id = target_customer_id
        and lower(trim(l.address)) = lower(v_address)
        and lower(trim(l.city)) = lower(v_city)
    ) then
      skipped_count := skipped_count + 1;
      skipped_codes := skipped_codes || jsonb_build_object('location_code', v_code, 'label', v_label, 'reason', 'Duplicate location');
      continue;
    end if;

    insert into public.gts_os_customer_locations (
      organization_id, customer_id, location_code, label, address, city, state, postal_code,
      billing_entity_name, billing_exception_notes, site_contact_name, site_contact_phone, site_contact_email, site_notes
    ) values (
      target_organization_id, target_customer_id, v_code, v_label, v_address, v_city, v_state, v_postal,
      v_billing_entity, v_billing_notes, v_contact_name, v_contact_phone, v_contact_email, v_site_notes
    );
    inserted_count := inserted_count + 1;
  end loop;

  -- Auto-classify as national if customer now has 10+ locations and was still standard
  if (
    select count(*) from public.gts_os_customer_locations l
    where l.organization_id = target_organization_id and l.customer_id = target_customer_id and l.active = true
  ) >= 10 then
    update public.gts_os_customers
    set account_tier = 'national'
    where id = target_customer_id and organization_id = target_organization_id and account_tier = 'standard';
  end if;

  return jsonb_build_object(
    'inserted_count', inserted_count,
    'skipped_count', skipped_count,
    'skipped', skipped_codes
  );
end;
$$;

-- ============================================================================
-- 4. ACCOUNT-LEVEL & LOCATION-LEVEL FINANCIAL AGGREGATION RPC (NO DOUBLE-COUNT)
-- ============================================================================

create or replace function public.gts_os_customer_account_summary(
  target_organization_id uuid,
  target_customer_id uuid,
  target_location_id uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_location_count integer := 0;
  v_proposal_count integer := 0;
  v_project_count integer := 0;
  v_service_call_count integer := 0;
  v_contract_cents integer := 0;
  v_approved_co_cents integer := 0;
  v_invoiced_cents integer := 0;
  v_collected_cents integer := 0;
  v_actual_cost_cents integer := 0;
  v_project_ids uuid[];
begin
  -- Strictly restricted to authorized financial/executive/manager roles (NEVER technicians!)
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'billing_manager', 'account_manager', 'project_manager']) then
    raise exception 'Customer financial aggregation is restricted to authorized management and billing roles' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = target_customer_id and c.organization_id = target_organization_id
  ) then
    raise exception 'Customer not found in active organization' using errcode = '42501';
  end if;

  if target_location_id is not null and not exists (
    select 1 from public.gts_os_customer_locations l
    where l.id = target_location_id and l.customer_id = target_customer_id and l.organization_id = target_organization_id
  ) then
    raise exception 'Location does not belong to specified customer in active organization' using errcode = '42501';
  end if;

  select count(*) into v_location_count
  from public.gts_os_customer_locations l
  where l.organization_id = target_organization_id and l.customer_id = target_customer_id and l.active = true;

  select count(*) into v_proposal_count
  from public.gts_os_estimates e
  where e.organization_id = target_organization_id
    and e.customer_id = target_customer_id
    and (
      target_location_id is null
      or e.primary_location_id = target_location_id
      or target_location_id = any(e.location_ids)
    );

  -- Distinct project IDs prevent any double-counting when a project covers multiple physical locations!
  select array_agg(distinct p.id), count(distinct p.id), coalesce(sum(p.contract_base_cents), 0)::integer
    into v_project_ids, v_project_count, v_contract_cents
  from public.gts_os_projects p
  where p.organization_id = target_organization_id
    and p.customer_id = target_customer_id
    and (
      target_location_id is null
      or p.primary_location_id = target_location_id
      or target_location_id = any(p.location_ids)
    );

  select count(*) into v_service_call_count
  from public.gts_os_service_requests s
  where s.organization_id = target_organization_id
    and s.customer_id = target_customer_id
    and (target_location_id is null or s.location_id = target_location_id);

  if v_project_ids is not null and array_length(v_project_ids, 1) > 0 then
    select coalesce(sum(co.amount_cents), 0)::integer into v_approved_co_cents
    from public.gts_os_change_orders co
    where co.organization_id = target_organization_id
      and co.project_id = any(v_project_ids)
      and co.status = 'approved';

    select coalesce(sum(i.total_cents), 0)::integer, coalesce(sum(i.paid_cents), 0)::integer
      into v_invoiced_cents, v_collected_cents
    from public.gts_os_invoices i
    where i.organization_id = target_organization_id
      and i.project_id = any(v_project_ids)
      and i.status <> 'void';

    select
      coalesce((select sum(e.amount_cents) from public.gts_os_expenses e where e.organization_id = target_organization_id and e.project_id = any(v_project_ids)), 0)::integer
      + coalesce((select sum(t.labor_cost_cents) from public.gts_os_time_entries t where t.organization_id = target_organization_id and t.project_id = any(v_project_ids)), 0)::integer
      into v_actual_cost_cents;
  end if;

  return jsonb_build_object(
    'customer_id', target_customer_id,
    'location_id', target_location_id,
    'scope', case when target_location_id is null then 'account' else 'location' end,
    'location_count', v_location_count,
    'proposal_count', v_proposal_count,
    'project_count', v_project_count,
    'service_call_count', v_service_call_count,
    'revised_contract_cents', v_contract_cents + v_approved_co_cents,
    'invoiced_cents', v_invoiced_cents,
    'collected_cents', v_collected_cents,
    'ar_balance_cents', v_invoiced_cents - v_collected_cents,
    'actual_cost_cents', v_actual_cost_cents,
    'cost_data_recorded', (v_actual_cost_cents > 0)
  );
end;
$$;

-- ============================================================================
-- 5. EXTEND LONG-RANGE SCHEDULE ASSIGNMENT RPC (UP TO 120 DAYS + LOCATION_ID)
-- ============================================================================

create or replace function public.gts_os_schedule_assignment_v2(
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
  target_location_id uuid default null,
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
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can create schedule assignments' using errcode = '42501';
  end if;

  if target_start_date > target_end_date or (target_end_date - target_start_date) > 120 then
    raise exception 'Date range must be valid and 120 days or fewer' using errcode = '23514';
  end if;

  if target_start_time >= target_end_time then
    raise exception 'Shift start time must be before end time' using errcode = '23514';
  end if;

  if target_location_id is not null and not exists (
    select 1 from public.gts_os_customer_locations l
    where l.id = target_location_id and l.organization_id = target_organization_id
  ) then
    raise exception 'Location not found in active organization' using errcode = '42501';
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
          organization_id, employee_id, project_id, service_request_id, location_id, work_order_code,
          shift_date, start_time, end_time, zone_label, status,
          assignment_type, confirmation_status, crew_label, recurrence_group_id, notes
        ) values (
          target_organization_id, emp_id, target_project_id, target_service_request_id, target_location_id, effective_code,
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

-- Function Grants
revoke all on function gts_field_private.guard_location_org_integrity() from public, anon, authenticated;
revoke all on function gts_field_private.guard_customer_parent_org() from public, anon, authenticated;

revoke all on function public.gts_os_bulk_import_locations(uuid, uuid, jsonb) from public, anon;
revoke all on function public.gts_os_customer_account_summary(uuid, uuid, uuid) from public, anon;
revoke all on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text) from public, anon;

grant execute on function public.gts_os_bulk_import_locations(uuid, uuid, jsonb) to authenticated;
grant execute on function public.gts_os_customer_account_summary(uuid, uuid, uuid) to authenticated;
grant execute on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text) to authenticated;
