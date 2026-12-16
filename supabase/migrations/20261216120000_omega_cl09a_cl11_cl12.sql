-- ============================================================================
-- PROJECT OMEGA — REQ-CL-09A, REQ-CL-11, REQ-CL-12
-- Additive Migration #19 (preserves Migrations #1–#18 untouched)
--   * REQ-CL-11: Customer Business Classifications (extensible lookup table,
--                customer & prospect columns, column-level privileges,
--                updated customer & opportunity RPCs, bulk classification RPC)
--   * REQ-CL-09A: Customer-to-location conversion inside gts_os_merge_customers
--                 + complete location_ids array remapping on duplicate merge
--   * REQ-CL-12: Authoritative customer location selection & validation in
--                gts_os_create_proposal + location carry-forward in
--                gts_os_convert_estimate_to_project
-- ============================================================================

-- ============================================================================
-- 1. REQ-CL-11 — CUSTOMER BUSINESS CLASSIFICATIONS
-- ============================================================================

create table if not exists public.gts_os_customer_classifications (
  code text primary key,
  label text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into public.gts_os_customer_classifications (code, label, sort_order, active)
values
  ('end_user', 'End Users', 10, true),
  ('general_contractor', 'General Contractors', 20, true),
  ('electrical_contractor', 'Electrical Contractors', 30, true),
  ('subcontractor', 'Subcontractors', 40, true),
  ('uncategorized', 'Uncategorized', 99, true)
on conflict (code) do update
  set label = excluded.label,
      sort_order = excluded.sort_order,
      active = excluded.active;

alter table public.gts_os_customer_classifications enable row level security;

revoke all on public.gts_os_customer_classifications from public, anon, authenticated;
grant select on public.gts_os_customer_classifications to authenticated;

drop policy if exists os_customer_classifications_select on public.gts_os_customer_classifications;
create policy os_customer_classifications_select
  on public.gts_os_customer_classifications
  for select
  to authenticated
  using (true);

-- Dedicated business_classification column on customers (never auto-classify existing records)
alter table public.gts_os_customers
  add column if not exists business_classification text not null default 'uncategorized'
  references public.gts_os_customer_classifications(code);

create index if not exists idx_gts_os_customers_org_class_status
  on public.gts_os_customers (organization_id, business_classification, status);

-- Preserve Migration #18 hardened column-level privileges while allowing safe classification writes
grant insert (business_classification), update (business_classification)
  on public.gts_os_customers to authenticated;

-- Carry classification on prospect opportunities prior to customer conversion
alter table public.gts_os_opportunities
  add column if not exists prospect_business_classification text not null default 'uncategorized'
  references public.gts_os_customer_classifications(code);

-- Update gts_os_update_customer cleanly (replace 11-param with 12-param signature)
drop function if exists public.gts_os_update_customer(uuid, uuid, text, text, text, text, text, boolean, text, text, integer);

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
  target_expected_version integer default null,
  target_business_classification text default null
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
  v_clean_class text := nullif(lower(trim(coalesce(target_business_classification, ''))), '');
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

  if v_clean_class is not null and not exists (
    select 1 from public.gts_os_customer_classifications
    where code = v_clean_class and active = true
  ) then
    raise exception 'Invalid customer business classification "%"', v_clean_class using errcode = '22023';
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
    business_classification = coalesce(v_clean_class, business_classification),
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
      'previous_business_classification', v_existing.business_classification,
      'new_business_classification', v_updated.business_classification,
      'version', v_updated.version
    )
  );

  return to_jsonb(v_updated);
end;
$$;

revoke all on function public.gts_os_update_customer(uuid, uuid, text, text, text, text, text, boolean, text, text, integer, text) from public, anon;
grant execute on function public.gts_os_update_customer(uuid, uuid, text, text, text, text, text, boolean, text, text, integer, text) to authenticated;

