-- ============================================================================
-- PROJECT OMEGA — REQ-CL-09 (Customer Account Lifecycle & Restructuring)
--               & REQ-CL-10 (Interactive Shift Tasks & Crew Completion Tracking)
-- Additive, idempotent, recoverable migration (Migration #17)
-- ============================================================================

-- ============================================================================
-- PART A: REQ-CL-09 — CUSTOMER ACCOUNT LIFECYCLE & RESTRUCTURING
-- ============================================================================

alter table public.gts_os_customers
  add column if not exists status text not null default 'active'
    check (status in ('active', 'archived', 'merged')),
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users(id) on delete set null,
  add column if not exists archive_reason text not null default '',
  add column if not exists merged_into_customer_id uuid references public.gts_os_customers(id) on delete set null,
  add column if not exists merged_at timestamptz,
  add column if not exists merged_by uuid references auth.users(id) on delete set null,
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists version integer not null default 1;

create index if not exists idx_gts_os_customers_org_status
  on public.gts_os_customers (organization_id, status, name);

create or replace function gts_field_private.guard_customer_merge_target()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.merged_into_customer_id is not null then
    if new.merged_into_customer_id = new.id then
      raise exception 'A customer cannot be merged into itself' using errcode = '23514';
    end if;
    if not exists (
      select 1 from public.gts_os_customers c
      where c.id = new.merged_into_customer_id
        and c.organization_id = new.organization_id
    ) then
      raise exception 'Destination customer must belong to the same organization' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_customer_merge_target on public.gts_os_customers;
create trigger trg_guard_customer_merge_target
  before insert or update on public.gts_os_customers
  for each row execute function gts_field_private.guard_customer_merge_target();

-- Harden customer RLS: replace broad `for all` with explicit insert/update;
-- disallow direct DELETE so deletion MUST pass server-side dependency checks.
drop policy if exists os_customers_write on public.gts_os_customers;
drop policy if exists os_customers_insert on public.gts_os_customers;
create policy os_customers_insert on public.gts_os_customers for insert to authenticated
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']));

drop policy if exists os_customers_update on public.gts_os_customers;
create policy os_customers_update on public.gts_os_customers for update to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']));

-- Auditable Customer Restructuring Ledger (idempotency + traceability)
create table if not exists public.gts_os_customer_restructures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  source_customer_id uuid not null references public.gts_os_customers(id),
  destination_customer_id uuid not null references public.gts_os_customers(id),
  idempotency_key text not null check (length(trim(idempotency_key)) between 4 and 120),
  status text not null default 'completed' check (status in ('completed', 'partial_blocked')),
  summary jsonb not null default '{}'::jsonb,
  portal_review_required boolean not null default false,
  executed_by uuid references auth.users(id) on delete set null,
  executed_at timestamptz not null default now(),
  unique (organization_id, idempotency_key)
);

alter table public.gts_os_customer_restructures enable row level security;
revoke all on public.gts_os_customer_restructures from public, anon;
grant select on public.gts_os_customer_restructures to authenticated;
drop policy if exists os_customer_restructures_select on public.gts_os_customer_restructures;
create policy os_customer_restructures_select on public.gts_os_customer_restructures for select to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']));

-- 1. Authoritative server-side customer dependency & lifecycle impact inspection
create or replace function public.gts_os_customer_lifecycle_impact(
  target_organization_id uuid,
  target_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_customer public.gts_os_customers%rowtype;
  v_locations int := 0;
  v_contacts int := 0;
  v_proposals int := 0;
  v_accepted_proposals int := 0;
  v_projects int := 0;
  v_active_projects int := 0;
  v_service_requests int := 0;
  v_open_service_requests int := 0;
  v_invoices int := 0;
  v_open_invoices int := 0;
  v_outstanding_cents bigint := 0;
  v_payments int := 0;
  v_opportunities int := 0;
  v_installed_assets int := 0;
  v_communications int := 0;
  v_service_agreements int := 0;
  v_portal_users int := 0;
  v_child_customers int := 0;
  v_active_shifts int := 0;
  v_total_dependencies int := 0;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']) then
    raise exception 'Not authorized to inspect customer lifecycle dependencies' using errcode = '42501';
  end if;

  select * into v_customer
  from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = 'P0002';
  end if;

  select count(*) into v_locations from public.gts_os_customer_locations where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_contacts from public.gts_os_customer_contacts where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*), count(*) filter (where status in ('accepted', 'converted')) into v_proposals, v_accepted_proposals
    from public.gts_os_estimates where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*), count(*) filter (where status not in ('closed', 'completed', 'cancelled')) into v_projects, v_active_projects
    from public.gts_os_projects where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*), count(*) filter (where status not in ('closed', 'completed', 'resolved', 'cancelled')) into v_service_requests, v_open_service_requests
    from public.gts_os_service_requests where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*), count(*) filter (where status not in ('paid', 'void') and balance_cents > 0), coalesce(sum(balance_cents) filter (where status not in ('paid', 'void')), 0)
    into v_invoices, v_open_invoices, v_outstanding_cents
    from public.gts_os_invoices where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_payments from public.gts_os_payments where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_opportunities from public.gts_os_opportunities where organization_id = target_organization_id and (customer_id = target_customer_id or converted_customer_id = target_customer_id);
  select count(*) into v_installed_assets from public.gts_os_warranties where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_communications from public.gts_os_communications where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_service_agreements from public.gts_os_service_agreements where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_portal_users from public.gts_os_client_portal_users where organization_id = target_organization_id and customer_id = target_customer_id;
  select count(*) into v_child_customers from public.gts_os_customers where organization_id = target_organization_id and parent_customer_id = target_customer_id;

  select count(*) into v_active_shifts
  from public.gts_os_shifts s
  where s.organization_id = target_organization_id
    and s.status in ('scheduled', 'in_progress')
    and s.shift_date >= current_date
    and (
      s.project_id in (select id from public.gts_os_projects where organization_id = target_organization_id and customer_id = target_customer_id)
      or s.service_request_id in (select id from public.gts_os_service_requests where organization_id = target_organization_id and customer_id = target_customer_id)
      or s.location_id in (select id from public.gts_os_customer_locations where organization_id = target_organization_id and customer_id = target_customer_id)
    );

  v_total_dependencies := v_locations + v_contacts + v_proposals + v_projects + v_service_requests +
    v_invoices + v_payments + v_opportunities + v_installed_assets + v_communications +
    v_service_agreements + v_portal_users + v_child_customers;

  return jsonb_build_object(
    'customer_id', v_customer.id,
    'status', v_customer.status,
    'version', v_customer.version,
    'locations', v_locations,
    'contacts', v_contacts,
    'proposals', v_proposals,
    'accepted_proposals', v_accepted_proposals,
    'projects', v_projects,
    'active_projects', v_active_projects,
    'service_requests', v_service_requests,
    'open_service_requests', v_open_service_requests,
    'invoices', v_invoices,
    'open_invoices', v_open_invoices,
    'outstanding_cents', v_outstanding_cents,
    'payments', v_payments,
    'opportunities', v_opportunities,
    'installed_assets', v_installed_assets,
    'communications', v_communications,
    'service_agreements', v_service_agreements,
    'portal_users', v_portal_users,
    'child_customers', v_child_customers,
    'active_shifts', v_active_shifts,
    'total_dependencies', v_total_dependencies,
    'can_delete', (v_total_dependencies = 0),
    'has_active_operations', (v_active_projects > 0 or v_open_service_requests > 0 or v_active_shifts > 0 or v_open_invoices > 0)
  );
