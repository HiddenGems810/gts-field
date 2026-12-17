-- ============================================================================
-- PROJECT OMEGA — REQ-CL-13 / 13A / 13B / 13C / 13D
-- OPERATIONAL READINESS, REQUIRED INFORMATION & DISPATCH ACCOUNTABILITY
-- Additive Migration #25 (preserves Migrations #1–#24 and all historical records)
-- ============================================================================

-- 1. ADDITIVE SCHEMA EXTENSIONS (NON-DESTRUCTIVE FOR HISTORICAL DATA)
alter table public.gts_os_customers
  add column if not exists contact_phone text not null default '';

grant insert (contact_phone), update (contact_phone) on public.gts_os_customers to authenticated;

alter table public.gts_os_customer_locations
  add column if not exists access_instructions text not null default '';

alter table public.gts_os_estimates
  add column if not exists poc_name text not null default '',
  add column if not exists poc_phone text not null default '',
  add column if not exists poc_email text not null default '',
  add column if not exists access_instructions text not null default '';

alter table public.gts_os_projects
  add column if not exists poc_name text not null default '',
  add column if not exists poc_phone text not null default '',
  add column if not exists poc_email text not null default '',
  add column if not exists access_instructions text not null default '';

alter table public.gts_field_work_orders
  add column if not exists poc_name text not null default '',
  add column if not exists poc_phone text not null default '',
  add column if not exists poc_email text not null default '',
  add column if not exists access_instructions text not null default '';

alter table public.gts_os_service_requests
  add column if not exists poc_name text not null default '',
  add column if not exists poc_phone text not null default '',
  add column if not exists poc_email text not null default '',
  add column if not exists access_instructions text not null default '',
  add column if not exists internal_notes text not null default '',
  add column if not exists tasks jsonb not null default '[]'::jsonb;

alter table public.gts_os_shifts
  add column if not exists site_address text not null default '',
  add column if not exists poc_name text not null default '',
  add column if not exists poc_phone text not null default '',
  add column if not exists poc_email text not null default '',
  add column if not exists scope_summary text not null default '',
  add column if not exists access_instructions text not null default '';

-- Expand gts_os_shifts.assignment_type to explicitly classify internal non-customer activities
do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace nsp on nsp.oid = rel.relnamespace
    where nsp.nspname = 'public'
      and rel.relname = 'gts_os_shifts'
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) ilike '%assignment_type%'
  loop
    execute format('alter table public.gts_os_shifts drop constraint %I', cname);
  end loop;

  alter table public.gts_os_shifts
    add constraint gts_os_shifts_assignment_type_check
    check (assignment_type in ('project', 'service_call', 'shop', 'training', 'warehouse', 'office', 'pto', 'tentative'));
end $$;

-- 2. CENTRALIZED PRIVATE VALIDATION & COHERENT CONTACT HELPERS
create or replace function gts_field_private.is_meaningful_text(val text, min_len integer default 2)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := trim(coalesce(val, ''));
  lowered text := lower(cleaned);
begin
  if length(cleaned) < greatest(1, coalesce(min_len, 2)) then
    return false;
  end if;
  if lowered in (
    'tbd', 'n/a', 'na', 'none', 'null', 'nil', 'unknown',
    'pending', 'todo', 'to be determined', 'xxx', 'xxxx',
    'asdf', 'test', 'testing', '-', '--', '---', '.', '..', '...'
  ) then
    return false;
  end if;
  if cleaned ~ '^[-_.*?\s]+$' then
    return false;
  end if;
  return true;
end;
$$;