-- Bulk classification RPC for administrators / executives
create or replace function public.gts_os_bulk_classify_customers(
  target_organization_id uuid,
  target_customer_ids uuid[],
  target_classification text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_class text := lower(trim(coalesce(target_classification, '')));
  v_updated_ids uuid[];
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive']) then
    raise exception 'Only administrators or executives can bulk-classify customer accounts' using errcode = '42501';
  end if;

  if target_customer_ids is null or coalesce(array_length(target_customer_ids, 1), 0) = 0 then
    raise exception 'Select at least one customer account to classify' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.gts_os_customer_classifications
    where code = v_clean_class and active = true
  ) then
    raise exception 'Invalid customer business classification "%"', v_clean_class using errcode = '22023';
  end if;

  with updated as (
    update public.gts_os_customers
    set
      business_classification = v_clean_class,
      updated_at = now(),
      version = version + 1
    where organization_id = target_organization_id
      and id = any(target_customer_ids)
      and status <> 'merged'
    returning id
  )
  select coalesce(array_agg(id), '{}'::uuid[]) into v_updated_ids from updated;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'organization', target_organization_id, v_uid, 'customers_bulk_classified',
    jsonb_build_object(
      'business_classification', v_clean_class,
      'updated_count', coalesce(array_length(v_updated_ids, 1), 0),
      'customer_ids', v_updated_ids
    )
  );

  return jsonb_build_object(
    'business_classification', v_clean_class,
    'updated_count', coalesce(array_length(v_updated_ids, 1), 0),
    'updated_ids', v_updated_ids
  );
end;
$$;

revoke all on function public.gts_os_bulk_classify_customers(uuid, uuid[], text) from public, anon;
grant execute on function public.gts_os_bulk_classify_customers(uuid, uuid[], text) to authenticated;

-- Update opportunity prospect conversion to carry prospect_business_classification
drop function if exists public.gts_os_convert_opportunity_to_customer(uuid, uuid);
drop function if exists public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid);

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

    insert into public.gts_os_customers (
      organization_id, name, contact_name, contact_email, billing_address, payment_terms, business_classification
    ) values (
      target_organization_id,
      trim(v_opp.prospect_company),
      coalesce(nullif(trim(v_opp.prospect_contact_name), ''), 'Primary Contact'),
      coalesce(nullif(trim(v_opp.prospect_email), ''), 'pending@prospect.local'),
      coalesce(nullif(trim(v_opp.prospect_address), ''), 'Address pending'),
      'Net 30',
      coalesce(nullif(trim(v_opp.prospect_business_classification), ''), 'uncategorized')
    )
    returning id into v_customer_id;
    v_created_new := true;
  end if;

  update public.gts_os_opportunities
  set customer_id = v_customer_id,
      converted_customer_id = v_customer_id,
      converted_at = now(),
      status = 'awarded'
  where id = target_opportunity_id;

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

  return jsonb_build_object('customer_id', v_customer_id, 'created_new', v_created_new, 'matched_existing', not v_created_new, 'duplicate_detected', false);
end;
$$;

revoke all on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) to authenticated;

-- ============================================================================
-- 2. REQ-CL-09A — CUSTOMER-TO-LOCATION CONVERSION & COMPLETE ARRAY REMAPPING
-- ============================================================================

drop function if exists public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer, integer);