end;
$$;

revoke all on function public.gts_os_customer_lifecycle_impact(uuid, uuid) from public, anon;
grant execute on function public.gts_os_customer_lifecycle_impact(uuid, uuid) to authenticated;

-- 2. Edit customer metadata without altering customer ID or historical contracts
create or replace function public.gts_os_update_customer(
  target_organization_id uuid,
  target_customer_id uuid,
  target_name text,
  target_contact_name text default null,
  target_contact_email text default null,
  target_billing_address text default null,
  target_payment_terms text default null,
  target_tax_exempt boolean default null,
  target_account_tier text default null,
  target_master_agreement_ref text default null,
  target_expected_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.gts_os_customers%rowtype;
  v_updated public.gts_os_customers%rowtype;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager', 'account_manager']) then
    raise exception 'Not authorized to edit customer details' using errcode = '42501';
  end if;

  select * into v_existing
  from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = 'P0002';
  end if;

  if v_existing.status = 'merged' then
    raise exception 'Merged customer records are read-only; edit the master account instead' using errcode = '23514';
  end if;

  if target_expected_version is not null and v_existing.version <> target_expected_version then
    raise exception 'Customer record was updated by another user; refresh and try again' using errcode = '40001';
  end if;

  if length(trim(coalesce(target_name, ''))) < 2 then
    raise exception 'Customer company name must be at least 2 characters' using errcode = '22023';
  end if;

  update public.gts_os_customers
  set
    name = trim(target_name),
    contact_name = coalesce(nullif(trim(target_contact_name), ''), contact_name),
    contact_email = coalesce(nullif(trim(target_contact_email), ''), contact_email),
    billing_address = coalesce(nullif(trim(target_billing_address), ''), billing_address),
    payment_terms = coalesce(nullif(trim(target_payment_terms), ''), payment_terms),
    tax_exempt = coalesce(target_tax_exempt, tax_exempt),
    account_tier = coalesce(nullif(trim(target_account_tier), ''), account_tier),
    master_agreement_ref = coalesce(trim(target_master_agreement_ref), master_agreement_ref),
    updated_at = now(),
    version = version + 1
  where id = target_customer_id and organization_id = target_organization_id
  returning * into v_updated;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_customer_id, v_uid, 'customer_updated',
    jsonb_build_object(
      'previous_name', v_existing.name,
      'new_name', v_updated.name,
      'account_tier', v_updated.account_tier,
      'version', v_updated.version
    )
  );

  return to_jsonb(v_updated);
end;
$$;

revoke all on function public.gts_os_update_customer(uuid, uuid, text, text, text, text, text, boolean, text, text, integer) from public, anon;
grant execute on function public.gts_os_update_customer(uuid, uuid, text, text, text, text, text, boolean, text, text, integer) to authenticated;