create or replace function gts_field_private.is_valid_email(val text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  cleaned text := trim(coalesce(val, ''));
begin
  if length(cleaned) < 5 or length(cleaned) > 254 then
    return false;
  end if;
  return cleaned ~ '^[^\s@]+@[^\s@]+\.[^\s@]{2,}$';
end;
$$;

create or replace function gts_field_private.is_valid_phone(val text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  digits text := regexp_replace(coalesce(val, ''), '[^0-9]', '', 'g');
begin
  if length(digits) < 7 or length(digits) > 15 then
    return false;
  end if;
  if digits ~ '^([0-9])\1+$' then
    return false;
  end if;
  return true;
end;
$$;

create or replace function gts_field_private.has_valid_contact_method(phone text, email text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select gts_field_private.is_valid_phone(phone) or gts_field_private.is_valid_email(email);
$$;

create or replace function gts_field_private.is_internal_assignment_type(atype text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select lower(trim(coalesce(atype, ''))) in ('shop', 'training', 'warehouse', 'office', 'pto');
$$;

-- Coherent contact identity resolver (REQ-CL-13A):
-- Evaluates ordered contact layers without ever mixing a name from one person with
-- a phone/email from a different person. Partial fields only combine when normalized
-- names match (same authoritative person).
create or replace function gts_field_private.resolve_coherent_contact(p_layers jsonb)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_item jsonb;
  v_other jsonb;
  v_first_named jsonb := null;
  v_name text := '';
  v_phone text := '';
  v_email text := '';
  v_source text := 'missing';
begin
  if jsonb_typeof(p_layers) <> 'array' then
    return jsonb_build_object('name', '', 'phone', '', 'email', '', 'source', 'missing', 'complete', false);
  end if;

  for v_item in select * from jsonb_array_elements(p_layers) loop
    if gts_field_private.is_meaningful_text(v_item->>'name', 2) then
      v_first_named := v_item;
      exit;
    end if;
  end loop;

  if v_first_named is not null then
    v_name := trim(v_first_named->>'name');
    v_source := coalesce(v_first_named->>'source', 'explicit');
    if gts_field_private.is_valid_phone(v_first_named->>'phone') then
      v_phone := trim(v_first_named->>'phone');
    end if;
    if gts_field_private.is_valid_email(v_first_named->>'email') then
      v_email := trim(v_first_named->>'email');
    end if;

    -- Only combine partial contact methods from other layers if they refer to the SAME person
    for v_other in select * from jsonb_array_elements(p_layers) loop
      if lower(trim(coalesce(v_other->>'name', ''))) = lower(v_name) then
        if v_phone = '' and gts_field_private.is_valid_phone(v_other->>'phone') then
          v_phone := trim(v_other->>'phone');
        end if;
        if v_email = '' and gts_field_private.is_valid_email(v_other->>'email') then
          v_email := trim(v_other->>'email');
        end if;
      end if;
    end loop;

    if gts_field_private.has_valid_contact_method(v_phone, v_email) then
      return jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email, 'source', v_source, 'complete', true);
    end if;

    -- If an explicit override named a specific person without a valid phone/email,
    -- fail incomplete instead of silently substituting corporate billing!
    if v_source = 'explicit' then
      return jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email, 'source', v_source, 'complete', false);
    end if;
  end if;

  -- Fall back to the highest-priority layer with a complete coherent contact identity
  for v_item in select * from jsonb_array_elements(p_layers) loop
    if gts_field_private.is_meaningful_text(v_item->>'name', 2)
       and gts_field_private.has_valid_contact_method(v_item->>'phone', v_item->>'email') then
      return jsonb_build_object(
        'name', trim(v_item->>'name'),
        'phone', case when gts_field_private.is_valid_phone(v_item->>'phone') then trim(v_item->>'phone') else '' end,
        'email', case when gts_field_private.is_valid_email(v_item->>'email') then trim(v_item->>'email') else '' end,
        'source', coalesce(v_item->>'source', 'inherited'),
        'complete', true
      );
    end if;
  end loop;

  return jsonb_build_object('name', v_name, 'phone', v_phone, 'email', v_email, 'source', v_source, 'complete', false);
end;
$$;

-- Helper: check whether two customer IDs are identical or linked via merge/parent lineage in the same org
create or replace function gts_field_private.customers_are_compatible(
  p_org_id uuid,
  p_customer_a uuid,
  p_customer_b uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_customer_a is null or p_customer_b is null then
    return true;
  end if;
  if p_customer_a = p_customer_b then
    return true;
  end if;
  return exists (
    select 1
    from public.gts_os_customers c
    where c.organization_id = p_org_id
      and (
        (c.id = p_customer_a and (c.merged_into_customer_id = p_customer_b or c.parent_customer_id = p_customer_b))
        or (c.id = p_customer_b and (c.merged_into_customer_id = p_customer_a or c.parent_customer_id = p_customer_a))
      )
  );
end;
$$;

revoke all on function gts_field_private.is_meaningful_text(text, integer) from public, anon, authenticated;
revoke all on function gts_field_private.is_valid_email(text) from public, anon, authenticated;
revoke all on function gts_field_private.is_valid_phone(text) from public, anon, authenticated;
revoke all on function gts_field_private.has_valid_contact_method(text, text) from public, anon, authenticated;
revoke all on function gts_field_private.is_internal_assignment_type(text) from public, anon, authenticated;
revoke all on function gts_field_private.resolve_coherent_contact(jsonb) from public, anon, authenticated;
revoke all on function gts_field_private.customers_are_compatible(uuid, uuid, uuid) from public, anon, authenticated;

-- 3. AUTHORITATIVE CUSTOMER READINESS TRIGGER (NEW ACTIVE CUSTOMERS ONLY; HISTORICAL SAFE)
create or replace function gts_field_private.guard_customer_operational_readiness()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(new.status, 'active') = 'active' then
    if not gts_field_private.is_meaningful_text(new.name, 2) then
      raise exception 'Customer or company name is required' using errcode = '23514';
    end if;
    if not gts_field_private.is_meaningful_text(new.contact_name, 2) then
      raise exception 'Primary point-of-contact name is required to create an active customer' using errcode = '23514';
    end if;
    if not gts_field_private.has_valid_contact_method(new.contact_phone, new.contact_email) then
      raise exception 'At least one valid contact method (phone or email) is required to create an active customer' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_customer_operational_readiness on public.gts_os_customers;
create trigger trg_guard_customer_operational_readiness
  before insert on public.gts_os_customers
  for each row execute function gts_field_private.guard_customer_operational_readiness();

-- 4. SHIFT CONSISTENCY + SNAPSHOT TRIGGER (BEFORE INSERT/UPDATE) & DEFERRED READINESS TRIGGER (NO SESSION FLAGS)
create or replace function gts_field_private.guard_shift_consistency_and_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := lower(trim(coalesce(new.assignment_type, 'project')));
  v_sr public.gts_os_service_requests%rowtype;
  v_proj public.gts_os_projects%rowtype;
  v_wo public.gts_field_work_orders%rowtype;
  v_est public.gts_os_estimates%rowtype;
  v_loc public.gts_os_customer_locations%rowtype;
  v_cust public.gts_os_customers%rowtype;
  v_cust_id uuid;
  v_eff_loc_id uuid := new.location_id;
  v_eff_address text := trim(coalesce(new.site_address, ''));
  v_eff_scope text := trim(coalesce(nullif(trim(new.scope_summary), ''), new.notes, ''));
  v_layers jsonb := '[]'::jsonb;
  v_poc jsonb;
begin
  -- Verify assigned employee belongs to the same organization
  if new.employee_id is not null and not exists (
    select 1 from public.gts_os_employees e
    where e.id = new.employee_id
      and e.organization_id = new.organization_id
      and (tg_op = 'UPDATE' and new.employee_id = old.employee_id or e.active = true)
  ) then
    raise exception 'Assigned employee must be an active member of the shift organization' using errcode = '23514';
  end if;

  -- Prevent internal activity types from disguising customer-facing field work
  if gts_field_private.is_internal_assignment_type(v_type) then
    if new.project_id is not null or new.service_request_id is not null then
      raise exception 'Internal activity types (shop, training, warehouse, office, pto) cannot be linked to a customer project or service ticket'
        using errcode = '23514';
    end if;
    return new;
  end if;

  -- Validate linked service request ownership
  if new.service_request_id is not null then
    select * into v_sr
    from public.gts_os_service_requests
    where id = new.service_request_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Linked service ticket does not belong to the active organization' using errcode = '42501';
    end if;
    v_cust_id := v_sr.customer_id;
    v_eff_loc_id := coalesce(v_eff_loc_id, v_sr.location_id);
  end if;

  -- Validate linked project ownership & prevent arbitrary project + unrelated service-ticket combination
  if new.project_id is not null then
    select * into v_proj
    from public.gts_os_projects
    where id = new.project_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Linked project does not belong to the active organization' using errcode = '42501';
    end if;
    if new.service_request_id is not null then
      if v_sr.project_id is not null and v_sr.project_id <> new.project_id then
        raise exception 'Service ticket is linked to a different project' using errcode = '23514';
      end if;
      if not gts_field_private.customers_are_compatible(new.organization_id, v_sr.customer_id, v_proj.customer_id) then
        raise exception 'Project and service ticket belong to different customers' using errcode = '23514';
      end if;
    end if;
    v_cust_id := coalesce(v_cust_id, v_proj.customer_id);
    v_eff_loc_id := coalesce(v_eff_loc_id, v_proj.primary_location_id);
  end if;

  -- Validate location ownership & customer compatibility (prevents same-org customer-location mismatch)
  if v_eff_loc_id is not null then
    select * into v_loc
    from public.gts_os_customer_locations
    where id = v_eff_loc_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Selected physical location does not belong to the active organization' using errcode = '42501';
    end if;
    if v_cust_id is not null and not gts_field_private.customers_are_compatible(new.organization_id, v_cust_id, v_loc.customer_id) then
      raise exception 'Selected physical location does not belong to the shift customer account' using errcode = '23514';
    end if;
    v_cust_id := coalesce(v_cust_id, v_loc.customer_id);
  end if;

  -- Snapshot resolved coherent address, POC & scope when publishing
  if lower(trim(coalesce(new.confirmation_status, 'confirmed'))) = 'confirmed'
     and v_type <> 'tentative'
     and lower(trim(coalesce(new.status, 'scheduled'))) not in ('called_out', 'cancelled', 'completed') then

    v_layers := v_layers || jsonb_build_array(jsonb_build_object(
      'name', coalesce(new.poc_name, ''),
      'phone', coalesce(new.poc_phone, ''),
      'email', coalesce(new.poc_email, ''),
      'source', 'explicit'
    ));

    if new.service_request_id is not null then
      if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
        v_eff_address := trim(coalesce(v_sr.site_address, ''));
      end if;
      if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
        v_eff_scope := trim(coalesce(v_sr.description, ''));
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_sr.poc_name, ''),
        'phone', coalesce(v_sr.poc_phone, ''),
        'email', coalesce(v_sr.poc_email, ''),
        'source', 'ticket_or_order'
      ));
    end if;

    if new.project_id is not null then
      if v_proj.work_order_id is not null then
        select * into v_wo from public.gts_field_work_orders where id = v_proj.work_order_id and organization_id = new.organization_id;
        if found then
          if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
            v_eff_address := trim(coalesce(v_wo.site_location, ''));
          end if;
          if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
            v_eff_scope := trim(coalesce(v_wo.scope, ''));
          end if;
          v_layers := v_layers || jsonb_build_array(jsonb_build_object(
            'name', coalesce(v_wo.poc_name, ''),
            'phone', coalesce(v_wo.poc_phone, ''),
            'email', coalesce(v_wo.poc_email, ''),
            'source', 'ticket_or_order'
          ));
        end if;
      end if;
      if v_proj.estimate_id is not null then
        select * into v_est from public.gts_os_estimates where id = v_proj.estimate_id and organization_id = new.organization_id;
        if found then
          if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
            v_eff_address := trim(coalesce(v_est.site_location, ''));
          end if;
          if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
            v_eff_scope := trim(coalesce(v_est.scope, ''));
          end if;
          v_layers := v_layers || jsonb_build_array(jsonb_build_object(
            'name', coalesce(v_est.poc_name, ''),
            'phone', coalesce(v_est.poc_phone, ''),
            'email', coalesce(v_est.poc_email, ''),
            'source', 'ticket_or_order'
          ));
        end if;
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_proj.poc_name, ''),
        'phone', coalesce(v_proj.poc_phone, ''),
        'email', coalesce(v_proj.poc_email, ''),
        'source', 'ticket_or_order'
      ));
    end if;

    if v_eff_loc_id is not null and v_loc.id is not null then
      if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
        v_eff_address := trim(concat_ws(', ', nullif(trim(v_loc.address), ''), nullif(trim(v_loc.city), ''), nullif(trim(v_loc.state), ''), nullif(trim(v_loc.postal_code), '')));
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_loc.site_contact_name, ''),
        'phone', coalesce(v_loc.site_contact_phone, ''),
        'email', coalesce(v_loc.site_contact_email, ''),
        'source', 'location'
      ));
    end if;

    if v_cust_id is not null then
      select * into v_cust from public.gts_os_customers where id = v_cust_id and organization_id = new.organization_id;
      if found then
        v_layers := v_layers || jsonb_build_array(jsonb_build_object(
          'name', coalesce(v_cust.contact_name, ''),
          'phone', coalesce(v_cust.contact_phone, ''),
          'email', coalesce(v_cust.contact_email, ''),
          'source', 'customer'
        ));
      end if;
    end if;

    v_poc := gts_field_private.resolve_coherent_contact(v_layers);

    if not gts_field_private.is_meaningful_text(new.site_address, 4) and gts_field_private.is_meaningful_text(v_eff_address, 4) then
      new.site_address := v_eff_address;
    end if;
    if coalesce((v_poc->>'complete')::boolean, false) then
      new.poc_name := v_poc->>'name';
      new.poc_phone := v_poc->>'phone';
      new.poc_email := v_poc->>'email';
    end if;
    if not gts_field_private.is_meaningful_text(new.scope_summary, 4) and gts_field_private.is_meaningful_text(v_eff_scope, 4) then
      new.scope_summary := v_eff_scope;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_shift_operational_readiness on public.gts_os_shifts;
drop trigger if exists trg_guard_shift_consistency_and_snapshot on public.gts_os_shifts;
create trigger trg_guard_shift_consistency_and_snapshot
  before insert or update on public.gts_os_shifts
  for each row execute function gts_field_private.guard_shift_consistency_and_snapshot();

-- Deferred constraint trigger: verifies persisted shift readiness (including actual persisted
-- gts_os_shift_tasks rows in the same transaction — ZERO session GUC flags!)
create or replace function gts_field_private.guard_shift_readiness_deferred()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.gts_os_shifts%rowtype;
  v_type text;
  v_conf text;
  v_status text;
  v_has_tasks boolean := false;
  v_has_scope boolean := false;
  v_missing text[] := '{}'::text[];
begin
  -- Re-read latest row state at end of transaction
  select * into v_row from public.gts_os_shifts where id = new.id;
  if not found then
    return null;
  end if;

  v_type := lower(trim(coalesce(v_row.assignment_type, 'project')));
  v_conf := lower(trim(coalesce(v_row.confirmation_status, 'confirmed')));
  v_status := lower(trim(coalesce(v_row.status, 'scheduled')));

  if gts_field_private.is_internal_assignment_type(v_type)
     or v_conf <> 'confirmed'
     or v_type = 'tentative'
     or v_status in ('called_out', 'cancelled', 'completed') then
    return null;
  end if;

  -- Check persisted scope/notes
  v_has_scope := gts_field_private.is_meaningful_text(v_row.scope_summary, 4)
              or gts_field_private.is_meaningful_text(v_row.notes, 4);

  -- Check actual persisted shift tasks in gts_os_shift_tasks
  if not v_has_scope and v_row.assignment_group_id is not null then
    select exists (
      select 1 from public.gts_os_shift_tasks t
      where t.organization_id = v_row.organization_id
        and t.assignment_group_id = v_row.assignment_group_id
        and not t.is_archived
        and gts_field_private.is_meaningful_text(t.description, 2)
    ) into v_has_tasks;
  end if;

  -- Also check linked service request tasks if linked
  if not v_has_scope and not v_has_tasks and v_row.service_request_id is not null then
    select exists (
      select 1 from public.gts_os_service_requests sr
      where sr.id = v_row.service_request_id
        and sr.organization_id = v_row.organization_id
        and jsonb_typeof(sr.tasks) = 'array'
        and jsonb_array_length(sr.tasks) > 0
    ) into v_has_tasks;
  end if;

  if not gts_field_private.is_meaningful_text(v_row.site_address, 4) then
    v_missing := array_append(v_missing, 'physical service address');
  end if;
  if not gts_field_private.is_meaningful_text(v_row.poc_name, 2) then
    v_missing := array_append(v_missing, 'point-of-contact name');
  end if;
  if not gts_field_private.has_valid_contact_method(v_row.poc_phone, v_row.poc_email) then
    v_missing := array_append(v_missing, 'valid contact phone or email');
  end if;
  if not v_has_scope and not v_has_tasks then
    v_missing := array_append(v_missing, 'meaningful scope of work or actionable shift tasks');
  end if;

  if coalesce(array_length(v_missing, 1), 0) > 0 then
    raise exception 'Complete the required job information before publishing (missing: %)', array_to_string(v_missing, ', ')
      using errcode = '23514';
  end if;

  return null;