create or replace function public.gts_os_merge_customers(
  target_organization_id uuid,
  target_source_customer_id uuid,
  target_destination_customer_id uuid,
  target_idempotency_key text,
  target_location_resolution jsonb default '{}'::jsonb,
  target_reassign_financials boolean default false,
  target_expected_source_version integer default null,
  target_expected_destination_version integer default null,
  target_convert_source_to_location jsonb default null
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
  v_converted_loc_id uuid := null;
  v_conv_label text;
  v_conv_address text;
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
      'converted_location_id', v_existing_run.summary->>'converted_location_id',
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

  -- 0. Optional Customer-to-Location Conversion (REQ-CL-09A)
  -- Explicitly requires reviewed physical address (never silently assumes billing address = physical address)
  if target_convert_source_to_location is not null
     and coalesce((target_convert_source_to_location->>'enabled')::boolean, false) = true then
    v_conv_label := coalesce(nullif(trim(target_convert_source_to_location->>'label'), ''), v_src.name);
    v_conv_address := trim(coalesce(target_convert_source_to_location->>'address', ''));

    if length(v_conv_label) < 2 then
      raise exception 'Physical site name must be at least 2 characters when converting a customer to a location' using errcode = '22023';
    end if;

    if length(v_conv_address) < 3 then
      raise exception 'Enter the verified physical site address before converting this customer into a location' using errcode = '22023';
    end if;

    insert into public.gts_os_customer_locations (
      organization_id, customer_id, location_code, label, address, city, state, postal_code,
      site_contact_name, site_contact_phone, site_contact_email, site_notes, is_primary, active
    ) values (
      target_organization_id,
      target_destination_customer_id,
      trim(coalesce(target_convert_source_to_location->>'location_code', '')),
      v_conv_label,
      v_conv_address,
      trim(coalesce(target_convert_source_to_location->>'city', '')),
      trim(coalesce(target_convert_source_to_location->>'state', '')),
      trim(coalesce(target_convert_source_to_location->>'postal_code', '')),
      coalesce(nullif(trim(target_convert_source_to_location->>'site_contact_name'), ''), v_src.contact_name),
      trim(coalesce(target_convert_source_to_location->>'site_contact_phone', '')),
      coalesce(nullif(trim(target_convert_source_to_location->>'site_contact_email'), ''), v_src.contact_email),
      trim(coalesce(target_convert_source_to_location->>'site_notes', 'Converted from standalone customer account')),
      false,
      true
    ) returning id into v_converted_loc_id;

    v_locs_moved := v_locs_moved + 1;

    -- Associate unlocated source proposals, projects, and service calls to the newly created physical location
    update public.gts_os_estimates
    set primary_location_id = v_converted_loc_id,
        location_ids = case
          when location_ids is null or coalesce(array_length(location_ids, 1), 0) = 0 then array[v_converted_loc_id]
          when not (v_converted_loc_id = any(location_ids)) then array_append(location_ids, v_converted_loc_id)
          else location_ids
        end
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and primary_location_id is null;

    update public.gts_os_projects
    set primary_location_id = v_converted_loc_id,
        location_ids = case
          when location_ids is null or coalesce(array_length(location_ids, 1), 0) = 0 then array[v_converted_loc_id]
          when not (v_converted_loc_id = any(location_ids)) then array_append(location_ids, v_converted_loc_id)
          else location_ids
        end
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and primary_location_id is null;

    update public.gts_os_service_requests
    set location_id = v_converted_loc_id
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and location_id is null;
  end if;

  -- 1. Resolve existing physical locations (remap both primary_location_id AND location_ids arrays!)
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

      update public.gts_os_estimates
      set primary_location_id = case when primary_location_id = v_loc.id then v_mapped_loc_id else primary_location_id end,
          location_ids = case
            when location_ids is not null and v_loc.id = any(location_ids) then
              (select coalesce(array_agg(distinct x), '{}'::uuid[]) from unnest(array_replace(location_ids, v_loc.id, v_mapped_loc_id)) as x)
            else location_ids
          end
      where organization_id = target_organization_id
        and (primary_location_id = v_loc.id or (location_ids is not null and v_loc.id = any(location_ids)));

      update public.gts_os_projects
      set primary_location_id = case when primary_location_id = v_loc.id then v_mapped_loc_id else primary_location_id end,
          location_ids = case
            when location_ids is not null and v_loc.id = any(location_ids) then
              (select coalesce(array_agg(distinct x), '{}'::uuid[]) from unnest(array_replace(location_ids, v_loc.id, v_mapped_loc_id)) as x)
            else location_ids
          end
      where organization_id = target_organization_id
        and (primary_location_id = v_loc.id or (location_ids is not null and v_loc.id = any(location_ids)));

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

  -- 3. Proposals & Projects Contractual Consistency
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

  -- 4. Flag client portal users for explicit review (NEVER silently transfer portal permissions!)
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

  -- 5. Mark source customer as merged & bump destination version for optimistic concurrency safety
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
    'converted_location_id', v_converted_loc_id,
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
  ) returning * into v_existing_run;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer', target_destination_customer_id, v_uid, 'customer_merged',
    v_summary || jsonb_build_object('restructure_id', v_existing_run.id, 'idempotency_key', trim(target_idempotency_key))
  );

  return jsonb_build_object(
    'idempotent_replay', false,
    'restructure_id', v_existing_run.id,
    'status', v_status,
    'portal_review_required', v_portal_review_required,
    'converted_location_id', v_converted_loc_id,
    'summary', v_summary
  );