-- 3. Archive customer (preferred removal mechanism; preserves all operational & financial history)
create or replace function public.gts_os_archive_customer(
  target_organization_id uuid,
  target_customer_id uuid,
  target_reason text default '',
  allow_with_active_ops boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_customer public.gts_os_customers%rowtype;
  v_impact jsonb;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive']) then
    raise exception 'Only administrators or executives can archive customer accounts' using errcode = '42501';
  end if;

  select * into v_customer
  from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = 'P0002';
  end if;

  if v_customer.status = 'merged' then
    raise exception 'Customer is already merged into another account' using errcode = '23514';
  end if;

  v_impact := public.gts_os_customer_lifecycle_impact(target_organization_id, target_customer_id);

  if coalesce((v_impact->>'has_active_operations')::boolean, false) and not coalesce(allow_with_active_ops, false) then
    raise exception 'Customer has active projects, open service calls, upcoming shifts, or unpaid invoices; review impact and confirm archival' using errcode = '23514';
  end if;

  update public.gts_os_customers
  set
    status = 'archived',
    archived_at = now(),
    archived_by = v_uid,
    archive_reason = coalesce(trim(target_reason), ''),
    updated_at = now(),
    version = version + 1
  where id = target_customer_id and organization_id = target_organization_id
  returning * into v_customer;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_customer_id, v_uid, 'customer_archived',
    jsonb_build_object('reason', v_customer.archive_reason, 'impact', v_impact)
  );

  return jsonb_build_object('customer', to_jsonb(v_customer), 'impact', v_impact);
end;
$$;