end;
$$;

drop trigger if exists trg_guard_shift_readiness_deferred on public.gts_os_shifts;
create constraint trigger trg_guard_shift_readiness_deferred
  after insert or update of
    employee_id, shift_date, start_time, end_time, notes, scope_summary,
    site_address, poc_name, poc_phone, poc_email, project_id, service_request_id,
    location_id, assignment_group_id, assignment_type, confirmation_status, status
  on public.gts_os_shifts
  deferrable initially deferred
  for each row execute function gts_field_private.guard_shift_readiness_deferred();

-- Guard against removing/archiving the final qualifying task from a published shift without scope
create or replace function gts_field_private.guard_shift_task_removal()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_group_id uuid := coalesce(old.assignment_group_id, new.assignment_group_id);
  v_org_id uuid := coalesce(old.organization_id, new.organization_id);
  v_remaining integer := 0;
  v_needs_tasks boolean := false;
begin
  if v_group_id is null then
    return null;
  end if;

  if tg_op = 'UPDATE' and not new.is_archived and gts_field_private.is_meaningful_text(new.description, 2) then
    return null;
  end if;

  select exists (
    select 1 from public.gts_os_shifts s
    where s.organization_id = v_org_id
      and s.assignment_group_id = v_group_id
      and s.confirmation_status = 'confirmed'
      and s.status not in ('called_out', 'cancelled', 'completed')
      and not gts_field_private.is_internal_assignment_type(s.assignment_type)
      and s.assignment_type <> 'tentative'
      and not gts_field_private.is_meaningful_text(s.scope_summary, 4)
      and not gts_field_private.is_meaningful_text(s.notes, 4)
  ) into v_needs_tasks;

  if v_needs_tasks then
    select count(*) into v_remaining
    from public.gts_os_shift_tasks t
    where t.organization_id = v_org_id
      and t.assignment_group_id = v_group_id
      and not t.is_archived
      and gts_field_private.is_meaningful_text(t.description, 2);

    if v_remaining = 0 then
      raise exception 'Cannot remove the final qualifying task from a published shift that has no scope of work'
        using errcode = '23514';
    end if;
  end if;

  return null;
end;
$$;

drop trigger if exists trg_guard_shift_task_removal on public.gts_os_shift_tasks;
create constraint trigger trg_guard_shift_task_removal
  after update of is_archived, description or delete on public.gts_os_shift_tasks
  deferrable initially deferred
  for each row execute function gts_field_private.guard_shift_task_removal();

-- 5. P0 #1: STRICT TECHNICIAN RLS ON SHIFTS (OWN CONFIRMED ASSIGNMENTS ONLY; ZERO ORG-WIDE LEAK)
drop policy if exists os_shifts_select on public.gts_os_shifts;
drop policy if exists os_shifts_read on public.gts_os_shifts;
create policy os_shifts_select on public.gts_os_shifts
  for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'service_manager', 'account_manager', 'billing_manager'])
    or (
      gts_field_private.is_member(organization_id)
      and confirmation_status = 'confirmed'
      and assignment_type <> 'tentative'
      and exists (
        select 1 from public.gts_os_employees e
        where e.id = employee_id
          and e.organization_id = gts_os_shifts.organization_id
          and e.user_id = (select auth.uid())
          and e.active = true
      )
    )
  );

-- 6. UPDATE PROSPECT-TO-CUSTOMER CONVERSION: REJECT INCOMPLETE PROSPECTS & CARRY PHONE
create or replace function public.gts_os_convert_opportunity_to_customer(
  target_organization_id uuid,
  target_opportunity_id uuid,
  target_existing_customer_id uuid default null,
  target_allow_duplicate_name boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_opp public.gts_os_opportunities%rowtype;
  v_customer_id uuid;
  v_match_id uuid;
  v_created_new boolean := false;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','account_manager','project_manager']) then
    raise exception 'Not authorized to convert prospect opportunity' using errcode = '42501';
  end if;

  select * into v_opp
  from public.gts_os_opportunities
  where id = target_opportunity_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Opportunity not found' using errcode = 'P0002';
  end if;

  if v_opp.customer_id is not null then
    return jsonb_build_object('customer_id', v_opp.customer_id, 'created_new', false, 'matched_existing', true);
  end if;

  if target_existing_customer_id is not null then
    if not exists (
      select 1 from public.gts_os_customers
      where id = target_existing_customer_id and organization_id = target_organization_id
    ) then
      raise exception 'Target existing customer not found in organization' using errcode = 'P0002';
    end if;
    v_customer_id := target_existing_customer_id;
  else
    if not gts_field_private.is_meaningful_text(v_opp.prospect_company, 2) then
      raise exception 'Prospect company name is required before converting to an active customer' using errcode = '23514';
    end if;

    select id into v_match_id
    from public.gts_os_customers
    where organization_id = target_organization_id
      and lower(trim(name)) = lower(trim(v_opp.prospect_company))
    limit 1;

    if v_match_id is not null and not coalesce(target_allow_duplicate_name, false) then
      return jsonb_build_object(
        'duplicate_detected', true,
        'matched_customer_id', v_match_id,
        'created_new', false,
        'matched_existing', true,
        'customer_id', v_match_id
      );
    end if;

    if not gts_field_private.is_meaningful_text(v_opp.prospect_contact_name, 2) then
      raise exception 'Primary point-of-contact name is required before converting this prospect to an active customer' using errcode = '23514';
    end if;
    if not gts_field_private.has_valid_contact_method(v_opp.prospect_phone, v_opp.prospect_email) then
      raise exception 'At least one valid contact method (phone or email) is required before converting this prospect to an active customer' using errcode = '23514';
    end if;

    insert into public.gts_os_customers (
      organization_id, name, contact_name, contact_phone, contact_email, billing_address, payment_terms, business_classification
    ) values (
      target_organization_id,
      trim(v_opp.prospect_company),
      trim(v_opp.prospect_contact_name),
      trim(coalesce(v_opp.prospect_phone, '')),
      trim(coalesce(v_opp.prospect_email, '')),
      trim(coalesce(v_opp.prospect_address, '')),
      'Net 30',
      coalesce(nullif(trim(v_opp.prospect_business_classification), ''), 'uncategorized')
    ) returning id into v_customer_id;
    v_created_new := true;
  end if;

  update public.gts_os_opportunities
  set customer_id = v_customer_id,
      converted_customer_id = v_customer_id,
      converted_at = now(),
      status = 'awarded'
  where id = target_opportunity_id and organization_id = target_organization_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'opportunity', target_opportunity_id, v_uid, 'opportunity_prospect_converted',
    jsonb_build_object(
      'opportunity_id', target_opportunity_id,
      'customer_id', v_customer_id,
      'created_new', v_created_new,
      'business_classification', coalesce(nullif(trim(v_opp.prospect_business_classification), ''), 'uncategorized')
    )
  );

  return jsonb_build_object(
    'customer_id', v_customer_id,
    'created_new', v_created_new,
    'matched_existing', not v_created_new,
    'duplicate_detected', false
  );
end;
$$;

revoke all on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) to authenticated;

-- 7. UPDATE SERVICE TICKET CREATION RPC (REQ-CL-13B): COHERENT POC + ADDRESS + SCOPE OR TASKS
drop function if exists public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean);
drop function if exists public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean, text, text, text, text, text, text[]);

