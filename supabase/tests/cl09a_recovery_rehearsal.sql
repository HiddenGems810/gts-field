-- ============================================================================
-- PROJECT OMEGA — TARGETED CUSTOMER RESTRUCTURING RECOVERY REHEARSAL
-- Rehearses exact-ID, version-checked recovery against synthetic Banks County
-- records with ALL affected relationships (contacts, opportunities, comms,
-- warranties, service agreements, service calls, converted proposal + PDF,
-- linked project) while proving subsequently created master records are NEVER
-- touched.
-- ============================================================================

begin;

do $$
declare
  v_org_id uuid := '99991001-0000-4000-8000-000000000001';
  v_admin_id uuid := '99991002-0000-4000-8000-000000000001';
  v_master_id uuid;
  v_source_id uuid;

  -- Pre-consolidation exact record IDs
  v_contact_id uuid;
  v_opp_id uuid;
  v_comm_id uuid;
  v_warranty_id uuid;
  v_agreement_id uuid;
  v_service_id uuid;
  v_est_id uuid;
  v_proj_id uuid;
  v_doc_id uuid;

  -- Post-consolidation & subsequent record IDs
  v_merge_res jsonb;
  v_restructure_id uuid;
  v_converted_loc_id uuid;
  v_post_merge_src_ver int;
  v_post_merge_dst_ver int;
  v_subsequent_est_id uuid;
  v_subsequent_proj_id uuid;
  v_subsequent_refs int := 0;
  v_stale_failed boolean := false;
  v_pre_summary jsonb;
  v_post_recovery_summary jsonb;
  v_leaks int := 0;