revoke all on function public.gts_os_archive_customer(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.gts_os_archive_customer(uuid, uuid, text, boolean) to authenticated;

-- 4. Restore archived customer
create or replace function public.gts_os_restore_customer(
  target_organization_id uuid,
  target_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_customer public.gts_os_customers%rowtype;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive']) then
    raise exception 'Only administrators or executives can restore archived customers' using errcode = '42501';
  end if;

  select * into v_customer
  from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = 'P0002';
  end if;

  if v_customer.status <> 'archived' then
    raise exception 'Only archived customers can be restored (current status: %)', v_customer.status using errcode = '23514';
  end if;

  update public.gts_os_customers
  set
    status = 'active',
    archived_at = null,
    archived_by = null,
    archive_reason = '',
    updated_at = now(),
    version = version + 1
  where id = target_customer_id and organization_id = target_organization_id
  returning * into v_customer;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_customer_id, v_uid, 'customer_restored',
    jsonb_build_object('version', v_customer.version)
  );

  return to_jsonb(v_customer);
end;
$$;

revoke all on function public.gts_os_restore_customer(uuid, uuid) from public, anon;
grant execute on function public.gts_os_restore_customer(uuid, uuid) to authenticated;

-- 5. Safe permanent deletion of genuinely unused customer records ONLY (zero force-delete bypass)
create or replace function public.gts_os_delete_unused_customer(
  target_organization_id uuid,
  target_customer_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_customer public.gts_os_customers%rowtype;
  v_impact jsonb;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive']) then
    raise exception 'Only administrators or executives can permanently delete unused customers' using errcode = '42501';
  end if;

  select * into v_customer
  from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Customer not found in active organization' using errcode = 'P0002';
  end if;

  v_impact := public.gts_os_customer_lifecycle_impact(target_organization_id, target_customer_id);

  if not coalesce((v_impact->>'can_delete')::boolean, false) then
    raise exception 'Cannot permanently delete customer: % linked record(s) exist. Archive or merge into a master customer account instead.',
      (v_impact->>'total_dependencies') using errcode = '23503';
  end if;

  delete from public.gts_os_customers
  where id = target_customer_id and organization_id = target_organization_id;

  -- Preserve non-PII deletion audit trail
  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_customer_id, v_uid, 'customer_deleted_unused',
    jsonb_build_object('account_tier', v_customer.account_tier, 'previous_status', v_customer.status)
  );

  return jsonb_build_object('deleted', true, 'customer_id', target_customer_id);
end;
$$;

revoke all on function public.gts_os_delete_unused_customer(uuid, uuid) from public, anon;
grant execute on function public.gts_os_delete_unused_customer(uuid, uuid) to authenticated;

-- 6. Transactional, Idempotent, Concurrency-Safe Customer Restructuring / Merge into Master Account
create or replace function public.gts_os_merge_customers(
  target_organization_id uuid,
  target_source_customer_id uuid,
  target_destination_customer_id uuid,
  target_idempotency_key text,
  target_location_resolution jsonb default '{}'::jsonb,
  target_reassign_financials boolean default false,
  target_expected_source_version integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing_run public.gts_os_customer_restructures%rowtype;
  v_src public.gts_os_customers%rowtype;
  v_dst public.gts_os_customers%rowtype;
  v_first_id uuid;
  v_second_id uuid;
  v_loc record;
  v_mapped_loc_id uuid;
  v_locs_moved int := 0;
  v_locs_merged int := 0;
  v_contacts_moved int := 0;
  v_projects_moved int := 0;
  v_proposals_moved int := 0;
  v_service_calls_moved int := 0;
  v_opportunities_moved int := 0;
  v_assets_moved int := 0;
  v_comms_moved int := 0;
  v_agreements_moved int := 0;
  v_blocked_accepted_proposals int := 0;
  v_blocked_invoices int := 0;
  v_blocked_payments int := 0;
  v_portal_users_json jsonb := '[]'::jsonb;
  v_portal_review_required boolean := false;
  v_status text := 'completed';
  v_summary jsonb;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive']) then
    raise exception 'Only administrators or executives can merge or restructure customer accounts' using errcode = '42501';
  end if;

  if target_source_customer_id = target_destination_customer_id then
    raise exception 'Source and destination customer accounts must be different' using errcode = '22023';
  end if;

  if length(trim(coalesce(target_idempotency_key, ''))) < 4 then
    raise exception 'A valid idempotency_key is required for customer restructuring' using errcode = '22023';
  end if;

  -- Idempotency check
  select * into v_existing_run
  from public.gts_os_customer_restructures
  where organization_id = target_organization_id
    and idempotency_key = trim(target_idempotency_key);

  if found then
    return jsonb_build_object(
      'idempotent_replay', true,
      'restructure_id', v_existing_run.id,
      'status', v_existing_run.status,
      'portal_review_required', v_existing_run.portal_review_required,
      'summary', v_existing_run.summary
    );
  end if;

  -- Deterministic lock ordering to prevent deadlocks under concurrent restructuring
  if target_source_customer_id < target_destination_customer_id then
    v_first_id := target_source_customer_id;
    v_second_id := target_destination_customer_id;
  else
    v_first_id := target_destination_customer_id;
    v_second_id := target_source_customer_id;
  end if;

  perform 1 from public.gts_os_customers where id = v_first_id and organization_id = target_organization_id for update;
  perform 1 from public.gts_os_customers where id = v_second_id and organization_id = target_organization_id for update;

  select * into v_src from public.gts_os_customers where id = target_source_customer_id and organization_id = target_organization_id;
  if not found then
    raise exception 'Source customer not found in active organization' using errcode = 'P0002';
  end if;

  select * into v_dst from public.gts_os_customers where id = target_destination_customer_id and organization_id = target_organization_id;
  if not found then
    raise exception 'Destination master customer not found in active organization' using errcode = 'P0002';
  end if;

  if v_src.status = 'merged' then
    raise exception 'Source customer has already been merged into another account' using errcode = '23514';
  end if;

  if v_dst.status <> 'active' then
    raise exception 'Destination master customer must be active (current status: %)', v_dst.status using errcode = '23514';
  end if;

  if target_expected_source_version is not null and v_src.version <> target_expected_source_version then
    raise exception 'Source customer changed concurrently; refresh preview before merging' using errcode = '40001';
  end if;

  -- 1. Resolve physical locations (either merge duplicate into existing destination location, or move under destination)
  for v_loc in
    select * from public.gts_os_customer_locations
    where organization_id = target_organization_id and customer_id = target_source_customer_id
  loop
    v_mapped_loc_id := nullif(trim(coalesce(target_location_resolution->>(v_loc.id::text), '')), '')::uuid;

    if v_mapped_loc_id is not null then
      if not exists (
        select 1 from public.gts_os_customer_locations
        where id = v_mapped_loc_id
          and organization_id = target_organization_id
          and customer_id = target_destination_customer_id
      ) then
        raise exception 'Target duplicate location % does not belong to destination customer', v_mapped_loc_id using errcode = '42501';
      end if;

      update public.gts_os_estimates set primary_location_id = v_mapped_loc_id
        where organization_id = target_organization_id and primary_location_id = v_loc.id;
      update public.gts_os_projects set primary_location_id = v_mapped_loc_id
        where organization_id = target_organization_id and primary_location_id = v_loc.id;
      update public.gts_os_service_requests set location_id = v_mapped_loc_id
        where organization_id = target_organization_id and location_id = v_loc.id;
      update public.gts_os_shifts set location_id = v_mapped_loc_id
        where organization_id = target_organization_id and location_id = v_loc.id;

      -- Deactivate superseded duplicate location rather than hard-deleting history
      update public.gts_os_customer_locations
      set active = false,
          site_notes = trim(coalesce(site_notes, '') || ' [Consolidated into location ' || v_mapped_loc_id::text || ']')
      where id = v_loc.id and organization_id = target_organization_id;

      v_locs_merged := v_locs_merged + 1;
    else
      update public.gts_os_customer_locations
      set customer_id = target_destination_customer_id,
          is_primary = false
      where id = v_loc.id and organization_id = target_organization_id;
      v_locs_moved := v_locs_moved + 1;
    end if;
  end loop;

  -- 2. Reassign contacts, opportunities, communications, installed assets, service agreements, service calls, projects
  update public.gts_os_customer_contacts set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_contacts_moved = row_count;

  update public.gts_os_opportunities set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_opportunities_moved = row_count;

  update public.gts_os_communications set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_comms_moved = row_count;

  update public.gts_os_warranties set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_assets_moved = row_count;

  update public.gts_os_service_agreements set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_agreements_moved = row_count;

  update public.gts_os_service_requests set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_service_calls_moved = row_count;

  update public.gts_os_projects set customer_id = target_destination_customer_id
    where organization_id = target_organization_id and customer_id = target_source_customer_id;
  get diagnostics v_projects_moved = row_count;

  -- 3. Proposals & Financial Attribution Protection:
  -- Unaccepted proposals always move cleanly. Accepted/converted proposals & issued invoices/payments
  -- preserve original legal entity attribution unless admin explicitly confirms same-legal-entity consolidation.
  update public.gts_os_estimates set customer_id = target_destination_customer_id
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and (target_reassign_financials = true or status not in ('accepted', 'converted'));
  get diagnostics v_proposals_moved = row_count;

  select count(*) into v_blocked_accepted_proposals
  from public.gts_os_estimates
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id
    and status in ('accepted', 'converted');

  select count(*) into v_blocked_invoices
  from public.gts_os_invoices
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id;

  select count(*) into v_blocked_payments
  from public.gts_os_payments
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id;

  if v_blocked_accepted_proposals > 0 or v_blocked_invoices > 0 or v_blocked_payments > 0 then
    v_status := 'partial_blocked';
  end if;

  -- 4. Portal Users Protection: NEVER silently transfer portal permissions across accounts
  select coalesce(jsonb_agg(jsonb_build_object(
    'portal_user_id', pu.id,
    'user_id', pu.user_id,
    'display_name', pu.display_name,
    'location_ids', pu.location_ids,
    'active', pu.active
  )), '[]'::jsonb)
  into v_portal_users_json
  from public.gts_os_client_portal_users pu
  where pu.organization_id = target_organization_id
    and pu.customer_id = target_source_customer_id
    and pu.active = true;

  v_portal_review_required := jsonb_array_length(v_portal_users_json) > 0;

  -- 5. Preserve source account as traceable merged/archived record (never silently delete)
  update public.gts_os_customers
  set
    status = 'merged',
    merged_into_customer_id = target_destination_customer_id,
    merged_at = now(),
    merged_by = v_uid,
    archived_at = coalesce(archived_at, now()),
    archived_by = coalesce(archived_by, v_uid),
    archive_reason = trim('Consolidated into master account: ' || v_dst.name),
    updated_at = now(),
    version = version + 1
  where id = target_source_customer_id and organization_id = target_organization_id;

  -- Promote destination to regional/national if it now has multiple active locations
  if (select count(*) from public.gts_os_customer_locations where organization_id = target_organization_id and customer_id = target_destination_customer_id and active = true) > 1
     and v_dst.account_tier = 'standard' then
    update public.gts_os_customers
    set account_tier = 'regional', updated_at = now(), version = version + 1
    where id = target_destination_customer_id and organization_id = target_organization_id;
  end if;

  v_summary := jsonb_build_object(
    'source_customer_id', target_source_customer_id,
    'source_name', v_src.name,
    'destination_customer_id', target_destination_customer_id,
    'destination_name', v_dst.name,
    'locations_moved', v_locs_moved,
    'locations_merged', v_locs_merged,
    'contacts_moved', v_contacts_moved,
    'projects_moved', v_projects_moved,
    'proposals_moved', v_proposals_moved,
    'service_calls_moved', v_service_calls_moved,
    'opportunities_moved', v_opportunities_moved,
    'assets_moved', v_assets_moved,
    'communications_moved', v_comms_moved,
    'service_agreements_moved', v_agreements_moved,
    'blocked_accepted_proposals', v_blocked_accepted_proposals,
    'blocked_invoices', v_blocked_invoices,
    'blocked_payments', v_blocked_payments,
    'financial_attribution_note', case
      when v_blocked_invoices > 0 or v_blocked_payments > 0 or v_blocked_accepted_proposals > 0
      then 'Historical invoices, payments, and/or locked contracts remain attributed to the preserved merged source record to protect legal billing audit history.'
      else 'All eligible records consolidated cleanly.'
    end,
    'portal_users_requiring_review', v_portal_users_json
  );

  insert into public.gts_os_customer_restructures (
    organization_id, source_customer_id, destination_customer_id,
    idempotency_key, status, summary, portal_review_required, executed_by
  ) values (
    target_organization_id, target_source_customer_id, target_destination_customer_id,
    trim(target_idempotency_key), v_status, v_summary, v_portal_review_required, v_uid
  )
  returning * into v_existing_run;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_destination_customer_id, v_uid, 'customer_merged',
    v_summary
  );

  return jsonb_build_object(
    'idempotent_replay', false,
    'restructure_id', v_existing_run.id,
    'status', v_status,
    'portal_review_required', v_portal_review_required,
    'summary', v_summary
  );
end;
$$;

revoke all on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer) from public, anon;
grant execute on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer) to authenticated;


