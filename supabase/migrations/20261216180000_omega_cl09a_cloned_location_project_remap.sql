-- ============================================================================
-- PROJECT OMEGA — REQ-CL-09A CLONED SUCCESSOR LOCATION PROJECT REMAP
-- Additive Migration #21 (preserves Migrations #1–#20 untouched)
--   * When a source physical location is retained on a merged separate legal
--     entity (target_reassign_financials = false) and cloned to an active
--     successor location under the master account, any MOVING projects
--     (e.g., standalone projects without a retained accepted/converted
--     proposal) also remap primary_location_id & location_ids to the cloned
--     successor location so zero cross-customer location references exist.
-- ============================================================================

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
  v_cloned_loc_id uuid;
  v_loc_used_by_retained boolean;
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
    raise exception 'Source customer changed concurrently after preview; refresh and try again' using errcode = '40001';
  end if;

  if target_expected_destination_version is not null and v_dst.version <> target_expected_destination_version then
    raise exception 'Destination master customer changed concurrently after preview; refresh and try again' using errcode = '40001';
  end if;

  -- 0. Optional Customer-to-Location Conversion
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

    update public.gts_os_estimates
    set primary_location_id = v_converted_loc_id,
        location_ids = case
          when location_ids is null or coalesce(array_length(location_ids, 1), 0) = 0 then array[v_converted_loc_id]
          when not (v_converted_loc_id = any(location_ids)) then array_append(location_ids, v_converted_loc_id)
          else location_ids
        end
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and primary_location_id is null
      and (target_reassign_financials = true or status not in ('accepted', 'converted'));

    update public.gts_os_projects p
    set primary_location_id = v_converted_loc_id,
        location_ids = case
          when p.location_ids is null or coalesce(array_length(p.location_ids, 1), 0) = 0 then array[v_converted_loc_id]
          when not (v_converted_loc_id = any(p.location_ids)) then array_append(p.location_ids, v_converted_loc_id)
          else p.location_ids
        end
    where p.organization_id = target_organization_id
      and p.customer_id = target_source_customer_id
      and p.primary_location_id is null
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

    update public.gts_os_service_requests
    set location_id = v_converted_loc_id
    where organization_id = target_organization_id
      and customer_id = target_source_customer_id
      and location_id is null;
  end if;

  -- 1. Resolve existing physical locations while protecting retained legal-entity location ownership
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
        and (primary_location_id = v_loc.id or (location_ids is not null and v_loc.id = any(location_ids)))
        and (
          customer_id = target_destination_customer_id
          or target_reassign_financials = true
          or status not in ('accepted', 'converted')
        );

      update public.gts_os_projects p
      set primary_location_id = case when p.primary_location_id = v_loc.id then v_mapped_loc_id else p.primary_location_id end,
          location_ids = case
            when p.location_ids is not null and v_loc.id = any(p.location_ids) then
              (select coalesce(array_agg(distinct x), '{}'::uuid[]) from unnest(array_replace(p.location_ids, v_loc.id, v_mapped_loc_id)) as x)
            else p.location_ids
          end
      where p.organization_id = target_organization_id
        and (p.primary_location_id = v_loc.id or (p.location_ids is not null and v_loc.id = any(p.location_ids)))
        and (
          p.customer_id = target_destination_customer_id
          or target_reassign_financials = true
          or p.estimate_id is null
          or not exists (
            select 1 from public.gts_os_estimates e
            where e.id = p.estimate_id
              and e.customer_id = target_source_customer_id
              and e.status in ('accepted', 'converted')
          )
        );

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
      v_loc_used_by_retained := false;
      if not coalesce(target_reassign_financials, false) then
        select exists (
          select 1 from public.gts_os_estimates e
          where e.organization_id = target_organization_id
            and e.customer_id = target_source_customer_id
            and e.status in ('accepted', 'converted')
            and (e.primary_location_id = v_loc.id or (e.location_ids is not null and v_loc.id = any(e.location_ids)))
        ) or exists (
          select 1 from public.gts_os_projects p
          join public.gts_os_estimates e on e.id = p.estimate_id
          where p.organization_id = target_organization_id
            and p.customer_id = target_source_customer_id
            and e.customer_id = target_source_customer_id
            and e.status in ('accepted', 'converted')
            and (p.primary_location_id = v_loc.id or (p.location_ids is not null and v_loc.id = any(p.location_ids)))
        ) into v_loc_used_by_retained;
      end if;

      if v_loc_used_by_retained then
        insert into public.gts_os_customer_locations (
          organization_id, customer_id, location_code, label, address, city, state, postal_code,
          billing_entity_name, billing_exception_notes, site_contact_name, site_contact_phone,
          site_contact_email, site_notes, is_primary, active
        ) values (
          v_loc.organization_id, target_destination_customer_id, v_loc.location_code, v_loc.label,
          v_loc.address, v_loc.city, v_loc.state, v_loc.postal_code,
          v_loc.billing_entity_name, v_loc.billing_exception_notes, v_loc.site_contact_name, v_loc.site_contact_phone,
          v_loc.site_contact_email, v_loc.site_notes, false, true
        ) returning id into v_cloned_loc_id;

        update public.gts_os_estimates
        set primary_location_id = case when primary_location_id = v_loc.id then v_cloned_loc_id else primary_location_id end,
            location_ids = case
              when location_ids is not null and v_loc.id = any(location_ids) then
                (select coalesce(array_agg(distinct x), '{}'::uuid[]) from unnest(array_replace(location_ids, v_loc.id, v_cloned_loc_id)) as x)
              else location_ids
            end
        where organization_id = target_organization_id
          and customer_id = target_source_customer_id
          and status not in ('accepted', 'converted')
          and (primary_location_id = v_loc.id or (location_ids is not null and v_loc.id = any(location_ids)));

        -- Remap moving projects (standalone or linked to non-retained estimates) to the cloned successor location
        update public.gts_os_projects p
        set primary_location_id = case when p.primary_location_id = v_loc.id then v_cloned_loc_id else p.primary_location_id end,
            location_ids = case
              when p.location_ids is not null and v_loc.id = any(p.location_ids) then
                (select coalesce(array_agg(distinct x), '{}'::uuid[]) from unnest(array_replace(p.location_ids, v_loc.id, v_cloned_loc_id)) as x)
              else p.location_ids
            end
        where p.organization_id = target_organization_id
          and p.customer_id = target_source_customer_id
          and (p.primary_location_id = v_loc.id or (p.location_ids is not null and v_loc.id = any(p.location_ids)))
          and (
            p.estimate_id is null
            or not exists (
              select 1 from public.gts_os_estimates e
              where e.id = p.estimate_id
                and e.customer_id = target_source_customer_id
                and e.status in ('accepted', 'converted')
            )
          );

        update public.gts_os_service_requests set location_id = v_cloned_loc_id
          where organization_id = target_organization_id and location_id = v_loc.id;
        update public.gts_os_shifts set location_id = v_cloned_loc_id
          where organization_id = target_organization_id and location_id = v_loc.id;

        update public.gts_os_customer_locations
        set active = false,
            site_notes = trim(coalesce(site_notes, '') || ' [Historical site retained for merged legal entity; active successor ' || v_cloned_loc_id::text || ']')
        where id = v_loc.id and organization_id = target_organization_id;
      else
        update public.gts_os_customer_locations
        set customer_id = target_destination_customer_id,
            is_primary = false
        where id = v_loc.id and organization_id = target_organization_id;
      end if;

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

  -- 5. Mark source customer as merged & bump destination version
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
