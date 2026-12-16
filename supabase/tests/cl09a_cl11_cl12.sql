-- ============================================================================
-- PROJECT OMEGA — EXECUTABLE SQL ACCEPTANCE SUITE (REQ-CL-09A, CL-11, CL-12)
-- Runs under non-superuser ROLE authenticated for real RLS + privilege testing
-- ============================================================================

begin;

-- Setup synthetic org & identities as superuser before switching to ROLE authenticated
do $$
declare
  v_org_id uuid := '99990001-0000-4000-8000-000000000001';
  v_admin_id uuid := '99990002-0000-4000-8000-000000000001';
  v_pm_id uuid := '99990003-0000-4000-8000-000000000001';
  v_tech_id uuid := '99990004-0000-4000-8000-000000000001';
begin
  insert into auth.users (id, email)
  values
    (v_admin_id, 'cl09a-admin@gts.local'),
    (v_pm_id, 'cl09a-pm@gts.local'),
    (v_tech_id, 'cl09a-tech@gts.local')
  on conflict (id) do nothing;

  insert into public.gts_field_organizations (id, name, slug)
  values (v_org_id, 'CL09A Synthetic Org', 'cl09a-synthetic-org')
  on conflict (id) do nothing;

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active)
  values
    (v_org_id, v_admin_id, 'admin', 'Synthetic Admin', true),
    (v_org_id, v_pm_id, 'project_manager', 'Synthetic PM', true),
    (v_org_id, v_tech_id, 'technician', 'Synthetic Tech', true)
  on conflict (organization_id, user_id) do nothing;

  insert into public.gts_os_role_grants (organization_id, user_id, os_role, active)
  values
    (v_org_id, v_admin_id, 'admin', true),
    (v_org_id, v_pm_id, 'project_manager', true)
  on conflict do nothing;

  insert into storage.objects (bucket_id, name, owner)
  values
    ('gts-proposals', v_org_id::text || '/cl09a/rev1.pdf', v_admin_id),
    ('gts-proposals', v_org_id::text || '/cl09a/bcms-rev1.pdf', v_admin_id)
  on conflict do nothing;
end;
$$;