-- ============================================================================
-- PART B: REQ-CL-10 — INTERACTIVE SHIFT TASKS & CREW COMPLETION TRACKING
-- ============================================================================

-- Guarantee every existing and future shift row has an authoritative assignment_group_id
update public.gts_os_shifts
set assignment_group_id = id
where assignment_group_id is null;

alter table public.gts_os_shifts
  alter column assignment_group_id set default gen_random_uuid();

-- Extend shift status check safely to include explicit 'cancelled' alongside 'called_out'
do $$
declare
  v_constraint_name text;
begin
  select conname into v_constraint_name
  from pg_constraint
  where conrelid = 'public.gts_os_shifts'::regclass
    and contype = 'c'
    and pg_get_constraintdef(oid) like '%called_out%';

  if v_constraint_name is not null then
    execute format('alter table public.gts_os_shifts drop constraint %I', v_constraint_name);
  end if;
end $$;

alter table public.gts_os_shifts
  add constraint gts_os_shifts_status_check
  check (status in ('scheduled', 'in_progress', 'completed', 'called_out', 'cancelled'));

-- Canonical Shared Shift Tasks Table (anchored on authoritative assignment_group_id)
create table if not exists public.gts_os_shift_tasks (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  assignment_group_id uuid not null,
  assigned_employee_id uuid references public.gts_os_employees(id) on delete set null,
  description text not null check (length(trim(description)) between 1 and 500),
  sort_order integer not null default 0,
  is_completed boolean not null default false,
  completed_at timestamptz,
  completed_by_user_id uuid references auth.users(id) on delete set null,
  completed_by_employee_id uuid references public.gts_os_employees(id) on delete set null,
  completed_by_name text not null default '',
  created_by_user_id uuid references auth.users(id) on delete set null,
  revision integer not null default 1,
  is_archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_gts_os_shift_tasks_group
  on public.gts_os_shift_tasks (organization_id, assignment_group_id, sort_order)
  where not is_archived;

create index if not exists idx_gts_os_shift_tasks_org
  on public.gts_os_shift_tasks (organization_id, created_at desc);

alter table public.gts_os_shift_tasks enable row level security;
revoke all on public.gts_os_shift_tasks from public, anon;
grant select on public.gts_os_shift_tasks to authenticated;

drop policy if exists os_shift_tasks_select on public.gts_os_shift_tasks;
create policy os_shift_tasks_select on public.gts_os_shift_tasks for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'service_manager'])
    or exists (
      select 1
      from public.gts_os_shifts s
      join public.gts_os_employees e on e.id = s.employee_id and e.organization_id = s.organization_id
      where s.organization_id = gts_os_shift_tasks.organization_id
        and s.assignment_group_id = gts_os_shift_tasks.assignment_group_id
        and e.user_id = auth.uid()
        and e.active = true
    )
  );