end;
$$;

revoke all on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer, integer, jsonb) from public, anon;
grant execute on function public.gts_os_merge_customers(uuid, uuid, uuid, text, jsonb, boolean, integer, integer, jsonb) to authenticated;

-- ============================================================================
-- 3. REQ-CL-12 — PROPOSAL LOCATION SELECTION & PROJECT CARRY-FORWARD
-- ============================================================================

drop function if exists public.gts_os_create_proposal(
  uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text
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
  target_location_ids uuid[] default null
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
  v_valid_loc_count integer := 0;
  v_effective_site_name text;
  v_effective_site_location text;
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

  if length(clean_title) < 2 then
    raise exception 'Proposal title is required' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = target_customer_id
      and c.organization_id = target_organization_id
      and c.status = 'active'
  ) then
    raise exception 'Active customer not found in the active organization' using errcode = '42501';
  end if;

  -- Validate customer location ownership (REQ-CL-12)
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

  if target_location_ids is not null and coalesce(array_length(target_location_ids, 1), 0) > 0 then
    select coalesce(array_agg(distinct x), '{}'::uuid[])
    into v_effective_loc_ids
    from unnest(target_location_ids) as x
    where x is not null;
  end if;

  if target_primary_location_id is not null and not (target_primary_location_id = any(v_effective_loc_ids)) then
    v_effective_loc_ids := array_prepend(target_primary_location_id, v_effective_loc_ids);
  end if;

  if coalesce(array_length(v_effective_loc_ids, 1), 0) > 0 then
    select count(*) into v_valid_loc_count
    from public.gts_os_customer_locations
    where organization_id = target_organization_id
      and customer_id = target_customer_id
      and active = true
      and id = any(v_effective_loc_ids);

    if v_valid_loc_count <> array_length(v_effective_loc_ids, 1) then
      raise exception 'One or more selected site locations do not belong to the chosen customer account' using errcode = '42501';
    end if;
  end if;

  effective_categories := case
    when target_service_categories is null or coalesce(array_length(target_service_categories, 1), 0) = 0
      then array['general_service']::text[]
    else target_service_categories
  end;

  if clean_pricing = 'itemized' and jsonb_typeof(target_line_items) = 'array' and jsonb_array_length(target_line_items) > 0 then
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      if coalesce((l_item->>'quantity')::numeric, 0) <= 0 or coalesce((l_item->>'unit_price_cents')::integer, -1) < 0 then
        raise exception 'Each line item requires positive quantity and non-negative unit_price_cents' using errcode = '23514';
      end if;
      computed_subtotal := computed_subtotal + round((l_item->>'quantity')::numeric * (l_item->>'unit_price_cents')::integer)::integer;
    end loop;
  else
    computed_subtotal := coalesce(target_subtotal_cents, 0);
  end if;

  if computed_subtotal <= 0 then
    raise exception 'Contract subtotal must be greater than zero' using errcode = '23514';
  end if;

  if coalesce(target_tax_rate_bps, 0) < 0 or coalesce(target_tax_rate_bps, 0) > 2500 then
    raise exception 'Tax rate must be between 0 and 25%% (0-2500 bps)' using errcode = '23514';
  end if;

  if clean_tax_treatment = 'tax_exempt' then
    computed_tax := 0;
  elsif clean_tax_treatment = 'custom' then
    if coalesce(target_tax_cents, -1) < 0 then
      raise exception 'Custom tax amount cannot be negative' using errcode = '23514';
    end if;
    computed_tax := target_tax_cents;
  else
    computed_tax := round(computed_subtotal::numeric * coalesce(target_tax_rate_bps, 0) / 10000.0)::integer;
  end if;
  computed_total := computed_subtotal + computed_tax;

  if jsonb_typeof(target_milestones) = 'array' and jsonb_array_length(target_milestones) > 0 then
    for m_item in select * from jsonb_array_elements(target_milestones) loop
      if length(trim(coalesce(m_item->>'id', ''))) < 2 or length(trim(coalesce(m_item->>'label', ''))) < 2 then
        raise exception 'Each billing milestone requires an id and label' using errcode = '23514';
      end if;
      if coalesce((m_item->>'amount_cents')::integer, 0) <= 0 then
        raise exception 'Each billing milestone requires a positive amount_cents' using errcode = '23514';
      end if;
      milestone_sum := milestone_sum + (m_item->>'amount_cents')::integer;
    end loop;
    if milestone_sum > computed_subtotal then
      raise exception 'Sum of contractual milestones (%) exceeds contract subtotal (%)', milestone_sum, computed_subtotal using errcode = '23514';
    end if;
    normalized_milestones := target_milestones;
  else
    normalized_milestones := jsonb_build_array(
      jsonb_build_object(
        'id', 'completion',
        'label', 'Single Payment Upon Completion',
        'amount_cents', computed_subtotal,
        'requires_ops_approval', true
      )
    );
  end if;

  v_effective_site_name := coalesce(
    nullif(trim(target_site_name), ''),
    nullif(trim(v_primary_loc.label), ''),
    clean_title
  );

  v_effective_site_location := coalesce(
    nullif(trim(target_site_location), ''),
    nullif(trim(concat_ws(', ',
      nullif(trim(v_primary_loc.address), ''),
      nullif(trim(v_primary_loc.city), ''),
      nullif(trim(concat_ws(' ', nullif(trim(v_primary_loc.state), ''), nullif(trim(v_primary_loc.postal_code), ''))), '')
    )), ''),
    'Client location per proposal'
  );

  insert into public.gts_os_estimates (
    organization_id, customer_id, estimate_number, title, site_name, site_location, scope,
    site_plan_required, status, tax_rate_bps, milestones,
    entry_mode, service_categories, revenue_classification, pricing_mode,
    subtotal_cents, tax_cents, total_cents, tax_treatment, billing_terms, internal_notes, revision_number,
    primary_location_id, location_ids
  ) values (
    target_organization_id, target_customer_id, clean_num, clean_title,
    v_effective_site_name,
    v_effective_site_location,
    coalesce(trim(target_scope), ''),
    coalesce(target_site_plan_required, false),
    clean_status,
    case when clean_tax_treatment = 'tax_exempt' then 0 else coalesce(target_tax_rate_bps, 0) end,
    normalized_milestones,
    clean_mode, effective_categories, coalesce(nullif(trim(target_revenue_classification), ''), 'services'), clean_pricing,
    computed_subtotal, computed_tax, computed_total, clean_tax_treatment,
    coalesce(nullif(trim(target_billing_terms), ''), 'Single payment upon completion'),
    coalesce(trim(target_internal_notes), ''), 1,
    target_primary_location_id,
    v_effective_loc_ids
  ) returning id into new_estimate_id;

  if clean_pricing = 'itemized' and jsonb_typeof(target_line_items) = 'array' and jsonb_array_length(target_line_items) > 0 then
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      insert into public.gts_os_estimate_lines (
        organization_id, estimate_id, category, description, quantity, unit_price_cents, cost_unit_cents, taxable
      ) values (
        target_organization_id,
        new_estimate_id,
        coalesce(nullif(lower(trim(l_item->>'category')), ''), 'service'),
        trim(coalesce(l_item->>'description', 'Service line item')),
        (l_item->>'quantity')::numeric,
        (l_item->>'unit_price_cents')::integer,
        coalesce((l_item->>'cost_unit_cents')::integer, 0),
        coalesce((l_item->>'taxable')::boolean, clean_tax_treatment <> 'tax_exempt')
      );
    end loop;
  end if;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', new_estimate_id, 'proposal_created', null, null,
    jsonb_build_object(
      'estimate_number', clean_num,
      'entry_mode', clean_mode,
      'status', clean_status,
      'subtotal_cents', computed_subtotal,
      'tax_cents', computed_tax,
      'total_cents', computed_total,
      'service_categories', effective_categories,
      'primary_location_id', target_primary_location_id,
      'location_ids', v_effective_loc_ids
    ),
    null, null
  );

  return jsonb_build_object(
    'estimate_id', new_estimate_id,
    'estimate_number', clean_num,
    'status', clean_status,
    'subtotal_cents', computed_subtotal,
    'tax_cents', computed_tax,
    'total_cents', computed_total,
    'primary_location_id', target_primary_location_id,
    'location_ids', v_effective_loc_ids
  );