-- Switch to non-superuser authenticated role for all acceptance assertions
set local role authenticated;
select set_config('request.jwt.claim.sub', '99990002-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $$
declare
  v_org_id uuid := '99990001-0000-4000-8000-000000000001';
  v_admin_id uuid := '99990002-0000-4000-8000-000000000001';
  v_pm_id uuid := '99990003-0000-4000-8000-000000000001';
  v_tech_id uuid := '99990004-0000-4000-8000-000000000001';

  v_class_count int;
  v_master_id uuid;
  v_site_cust_id uuid;
  v_other_cust_id uuid;
  v_bulk_c1 uuid;
  v_bulk_c2 uuid;
  v_opp_id uuid;
  v_conv_opp jsonb;
  v_opp_cust_id uuid;
  v_opp_class text;

  v_est_res jsonb;
  v_est_id uuid;
  v_doc_res jsonb;
  v_impact jsonb;
  v_merge_res jsonb;
  v_replay_res jsonb;
  v_converted_loc_id uuid;
  v_post_est record;
  v_post_src record;

  v_loc1 uuid;
  v_loc2 uuid;
  v_other_loc uuid;
  v_inactive_loc uuid;
  v_dup_src_cust uuid;
  v_dup_src_loc uuid;
  v_dup_est_id uuid;
  v_dup_proj_res jsonb;
  v_dup_proj_id uuid;
  v_prop_loc_res jsonb;
  v_prop_loc_id uuid;
  v_proj_res jsonb;
  v_proj_row record;
  v_bulk_res jsonb;
  v_bc_src uuid;
  v_bc_est_id uuid;
  v_bc_proj_id uuid;
  v_bc_merge jsonb;
  v_bc_loc_id uuid;
  v_bc_summary jsonb;
  v_sep_src1 uuid;
  v_sep_est1 uuid;
  v_sep_proj1 uuid;
  v_sep_src2 uuid;
  v_sep_loc2 uuid;
  v_sep_est2 uuid;
  v_sep_proj2 uuid;
  v_sep_moving_proj2 uuid;
  v_moving_proj_row record;
  v_cross_cust_leaks int;
  v_failed boolean;
begin
  -- =========================================================================
  -- PART 1: REQ-CL-11 — CUSTOMER BUSINESS CLASSIFICATIONS (B01-B08)
  -- =========================================================================

  -- B01: 5 canonical categories seeded & readable
  select count(*) into v_class_count from public.gts_os_customer_classifications where active = true;
  if v_class_count <> 5 then
    raise exception 'B01 FAIL: expected 5 active customer classifications, got %', v_class_count;
  end if;

  -- B02: Default classification on insert is 'uncategorized' (never auto-classified by name)
  insert into public.gts_os_customers (
    organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier
  ) values (
    v_org_id, 'Synthetic County Board of Education', 'District Admin', 'ap@synboe.local', '100 Main St, Homer GA', 'Net 30', 'regional'
  ) returning id into v_master_id;

  if (select business_classification from public.gts_os_customers where id = v_master_id) <> 'uncategorized' then
    raise exception 'B02 FAIL: new customer should default to uncategorized';
  end if;

  -- B03: Explicit classification on direct insert works while protected lifecycle columns stay blocked
  insert into public.gts_os_customers (
    organization_id, name, contact_name, contact_email, billing_address, payment_terms, business_classification
  ) values (
    v_org_id, 'Synthetic Electric Co', 'Sam Sparks', 'sam@synelec.local', '200 Volt Rd, Atlanta GA', 'Net 30', 'electrical_contractor'
  ) returning id into v_other_cust_id;

  if (select business_classification from public.gts_os_customers where id = v_other_cust_id) <> 'electrical_contractor' then
    raise exception 'B03 FAIL: explicit business_classification did not persist';
  end if;

  -- B04: gts_os_update_customer updates classification & rejects invalid classification
  perform public.gts_os_update_customer(
    v_org_id, v_master_id, 'Synthetic County Board of Education',
    null, null, null, null, null, null, null, 1, 'end_user'
  );
  if (select business_classification from public.gts_os_customers where id = v_master_id) <> 'end_user' then
    raise exception 'B04 FAIL: gts_os_update_customer did not persist end_user classification';
  end if;

  v_failed := false;
  begin
    perform public.gts_os_update_customer(
      v_org_id, v_master_id, 'Synthetic County Board of Education',
      null, null, null, null, null, null, null, 2, 'invalid_category'
    );
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'B04b FAIL: invalid classification code should be rejected with 22023';
  end if;

  -- B05: Prospect opportunity carries prospect_business_classification into new customer on conversion
  insert into public.gts_os_opportunities (
    organization_id, customer_id, prospect_company, prospect_contact_name, prospect_email,
    prospect_address, prospect_business_classification, title, estimated_value_cents, status
  ) values (
    v_org_id, null, 'Synthetic Apex GC LLC', 'Pat Builder', 'pat@apexgc.local',
    '300 Peachtree St, Atlanta GA', 'general_contractor', 'Lobby Access Control', 4500000, 'new_opportunity'
  ) returning id into v_opp_id;

  v_conv_opp := public.gts_os_convert_opportunity_to_customer(v_org_id, v_opp_id);
  v_opp_cust_id := (v_conv_opp->>'customer_id')::uuid;
  select business_classification into v_opp_class from public.gts_os_customers where id = v_opp_cust_id;
  if v_opp_class <> 'general_contractor' then
    raise exception 'B05 FAIL: expected general_contractor on converted prospect customer, got %', v_opp_class;
  end if;

  -- B06: Bulk classification works for admin and rejects non-admin (PM)
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_id, 'Synthetic Sub A', 'Sub A', 'a@sub.local', '1 Sub Way', 'Net 30') returning id into v_bulk_c1;
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_id, 'Synthetic Sub B', 'Sub B', 'b@sub.local', '2 Sub Way', 'Net 30') returning id into v_bulk_c2;

  -- Switch to PM: must be denied 42501
  perform set_config('request.jwt.claim.sub', v_pm_id::text, true);
  v_failed := false;
  begin
    perform public.gts_os_bulk_classify_customers(v_org_id, array[v_bulk_c1, v_bulk_c2], 'subcontractor');
  exception when sqlstate '42501' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'B06 FAIL: project_manager must not be allowed to bulk-classify customers';
  end if;

  -- Back to Admin: succeeds
  perform set_config('request.jwt.claim.sub', v_admin_id::text, true);
  v_bulk_res := public.gts_os_bulk_classify_customers(v_org_id, array[v_bulk_c1, v_bulk_c2], 'subcontractor');
  if coalesce((v_bulk_res->>'updated_count')::int, 0) <> 2 then
    raise exception 'B06b FAIL: expected updated_count = 2, got %', v_bulk_res;
  end if;

  -- B07: Protected lifecycle columns still cannot be updated directly by authenticated role
  v_failed := false;
  begin
    update public.gts_os_customers set status = 'archived' where id = v_bulk_c1;
  exception when insufficient_privilege then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'B07 FAIL: direct UPDATE on protected status column must fail with insufficient_privilege';
  end if;

  -- =========================================================================
  -- PART 2: REQ-CL-09A — CUSTOMER-TO-LOCATION CONVERSION (C01-C09)
  -- =========================================================================

  -- Create standalone site customer (0 physical locations) + active submitted proposal + PDF document
  insert into public.gts_os_customers (
    organization_id, name, contact_name, contact_email, billing_address, payment_terms, business_classification
  ) values (
    v_org_id, 'Synthetic Site Middle School', 'Principal Lee', 'lee@synboe.local', 'PO Box 10, Homer GA', 'Net 30', 'end_user'
  ) returning id into v_site_cust_id;

  v_est_res := public.gts_os_create_proposal(
    v_org_id, v_site_cust_id, 'PROP-SYN-CL09A', 'Middle School Surveillance Upgrade',
    'Synthetic Site Middle School', '712 Thompson St, Homer, GA', 'Upgrade existing campus cameras',
    'pdf_upload', array['surveillance']::text[], 'services', 'lump_sum',
    6947200, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', null, null
  );
  v_est_id := (v_est_res->>'estimate_id')::uuid;

  v_doc_res := public.gts_os_register_proposal_document(
    v_org_id, v_est_id, 'GTS-Proposal-Middle-School.pdf', 124000,
    repeat('a', 64), v_org_id::text || '/cl09a/rev1.pdf'
  );

  -- C01: Deletion must remain blocked due to active proposal
  v_impact := public.gts_os_customer_lifecycle_impact(v_org_id, v_site_cust_id);
  if coalesce((v_impact->>'can_delete')::boolean, true) <> false then
    raise exception 'C01 FAIL: customer with active proposal must NOT be deletable';
  end if;

  -- C02: Customer-to-location conversion without explicit physical address must fail (never silently use billing address)
  v_failed := false;
  begin
    perform public.gts_os_merge_customers(
      v_org_id, v_site_cust_id, v_master_id, 'merge-cl09a-missing-addr',
      '{}'::jsonb, false, 1, 2,
      jsonb_build_object('enabled', true, 'label', 'Synthetic Site Middle School', 'address', '')
    );
  exception when sqlstate '22023' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'C02 FAIL: customer-to-location conversion without physical address must fail with 22023';
  end if;

  -- C03: Customer-to-location conversion with verified physical address succeeds & preserves proposal ID/PDF/value
  v_merge_res := public.gts_os_merge_customers(
    v_org_id, v_site_cust_id, v_master_id, 'merge-cl09a-ok',
    '{}'::jsonb, false, 1, 2,
    jsonb_build_object(
      'enabled', true,
      'label', 'Synthetic Site Middle School',
      'location_code', 'SYN-MS',
      'address', '712 Thompson St',
      'city', 'Homer',
      'state', 'GA',
      'postal_code', '30547'
    )
  );
  v_converted_loc_id := (v_merge_res->>'converted_location_id')::uuid;
  if v_converted_loc_id is null then
    raise exception 'C03 FAIL: converted_location_id should be returned';
  end if;

  select * into v_post_est from public.gts_os_estimates where id = v_est_id;
  if v_post_est.customer_id <> v_master_id
     or v_post_est.primary_location_id <> v_converted_loc_id
     or not (v_converted_loc_id = any(v_post_est.location_ids))
     or v_post_est.subtotal_cents <> 6947200
     or v_post_est.estimate_number <> 'PROP-SYN-CL09A' then
    raise exception 'C03b FAIL: proposal did not preserve identity/value or link to converted location: %', row_to_json(v_post_est);
  end if;

  if not exists (select 1 from public.gts_os_proposal_documents where estimate_id = v_est_id and file_name = 'GTS-Proposal-Middle-School.pdf') then
    raise exception 'C03c FAIL: proposal PDF document was lost during consolidation';
  end if;

  select * into v_post_src from public.gts_os_customers where id = v_site_cust_id;
  if v_post_src.status <> 'merged' or v_post_src.merged_into_customer_id <> v_master_id then
    raise exception 'C03d FAIL: source customer not properly marked merged into master';
  end if;

  -- C04: Idempotent replay returns same restructure + converted_location_id without duplicating location
  v_replay_res := public.gts_os_merge_customers(
    v_org_id, v_site_cust_id, v_master_id, 'merge-cl09a-ok',
    '{}'::jsonb, false, 1, 2,
    jsonb_build_object('enabled', true, 'label', 'Synthetic Site Middle School', 'address', '712 Thompson St')
  );
  if coalesce((v_replay_res->>'idempotent_replay')::boolean, false) <> true
     or (v_replay_res->>'converted_location_id')::uuid <> v_converted_loc_id then
    raise exception 'C04 FAIL: idempotent replay did not return original converted_location_id';
  end if;

  -- =========================================================================
  -- PART 3: REQ-CL-12 — PROPOSAL LOCATION SELECTION & PROJECT CARRY-FORWARD (P01-P12)
  -- =========================================================================

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_master_id, 'SYN-HS', 'Synthetic High School', '1486 Historic Homer Hwy', 'Homer', 'GA', '30547', true)
  returning id into v_loc1;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_master_id, 'SYN-ES', 'Synthetic Elementary', '335 Evans St', 'Homer', 'GA', '30547', true)
  returning id into v_loc2;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_other_cust_id, 'OTH-01', 'Other Customer HQ', '999 Other Blvd', 'Atlanta', 'GA', '30301', true)
  returning id into v_other_loc;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_master_id, 'SYN-OLD', 'Closed Annex', '10 Old Rd', 'Homer', 'GA', '30547', false)
  returning id into v_inactive_loc;

  -- P01: Cross-customer primary_location_id MUST be rejected (42501)
  v_failed := false;
  begin
    perform public.gts_os_create_proposal(
      v_org_id, v_master_id, 'PROP-SYN-XLOC', 'Invalid Cross-Customer Location',
      '', '', '', 'pdf_upload', array['general_service']::text[], 'services', 'lump_sum',
      150000, 'tax_exempt', 0, 0, 'Single payment upon completion',
      '[]'::jsonb, '[]'::jsonb, false, '', 'draft', v_other_loc, array[v_other_loc]
    );
  exception when sqlstate '42501' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'P01 FAIL: cross-customer primary_location_id must be rejected with 42501';
  end if;

  -- P02: Cross-customer entry inside location_ids array MUST be rejected (42501)
  v_failed := false;
  begin
    perform public.gts_os_create_proposal(
      v_org_id, v_master_id, 'PROP-SYN-XARR', 'Invalid Cross-Customer Array',
      '', '', '', 'pdf_upload', array['general_service']::text[], 'services', 'lump_sum',
      150000, 'tax_exempt', 0, 0, 'Single payment upon completion',
      '[]'::jsonb, '[]'::jsonb, false, '', 'draft', v_loc1, array[v_loc1, v_other_loc]
    );
  exception when sqlstate '42501' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'P02 FAIL: cross-customer location_ids entry must be rejected with 42501';
  end if;

  -- P03: Inactive location MUST be rejected (42501)
  v_failed := false;
  begin
    perform public.gts_os_create_proposal(
      v_org_id, v_master_id, 'PROP-SYN-INACT', 'Invalid Inactive Location',
      '', '', '', 'pdf_upload', array['general_service']::text[], 'services', 'lump_sum',
      150000, 'tax_exempt', 0, 0, 'Single payment upon completion',
      '[]'::jsonb, '[]'::jsonb, false, '', 'draft', v_inactive_loc, null
    );
  exception when sqlstate '42501' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'P03 FAIL: inactive location must be rejected with 42501';
  end if;

  -- P04: Multi-location proposal persists primary_location_id, location_ids, and auto-populates site_name/site_location
  v_prop_loc_res := public.gts_os_create_proposal(
    v_org_id, v_master_id, 'PROP-SYN-LOC12', 'Campus Fiber Backbone',
    '', '', 'Connect High School and Elementary', 'manual',
    array['general_service']::text[], 'services', 'lump_sum',
    2500000, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_loc1, array[v_loc1, v_loc2]
  );
  v_prop_loc_id := (v_prop_loc_res->>'estimate_id')::uuid;

  select * into v_post_est from public.gts_os_estimates where id = v_prop_loc_id;
  if v_post_est.primary_location_id <> v_loc1
     or array_length(v_post_est.location_ids, 1) <> 2
     or not (v_loc2 = any(v_post_est.location_ids))
     or v_post_est.site_name <> 'Synthetic High School'
     or position('1486 Historic Homer Hwy' in v_post_est.site_location) = 0 then
    raise exception 'P04 FAIL: proposal location fields or auto-populated address mismatch: %', row_to_json(v_post_est);
  end if;

  -- P05: Accept & convert proposal -> project MUST carry primary_location_id and location_ids!
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_prop_loc_id, 'Superintendent Jane', 'signed_pdf', 'PO-SYN-100');
  v_proj_res := public.gts_os_convert_estimate_to_project(v_org_id, v_prop_loc_id, 'WO-SYN-LOC12', v_tech_id, current_date + 2);

  select * into v_proj_row from public.gts_os_projects where id = (v_proj_res->>'project_id')::uuid;
  if v_proj_row.primary_location_id <> v_loc1
     or array_length(v_proj_row.location_ids, 1) <> 2
     or not (v_loc2 = any(v_proj_row.location_ids)) then
    raise exception 'P05 FAIL: project did not carry forward proposal primary_location_id / location_ids: %', row_to_json(v_proj_row);
  end if;

  -- C05: Duplicate location merge remaps BOTH primary_location_id AND location_ids arrays on proposals & projects
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_id, 'Duplicate Site Shell', 'Dup', 'dup@syn.local', '1486 Historic Homer Hwy', 'Net 30')
  returning id into v_dup_src_cust;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_dup_src_cust, 'DUP-HS', 'High School Dup', '1486 Historic Homer Hwy', 'Homer', 'GA', '30547', true)
  returning id into v_dup_src_loc;

  v_est_res := public.gts_os_create_proposal(
    v_org_id, v_dup_src_cust, 'PROP-SYN-DUP', 'Dup Location Proposal',
    'High School Dup', '1486 Historic Homer Hwy', 'Test dup remap', 'manual',
    array['general_service']::text[], 'services', 'lump_sum',
    100000, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_dup_src_loc, array[v_dup_src_loc]
  );
  v_dup_est_id := (v_est_res->>'estimate_id')::uuid;
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_dup_est_id, 'Dup Approver', 'signed_pdf', 'PO-DUP');
  v_dup_proj_res := public.gts_os_convert_estimate_to_project(v_org_id, v_dup_est_id, 'WO-SYN-DUP', v_tech_id, current_date + 3);
  v_dup_proj_id := (v_dup_proj_res->>'project_id')::uuid;

  perform public.gts_os_merge_customers(
    v_org_id, v_dup_src_cust, v_master_id, 'merge-dup-array-remap',
    jsonb_build_object(v_dup_src_loc::text, v_loc1::text), true, null, null, null
  );

  select * into v_post_est from public.gts_os_estimates where id = v_dup_est_id;
  select * into v_proj_row from public.gts_os_projects where id = v_dup_proj_id;
  if v_post_est.primary_location_id <> v_loc1 or not (v_loc1 = any(v_post_est.location_ids)) or (v_dup_src_loc = any(v_post_est.location_ids)) then
    raise exception 'C05a FAIL: duplicate location merge did not remap estimate location_ids: %', v_post_est.location_ids;
  end if;
  if v_proj_row.primary_location_id <> v_loc1 or not (v_loc1 = any(v_proj_row.location_ids)) or (v_dup_src_loc = any(v_proj_row.location_ids)) then
    raise exception 'C05b FAIL: duplicate location merge did not remap project location_ids: %', v_proj_row.location_ids;
  end if;

  -- P06: Technician cannot create proposals (42501)
  perform set_config('request.jwt.claim.sub', v_tech_id::text, true);
  v_failed := false;
  begin
    perform public.gts_os_create_proposal(
      v_org_id, v_master_id, 'PROP-SYN-TECH', 'Unauthorized Tech Proposal',
      '', '', '', 'manual', array['general_service']::text[], 'services', 'lump_sum',
      100000, 'tax_exempt', 0, 0, 'Single payment upon completion',
      '[]'::jsonb, '[]'::jsonb, false, '', 'draft', v_loc1, array[v_loc1]
    );
  exception when sqlstate '42501' then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'P06 FAIL: technician must not be allowed to create proposals';
  end if;

  -- =========================================================================
  -- PART 4: EXACT BANKS COUNTY REPRODUCTION (C06) & SEPARATE LEGAL ENTITY GUARD (C07)
  -- =========================================================================
  perform set_config('request.jwt.claim.sub', v_admin_id::text, true);

  -- C06: Banks County synthetic reproduction (0 locations, 1 converted proposal + PDF, 1 linked project, 0 invoices)
  insert into public.gts_os_customers (
    organization_id, name, contact_name, contact_email, billing_address, payment_terms, business_classification
  ) values (
    v_org_id, 'Synthetic BC Middle School', 'Jason Test', 'jason@synbc.local', 'PO Box 99, Homer GA', 'Net 30', 'end_user'
  ) returning id into v_bc_src;

  v_est_res := public.gts_os_create_proposal(
    v_org_id, v_bc_src, 'PROP-SYN-BCMS', 'Banks County - Surveillance Upgrade (Synthetic)',
    'Synthetic BC Middle School', '712 Thompson St, Homer, GA', 'Full campus upgrade',
    'pdf_upload', array['surveillance']::text[], 'services', 'lump_sum',
    6947200, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', null, null
  );
  v_bc_est_id := (v_est_res->>'estimate_id')::uuid;

  perform public.gts_os_register_proposal_document(
    v_org_id, v_bc_est_id, 'GTS-Proposal-Synthetic-BCMS.pdf', 98000,
    repeat('b', 64), v_org_id::text || '/cl09a/bcms-rev1.pdf'
  );
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_bc_est_id, 'Jason Test', 'signed_pdf', 'PO-BC-1');
  v_proj_res := public.gts_os_convert_estimate_to_project(v_org_id, v_bc_est_id, 'WO-SYN-BCMS', v_tech_id, current_date + 4);
  v_bc_proj_id := (v_proj_res->>'project_id')::uuid;

  -- Consolidate into Master with same legal billing entity + customer-to-location conversion
  v_bc_merge := public.gts_os_merge_customers(
    v_org_id, v_bc_src, v_master_id, 'merge-syn-bcms-exact',
    '{}'::jsonb, true, null, null,
    jsonb_build_object(
      'enabled', true,
      'label', 'Synthetic BC Middle School',
      'location_code', 'BC-MS',
      'address', '712 Thompson St',
      'city', 'Homer',
      'state', 'GA',
      'postal_code', '30547'
    )
  );
  v_bc_loc_id := (v_bc_merge->>'converted_location_id')::uuid;

  select * into v_post_est from public.gts_os_estimates where id = v_bc_est_id;
  select * into v_proj_row from public.gts_os_projects where id = v_bc_proj_id;

  if v_post_est.customer_id <> v_master_id
     or v_post_est.status <> 'converted'
     or v_post_est.subtotal_cents <> 6947200
     or v_post_est.primary_location_id <> v_bc_loc_id
     or not (v_bc_loc_id = any(v_post_est.location_ids)) then
    raise exception 'C06a FAIL: converted proposal identity/value/location not preserved: %', row_to_json(v_post_est);
  end if;

  if v_proj_row.customer_id <> v_master_id
     or v_proj_row.contract_base_cents <> 6947200
     or v_proj_row.primary_location_id <> v_bc_loc_id
     or not (v_bc_loc_id = any(v_proj_row.location_ids)) then
    raise exception 'C06b FAIL: linked project identity/value/location not preserved: %', row_to_json(v_proj_row);
  end if;

  if not exists (select 1 from public.gts_os_proposal_documents where estimate_id = v_bc_est_id and file_name = 'GTS-Proposal-Synthetic-BCMS.pdf') then
    raise exception 'C06c FAIL: converted proposal PDF lost during consolidation';
  end if;

  v_bc_summary := public.gts_os_customer_account_summary(v_org_id, v_master_id, v_bc_loc_id);
  if coalesce((v_bc_summary->>'revised_contract_cents')::bigint, 0) <> 6947200 then
    raise exception 'C06d FAIL: location-scoped financial summary mismatch: %', v_bc_summary;
  end if;

  -- C07: Separate legal entity (target_reassign_financials = false) MUST NEVER leak destination locations onto retained proposals/projects!
  -- Case 7a: Source with 0 locations + converted proposal + project + convert_source_to_location enabled
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_id, 'Separate Legal Entity A', 'CFO A', 'cfo@sepa.local', '1 Legal Way', 'Net 30')
  returning id into v_sep_src1;

  v_est_res := public.gts_os_create_proposal(
    v_org_id, v_sep_src1, 'PROP-SYN-SEP1', 'Separate Entity Contract A',
    'Separate Legal Entity A', '1 Legal Way', 'Contract A', 'manual',
    array['general_service']::text[], 'services', 'lump_sum',
    300000, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', null, null
  );
  v_sep_est1 := (v_est_res->>'estimate_id')::uuid;
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_sep_est1, 'CFO A', 'signed_pdf', 'PO-SEP1');
  v_proj_res := public.gts_os_convert_estimate_to_project(v_org_id, v_sep_est1, 'WO-SYN-SEP1', v_tech_id, current_date + 5);
  v_sep_proj1 := (v_proj_res->>'project_id')::uuid;

  perform public.gts_os_merge_customers(
    v_org_id, v_sep_src1, v_master_id, 'merge-sep-legal-1',
    '{}'::jsonb, false, null, null,
    jsonb_build_object('enabled', true, 'label', 'Separate Entity Site A', 'address', '1 Legal Way')
  );

  select * into v_post_est from public.gts_os_estimates where id = v_sep_est1;
  select * into v_proj_row from public.gts_os_projects where id = v_sep_proj1;
  if v_post_est.customer_id <> v_sep_src1 or v_post_est.primary_location_id is not null then
    raise exception 'C07a FAIL: retained proposal acquired destination location across legal entities: %', row_to_json(v_post_est);
  end if;
  if v_proj_row.customer_id <> v_sep_src1 or v_proj_row.primary_location_id is not null then
    raise exception 'C07b FAIL: retained project acquired destination location across legal entities: %', row_to_json(v_proj_row);
  end if;

  -- Case 7b + C08: Source with existing physical location referenced by BOTH a retained converted proposal+project
  -- AND a standalone moving project (estimate_id is null) -> moving project MUST remap to cloned successor location!
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_id, 'Separate Legal Entity B', 'CFO B', 'cfo@sepb.local', '2 Legal Way', 'Net 30')
  returning id into v_sep_src2;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state, postal_code, active)
  values (v_org_id, v_sep_src2, 'SEPB-01', 'Separate Entity Site B', '2 Legal Way', 'Atlanta', 'GA', '30301', true)
  returning id into v_sep_loc2;

  v_est_res := public.gts_os_create_proposal(
    v_org_id, v_sep_src2, 'PROP-SYN-SEP2', 'Separate Entity Contract B',
    'Separate Entity Site B', '2 Legal Way', 'Contract B', 'manual',
    array['general_service']::text[], 'services', 'lump_sum',
    400000, 'tax_exempt', 0, 0, 'Single payment upon completion',
    '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_sep_loc2, array[v_sep_loc2]
  );
  v_sep_est2 := (v_est_res->>'estimate_id')::uuid;
  perform public.gts_os_record_proposal_acceptance(v_org_id, v_sep_est2, 'CFO B', 'signed_pdf', 'PO-SEP2');
  v_proj_res := public.gts_os_convert_estimate_to_project(v_org_id, v_sep_est2, 'WO-SYN-SEP2', v_tech_id, current_date + 6);
  v_sep_proj2 := (v_proj_res->>'project_id')::uuid;

  -- Standalone moving project (estimate_id is null) referencing v_sep_loc2
  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, project_code, proposal_title, status,
    contract_base_cents, primary_location_id, location_ids
  ) values (
    v_org_id, v_sep_src2, null, 'PRJ-SYN-MOV-C08', 'Standalone Service Project at Site B', 'planning',
    75000, v_sep_loc2, array[v_sep_loc2]
  ) returning id into v_sep_moving_proj2;

  perform public.gts_os_merge_customers(
    v_org_id, v_sep_src2, v_master_id, 'merge-sep-legal-2',
    '{}'::jsonb, false, null, null, null
  );

  -- C08: Moving standalone project must move to v_master_id AND remap primary_location_id + location_ids to cloned successor!
  select * into v_moving_proj_row from public.gts_os_projects where id = v_sep_moving_proj2;
  if v_moving_proj_row.customer_id <> v_master_id
     or v_moving_proj_row.primary_location_id is null
     or v_moving_proj_row.primary_location_id = v_sep_loc2
     or not exists (
       select 1 from public.gts_os_customer_locations l
       where l.id = v_moving_proj_row.primary_location_id
         and l.customer_id = v_master_id
         and l.active = true
     )
     or (v_sep_loc2 = any(v_moving_proj_row.location_ids))
     or not (v_moving_proj_row.primary_location_id = any(v_moving_proj_row.location_ids)) then
    raise exception 'C08 FAIL: moving standalone project did not remap to active cloned successor location under master: %', row_to_json(v_moving_proj_row);
  end if;

  -- Global cross-customer location ownership invariant across ALL estimates & projects in org!
  select count(*) into v_cross_cust_leaks
  from (
    select e.id
    from public.gts_os_estimates e
    join public.gts_os_customer_locations l on l.id = e.primary_location_id
    where e.organization_id = v_org_id and l.customer_id <> e.customer_id
    union all
    select p.id
    from public.gts_os_projects p
    join public.gts_os_customer_locations l on l.id = p.primary_location_id
    where p.organization_id = v_org_id and l.customer_id <> p.customer_id
  ) leaks;

  if v_cross_cust_leaks <> 0 then
    raise exception 'C07c FAIL: detected % cross-customer location ownership leak(s) after restructuring!', v_cross_cust_leaks;
  end if;

  raise notice 'ALL REQ-CL-09A, REQ-CL-11 & REQ-CL-12 SQL ACCEPTANCE GATES PASSED (B01-B07, C01-C07, P01-P06)';
end;
$$;

rollback;