-- Drop the prior 14-param overload so callers with <= 14 args resolve unambiguously to the 16-param version
drop function if exists public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text);

-- Update gts_os_schedule_assignment_v2:
--   * Assign ONE shared assignment_group_id per day occurrence (so multi-tech crew on 1 day shares 1 checklist,
--     and multi-day creation gives each day its own independent assignment_group_id).
--   * Support joining an existing assignment_group_id when adding crew members without duplicating tasks.
--   * Support optional initial tasks text[] attached cleanly to each created occurrence.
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
  target_tasks text[] default null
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
  v_day_created int;
  v_group_ids uuid[] := '{}'::uuid[];
  created_count integer := 0;
  conflicts jsonb := '[]'::jsonb;
  effective_code text;
  v_task_text text;
  v_sort int;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'service_manager']) then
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

  d := target_start_date;
  while d <= target_end_date loop
    if target_assignment_group_id is not null and target_start_date = target_end_date then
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
      else
        insert into public.gts_os_shifts (
          organization_id, employee_id, project_id, service_request_id, location_id, work_order_code,
          shift_date, start_time, end_time, zone_label, status,
          assignment_type, confirmation_status, crew_label, recurrence_group_id, assignment_group_id, notes
        ) values (
          target_organization_id, emp_id, target_project_id, target_service_request_id, target_location_id, effective_code,
          d, target_start_time, target_end_time, coalesce(trim(target_crew_label), ''), 'scheduled',
          target_assignment_type, target_confirmation_status, coalesce(trim(target_crew_label), ''), v_recurrence_id, v_day_group_id, coalesce(trim(target_notes), '')
        );
        created_count := created_count + 1;
        v_day_created := v_day_created + 1;
      end if;
    end loop;

    if v_day_created > 0 then
      v_group_ids := array_append(v_group_ids, v_day_group_id);
      -- Attach initial tasks ONLY when creating a new occurrence (never duplicate when joining an existing crew group)
      if target_assignment_group_id is null and target_tasks is not null and array_length(target_tasks, 1) > 0 then
        v_sort := 0;
        foreach v_task_text in array target_tasks loop
          if length(trim(coalesce(v_task_text, ''))) > 0 then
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

  foreach u_id in array target_user_ids loop
    perform gts_field_private.notify_user(
      target_organization_id, u_id, 'schedule',
      'New Schedule Assignment: ' || effective_code,
      'You have been scheduled (' || target_confirmation_status || ') from ' || target_start_date::text || ' to ' || target_end_date::text || '.',
      '/workspace'
    );
  end loop;

  return jsonb_build_object(
    'recurrence_group_id', v_recurrence_id,
    'assignment_group_id', coalesce(v_group_ids[1], v_recurrence_id),
    'assignment_group_ids', v_group_ids,
    'created_count', created_count,
    'conflicts', conflicts
  );
end;
$$;

revoke all on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[]) from public, anon;
grant execute on function public.gts_os_schedule_assignment_v2(uuid, uuid[], date, date, text, text, text, text, uuid, uuid, uuid, text, text, text, uuid, text[]) to authenticated;

-- Update gts_os_bulk_duplicate_shifts:
--   * One independent assignment_group_id PER target day occurrence.
--   * Copies active task descriptions & order from source assignment_group_id, ALWAYS reset to incomplete
--     with zero copied completion timestamps, attribution, or task audit history.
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
        assignment_type, confirmation_status, crew_label, notes, assignment_group_id
      ) values (
        target_organization_id, v_emp_id, v_src.project_id, v_src.service_request_id, v_src.location_id, v_src.work_order_code,
        v_day, v_src.start_time, v_src.end_time, v_src.zone_label, 'scheduled',
        coalesce(v_src.assignment_type, 'project'),
        coalesce(nullif(trim(target_confirmation_status), ''), 'tentative'),
        coalesce(v_src.crew_label, ''), coalesce(v_src.notes, ''),
        v_day_group_id
      );
      v_created_count := v_created_count + 1;
    end loop;

    -- Copy task descriptions & sort_order ONCE per new day occurrence, strictly reset to incomplete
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

      v_tasks_copied := v_tasks_copied + (select count(*) from public.gts_os_shift_tasks where organization_id = target_organization_id and assignment_group_id = v_day_group_id and not is_archived);
    end if;
  end loop;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift', target_source_shift_id, v_uid, 'shifts_bulk_duplicated',
    jsonb_build_object(
      'assignment_group_ids', v_group_ids,
      'created_count', v_created_count,
      'conflict_count', v_conflict_count,
      'tasks_copied', v_tasks_copied
    )
  );

  return jsonb_build_object(
    'assignment_group_id', v_group_ids[1],
    'assignment_group_ids', v_group_ids,
    'created_count', v_created_count,
    'conflict_count', v_conflict_count,
    'tasks_copied', v_tasks_copied
  );