create or replace function public.gts_os_create_service_call(
  target_organization_id uuid,
  target_customer_id uuid,
  target_title text,
  target_description text default '',
  target_severity text default 'routine',
  target_site_address text default '',
  target_location_id uuid default null,
  target_assigned_to uuid default null,
  target_scheduled_for date default null,
  target_is_warranty boolean default false,
  target_billable boolean default true,
  target_poc_name text default '',
  target_poc_phone text default '',
  target_poc_email text default '',
  target_access_instructions text default '',
  target_internal_notes text default '',
  target_tasks text[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  seq_num integer;
  generated_ticket text;
  new_id uuid;
  initial_status text;
  v_cust public.gts_os_customers%rowtype;
  v_loc public.gts_os_customer_locations%rowtype;
  v_eff_address text := trim(coalesce(target_site_address, ''));
  v_eff_access text := trim(coalesce(target_access_instructions, ''));
  v_layers jsonb := '[]'::jsonb;
  v_poc jsonb;
  v_clean_tasks jsonb := '[]'::jsonb;
  v_task text;
  v_has_meaningful_task boolean := false;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can create service calls' using errcode = '42501';
  end if;

  select * into v_cust
  from public.gts_os_customers c
  where c.id = target_customer_id and c.organization_id = target_organization_id;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = '42501';
  end if;

  v_layers := v_layers || jsonb_build_array(jsonb_build_object(
    'name', coalesce(target_poc_name, ''),
    'phone', coalesce(target_poc_phone, ''),
    'email', coalesce(target_poc_email, ''),
    'source', 'explicit'
  ));

  if target_location_id is not null then
    select * into v_loc
    from public.gts_os_customer_locations l
    where l.id = target_location_id
      and l.organization_id = target_organization_id
      and l.customer_id = target_customer_id
      and l.active = true;
    if not found then
      raise exception 'Selected service location does not belong to the chosen customer account' using errcode = '42501';
    end if;
    if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
      v_eff_address := trim(concat_ws(', ', nullif(trim(v_loc.address), ''), nullif(trim(v_loc.city), ''), nullif(trim(v_loc.state), ''), nullif(trim(v_loc.postal_code), '')));
    end if;
    if length(v_eff_access) = 0 then
      v_eff_access := trim(coalesce(nullif(trim(v_loc.access_instructions), ''), v_loc.site_notes, ''));
    end if;
    v_layers := v_layers || jsonb_build_array(jsonb_build_object(
      'name', coalesce(v_loc.site_contact_name, ''),
      'phone', coalesce(v_loc.site_contact_phone, ''),
      'email', coalesce(v_loc.site_contact_email, ''),
      'source', 'location'
    ));
  end if;

  v_poc := gts_field_private.resolve_coherent_contact(v_layers);

  if target_severity not in ('routine', 'priority', 'urgent') then
    raise exception 'Severity must be routine, priority, or urgent' using errcode = '23514';
  end if;

  if not gts_field_private.is_meaningful_text(target_title, 3) then
    raise exception 'Issue summary or service title is required' using errcode = '23514';
  end if;

  if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
    raise exception 'Physical service address is required before creating a service ticket' using errcode = '23514';
  end if;

  if not coalesce((v_poc->>'complete')::boolean, false) then
    if not gts_field_private.is_meaningful_text(v_poc->>'name', 2) then
      raise exception 'Point-of-contact name is required before creating a service ticket' using errcode = '23514';
    else
      raise exception 'At least one valid contact method (phone or email) is required for point of contact %', v_poc->>'name' using errcode = '23514';
    end if;
  end if;

  if target_tasks is not null and coalesce(array_length(target_tasks, 1), 0) > 0 then
    foreach v_task in array target_tasks loop
      if gts_field_private.is_meaningful_text(v_task, 2) then
        v_clean_tasks := v_clean_tasks || to_jsonb(left(trim(v_task), 500));
        v_has_meaningful_task := true;
      end if;
    end loop;
  end if;

  if not gts_field_private.is_meaningful_text(target_description, 4) and not v_has_meaningful_task then
    raise exception 'Provide a meaningful service scope/description or at least one actionable task' using errcode = '23514';
  end if;

  select count(*) + 1001 into seq_num
  from public.gts_os_service_requests
  where organization_id = target_organization_id;

  generated_ticket := 'SVC-' || to_char(clock_timestamp(), 'YYYY') || '-' || lpad(seq_num::text, 4, '0');
  initial_status := case when target_assigned_to is not null and target_scheduled_for is not null then 'scheduled' else 'pending_scheduling' end;

  insert into public.gts_os_service_requests (
    organization_id, customer_id, location_id, ticket_number, subject, title, description,
    severity, site_address, assigned_to, scheduled_for, is_warranty, billable, status,
    poc_name, poc_phone, poc_email, access_instructions, internal_notes, tasks
  ) values (
    target_organization_id, target_customer_id, target_location_id, generated_ticket,
    trim(target_title), trim(target_title), coalesce(trim(target_description), ''),
    target_severity, v_eff_address,
    target_assigned_to, target_scheduled_for, coalesce(target_is_warranty, false), coalesce(target_billable, true), initial_status,
    v_poc->>'name', v_poc->>'phone', v_poc->>'email', v_eff_access, coalesce(trim(target_internal_notes), ''), v_clean_tasks
  ) returning id into new_id;

  if target_assigned_to is not null then
    perform gts_field_private.notify_user(
      target_organization_id, target_assigned_to, 'service_call',
      'New Service Call: ' || generated_ticket,
      trim(target_title) || ' · ' || v_eff_address || case when target_scheduled_for is not null then ' · Scheduled ' || target_scheduled_for::text else '' end,
      '/workspace'
    );
  end if;

  return jsonb_build_object(
    'service_request_id', new_id,
    'ticket_number', generated_ticket,
    'status', initial_status,
    'site_address', v_eff_address,
    'poc_name', v_poc->>'name',
    'poc_phone', v_poc->>'phone',
    'poc_email', v_poc->>'email',
    'tasks', v_clean_tasks
  );
end;
$$;

revoke all on function public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean, text, text, text, text, text, text[]) from public, anon;
grant execute on function public.gts_os_create_service_call(uuid, uuid, text, text, text, text, uuid, uuid, date, boolean, boolean, text, text, text, text, text, text[]) to authenticated;

-- 8. UPDATE PROPOSAL CREATION & PROJECT CONVERSION WITH COHERENT POC & READINESS
drop function if exists public.gts_os_create_proposal(
  uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[]
);
drop function if exists public.gts_os_create_proposal(
  uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[], text, text, text, text
);

create or replace function public.gts_os_create_proposal(
  target_organization_id uuid,
  target_customer_id uuid,
  target_estimate_number text,
  target_title text,
  target_site_name text,
  target_site_location text,
  target_scope text default '',
  target_entry_mode text default 'pdf_upload',
  target_service_categories text[] default array['general_service']::text[],
  target_revenue_classification text default 'services',
  target_pricing_mode text default 'lump_sum',
  target_subtotal_cents integer default 0,
  target_tax_treatment text default 'taxable',
  target_tax_rate_bps integer default 0,
  target_tax_cents integer default 0,
  target_billing_terms text default 'Single payment upon completion',
  target_milestones jsonb default '[]'::jsonb,
  target_line_items jsonb default '[]'::jsonb,
  target_site_plan_required boolean default false,
  target_internal_notes text default '',
  target_initial_status text default 'draft',
  target_primary_location_id uuid default null,
  target_location_ids uuid[] default null,
  target_poc_name text default '',
  target_poc_phone text default '',
  target_poc_email text default '',
  target_access_instructions text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_num text := upper(trim(coalesce(target_estimate_number, '')));
  clean_title text := trim(coalesce(target_title, ''));
  clean_status text := lower(trim(coalesce(target_initial_status, 'draft')));
  clean_mode text := lower(trim(coalesce(target_entry_mode, 'pdf_upload')));
  clean_pricing text := lower(trim(coalesce(target_pricing_mode, 'lump_sum')));
  clean_tax_treatment text := lower(trim(coalesce(target_tax_treatment, 'taxable')));
  effective_categories text[];
  computed_subtotal integer := 0;
  computed_tax integer := 0;
  computed_total integer := 0;
  normalized_milestones jsonb := '[]'::jsonb;
  milestone_sum integer := 0;
  m_item jsonb;
  l_item jsonb;
  new_estimate_id uuid;
  v_effective_loc_ids uuid[] := '{}'::uuid[];
  v_primary_loc public.gts_os_customer_locations%rowtype;
  v_cust public.gts_os_customers%rowtype;
  v_valid_loc_count integer := 0;
  v_effective_site_name text;
  v_effective_site_location text;
  v_eff_access text := trim(coalesce(target_access_instructions, ''));
  v_layers jsonb := '[]'::jsonb;
  v_poc jsonb;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']) then
    raise exception 'Only authorized commercial staff can create proposals' using errcode = '42501';
  end if;

  if clean_status not in ('draft', 'submitted') then
    raise exception 'New proposals must start in draft or submitted status (cannot be pre-approved)' using errcode = '23514';
  end if;

  if clean_mode not in ('pdf_upload', 'manual') then
    raise exception 'Invalid proposal entry mode' using errcode = '23514';
  end if;

  if clean_pricing not in ('lump_sum', 'itemized') then
    raise exception 'Invalid pricing mode' using errcode = '23514';
  end if;

  if clean_tax_treatment not in ('taxable', 'tax_exempt', 'custom') then
    raise exception 'Invalid tax treatment' using errcode = '23514';
  end if;

  if length(clean_num) < 2 or length(clean_num) > 40 then
    raise exception 'Proposal reference number must be between 2 and 40 characters' using errcode = '23514';
  end if;

  if not gts_field_private.is_meaningful_text(clean_title, 2) then
    raise exception 'Proposal title is required' using errcode = '23514';
  end if;

  select * into v_cust
  from public.gts_os_customers c
  where c.id = target_customer_id
    and c.organization_id = target_organization_id
    and c.status = 'active';

  if not found then
    raise exception 'Active customer not found in the active organization' using errcode = '42501';
  end if;

  if target_primary_location_id is not null then
    select * into v_primary_loc
    from public.gts_os_customer_locations
    where id = target_primary_location_id
      and organization_id = target_organization_id
      and customer_id = target_customer_id
      and active = true;

    if not found then
      raise exception 'Selected primary site location does not belong to the chosen customer account' using errcode = '42501';
    end if;
  end if;

  if target_location_ids is not null and array_length(target_location_ids, 1) > 0 then
    select array_agg(distinct lid) into v_effective_loc_ids
    from unnest(target_location_ids) as lid
    where lid is not null;

    select count(*) into v_valid_loc_count
    from public.gts_os_customer_locations
    where id = any(v_effective_loc_ids)
      and organization_id = target_organization_id
      and customer_id = target_customer_id
      and active = true;

    if v_valid_loc_count <> coalesce(array_length(v_effective_loc_ids, 1), 0) then
      raise exception 'All selected proposal locations must belong to the chosen customer account' using errcode = '42501';
    end if;
  end if;

  if target_primary_location_id is not null and not (target_primary_location_id = any(v_effective_loc_ids)) then
    v_effective_loc_ids := array_prepend(target_primary_location_id, v_effective_loc_ids);
  end if;

  v_effective_site_name := coalesce(
    nullif(trim(target_site_name), ''),
    nullif(trim(v_primary_loc.label), ''),
    clean_title
  );
  v_effective_site_location := coalesce(
    nullif(trim(target_site_location), ''),
    nullif(trim(concat_ws(', ', nullif(trim(v_primary_loc.address), ''), nullif(trim(v_primary_loc.city), ''), nullif(trim(v_primary_loc.state), ''), nullif(trim(v_primary_loc.postal_code), ''))), ''),
    nullif(trim(v_cust.billing_address), ''),
    ''
  );

  v_layers := jsonb_build_array(
    jsonb_build_object('name', coalesce(target_poc_name, ''), 'phone', coalesce(target_poc_phone, ''), 'email', coalesce(target_poc_email, ''), 'source', 'explicit'),
    jsonb_build_object('name', coalesce(v_primary_loc.site_contact_name, ''), 'phone', coalesce(v_primary_loc.site_contact_phone, ''), 'email', coalesce(v_primary_loc.site_contact_email, ''), 'source', 'location'),
    jsonb_build_object('name', coalesce(v_cust.contact_name, ''), 'phone', coalesce(v_cust.contact_phone, ''), 'email', coalesce(v_cust.contact_email, ''), 'source', 'customer')
  );
  v_poc := gts_field_private.resolve_coherent_contact(v_layers);

  if length(v_eff_access) = 0 and v_primary_loc.id is not null then
    v_eff_access := trim(coalesce(nullif(trim(v_primary_loc.access_instructions), ''), v_primary_loc.site_notes, ''));
  end if;

  if clean_status = 'submitted' then
    if not gts_field_private.is_meaningful_text(v_effective_site_location, 4) then
      raise exception 'Physical service location or address is required for a formal proposal' using errcode = '23514';
    end if;
    if not coalesce((v_poc->>'complete')::boolean, false) then
      raise exception 'Complete point of contact (name + phone or email) is required for a formal proposal' using errcode = '23514';
    end if;
    if not gts_field_private.is_meaningful_text(target_scope, 4) then
      raise exception 'Meaningful scope of work is required for a formal proposal' using errcode = '23514';
    end if;
  end if;

  effective_categories := coalesce(target_service_categories, array['general_service']::text[]);
  if array_length(effective_categories, 1) is null or array_length(effective_categories, 1) = 0 then
    effective_categories := array['general_service']::text[];
  end if;

  if clean_pricing = 'itemized' then
    if jsonb_typeof(target_line_items) <> 'array' or jsonb_array_length(target_line_items) = 0 then
      raise exception 'Itemized proposals require at least one line item' using errcode = '23514';
    end if;
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      computed_subtotal := computed_subtotal + round(
        greatest(0.01, coalesce((l_item->>'quantity')::numeric, 1)) * greatest(0, coalesce((l_item->>'unit_price_cents')::integer, 0))
      )::integer;
    end loop;
  else
    computed_subtotal := coalesce(target_subtotal_cents, 0);
  end if;

  if computed_subtotal <= 0 then
    raise exception 'Proposal subtotal must be greater than $0.00' using errcode = '23514';
  end if;

  if clean_tax_treatment = 'tax_exempt' then
    computed_tax := 0;
  elsif clean_tax_treatment = 'custom' then
    computed_tax := greatest(0, coalesce(target_tax_cents, 0));
  else
    if coalesce(target_tax_cents, 0) > 0 then
      computed_tax := target_tax_cents;
    else
      computed_tax := round((computed_subtotal::numeric * greatest(0, coalesce(target_tax_rate_bps, 0))::numeric) / 10000.0)::integer;
    end if;
  end if;

  computed_total := computed_subtotal + computed_tax;

  if jsonb_typeof(target_milestones) = 'array' and jsonb_array_length(target_milestones) > 0 then
    for m_item in select * from jsonb_array_elements(target_milestones) loop
      if coalesce((m_item->>'amount_cents')::integer, 0) <= 0 then
        raise exception 'Every billing milestone must have an amount greater than $0.00' using errcode = '23514';
      end if;
      milestone_sum := milestone_sum + (m_item->>'amount_cents')::integer;
      normalized_milestones := normalized_milestones || jsonb_build_array(jsonb_build_object(
        'id', coalesce(nullif(trim(m_item->>'id'), ''), 'ms-' || (jsonb_array_length(normalized_milestones) + 1)::text),
        'label', coalesce(nullif(trim(m_item->>'label'), ''), 'Milestone ' || (jsonb_array_length(normalized_milestones) + 1)::text),
        'amount_cents', (m_item->>'amount_cents')::integer,
        'requires_ops_approval', coalesce((m_item->>'requires_ops_approval')::boolean, false)
      ));
    end loop;
    if milestone_sum <> computed_subtotal and milestone_sum <> computed_total then
      raise exception 'Billing milestones ($%) must equal proposal subtotal ($%) or total ($%)',
        round(milestone_sum / 100.0, 2), round(computed_subtotal / 100.0, 2), round(computed_total / 100.0, 2)
        using errcode = '23514';
    end if;
  else
    normalized_milestones := jsonb_build_array(
      jsonb_build_object(
        'id', 'final-completion',
        'label', coalesce(nullif(trim(target_billing_terms), ''), 'Single payment upon completion'),
        'amount_cents', computed_subtotal,
        'requires_ops_approval', true
      )
    );
  end if;

  insert into public.gts_os_estimates (
    organization_id, customer_id, estimate_number, title, site_name, site_location, scope,
    entry_mode, service_categories, revenue_classification, pricing_mode,
    subtotal_cents, tax_treatment, tax_rate_bps, tax_cents, total_cents,
    billing_terms, milestones, site_plan_required, internal_notes, status,
    primary_location_id, location_ids,
    poc_name, poc_phone, poc_email, access_instructions
  ) values (
    target_organization_id, target_customer_id, clean_num, clean_title,
    v_effective_site_name, v_effective_site_location, coalesce(trim(target_scope), ''),
    clean_mode, effective_categories, coalesce(nullif(trim(target_revenue_classification), ''), 'services'), clean_pricing,
    computed_subtotal, clean_tax_treatment, greatest(0, coalesce(target_tax_rate_bps, 0)), computed_tax, computed_total,
    coalesce(nullif(trim(target_billing_terms), ''), 'Single payment upon completion'),
    normalized_milestones, coalesce(target_site_plan_required, false), coalesce(trim(target_internal_notes), ''), clean_status,
    target_primary_location_id, v_effective_loc_ids,
    coalesce(v_poc->>'name', ''), coalesce(v_poc->>'phone', ''), coalesce(v_poc->>'email', ''), v_eff_access
  ) returning id into new_estimate_id;

  if clean_pricing = 'itemized' then
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      insert into public.gts_os_estimate_lines (
        organization_id, estimate_id, category, description, quantity, unit_price_cents, cost_unit_cents, taxable
      ) values (
        target_organization_id, new_estimate_id,
        case when (l_item->>'category') in ('hardware', 'labor', 'cabling', 'service') then (l_item->>'category') else 'service' end,
        coalesce(nullif(trim(l_item->>'description'), ''), 'Service Item'),
        greatest(0.01, coalesce((l_item->>'quantity')::numeric, 1)),
        greatest(0, coalesce((l_item->>'unit_price_cents')::integer, 0)),
        greatest(0, coalesce((l_item->>'cost_unit_cents')::integer, 0)),
        coalesce((l_item->>'taxable')::boolean, true)
      );
    end loop;
  end if;

  return jsonb_build_object(
    'estimate_id', new_estimate_id,
    'estimate_number', clean_num,
    'status', clean_status,
    'subtotal_cents', computed_subtotal,
    'tax_cents', computed_tax,
    'total_cents', computed_total,
    'primary_location_id', target_primary_location_id,
    'location_ids', v_effective_loc_ids,
    'poc_name', coalesce(v_poc->>'name', ''),
    'poc_phone', coalesce(v_poc->>'phone', ''),
    'poc_email', coalesce(v_poc->>'email', '')
  );
end;
$$;

revoke all on function public.gts_os_create_proposal(uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[], text, text, text, text) from public, anon;
grant execute on function public.gts_os_create_proposal(uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[], text, text, text, text) to authenticated;

-- Carry coherent POC & access instructions into projects and work orders on conversion
create or replace function public.gts_os_convert_estimate_to_project(
  target_organization_id uuid,
  target_estimate_id uuid,
  work_order_code text,
  assigned_to uuid default null,
  scheduled_for date default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  est public.gts_os_estimates%rowtype;
  v_loc public.gts_os_customer_locations%rowtype;
  v_cust public.gts_os_customers%rowtype;
  existing_project public.gts_os_projects%rowtype;
  computed_base_cents integer := 0;
  clean_code text := upper(trim(coalesce(work_order_code, '')));
  new_work_order_id uuid;
  new_project_id uuid;
  effective_milestones jsonb;
  wf_requires_devices boolean := false;
  wf_requires_coverage boolean := false;
  wf_requires_plan boolean := false;
  wf_snapshot jsonb;
  v_poc jsonb;
  v_access text;
  v_eff_site_location text;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager']) then
    raise exception 'Only an admin or project manager can convert a proposal to a project' using errcode = '42501';
  end if;

  if length(clean_code) < 2 or length(clean_code) > 40 then
    raise exception 'Provide a work order code between 2 and 40 characters' using errcode = '23514';
  end if;

  select * into est
  from public.gts_os_estimates
  where id = target_estimate_id
    and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Proposal not found inside the active organization' using errcode = '42501';
  end if;

  select * into existing_project
  from public.gts_os_projects
  where estimate_id = est.id
    and organization_id = target_organization_id
  limit 1;

  if found then
    return jsonb_build_object(
      'project_id', existing_project.id,
      'work_order_id', existing_project.work_order_id,
      'project_code', existing_project.project_code,
      'contract_base_cents', existing_project.contract_base_cents,
      'workflow_snapshot', existing_project.workflow_snapshot,
      'primary_location_id', existing_project.primary_location_id,
      'location_ids', existing_project.location_ids,
      'idempotent_replay', true
    );
  end if;

  if est.status not in ('accepted', 'approved') then
    raise exception 'Proposal must be accepted before project conversion (current status: %)', est.status using errcode = '23514';
  end if;

  if assigned_to is not null and not exists (
    select 1 from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.user_id = assigned_to
      and m.active
  ) then
    raise exception 'Assigned team member must be an active member of this organization' using errcode = '42501';
  end if;

  select coalesce(sum(round(l.quantity * l.unit_price_cents))::integer, 0)
    into computed_base_cents
  from public.gts_os_estimate_lines l
  where l.estimate_id = est.id
    and l.organization_id = target_organization_id;

  if computed_base_cents <= 0 then
    computed_base_cents := coalesce(est.subtotal_cents, 0);
  end if;

  if computed_base_cents <= 0 then
    raise exception 'Proposal must have a positive contract subtotal or line items before conversion' using errcode = '23514';
  end if;

  if est.primary_location_id is not null then
    select * into v_loc from public.gts_os_customer_locations where id = est.primary_location_id and organization_id = target_organization_id;
  end if;
  select * into v_cust from public.gts_os_customers where id = est.customer_id and organization_id = target_organization_id;

  v_poc := gts_field_private.resolve_coherent_contact(jsonb_build_array(
    jsonb_build_object('name', coalesce(est.poc_name, ''), 'phone', coalesce(est.poc_phone, ''), 'email', coalesce(est.poc_email, ''), 'source', 'explicit'),
    jsonb_build_object('name', coalesce(v_loc.site_contact_name, ''), 'phone', coalesce(v_loc.site_contact_phone, ''), 'email', coalesce(v_loc.site_contact_email, ''), 'source', 'location'),
    jsonb_build_object('name', coalesce(v_cust.contact_name, ''), 'phone', coalesce(v_cust.contact_phone, ''), 'email', coalesce(v_cust.contact_email, ''), 'source', 'customer')
  ));
  v_access := coalesce(nullif(trim(est.access_instructions), ''), nullif(trim(v_loc.access_instructions), ''), nullif(trim(v_loc.site_notes), ''), '');
  v_eff_site_location := coalesce(
    nullif(trim(est.site_location), ''),
    nullif(trim(concat_ws(', ', nullif(trim(v_loc.address), ''), nullif(trim(v_loc.city), ''), nullif(trim(v_loc.state), ''), nullif(trim(v_loc.postal_code), ''))), ''),
    nullif(trim(v_cust.billing_address), ''),
    ''
  );

  perform public.gts_os_ensure_default_service_templates(target_organization_id);

  select
    coalesce(bool_or(t.requires_devices), false),
    coalesce(bool_or(t.requires_coverage_photos), false),
    coalesce(bool_or(t.requires_site_plan), false)
  into wf_requires_devices, wf_requires_coverage, wf_requires_plan
  from public.gts_os_service_templates t
  where t.organization_id = target_organization_id
    and t.code = any(coalesce(est.service_categories, array['general_service']::text[]))
    and t.active;

  wf_requires_plan := wf_requires_plan or coalesce(est.site_plan_required, false);

  wf_snapshot := jsonb_build_object(
    'service_categories', coalesce(est.service_categories, array['general_service']::text[]),
    'requires_devices', wf_requires_devices,
    'requires_coverage_photos', wf_requires_coverage,
    'requires_site_plan', wf_requires_plan,
    'snapshotted_at', clock_timestamp()
  );

  effective_milestones := case
    when jsonb_typeof(est.milestones) = 'array' and jsonb_array_length(est.milestones) > 0 then est.milestones
    else jsonb_build_array(
      jsonb_build_object('id', 'deposit-50', 'label', '50% Project Deposit', 'amount_cents', floor(computed_base_cents / 2.0)::integer, 'requires_ops_approval', false),
      jsonb_build_object('id', 'final-50', 'label', '50% Final Completion', 'amount_cents', computed_base_cents - floor(computed_base_cents / 2.0)::integer, 'requires_ops_approval', true)
    )
  end;

  insert into public.gts_field_work_orders (
    organization_id, code, site_name, site_location, scope,
    assigned_to, scheduled_for, site_plan_required, status,
    poc_name, poc_phone, poc_email, access_instructions
  ) values (
    target_organization_id, clean_code,
    coalesce(nullif(trim(est.site_name), ''), nullif(trim(est.title), ''), clean_code),
    coalesce(nullif(v_eff_site_location, ''), 'Address pending'),
    coalesce(nullif(trim(est.scope), ''), est.title),
    assigned_to, scheduled_for, wf_requires_plan, 'active',
    coalesce(v_poc->>'name', ''), coalesce(v_poc->>'phone', ''), coalesce(v_poc->>'email', ''), v_access
  ) returning id into new_work_order_id;

  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, work_order_id, project_code,
    status, contract_base_cents, tax_rate_bps, milestones,
    service_categories, revenue_classification, workflow_snapshot,
    primary_location_id, location_ids,
    poc_name, poc_phone, poc_email, access_instructions
  ) values (
    target_organization_id, est.customer_id, est.id, new_work_order_id, clean_code,
    case when assigned_to is not null then 'scheduled' else 'planning' end,
    computed_base_cents, est.tax_rate_bps, effective_milestones,
    coalesce(est.service_categories, array['general_service']::text[]),
    coalesce(est.revenue_classification, 'services'),
    wf_snapshot,
    est.primary_location_id,
    coalesce(est.location_ids, '{}'::uuid[]),
    coalesce(v_poc->>'name', ''), coalesce(v_poc->>'phone', ''), coalesce(v_poc->>'email', ''), v_access
  ) returning id into new_project_id;

  update public.gts_os_estimates
  set status = 'converted', updated_at = now()
  where id = est.id and organization_id = target_organization_id;

  return jsonb_build_object(
    'project_id', new_project_id,
    'work_order_id', new_work_order_id,
    'project_code', clean_code,
    'contract_base_cents', computed_base_cents,
    'workflow_snapshot', wf_snapshot,
    'primary_location_id', est.primary_location_id,
    'location_ids', coalesce(est.location_ids, '{}'::uuid[]),
    'poc_name', coalesce(v_poc->>'name', ''),
    'poc_phone', coalesce(v_poc->>'phone', ''),
    'poc_email', coalesce(v_poc->>'email', ''),
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) from public, anon;
grant execute on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) to authenticated;

-- 9. UPDATE SHIFT SCHEDULING, UPDATING & DUPLICATION RPCS (P1 #6 TICKET TASKS + P1 #7 EXACT NOTIFICATIONS)
drop function if exists public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[]);
drop function if exists public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[], text, text, text, text, text, text);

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
  target_notes text default '',
  target_assignment_group_id uuid default null,
  target_tasks text[] default null,
  target_site_address text default '',
  target_poc_name text default '',
  target_poc_phone text default '',
  target_poc_email text default '',
  target_scope_summary text default '',
  target_access_instructions text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  u_id uuid;
  emp_id uuid;
  d date;
  v_recurrence_id uuid := gen_random_uuid();
  v_day_group_id uuid;
  v_group_ids uuid[] := '{}'::uuid[];
  v_created_user_ids uuid[] := '{}'::uuid[];
  v_group_ref public.gts_os_shifts%rowtype;
  created_count integer := 0;
  v_day_created integer := 0;
  conflicts jsonb := '[]'::jsonb;
  effective_code text;
  v_effective_tasks text[] := target_tasks;
  v_task_text text;
  v_sort integer;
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

  if target_assignment_group_id is not null then
    if target_start_date <> target_end_date then
      raise exception 'Joining an existing assignment_group_id requires a single shift date' using errcode = '22023';
    end if;

    select * into v_group_ref
    from public.gts_os_shifts s
    where s.organization_id = target_organization_id
      and s.assignment_group_id = target_assignment_group_id
      and s.status not in ('called_out', 'cancelled', 'completed')
    order by s.created_at asc
    limit 1
    for update;

    if not found then
      raise exception 'Assignment group does not exist in active organization or is no longer eligible for modification' using errcode = '23514';
    end if;

    if v_group_ref.shift_date <> target_start_date
       or left(v_group_ref.start_time, 5) <> left(target_start_time, 5)
       or left(v_group_ref.end_time, 5) <> left(target_end_time, 5)
       or v_group_ref.project_id is distinct from target_project_id
       or v_group_ref.service_request_id is distinct from target_service_request_id
       or (target_location_id is not null and v_group_ref.location_id is distinct from target_location_id) then
      raise exception 'Incompatible assignment_group_id: date, timing, project/service call, or location does not match existing crew shift' using errcode = '23514';
    end if;
  end if;

  -- P1 #6: Inherit structured tasks from linked service ticket when no shift-specific tasks were supplied
  if (v_effective_tasks is null or coalesce(array_length(v_effective_tasks, 1), 0) = 0)
     and target_service_request_id is not null then
    select array_agg(elem::text)
    into v_effective_tasks
    from public.gts_os_service_requests sr,
         lateral jsonb_array_elements_text(coalesce(sr.tasks, '[]'::jsonb)) as elem
    where sr.id = target_service_request_id
      and sr.organization_id = target_organization_id;
  end if;

  effective_code := coalesce(
    nullif(trim(target_label), ''),
    (select p.project_code from public.gts_os_projects p where p.id = target_project_id and p.organization_id = target_organization_id),
    (select s.ticket_number from public.gts_os_service_requests s where s.id = target_service_request_id and s.organization_id = target_organization_id),
    upper(target_assignment_type)
  );

  -- Defer shift readiness check until shift tasks are inserted in this same transaction
  set constraints public.trg_guard_shift_readiness_deferred deferred;

  d := target_start_date;
  while d <= target_end_date loop
    if target_assignment_group_id is not null then
      v_day_group_id := target_assignment_group_id;
    else
      v_day_group_id := gen_random_uuid();
    end if;
    v_day_created := 0;

    foreach u_id in array target_user_ids loop
      emp_id := gts_field_private.ensure_os_employee(target_organization_id, u_id);

      if exists (
        select 1 from public.gts_os_leave_requests lr
        where lr.organization_id = target_organization_id
          and lr.employee_id = emp_id
          and lr.status = 'approved'
          and d between lr.start_date and lr.end_date
      ) then
        conflicts := conflicts || jsonb_build_object('user_id', u_id, 'date', d, 'reason', 'Approved time off');
      elsif exists (
        select 1 from public.gts_os_employee_availability av
        where av.organization_id = target_organization_id
          and av.user_id = u_id
          and av.unavailable_date = d
          and (av.all_day = true or (av.start_time < target_end_time and av.end_time > target_start_time))
      ) then
        conflicts := conflicts || jsonb_build_object('user_id', u_id, 'date', d, 'reason', 'Employee unavailable');
      elsif target_assignment_group_id is not null and exists (
        select 1 from public.gts_os_shifts s
        where s.organization_id = target_organization_id
          and s.assignment_group_id = target_assignment_group_id
          and s.employee_id = emp_id
          and s.status not in ('called_out', 'cancelled')
      ) then
        conflicts := conflicts || jsonb_build_object('user_id', u_id, 'date', d, 'reason', 'Already assigned to this crew shift');
      else
        insert into public.gts_os_shifts (
          organization_id, employee_id, project_id, service_request_id, location_id, work_order_code,
          shift_date, start_time, end_time, zone_label, status,
          assignment_type, confirmation_status, crew_label, recurrence_group_id, assignment_group_id, notes,
          site_address, poc_name, poc_phone, poc_email, scope_summary, access_instructions
        ) values (
          target_organization_id, emp_id, target_project_id, target_service_request_id,
          coalesce(target_location_id, v_group_ref.location_id), effective_code,
          d, target_start_time, target_end_time, coalesce(trim(target_crew_label), ''), 'scheduled',
          target_assignment_type, target_confirmation_status, coalesce(trim(target_crew_label), ''),
          v_recurrence_id, v_day_group_id, coalesce(trim(target_notes), ''),
          coalesce(nullif(trim(target_site_address), ''), v_group_ref.site_address, ''),
          coalesce(nullif(trim(target_poc_name), ''), v_group_ref.poc_name, ''),
          coalesce(nullif(trim(target_poc_phone), ''), v_group_ref.poc_phone, ''),
          coalesce(nullif(trim(target_poc_email), ''), v_group_ref.poc_email, ''),
          coalesce(nullif(trim(target_scope_summary), ''), v_group_ref.scope_summary, ''),
          coalesce(nullif(trim(target_access_instructions), ''), v_group_ref.access_instructions, '')
        );
        created_count := created_count + 1;
        v_day_created := v_day_created + 1;
        if not (u_id = any(v_created_user_ids)) then
          v_created_user_ids := array_append(v_created_user_ids, u_id);
        end if;
      end if;
    end loop;

    if v_day_created > 0 then
      v_group_ids := array_append(v_group_ids, v_day_group_id);
      if target_assignment_group_id is null and v_effective_tasks is not null and coalesce(array_length(v_effective_tasks, 1), 0) > 0 then
        v_sort := 0;
        foreach v_task_text in array v_effective_tasks loop
          if gts_field_private.is_meaningful_text(v_task_text, 2) then
            insert into public.gts_os_shift_tasks (
              organization_id, assignment_group_id, description, sort_order, created_by_user_id
            ) values (
              target_organization_id, v_day_group_id, left(trim(v_task_text), 500), v_sort, v_uid
            );
            v_sort := v_sort + 1;
          end if;
        end loop;
      end if;
    end if;

    d := d + 1;
  end loop;

  -- Force deferred readiness constraint check NOW before sending any dispatch notifications
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  -- P1 #7: Notify ONLY employees for whom a published shift was actually created
  if lower(trim(coalesce(target_confirmation_status, 'confirmed'))) = 'confirmed'
     and lower(trim(coalesce(target_assignment_type, 'project'))) <> 'tentative'
     and coalesce(array_length(v_created_user_ids, 1), 0) > 0 then
    foreach u_id in array v_created_user_ids loop
      perform gts_field_private.notify_user(
        target_organization_id, u_id, 'schedule',
        'Published Assignment: ' || effective_code,
        'Scheduled ' || target_start_date::text ||
          case when target_end_date > target_start_date then ' to ' || target_end_date::text else '' end ||
          ' (' || target_start_time || '–' || target_end_time || '). Open workspace for site address, contact & tasks.',
        '/workspace'
      );
    end loop;
  end if;

  return jsonb_build_object(
    'recurrence_group_id', v_recurrence_id,
    'assignment_group_id', coalesce(v_group_ids[1], v_recurrence_id),
    'assignment_group_ids', v_group_ids,
    'created_count', created_count,
    'notified_user_ids', v_created_user_ids,
    'conflicts', conflicts
  );