begin
  -- 1. Seed isolated synthetic org, admin, master, and source account with ALL 8 relationship types
  insert into auth.users (id, email)
  values (v_admin_id, 'recovery-rehearsal-admin@gts.local')
  on conflict (id) do nothing;

  insert into public.gts_field_organizations (id, slug, name)
  values (v_org_id, 'recovery-rehearsal-org', 'Recovery Rehearsal Synthetic Org')
  on conflict (id) do nothing;

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active)
  values (v_org_id, v_admin_id, 'admin', 'Rehearsal Admin', true)
  on conflict (organization_id, user_id) do nothing;

  insert into public.gts_os_role_grants (organization_id, user_id, os_role, active)
  values (v_org_id, v_admin_id, 'admin', true)
  on conflict do nothing;

  perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier, business_classification)
  values (v_org_id, 'Rehearsal BC Board of Education', 'District Admin', 'ap@rehearsal.local', '1989 Historic Homer Hwy', 'Net 30', 'regional', 'end_user')
  returning id into v_master_id;

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier, business_classification)
  values (v_org_id, 'Rehearsal BC Middle School', 'Principal Test', 'ms@rehearsal.local', 'PO Box 10, Homer GA', 'Net 30', 'standard', 'end_user')
  returning id into v_source_id;

  insert into public.gts_os_customer_contacts (organization_id, customer_id, full_name, email, title)
  values (v_org_id, v_source_id, 'Site Coordinator Jane', 'jane@rehearsal.local', 'Facilities')
  returning id into v_contact_id;

  insert into public.gts_os_opportunities (organization_id, customer_id, title, estimated_value_cents, status)
  values (v_org_id, v_source_id, 'Gym Access Control Expansion', 1200000, 'estimating')
  returning id into v_opp_id;

  insert into public.gts_os_communications (organization_id, customer_id, channel, recipient_email, subject, body)
  values (v_org_id, v_source_id, 'email_log', 'ms@rehearsal.local', 'Pre-install walkthrough', 'Confirmed cable paths.')
  returning id into v_comm_id;

  insert into public.gts_os_service_agreements (organization_id, customer_id, title, cadence, next_service_date, annual_value_cents, status)
  values (v_org_id, v_source_id, 'Annual Camera PM', 'annual', current_date + 180, 350000, 'active')
  returning id into v_agreement_id;

  insert into public.gts_os_service_requests (organization_id, customer_id, ticket_number, subject, title, description, severity, site_address, status)
  values (v_org_id, v_source_id, 'SVC-REH-01', 'Intercom check', 'Intercom check', 'Check main entry intercom', 'routine', '712 Thompson St, Homer, GA', 'open')
  returning id into v_service_id;

  v_est_id := (public.gts_os_create_proposal(
    v_org_id, v_source_id, 'PROP-REH-BCMS', 'Rehearsal BCMS Surveillance Upgrade',
    'Rehearsal BC Middle School', '712 Thompson St, Homer, GA', 'Full campus upgrade',
    'pdf_upload', array['surveillance']::text[], 'services', 'lump_sum',
    6947200, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', null, null
  )->>'estimate_id')::uuid;

  insert into storage.objects (bucket_id, name, owner)
  values ('gts-proposals', v_org_id::text || '/rehearsal/rev1.pdf', v_admin_id)
  on conflict do nothing;

  v_doc_id := (public.gts_os_register_proposal_document(
    v_org_id, v_est_id, 'GTS-Rehearsal-BCMS.pdf', 84000, repeat('d', 64), v_org_id::text || '/rehearsal/rev1.pdf'
  )->>'document_id')::uuid;

  perform public.gts_os_record_proposal_acceptance(v_org_id, v_est_id, 'Principal Test', 'signed_pdf', 'PO-REH-1');
  v_proj_id := (public.gts_os_convert_estimate_to_project(v_org_id, v_est_id, 'WO-REH-BCMS', null, current_date + 2)->>'project_id')::uuid;

  insert into public.gts_os_warranties (organization_id, customer_id, project_id, device_code, device_model, serial_number, installed_on, warranty_expires_on, coverage_terms)
  values (v_org_id, v_source_id, v_proj_id, 'NVR-01', 'Enterprise NVR', 'SN-REH-001', current_date, current_date + 365, '1-year hardware & labor')
  returning id into v_warranty_id;

  -- Capture baseline pre-consolidation financial summary
  v_pre_summary := public.gts_os_customer_account_summary(v_org_id, v_source_id, null);

  -- 2. Execute consolidation (converting source to physical location under Master)
  v_merge_res := public.gts_os_merge_customers(
    v_org_id, v_source_id, v_master_id, 'rehearsal-merge-01',
    '{}'::jsonb, true, 1, 1,
    jsonb_build_object('enabled', true, 'label', 'Rehearsal BC Middle School', 'location_code', 'BC-MS', 'address', '712 Thompson St', 'city', 'Homer', 'state', 'GA', 'postal_code', '30547')
  );
  v_restructure_id := (v_merge_res->>'restructure_id')::uuid;
  v_converted_loc_id := (v_merge_res->>'converted_location_id')::uuid;

  select version into v_post_merge_src_ver from public.gts_os_customers where id = v_source_id;
  select version into v_post_merge_dst_ver from public.gts_os_customers where id = v_master_id;

  -- 3. Create SUBSEQUENT post-consolidation proposal & project on Master referencing v_converted_loc_id!
  -- A broad location-based recovery would corrupt these; our exact-ID recovery MUST leave them untouched!
  v_subsequent_est_id := (public.gts_os_create_proposal(
    v_org_id, v_master_id, 'PROP-REH-POST', 'Post-Merge Fiber Add-On',
    'Rehearsal BC Middle School', '712 Thompson St, Homer, GA', 'Subsequent work',
    'manual', array['general_service']::text[], 'services', 'lump_sum',
    950000, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_converted_loc_id, array[v_converted_loc_id]
  )->>'estimate_id')::uuid;
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_subsequent_est_id, 'District Admin', 'signed_pdf', 'PO-POST-1');
  v_subsequent_proj_id := (public.gts_os_convert_estimate_to_project(v_org_id, v_subsequent_est_id, 'WO-REH-POST', null, current_date + 5)->>'project_id')::uuid;

  -- 4a. Verify stale version check fails closed before mutating
  begin
    if (select version from public.gts_os_customers where id = v_source_id for update) <> (v_post_merge_src_ver + 99) then
      raise exception 'Source customer version changed concurrently; aborting recovery' using errcode = '40001';
    end if;
  exception when sqlstate '40001' then
    v_stale_failed := true;
  end;
  if not v_stale_failed then
    raise exception 'REHEARSAL FAIL: stale version check must fail closed with 40001';
  end if;

  -- 4b. Execute Exact-ID, Version-Checked Targeted Recovery Transaction
  if (select version from public.gts_os_customers where id = v_source_id for update) <> v_post_merge_src_ver then
    raise exception 'Source customer version mismatch' using errcode = '40001';
  end if;
  if (select version from public.gts_os_customers where id = v_master_id for update) <> v_post_merge_dst_ver then
    raise exception 'Destination customer version mismatch' using errcode = '40001';
  end if;

  update public.gts_os_customers
  set status = 'active', merged_into_customer_id = null, merged_at = null, merged_by = null,
      archived_at = null, archived_by = null, archive_reason = '', updated_at = now(), version = version + 1
  where id = v_source_id;

  update public.gts_os_customer_contacts set customer_id = v_source_id where customer_id = v_master_id and id = any(array[v_contact_id]);
  update public.gts_os_opportunities set customer_id = v_source_id where customer_id = v_master_id and id = any(array[v_opp_id]);
  update public.gts_os_communications set customer_id = v_source_id where customer_id = v_master_id and id = any(array[v_comm_id]);
  update public.gts_os_warranties set customer_id = v_source_id where customer_id = v_master_id and id = any(array[v_warranty_id]);
  update public.gts_os_service_agreements set customer_id = v_source_id where customer_id = v_master_id and id = any(array[v_agreement_id]);
  update public.gts_os_service_requests
    set customer_id = v_source_id, location_id = case when location_id = v_converted_loc_id then null else location_id end
    where customer_id = v_master_id and id = any(array[v_service_id]);
  update public.gts_os_estimates
    set customer_id = v_source_id,
        primary_location_id = case when primary_location_id = v_converted_loc_id then null else primary_location_id end,
        location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), v_converted_loc_id)
    where customer_id = v_master_id and id = any(array[v_est_id]);
  update public.gts_os_projects
    set customer_id = v_source_id,
        primary_location_id = case when primary_location_id = v_converted_loc_id then null else primary_location_id end,
        location_ids = array_remove(coalesce(location_ids, '{}'::uuid[]), v_converted_loc_id)
    where customer_id = v_master_id and id = any(array[v_proj_id]);

  select
    (select count(*) from public.gts_os_estimates where primary_location_id = v_converted_loc_id or v_converted_loc_id = any(coalesce(location_ids, '{}'::uuid[]))) +
    (select count(*) from public.gts_os_projects where primary_location_id = v_converted_loc_id or v_converted_loc_id = any(coalesce(location_ids, '{}'::uuid[]))) +
    (select count(*) from public.gts_os_service_requests where location_id = v_converted_loc_id)
  into v_subsequent_refs;

  if v_subsequent_refs = 0 then
    update public.gts_os_customer_locations set active = false where id = v_converted_loc_id;
  end if;

  update public.gts_os_customers set updated_at = now(), version = version + 1 where id = v_master_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, action, details)
  values (v_org_id, 'customer', v_source_id, 'customer_merge_reversed',
          jsonb_build_object('restructure_id', v_restructure_id, 'converted_location_id', v_converted_loc_id, 'subsequent_master_refs_preserved', v_subsequent_refs));

  -- 5. Verify 100% restoration of ALL 8 pre-consolidation relationships + financials + PDF
  if (select status from public.gts_os_customers where id = v_source_id) <> 'active'
     or (select customer_id from public.gts_os_customer_contacts where id = v_contact_id) <> v_source_id
     or (select customer_id from public.gts_os_opportunities where id = v_opp_id) <> v_source_id
     or (select customer_id from public.gts_os_communications where id = v_comm_id) <> v_source_id
     or (select customer_id from public.gts_os_warranties where id = v_warranty_id) <> v_source_id
     or (select customer_id from public.gts_os_service_agreements where id = v_agreement_id) <> v_source_id
     or (select customer_id from public.gts_os_service_requests where id = v_service_id) <> v_source_id
     or (select customer_id from public.gts_os_estimates where id = v_est_id) <> v_source_id
     or (select primary_location_id from public.gts_os_estimates where id = v_est_id) is not null
     or (select customer_id from public.gts_os_projects where id = v_proj_id) <> v_source_id
     or (select primary_location_id from public.gts_os_projects where id = v_proj_id) is not null
     or not exists (select 1 from public.gts_os_proposal_documents where id = v_doc_id and estimate_id = v_est_id) then
    raise exception 'REHEARSAL FAIL: one or more pre-consolidation relationships failed to restore cleanly';
  end if;

  -- Verify financial summary matches exact pre-consolidation total ($69,472.00)
  v_post_recovery_summary := public.gts_os_customer_account_summary(v_org_id, v_source_id, null);
  if (v_post_recovery_summary->>'revised_contract_cents')::bigint <> (v_pre_summary->>'revised_contract_cents')::bigint then
    raise exception 'REHEARSAL FAIL: financial summary mismatch after recovery (pre=%, post=%)', v_pre_summary, v_post_recovery_summary;
  end if;

  -- 6. Verify SUBSEQUENT post-consolidation records on Master were 100% UNTOUCHED!
  if (select customer_id from public.gts_os_estimates where id = v_subsequent_est_id) <> v_master_id
     or (select primary_location_id from public.gts_os_estimates where id = v_subsequent_est_id) <> v_converted_loc_id
     or (select customer_id from public.gts_os_projects where id = v_subsequent_proj_id) <> v_master_id
     or (select primary_location_id from public.gts_os_projects where id = v_subsequent_proj_id) <> v_converted_loc_id
     or (select active from public.gts_os_customer_locations where id = v_converted_loc_id) <> true
     or v_subsequent_refs <> 2 then
    raise exception 'REHEARSAL FAIL: subsequently created master records or their active location were altered by recovery!';
  end if;

  -- 7. Verify ZERO cross-customer location ownership leaks across the entire org
  select count(*) into v_leaks
  from (
    select e.id from public.gts_os_estimates e join public.gts_os_customer_locations l on l.id = e.primary_location_id
    where e.organization_id = v_org_id and l.customer_id <> e.customer_id
    union all
    select p.id from public.gts_os_projects p join public.gts_os_customer_locations l on l.id = p.primary_location_id
    where p.organization_id = v_org_id and l.customer_id <> p.customer_id
  ) t;

  if v_leaks <> 0 then
    raise exception 'REHEARSAL FAIL: detected % cross-customer location leak(s) after recovery', v_leaks;
  end if;

  raise notice 'TARGETED RECOVERY REHEARSAL PASSED: all 8 pre-consolidation relationships + PDF + $69,472.00 financials restored; 2 subsequent master records preserved untouched; 0 cross-customer leaks.';
end;
$$;

rollback;