end;
$$;

revoke all on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) from public, anon;
grant execute on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) to authenticated;

-- Manager Task Management RPC: add, edit, reorder, remove (soft-archive completed tasks to preserve history)
create or replace function public.gts_os_upsert_shift_tasks(
  target_organization_id uuid,
  target_assignment_group_id uuid,
  target_tasks jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_active_shifts int := 0;
  v_item jsonb;
  v_task_id uuid;
  v_desc text;
  v_order int := 0;
  v_removed boolean;
  v_existing public.gts_os_shift_tasks%rowtype;
  v_result jsonb;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can manage shift task checklists' using errcode = '42501';
  end if;

  if jsonb_typeof(target_tasks) <> 'array' then
    raise exception 'target_tasks must be a JSON array' using errcode = '22023';
  end if;

  select count(*) into v_active_shifts
  from public.gts_os_shifts
  where organization_id = target_organization_id
    and assignment_group_id = target_assignment_group_id
    and status not in ('called_out', 'cancelled', 'completed');

  if v_active_shifts = 0 then
    raise exception 'Cannot modify tasks on a canceled, completed, or nonexistent shift' using errcode = '23514';
  end if;

  for v_item in select * from jsonb_array_elements(target_tasks) loop
    v_task_id := nullif(trim(coalesce(v_item->>'id', '')), '')::uuid;
    v_desc := trim(coalesce(v_item->>'description', ''));
    v_removed := coalesce((v_item->>'is_removed')::boolean, false);

    if v_task_id is not null then
      select * into v_existing
      from public.gts_os_shift_tasks
      where id = v_task_id
        and organization_id = target_organization_id
        and assignment_group_id = target_assignment_group_id
      for update;

      if not found then
        raise exception 'Task % not found in this shift group', v_task_id using errcode = 'P0002';
      end if;

      if v_removed then
        if v_existing.is_completed then
          -- Preserve completed work historical evidence via soft archive
          update public.gts_os_shift_tasks
          set is_archived = true, updated_at = now(), revision = revision + 1
          where id = v_task_id;
        else
          delete from public.gts_os_shift_tasks where id = v_task_id;
        end if;
      else
        if length(v_desc) = 0 then
          raise exception 'Task description cannot be empty' using errcode = '22023';
        end if;
        update public.gts_os_shift_tasks
        set
          description = left(v_desc, 500),
          sort_order = coalesce((v_item->>'sort_order')::int, v_order),
          updated_at = now(),
          revision = revision + 1
        where id = v_task_id;
        v_order := v_order + 1;
      end if;
    else
      if not v_removed and length(v_desc) > 0 then
        insert into public.gts_os_shift_tasks (
          organization_id, assignment_group_id, description, sort_order, created_by_user_id
        ) values (
          target_organization_id, target_assignment_group_id, left(v_desc, 500),
          coalesce((v_item->>'sort_order')::int, v_order), v_uid
        );
        v_order := v_order + 1;
      end if;
    end if;
  end loop;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift_group', target_assignment_group_id, v_uid, 'shift_tasks_updated',
    jsonb_build_object('active_task_count', (
      select count(*) from public.gts_os_shift_tasks
      where organization_id = target_organization_id and assignment_group_id = target_assignment_group_id and not is_archived
    ))
  );

  select coalesce(jsonb_agg(to_jsonb(t) order by t.sort_order asc, t.created_at asc), '[]'::jsonb)
  into v_result
  from public.gts_os_shift_tasks t
  where t.organization_id = target_organization_id
    and t.assignment_group_id = target_assignment_group_id
    and not t.is_archived;

  return v_result;
end;
$$;

revoke all on function public.gts_os_upsert_shift_tasks(uuid, uuid, jsonb) from public, anon;
grant execute on function public.gts_os_upsert_shift_tasks(uuid, uuid, jsonb) to authenticated;