end;
$$;

revoke all on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[], text, text, text, text, text, text) from public, anon;
grant execute on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[], text, text, text, text, text, text) to authenticated;

-- Update gts_os_update_shift_assignment: verify readiness before notifying on publication or reassignment
drop function if exists public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text);
drop function if exists public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text, text, text, text, text, text, text);

create or replace function public.gts_os_update_shift_assignment(
  target_organization_id uuid,
  target_shift_id uuid,
  target_user_id uuid default null,
  target_shift_date date default null,
  target_start_time text default null,
  target_end_time text default null,
  target_confirmation_status text default null,
  target_work_order_code text default null,
  target_site_address text default null,
  target_poc_name text default null,
  target_poc_phone text default null,
  target_poc_email text default null,
  target_scope_summary text default null,
  target_access_instructions text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_shift public.gts_os_shifts%rowtype;
  v_emp_id uuid;
  v_emp_user_id uuid;
  v_next_conf text;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','service_manager']) then
    raise exception 'Not authorized to modify company schedules' using errcode = '42501';
  end if;

  select * into v_shift
  from public.gts_os_shifts
  where id = target_shift_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;

  v_emp_id := v_shift.employee_id;
  if target_user_id is not null then
    select id into v_emp_id
    from public.gts_os_employees
    where organization_id = target_organization_id and user_id = target_user_id and active = true
    limit 1;
    if v_emp_id is null then
      raise exception 'Target technician is not an active employee in this organization' using errcode = '22023';
    end if;
  end if;

  v_next_conf := coalesce(nullif(trim(target_confirmation_status), ''), v_shift.confirmation_status);

  update public.gts_os_shifts
  set employee_id = v_emp_id,
      shift_date = coalesce(target_shift_date, shift_date),
      start_time = coalesce(nullif(trim(target_start_time), ''), start_time),
      end_time = coalesce(nullif(trim(target_end_time), ''), end_time),
      confirmation_status = v_next_conf,
      work_order_code = coalesce(nullif(trim(target_work_order_code), ''), work_order_code),
      site_address = coalesce(target_site_address, site_address),
      poc_name = coalesce(target_poc_name, poc_name),
      poc_phone = coalesce(target_poc_phone, poc_phone),
      poc_email = coalesce(target_poc_email, poc_email),
      scope_summary = coalesce(target_scope_summary, scope_summary),
      access_instructions = coalesce(target_access_instructions, access_instructions)
  where id = target_shift_id and organization_id = target_organization_id;

  set constraints public.trg_guard_shift_readiness_deferred immediate;

  -- Notify technician on tentative->confirmed publication or reassignment of a published shift
  if v_next_conf = 'confirmed' and (v_shift.confirmation_status <> 'confirmed' or v_emp_id <> v_shift.employee_id) then
    select e.user_id into v_emp_user_id from public.gts_os_employees e where e.id = v_emp_id and e.organization_id = target_organization_id;
    if v_emp_user_id is not null then
      perform gts_field_private.notify_user(
        target_organization_id, v_emp_user_id, 'schedule',
        'Published Assignment: ' || coalesce(nullif(trim(target_work_order_code), ''), v_shift.work_order_code),
        'Scheduled for ' || coalesce(target_shift_date, v_shift.shift_date)::text || '. Open workspace for full site details & tasks.',
        '/workspace'
      );
    end if;
  end if;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift', target_shift_id, v_uid, 'shift_updated',
    jsonb_build_object('shift_id', target_shift_id, 'employee_id', v_emp_id, 'shift_date', coalesce(target_shift_date, v_shift.shift_date), 'confirmation_status', v_next_conf)
  );

  return jsonb_build_object('shift_id', target_shift_id, 'employee_id', v_emp_id, 'shift_date', coalesce(target_shift_date, v_shift.shift_date), 'confirmation_status', v_next_conf);
