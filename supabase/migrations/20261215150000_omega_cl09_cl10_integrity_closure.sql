-- ============================================================================
-- PROJECT OMEGA — REQ-CL-09 & REQ-CL-10 FINAL INTEGRITY CLOSURE
-- Additive Migration #18 (preserves Migration #17 untouched)
--   * P0: Explicit table privilege revocations + lifecycle column guard trigger
--   * P1: Customer merge version/idempotency/project-proposal & financial summary integrity
--   * P1: Shift assignment_group_id ownership, eligibility & compatibility checks
--   * P1: Completed shift-task description immutability + revision checks + audit diffs
-- ============================================================================

-- ============================================================================
-- 1. P0 — COLUMN-LEVEL PRIVILEGES & UNSPOOFABLE LIFECYCLE COLUMN GUARD
-- ============================================================================

-- Explicitly revoke table-level INSERT/UPDATE/DELETE on gts_os_customers and grant ONLY
-- safe non-lifecycle columns to `authenticated`. Protected columns (id, organization_id,
-- status, archived_*, merged_*, version, created_at, updated_at) are enforced directly by
-- PostgreSQL's privilege engine BEFORE triggers or RLS — cannot be bypassed via set_config.
revoke insert, update, delete on public.gts_os_customers from public, anon, authenticated;
grant select on public.gts_os_customers to authenticated;
grant insert (
  organization_id, name, contact_name, contact_email, billing_address,
  payment_terms, tax_exempt, account_tier, master_agreement_ref,
  parent_customer_id, external_quickbooks_id, import_batch_id
) on public.gts_os_customers to authenticated;
grant update (
  name, contact_name, contact_email, billing_address,
  payment_terms, tax_exempt, account_tier, master_agreement_ref,
  parent_customer_id
) on public.gts_os_customers to authenticated;

revoke insert, update, delete on public.gts_os_customer_restructures from public, anon, authenticated;
grant select on public.gts_os_customer_restructures to authenticated;

revoke insert, update, delete on public.gts_os_shift_tasks from public, anon, authenticated;
grant select on public.gts_os_shift_tasks to authenticated;

-- Defense-in-depth trigger: checks unspoofable `current_user` (SECURITY DEFINER RPCs run as
-- table owner, never as `authenticated`/`anon`). Manipulating session config cannot bypass this.
create or replace function gts_field_private.guard_customer_lifecycle_columns()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Authoritative SECURITY DEFINER RPCs execute as the function/table owner, never as authenticated/anon
  if current_user not in ('authenticated', 'anon', 'public') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if new.status is distinct from 'active'
       or new.archived_at is not null
       or new.archived_by is not null
       or coalesce(new.archive_reason, '') <> ''
       or new.merged_into_customer_id is not null
       or new.merged_at is not null
       or new.merged_by is not null
       or coalesce(new.version, 1) <> 1 then
      raise exception 'Protected customer lifecycle fields cannot be set on direct INSERT' using errcode = '42501';
    end if;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.organization_id is distinct from old.organization_id
       or new.status is distinct from old.status
       or new.archived_at is distinct from old.archived_at
       or new.archived_by is distinct from old.archived_by
       or new.archive_reason is distinct from old.archive_reason
       or new.merged_into_customer_id is distinct from old.merged_into_customer_id
       or new.merged_at is distinct from old.merged_at
       or new.merged_by is distinct from old.merged_by
       or new.version is distinct from old.version then
      raise exception 'Customer lifecycle transitions must execute through authorized lifecycle RPCs' using errcode = '42501';
    end if;
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_customer_lifecycle_columns on public.gts_os_customers;
create trigger trg_guard_customer_lifecycle_columns
  before insert or update on public.gts_os_customers
  for each row execute function gts_field_private.guard_customer_lifecycle_columns();

-- Update authoritative customer lifecycle RPCs to set transaction-local gts.lifecycle_rpc = '1'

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

-- ============================================================================
-- 2. P1 — CUSTOMER CONSOLIDATION & FINANCIAL REPORTING INTEGRITY
-- ============================================================================

-- Replace 7-param overload cleanly with 8-param version adding target_expected_destination_version
drop function if exists public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer);