-- Crew / Manager Task Completion Toggle RPC (server-derived attribution, idempotent, concurrency-safe)
create or replace function public.gts_os_toggle_shift_task(
  target_organization_id uuid,
  target_task_id uuid,
  target_completed boolean,
  target_expected_revision integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_task public.gts_os_shift_tasks%rowtype;
  v_is_manager boolean := false;
  v_emp_id uuid;
  v_display_name text := '';
  v_is_assigned boolean := false;
  v_active_shifts int := 0;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_task
  from public.gts_os_shift_tasks
  where id = target_task_id
    and organization_id = target_organization_id
    and not is_archived
  for update;

  if not found then
    raise exception 'Shift task not found in active organization' using errcode = 'P0002';
  end if;

  v_is_manager := gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'service_manager']);

  select e.id into v_emp_id
  from public.gts_os_employees e
  where e.organization_id = target_organization_id
    and e.user_id = v_uid
    and e.active = true
  limit 1;

  select coalesce(nullif(trim(m.display_name), ''), 'Team Member')
  into v_display_name
  from public.gts_field_members m
  where m.organization_id = target_organization_id
    and m.user_id = v_uid
  limit 1;

  if v_display_name is null or v_display_name = '' then
    v_display_name := 'Team Member';
  end if;

  -- Verify shift group is active (not fully canceled or completed/locked)
  select count(*) into v_active_shifts
  from public.gts_os_shifts s
  where s.organization_id = target_organization_id
    and s.assignment_group_id = v_task.assignment_group_id
    and s.status not in ('called_out', 'cancelled', 'completed');

  if v_active_shifts = 0 then
    raise exception 'Cannot update tasks on a canceled or locked shift' using errcode = '23514';
  end if;

  -- Verify active crew assignment if not a manager
  if not v_is_manager then
    select exists (
      select 1
      from public.gts_os_shifts s
      where s.organization_id = target_organization_id
        and s.assignment_group_id = v_task.assignment_group_id
        and s.employee_id = v_emp_id
        and s.status not in ('called_out', 'cancelled')
    ) into v_is_assigned;

    if not v_is_assigned then
      raise exception 'Not authorized: you are not assigned to this shift crew' using errcode = '42501';
    end if;

    -- Technicians may only uncheck their own accidental completion; managers may reopen any task
    if not target_completed and v_task.is_completed and v_task.completed_by_user_id is distinct from v_uid then
      raise exception 'Only the completing technician or a manager can reopen this completed task' using errcode = '42501';
    end if;
  end if;

  -- Idempotent simultaneous completion: never overwrite the first completing crew member's attribution
  if target_completed and v_task.is_completed then
    return jsonb_build_object(
      'task', to_jsonb(v_task),
      'already_completed', true
    );
  end if;

  if not target_completed and not v_task.is_completed then
    return jsonb_build_object(
      'task', to_jsonb(v_task),
      'already_completed', false
    );
  end if;

  if target_expected_revision is not null and v_task.revision <> target_expected_revision then
    raise exception 'Task was updated concurrently; refresh to see latest status' using errcode = '40001';
  end if;

  if target_completed then
    update public.gts_os_shift_tasks
    set
      is_completed = true,
      completed_at = now(),
      completed_by_user_id = v_uid,
      completed_by_employee_id = v_emp_id,
      completed_by_name = v_display_name,
      revision = revision + 1,
      updated_at = now()
    where id = target_task_id
    returning * into v_task;

    insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
    values (
      target_organization_id, 'shift_task', target_task_id, v_uid, 'shift_task_completed',
      jsonb_build_object(
        'assignment_group_id', v_task.assignment_group_id,
        'completed_by_name', v_display_name,
        'completed_by_employee_id', v_emp_id,
        'revision', v_task.revision
      )
    );
  else
    update public.gts_os_shift_tasks
    set
      is_completed = false,
      completed_at = null,
      completed_by_user_id = null,
      completed_by_employee_id = null,
      completed_by_name = '',
      revision = revision + 1,
      updated_at = now()
    where id = target_task_id
    returning * into v_task;

    insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
    values (
      target_organization_id, 'shift_task', target_task_id, v_uid, 'shift_task_reopened',
      jsonb_build_object(
        'assignment_group_id', v_task.assignment_group_id,
        'reopened_by_name', v_display_name,
        'revision', v_task.revision
      )
    );
  end if;

  return jsonb_build_object(
    'task', to_jsonb(v_task),
    'already_completed', false
  );
end;
$$;

revoke all on function public.gts_os_toggle_shift_task(uuid, uuid, boolean, integer) from public, anon;
grant execute on function public.gts_os_toggle_shift_task(uuid, uuid, boolean, integer) to authenticated;

-- Authorized Shift Cancellation RPC (preserves shift task completion history cleanly)
create or replace function public.gts_os_cancel_shift_assignment(
  target_organization_id uuid,
  target_shift_id uuid,
  target_scope text default 'single',
  target_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_shift public.gts_os_shifts%rowtype;
  v_canceled_count int := 0;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'service_manager']) then
    raise exception 'Only managers can cancel scheduled shifts' using errcode = '42501';
  end if;

  select * into v_shift
  from public.gts_os_shifts
  where id = target_shift_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Shift not found in active organization' using errcode = 'P0002';
  end if;

  if target_scope = 'crew' and v_shift.assignment_group_id is not null then
    update public.gts_os_shifts
    set status = 'cancelled',
        callout_reason = coalesce(nullif(trim(target_reason), ''), 'Canceled by management')
    where organization_id = target_organization_id
      and assignment_group_id = v_shift.assignment_group_id
      and status not in ('completed', 'cancelled');
    get diagnostics v_canceled_count = row_count;
  else
    update public.gts_os_shifts
    set status = 'cancelled',
        callout_reason = coalesce(nullif(trim(target_reason), ''), 'Canceled by management')
    where id = target_shift_id
      and organization_id = target_organization_id
      and status not in ('completed', 'cancelled');
    get diagnostics v_canceled_count = row_count;
  end if;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift', target_shift_id, v_uid, 'shift_cancelled',
    jsonb_build_object(
      'assignment_group_id', v_shift.assignment_group_id,
      'scope', target_scope,
      'canceled_count', v_canceled_count,
      'reason', coalesce(trim(target_reason), '')
    )
  );

  return jsonb_build_object(
    'canceled_count', v_canceled_count,
    'assignment_group_id', v_shift.assignment_group_id,
    'task_history_preserved', true
  );
end;
$$;

revoke all on function public.gts_os_cancel_shift_assignment(uuid, uuid, text, text) from public, anon;
grant execute on function public.gts_os_cancel_shift_assignment(uuid, uuid, text, text) to authenticated;