end;
$$;

revoke all on function public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text, text, text, text, text, text, text) from public, anon;
grant execute on function public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text, text, text, text, text, text, text) to authenticated;

-- Update gts_os_bulk_duplicate_shifts: zero GUC flags; copies tasks in same tx before deferred constraint check
create or replace function public.gts_os_bulk_duplicate_shifts(
  target_organization_id uuid,
  target_source_shift_id uuid,
  target_dates date[],
  target_user_ids uuid[],
  target_confirmation_status text default 'tentative'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.gts_os_shifts%rowtype;
  v_day date;
  v_target_uid uuid;
  v_emp_id uuid;
  v_day_group_id uuid;
  v_group_ids uuid[] := '{}'::uuid[];
  v_created_count integer := 0;
  v_conflict_count integer := 0;
  v_tasks_copied integer := 0;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','service_manager']) then
    raise exception 'Not authorized to duplicate company schedules' using errcode = '42501';
  end if;

  if coalesce(array_length(target_dates, 1), 0) = 0 or coalesce(array_length(target_user_ids, 1), 0) = 0 then
    raise exception 'At least one target date and one technician are required' using errcode = '22023';
  end if;

  select * into v_src
  from public.gts_os_shifts
  where id = target_source_shift_id and organization_id = target_organization_id;

  if not found then
    raise exception 'Source shift not found' using errcode = 'P0002';
  end if;

  set constraints public.trg_guard_shift_readiness_deferred deferred;

  foreach v_day in array target_dates loop
    v_day_group_id := gen_random_uuid();
    v_group_ids := array_append(v_group_ids, v_day_group_id);

    foreach v_target_uid in array target_user_ids loop
      select id into v_emp_id
      from public.gts_os_employees
      where organization_id = target_organization_id and user_id = v_target_uid and active = true
      limit 1;

      if v_emp_id is null then
        v_emp_id := gts_field_private.ensure_os_employee(target_organization_id, v_target_uid);
      end if;

      if exists (
        select 1 from public.gts_os_shifts
        where organization_id = target_organization_id
          and employee_id = v_emp_id
          and shift_date = v_day
          and status not in ('called_out', 'cancelled')
          and start_time < v_src.end_time
          and end_time > v_src.start_time
      ) or exists (
        select 1 from public.gts_os_leave_requests
        where organization_id = target_organization_id
          and employee_id = v_emp_id
          and status = 'approved'
          and v_day between start_date and end_date
      ) then
        v_conflict_count := v_conflict_count + 1;
      end if;

      insert into public.gts_os_shifts (
        organization_id, employee_id, project_id, service_request_id, location_id, work_order_code,
        shift_date, start_time, end_time, zone_label, status,
        assignment_type, confirmation_status, crew_label, notes, assignment_group_id,
        site_address, poc_name, poc_phone, poc_email, scope_summary, access_instructions
      ) values (
        target_organization_id, v_emp_id, v_src.project_id, v_src.service_request_id, v_src.location_id, v_src.work_order_code,
        v_day, v_src.start_time, v_src.end_time, v_src.zone_label, 'scheduled',
        coalesce(v_src.assignment_type, 'project'),
        coalesce(nullif(trim(target_confirmation_status), ''), 'tentative'),
        coalesce(v_src.crew_label, ''), coalesce(v_src.notes, ''),
        v_day_group_id,
        coalesce(v_src.site_address, ''), coalesce(v_src.poc_name, ''), coalesce(v_src.poc_phone, ''),
        coalesce(v_src.poc_email, ''), coalesce(v_src.scope_summary, ''), coalesce(v_src.access_instructions, '')
      );
      v_created_count := v_created_count + 1;
    end loop;

    if v_src.assignment_group_id is not null then
      insert into public.gts_os_shift_tasks (
        organization_id, assignment_group_id, description, sort_order,
        is_completed, completed_at, completed_by_user_id, completed_by_employee_id, completed_by_name,
        created_by_user_id
      )
      select
        target_organization_id, v_day_group_id, t.description, t.sort_order,
        false, null, null, null, '',
        v_uid
      from public.gts_os_shift_tasks t
      where t.organization_id = target_organization_id
        and t.assignment_group_id = v_src.assignment_group_id
        and not t.is_archived
      order by t.sort_order asc, t.created_at asc;

      v_tasks_copied := v_tasks_copied + (
        select count(*) from public.gts_os_shift_tasks
        where organization_id = target_organization_id and assignment_group_id = v_day_group_id
      );
    end if;
  end loop;

  set constraints public.trg_guard_shift_readiness_deferred immediate;

  return jsonb_build_object(
    'created_count', v_created_count,
    'conflict_count', v_conflict_count,
    'assignment_group_id', v_group_ids[1],
    'assignment_group_ids', v_group_ids,
    'tasks_copied', v_tasks_copied
  );
end;
$$;

revoke all on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) from public, anon;
grant execute on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) to authenticated;