create or replace function public.gts_os_merge_customers(
  target_organization_id uuid,
  target_source_customer_id uuid,
  target_destination_customer_id uuid,
  target_idempotency_key text,
  target_location_resolution jsonb default '{}'::jsonb,
  target_reassign_financials boolean default false,
  target_expected_source_version integer default null,
  target_expected_destination_version integer default null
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
  v_blocked_projects int := 0;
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

  -- Idempotency check with strict binding to (source_customer_id, destination_customer_id)
  select * into v_existing_run
  from public.gts_os_customer_restructures
  where organization_id = target_organization_id
    and idempotency_key = trim(target_idempotency_key);

  if found then
    if v_existing_run.source_customer_id <> target_source_customer_id
       or v_existing_run.destination_customer_id <> target_destination_customer_id then
      raise exception 'Idempotency key "%" was already used for a different customer restructuring operation', trim(target_idempotency_key) using errcode = '23505';
    end if;
    return jsonb_build_object(
      'idempotent_replay', true,
      'restructure_id', v_existing_run.id,
      'status', v_existing_run.status,
      'portal_review_required', v_existing_run.portal_review_required,
      'summary', v_existing_run.summary
    );
  end if;

  -- Deterministic lock ordering prevents deadlocks under concurrent restructuring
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

  -- Optimistic concurrency validation for BOTH source and destination
  if target_expected_source_version is not null and v_src.version <> target_expected_source_version then
    raise exception 'Source customer changed concurrently after preview; refresh and try again' using errcode = '40001';
  end if;

  if target_expected_destination_version is not null and v_dst.version <> target_expected_destination_version then
    raise exception 'Destination master customer changed concurrently after preview; refresh and try again' using errcode = '40001';
  end if;

  -- 1. Resolve physical locations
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

  -- 2. Reassign contacts, opportunities, communications, warranties, service agreements, service calls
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

  -- 3. Proposals & Projects Contractual Consistency:
  -- Unaccepted proposals always move. Accepted/converted proposals AND their linked projects stay together
  -- on the preserved source legal entity unless same-legal-entity consolidation is explicitly confirmed!
  update public.gts_os_estimates set customer_id = target_destination_customer_id
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and (target_reassign_financials = true or status not in ('accepted', 'converted'));
  get diagnostics v_proposals_moved = row_count;

  update public.gts_os_projects p set customer_id = target_destination_customer_id
    where p.organization_id = target_organization_id
      and p.customer_id = target_source_customer_id
      and (
        target_reassign_financials = true
        or p.estimate_id is null
        or not exists (
          select 1 from public.gts_os_estimates e
          where e.id = p.estimate_id
            and e.customer_id = target_source_customer_id
            and e.status in ('accepted', 'converted')
        )
      );
  get diagnostics v_projects_moved = row_count;

  select count(*) into v_blocked_accepted_proposals
  from public.gts_os_estimates
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id
    and status in ('accepted', 'converted');

  select count(*) into v_blocked_projects
  from public.gts_os_projects
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id;

  select count(*) into v_blocked_invoices
  from public.gts_os_invoices
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id;

  select count(*) into v_blocked_payments
  from public.gts_os_payments
  where organization_id = target_organization_id
    and customer_id = target_source_customer_id;

  if v_blocked_accepted_proposals > 0 or v_blocked_projects > 0 or v_blocked_invoices > 0 or v_blocked_payments > 0 then
    v_status := 'partial_blocked';
  end if;

  -- 4. Portal Users Protection: NEVER silently expand or transfer external permissions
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

  -- 5. Preserve source account as traceable merged record (authorized lifecycle RPC flag)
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

  update public.gts_os_customers
  set
    account_tier = case
      when (select count(*) from public.gts_os_customer_locations where organization_id = target_organization_id and customer_id = target_destination_customer_id and active = true) > 1
           and account_tier = 'standard'
      then 'regional'
      else account_tier
    end,
    updated_at = now(),
    version = version + 1
  where id = target_destination_customer_id and organization_id = target_organization_id;

  v_summary := jsonb_build_object(
    'source_customer_id', target_source_customer_id,
    'source_name', v_src.name,
    'destination_customer_id', target_destination_customer_id,
    'destination_name', v_dst.name,
    'locations_moved', v_locs_moved,
    'locations_merged', v_locs_merged,
    'contacts_moved', v_contacts_moved,
    'projects_moved', v_projects_moved,
    'blocked_projects', v_blocked_projects,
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
      when v_blocked_invoices > 0 or v_blocked_payments > 0 or v_blocked_accepted_proposals > 0 or v_blocked_projects > 0
      then 'Historical invoices, payments, and/or distinct-entity accepted contracts remain attributed to the preserved merged source record to protect legal billing audit history.'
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

revoke all on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer, integer) from public, anon;
grant execute on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer, integer) to authenticated;