end;
$$;

revoke all on function public.gts_os_create_proposal(
  uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[]
) from public, anon;
grant execute on function public.gts_os_create_proposal(
  uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text, uuid, uuid[]
) to authenticated;

-- Update gts_os_convert_estimate_to_project to carry primary_location_id & location_ids into gts_os_projects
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
    assigned_to, scheduled_for, site_plan_required, status
  ) values (
    target_organization_id, clean_code,
    coalesce(nullif(trim(est.site_name), ''), nullif(trim(est.title), ''), clean_code),
    coalesce(nullif(trim(est.site_location), ''), 'Client location'),
    coalesce(nullif(trim(est.scope), ''), nullif(trim(est.title), ''), 'Per accepted proposal'),
    assigned_to, scheduled_for, wf_requires_plan, 'active'
  ) returning id into new_work_order_id;

  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, work_order_id, project_code,
    proposal_title, service_categories, revenue_classification, workflow_snapshot,
    accepted_document_id, status, contract_base_cents, tax_rate_bps, tax_treatment, tax_cents, milestones,
    primary_location_id, location_ids
  ) values (
    target_organization_id, est.customer_id, est.id, new_work_order_id, clean_code,
    coalesce(nullif(trim(est.title), ''), est.site_name),
    coalesce(est.service_categories, array['general_service']::text[]),
    coalesce(nullif(trim(est.revenue_classification), ''), 'services'),
    wf_snapshot,
    est.accepted_document_id,
    case when assigned_to is not null then 'scheduled' else 'planning' end,
    computed_base_cents, est.tax_rate_bps, coalesce(est.tax_treatment, 'taxable'), coalesce(est.tax_cents, 0), effective_milestones,
    est.primary_location_id,
    coalesce(est.location_ids, '{}'::uuid[])
  ) returning id into new_project_id;

  update public.gts_os_estimates
  set
    status = 'converted',
    approved_at = coalesce(approved_at, clock_timestamp()),
    updated_at = clock_timestamp()
  where id = est.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', new_work_order_id, 'estimate_converted_to_project',
    null, new_work_order_id,
    jsonb_build_object(
      'estimate_id', est.id,
      'project_id', new_project_id,
      'contract_base_cents', computed_base_cents,
      'service_categories', coalesce(est.service_categories, array['general_service']::text[]),
      'primary_location_id', est.primary_location_id,
      'location_ids', coalesce(est.location_ids, '{}'::uuid[]),
      'workflow_snapshot', wf_snapshot
    ),
    null, jsonb_build_object('project_code', clean_code)
  );

  return jsonb_build_object(
    'project_id', new_project_id,
    'work_order_id', new_work_order_id,
    'project_code', clean_code,
    'contract_base_cents', computed_base_cents,
    'workflow_snapshot', wf_snapshot,
    'primary_location_id', est.primary_location_id,
    'location_ids', coalesce(est.location_ids, '{}'::uuid[]),
    'idempotent_replay', false
  );
end;
$$;

revoke all on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) from public, anon;
grant execute on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) to authenticated;