-- 10. P0 #1: FAIL-CLOSED TECHNICIAN DISPATCH FEED (EXPLICIT MANAGER VS TECHNICIAN BRANCHES)
create or replace function public.gts_os_technician_dispatch_feed(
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
  v_is_manager boolean := false;
  v_emp_id uuid;
  v_items jsonb;
begin
  if v_uid is null or not gts_field_private.is_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;

  v_is_manager := gts_field_private.has_os_role(
    target_organization_id,
    array['admin', 'executive', 'project_manager', 'service_manager', 'account_manager', 'billing_manager']
  );

  if not v_is_manager then
    select e.id into v_emp_id
    from public.gts_os_employees e
    where e.organization_id = target_organization_id
      and e.user_id = v_uid
      and e.active = true
    limit 1;

    if v_emp_id is null then
      raise exception 'Active employee association required for technician dispatch access' using errcode = '42501';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'assignment_group_id', s.assignment_group_id,
    'work_order_code', s.work_order_code,
    'shift_date', s.shift_date,
    'start_time', s.start_time,
    'end_time', s.end_time,
    'assignment_type', s.assignment_type,
    'confirmation_status', s.confirmation_status,
    'status', s.status,
    'crew_label', s.crew_label,
    'customer_name', coalesce(c_sr.name, c_p.name, c_l.name, ''),
    'site_name', coalesce(l.label, wo.site_name, sr.title, s.work_order_code),
    'site_address', coalesce(
      nullif(trim(s.site_address), ''),
      nullif(trim(sr.site_address), ''),
      nullif(trim(wo.site_location), ''),
      nullif(trim(concat_ws(', ', nullif(trim(l.address), ''), nullif(trim(l.city), ''), nullif(trim(l.state), ''), nullif(trim(l.postal_code), ''))), ''),
      ''
    ),
    'poc_name', coalesce(poc->>'name', ''),
    'poc_phone', coalesce(poc->>'phone', ''),
    'poc_email', coalesce(poc->>'email', ''),
    'scope_summary', coalesce(
      nullif(trim(s.scope_summary), ''),
      nullif(trim(sr.description), ''),
      nullif(trim(wo.scope), ''),
      nullif(trim(s.notes), ''),
      ''
    ),
    'access_instructions', coalesce(
      nullif(trim(s.access_instructions), ''),
      nullif(trim(sr.access_instructions), ''),
      nullif(trim(wo.access_instructions), ''),
      nullif(trim(p.access_instructions), ''),
      nullif(trim(l.access_instructions), ''),
      nullif(trim(l.site_notes), ''),
      ''
    ),
    'priority', coalesce(sr.severity, 'routine')
  ) order by s.shift_date asc, s.start_time asc), '[]'::jsonb)
  into v_items
  from public.gts_os_shifts s
  left join public.gts_os_projects p on p.id = s.project_id and p.organization_id = target_organization_id
  left join public.gts_field_work_orders wo on wo.id = p.work_order_id and wo.organization_id = target_organization_id
  left join public.gts_os_service_requests sr on sr.id = s.service_request_id and sr.organization_id = target_organization_id
  left join public.gts_os_customer_locations l on l.id = coalesce(s.location_id, sr.location_id, p.primary_location_id) and l.organization_id = target_organization_id
  left join public.gts_os_customers c_sr on c_sr.id = sr.customer_id and c_sr.organization_id = target_organization_id
  left join public.gts_os_customers c_p on c_p.id = p.customer_id and c_p.organization_id = target_organization_id
  left join public.gts_os_customers c_l on c_l.id = l.customer_id and c_l.organization_id = target_organization_id
  cross join lateral (
    select gts_field_private.resolve_coherent_contact(jsonb_build_array(
      jsonb_build_object('name', coalesce(s.poc_name, ''), 'phone', coalesce(s.poc_phone, ''), 'email', coalesce(s.poc_email, ''), 'source', 'explicit'),
      jsonb_build_object('name', coalesce(sr.poc_name, ''), 'phone', coalesce(sr.poc_phone, ''), 'email', coalesce(sr.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(wo.poc_name, ''), 'phone', coalesce(wo.poc_phone, ''), 'email', coalesce(wo.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(p.poc_name, ''), 'phone', coalesce(p.poc_phone, ''), 'email', coalesce(p.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(l.site_contact_name, ''), 'phone', coalesce(l.site_contact_phone, ''), 'email', coalesce(l.site_contact_email, ''), 'source', 'location'),
      jsonb_build_object('name', coalesce(c_sr.contact_name, c_p.contact_name, c_l.contact_name, ''), 'phone', coalesce(c_sr.contact_phone, c_p.contact_phone, c_l.contact_phone, ''), 'email', coalesce(c_sr.contact_email, c_p.contact_email, c_l.contact_email, ''), 'source', 'customer')
    )) as poc
  ) resolved_poc
  where s.organization_id = target_organization_id
    and s.confirmation_status = 'confirmed'
    and s.assignment_type <> 'tentative'
    and s.status not in ('called_out', 'cancelled')
    and (v_is_manager or s.employee_id = v_emp_id);

  return jsonb_build_object('shifts', v_items);
end;
$$;

revoke all on function public.gts_os_technician_dispatch_feed(uuid) from public, anon;
grant execute on function public.gts_os_technician_dispatch_feed(uuid) to authenticated;

-- 13. CLIENT PORTAL SERVICE REQUEST INTAKE COMPATIBILITY
-- Fixes legacy omission of NOT NULL subject and invalid 'standard' severity in gts_os_client_submit_service_request,
-- while populating coherent POC and location address when available so portal requests integrate with operational readiness.
create or replace function public.gts_os_client_submit_service_request(
  target_title text,
  target_description text,
  target_site_address text default '',
  target_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_portal public.gts_os_client_portal_users%rowtype;
  v_loc public.gts_os_customer_locations%rowtype;
  v_cust public.gts_os_customers%rowtype;
  v_eff_address text := trim(coalesce(target_site_address, ''));
  v_poc jsonb;
  v_ticket text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_portal
  from public.gts_os_client_portal_users
  where user_id = v_uid and active = true
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No active client portal access' using errcode = '42501';
  end if;

  if length(trim(coalesce(target_title, ''))) < 3 then
    raise exception 'Service request title is required' using errcode = '23514';
  end if;

  select * into v_cust
  from public.gts_os_customers
  where id = v_portal.customer_id
    and organization_id = v_portal.organization_id;

  if target_location_id is not null then
    select * into v_loc
    from public.gts_os_customer_locations
    where id = target_location_id
      and customer_id = v_portal.customer_id
      and organization_id = v_portal.organization_id
      and active = true;
    if not found then
      raise exception 'Location does not belong to your customer account' using errcode = '42501';
    end if;
    if coalesce(array_length(v_portal.location_ids, 1), 0) > 0 and not (target_location_id = any(v_portal.location_ids)) then
      raise exception 'Not authorized for this service location' using errcode = '42501';
    end if;
    if length(v_eff_address) = 0 then
      v_eff_address := trim(concat_ws(', ', nullif(trim(v_loc.address), ''), nullif(trim(v_loc.city), ''), nullif(trim(v_loc.state), ''), nullif(trim(v_loc.postal_code), '')));
    end if;
  end if;

  v_poc := gts_field_private.resolve_coherent_contact(jsonb_build_array(
    jsonb_build_object(
      'name', coalesce(v_loc.site_contact_name, ''),
      'phone', coalesce(v_loc.site_contact_phone, ''),
      'email', coalesce(v_loc.site_contact_email, ''),
      'source', 'location'
    ),
    jsonb_build_object(
      'name', coalesce(v_cust.contact_name, ''),
      'phone', coalesce(v_cust.contact_phone, ''),
      'email', coalesce(v_cust.contact_email, ''),
      'source', 'customer'
    )
  ));

  v_ticket := 'SVC-' || to_char(clock_timestamp(), 'YYYY') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.gts_os_service_requests (
    organization_id, customer_id, location_id, ticket_number,
    subject, title, description, severity, site_address, status,
    poc_name, poc_phone, poc_email
  ) values (
    v_portal.organization_id, v_portal.customer_id, target_location_id, v_ticket,
    trim(target_title), trim(target_title), trim(coalesce(target_description, '')), 'routine', v_eff_address, 'open',
    coalesce(v_poc->>'name', ''), coalesce(v_poc->>'phone', ''), coalesce(v_poc->>'email', '')
  )
  returning id into v_id;

  return jsonb_build_object('service_request_id', v_id, 'ticket_number', v_ticket);
end;
$$;

revoke all on function public.gts_os_client_submit_service_request(text, text, text, uuid) from public, anon;
grant execute on function public.gts_os_client_submit_service_request(text, text, text, uuid) to authenticated;