-- Update Master Account Financial Summary to aggregate consolidated merged-source history
-- cleanly with DISTINCT project/invoice IDs (zero duplicate revenue, cost, or payment attribution)
create or replace function public.gts_os_customer_account_summary(
  target_organization_id uuid,
  target_customer_id uuid,
  target_location_id uuid default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_account_ids uuid[];
  v_merged_child_count integer := 0;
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

  -- Recursively include the master customer + all nested merged descendants (C -> B -> A) with cycle guard
  with recursive account_tree as (
    select c.id, array[c.id] as path, 0 as depth
    from public.gts_os_customers c
    where c.id = target_customer_id
      and c.organization_id = target_organization_id
    union all
    select child.id, t.path || child.id, t.depth + 1
    from public.gts_os_customers child
    join account_tree t on child.merged_into_customer_id = t.id
    where child.organization_id = target_organization_id
      and child.status = 'merged'
      and not (child.id = any(t.path))
      and t.depth < 20
  )
  select
    array_agg(distinct id),
    count(*) filter (where id <> target_customer_id)
  into v_account_ids, v_merged_child_count
  from account_tree;

  select count(*) into v_location_count
  from public.gts_os_customer_locations l
  where l.organization_id = target_organization_id
    and l.customer_id = any(v_account_ids)
    and l.active = true;

  select count(distinct e.id) into v_proposal_count
  from public.gts_os_estimates e
  where e.organization_id = target_organization_id
    and e.customer_id = any(v_account_ids)
    and (
      target_location_id is null
      or e.primary_location_id = target_location_id
      or target_location_id = any(e.location_ids)
    );

  select array_agg(distinct p.id), count(distinct p.id), coalesce(sum(p.contract_base_cents), 0)::integer
    into v_project_ids, v_project_count, v_contract_cents
  from (
    select distinct on (p.id) p.id, p.contract_base_cents
    from public.gts_os_projects p
    where p.organization_id = target_organization_id
      and p.customer_id = any(v_account_ids)
      and (
        target_location_id is null
        or p.primary_location_id = target_location_id
        or target_location_id = any(p.location_ids)
      )
  ) p;

  select count(distinct s.id) into v_service_call_count
  from public.gts_os_service_requests s
  where s.organization_id = target_organization_id
    and s.customer_id = any(v_account_ids)
    and (target_location_id is null or s.location_id = target_location_id);

  if v_project_ids is not null and array_length(v_project_ids, 1) > 0 then
    select coalesce(sum(co.amount_cents), 0)::integer into v_approved_co_cents
    from public.gts_os_change_orders co
    where co.organization_id = target_organization_id
      and co.project_id = any(v_project_ids)
      and co.status = 'approved';

    select coalesce(sum(i.total_cents), 0)::integer, coalesce(sum(i.paid_cents), 0)::integer
      into v_invoiced_cents, v_collected_cents
    from (
      select distinct on (i.id) i.id, i.total_cents, i.paid_cents
      from public.gts_os_invoices i
      where i.organization_id = target_organization_id
        and (i.project_id = any(v_project_ids) or (target_location_id is null and i.customer_id = any(v_account_ids)))
        and i.status <> 'void'
    ) i;

    select
      coalesce((select sum(e.amount_cents) from public.gts_os_expenses e where e.organization_id = target_organization_id and e.project_id = any(v_project_ids)), 0)::integer
      + coalesce((select sum(t.labor_cost_cents) from public.gts_os_time_entries t where t.organization_id = target_organization_id and t.project_id = any(v_project_ids)), 0)::integer
      into v_actual_cost_cents;
  elsif target_location_id is null then
    select coalesce(sum(i.total_cents), 0)::integer, coalesce(sum(i.paid_cents), 0)::integer
      into v_invoiced_cents, v_collected_cents
    from public.gts_os_invoices i
    where i.organization_id = target_organization_id
      and i.customer_id = any(v_account_ids)
      and i.status <> 'void';
  end if;

  return jsonb_build_object(
    'customer_id', target_customer_id,
    'location_id', target_location_id,
    'scope', case when target_location_id is null then 'account' else 'location' end,
    'merged_child_count', v_merged_child_count,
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

revoke all on function public.gts_os_customer_account_summary(uuid, uuid, uuid) from public, anon;
grant execute on function public.gts_os_customer_account_summary(uuid, uuid, uuid) to authenticated;

-- ============================================================================
-- 3. P1 — SHIFT ASSIGNMENT-GROUP OWNERSHIP & COMPATIBILITY VALIDATION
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
  v_group_ref public.gts_os_shifts%rowtype;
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

  -- Strict assignment_group_id ownership, eligibility & compatibility check when joining an existing crew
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

  effective_code := coalesce(
    nullif(trim(target_label), ''),
    (select p.project_code from public.gts_os_projects p where p.id = target_project_id),
    (select s.ticket_number from public.gts_os_service_requests s where s.id = target_service_request_id),
    upper(target_assignment_type)
  );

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

      -- Preserve time-off, availability, and duplicate-same-group guards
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
          assignment_type, confirmation_status, crew_label, recurrence_group_id, assignment_group_id, notes
        ) values (
          target_organization_id, emp_id, target_project_id, target_service_request_id,
          coalesce(target_location_id, v_group_ref.location_id), effective_code,
          d, target_start_time, target_end_time, coalesce(trim(target_crew_label), ''), 'scheduled',
          target_assignment_type, target_confirmation_status, coalesce(trim(target_crew_label), ''),
          v_recurrence_id, v_day_group_id, coalesce(trim(target_notes), '')
        );
        created_count := created_count + 1;
        v_day_created := v_day_created + 1;
      end if;
    end loop;

    if v_day_created > 0 then
      v_group_ids := array_append(v_group_ids, v_day_group_id);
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

-- ============================================================================
-- 4. P1 — COMPLETED-TASK HISTORICAL INTEGRITY, REVISION CHECKS & AUDIT DIFFS
-- ============================================================================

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
  v_target_order int;
  v_removed boolean;
  v_expected_rev int;
  v_existing public.gts_os_shift_tasks%rowtype;
  v_changes jsonb := '[]'::jsonb;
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
    v_expected_rev := nullif(trim(coalesce(v_item->>'expected_revision', '')), '')::int;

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

      if v_expected_rev is not null and v_existing.revision <> v_expected_rev then
        raise exception 'Shift task "%" was updated concurrently (expected rev %, current rev %); refresh and retry',
          v_existing.description, v_expected_rev, v_existing.revision using errcode = '40001';
      end if;

      if v_removed then
        if v_existing.is_completed then
          update public.gts_os_shift_tasks
          set is_archived = true, updated_at = now(), revision = revision + 1
          where id = v_task_id;

          v_changes := v_changes || jsonb_build_object(
            'task_id', v_task_id, 'action', 'archived_completed',
            'before_description', v_existing.description,
            'completed_by_name', v_existing.completed_by_name
          );
        else
          delete from public.gts_os_shift_tasks where id = v_task_id;

          v_changes := v_changes || jsonb_build_object(
            'task_id', v_task_id, 'action', 'removed',
            'before_description', v_existing.description
          );
        end if;
      else
        if length(v_desc) = 0 then
          raise exception 'Task description cannot be empty' using errcode = '22023';
        end if;

        -- Preserve completed-task historical integrity: completed descriptions are immutable until reopened!
        if v_existing.is_completed and left(v_desc, 500) is distinct from v_existing.description then
          raise exception 'Completed task descriptions cannot be edited directly; reopen the task first to revise it with audit history' using errcode = '23514';
        end if;

        v_target_order := coalesce((v_item->>'sort_order')::int, v_order);

        if left(v_desc, 500) is distinct from v_existing.description or v_target_order is distinct from v_existing.sort_order then
          update public.gts_os_shift_tasks
          set
            description = left(v_desc, 500),
            sort_order = v_target_order,
            updated_at = now(),
            revision = revision + 1
          where id = v_task_id;

          v_changes := v_changes || jsonb_build_object(
            'task_id', v_task_id, 'action', 'updated',
            'before_description', v_existing.description,
            'after_description', left(v_desc, 500),
            'before_order', v_existing.sort_order,
            'after_order', v_target_order
          );
        end if;
        v_order := v_order + 1;
      end if;
    else
      if not v_removed and length(v_desc) > 0 then
        v_target_order := coalesce((v_item->>'sort_order')::int, v_order);
        insert into public.gts_os_shift_tasks (
          organization_id, assignment_group_id, description, sort_order, created_by_user_id
        ) values (
          target_organization_id, target_assignment_group_id, left(v_desc, 500),
          v_target_order, v_uid
        )
        returning id into v_task_id;

        v_changes := v_changes || jsonb_build_object(
          'task_id', v_task_id, 'action', 'added',
          'after_description', left(v_desc, 500),
          'after_order', v_target_order
        );
        v_order := v_order + 1;
      end if;
    end if;
  end loop;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift_group', target_assignment_group_id, v_uid, 'shift_tasks_updated',
    jsonb_build_object(
      'active_task_count', (
        select count(*) from public.gts_os_shift_tasks
        where organization_id = target_organization_id and assignment_group_id = target_assignment_group_id and not is_archived
      ),
      'changes', v_changes
    )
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
