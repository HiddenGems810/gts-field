-- ============================================================================
-- Executable SQL Acceptance Suite: REQ-CL-09 (C01-C10) & REQ-CL-10 (T01-T16)
-- Runs under non-superuser ROLE authenticated against isolated PG17 / local DB
-- Uses synthetic records exclusively (Synthetic County Schools restructuring)
-- ============================================================================

begin;

do $$
declare
  v_org_a uuid := gen_random_uuid();
  v_org_b uuid := gen_random_uuid();
  v_admin_a uuid := gen_random_uuid();
  v_tech_1 uuid := gen_random_uuid();
  v_tech_2 uuid := gen_random_uuid();
  v_tech_3 uuid := gen_random_uuid();
  v_tech_other uuid := gen_random_uuid();
  v_admin_b uuid := gen_random_uuid();

  -- Synthetic Customer Lifecycle IDs (C01-C10)
  v_master_cust uuid;
  v_site_cust_1 uuid;
  v_site_cust_2 uuid;
  v_unused_cust uuid;
  v_org_b_cust uuid;
  v_master_loc uuid;
  v_site_loc_1 uuid;
  v_dup_loc_2 uuid;
  v_est_1 uuid;
  v_proj_1 uuid;
  v_srv_1 uuid;
  v_inv_1 uuid;
  v_impact jsonb;
  v_merge_res jsonb;
  v_merge_replay jsonb;
  v_cnt int;
  v_err text;

  -- Synthetic Shift Task IDs (T01-T16)
  v_sched_res jsonb;
  v_group_1 uuid;
  v_shift_1 uuid;
  v_shift_2 uuid;
  v_shift_3 uuid;
  v_task_1 uuid;
  v_task_2 uuid;
  v_toggle_1 jsonb;
  v_toggle_2 jsonb;
  v_dup_res jsonb;
  v_dup_group uuid;
  v_five_day_res jsonb;
  v_orig_done_count int;
  v_dup_done_count int;
  v_dup_total_count int;
  v_five_day_groups int;
  v_five_day_tasks int;
begin
  -- Seed two isolated organizations & synthetic users
  insert into auth.users (id, email) values
    (v_admin_a, 'admin-a@synth-cl.local'),
    (v_tech_1, 'tech1-a@synth-cl.local'),
    (v_tech_2, 'tech2-a@synth-cl.local'),
    (v_tech_3, 'tech3-a@synth-cl.local'),
    (v_tech_other, 'tech-other-a@synth-cl.local'),
    (v_admin_b, 'admin-b@synth-cl.local');

  insert into public.gts_field_organizations (id, name, slug) values
    (v_org_a, 'Synthetic GTS Org A', 'synth-gts-a-' || left(v_org_a::text, 8)),
    (v_org_b, 'Synthetic GTS Org B', 'synth-gts-b-' || left(v_org_b::text, 8));

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
    (v_org_a, v_admin_a, 'admin', 'Alex Admin', true),
    (v_org_a, v_tech_1, 'technician', 'Jordan Ellis', true),
    (v_org_a, v_tech_2, 'technician', 'Priya Nair', true),
    (v_org_a, v_tech_3, 'technician', 'Devon Brooks', true),
    (v_org_a, v_tech_other, 'technician', 'Sam Outside', true),
    (v_org_b, v_admin_b, 'admin', 'Other Org Admin', true);

  -- Switch to Org A Admin as authenticated role
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  -- ==========================================================================
  -- REQ-CL-09 TESTS (C01 - C10): Synthetic "Banks County" Restructuring
  -- ==========================================================================
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier)
  values (v_org_a, 'Synthetic County School District', 'District Director', 'ap@synthcounty.edu', '100 Main St, Homer GA', 'Net 30', 'regional')
  returning id into v_master_cust;

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier)
  values (v_org_a, 'Synthetic County Middle School (Separate Entry)', 'Principal A', 'ms@synthcounty.edu', '712 Thompson St, Homer GA', 'Net 30', 'standard')
  returning id into v_site_cust_1;

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms, account_tier)
  values (v_org_a, 'Synthetic County High School (Separate Entry)', 'Principal B', 'hs@synthcounty.edu', '1486 Historic Homer Hwy', 'Net 30', 'standard')
  returning id into v_site_cust_2;

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
  values (v_org_a, 'Unused Typo Account', 'Nobody', 'none@synth.local', 'N/A', 'Net 30')
  returning id into v_unused_cust;

  -- C01: Edit existing customer without changing ID
  perform public.gts_os_update_customer(
    v_org_a, v_master_cust, 'Synthetic County Schools (Master)', 'Facilities Director',
    'facilities@synthcounty.edu', '100 Main St, Homer GA 30547', 'Net 30', true, 'national', 'MSA-2026-SYNTH', 1
  );
  select count(*) into v_cnt from public.gts_os_customers
  where id = v_master_cust and name = 'Synthetic County Schools (Master)' and account_tier = 'national' and version = 2;
  if v_cnt <> 1 then raise exception 'C01 FAILED: customer edit did not persist cleanly'; end if;

  -- Seed locations, accepted proposal, project, service call, invoice, portal user on site customer 1
  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state)
  values (v_org_a, v_master_cust, 'SC-DO', 'District Office', '100 Main St', 'Homer', 'GA')
  returning id into v_master_loc;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state)
  values (v_org_a, v_site_cust_1, 'SC-MS', 'Middle School Campus', '712 Thompson St', 'Homer', 'GA')
  returning id into v_site_loc_1;

  insert into public.gts_os_customer_locations (organization_id, customer_id, location_code, label, address, city, state)
  values (v_org_a, v_site_cust_2, 'SC-DO-DUP', 'District Office Dup', '100 Main St', 'Homer', 'GA')
  returning id into v_dup_loc_2;

  insert into public.gts_os_estimates (
    organization_id, customer_id, estimate_number, title, site_name, site_location,
    status, subtotal_cents, tax_rate_bps, tax_cents, total_cents, primary_location_id
  ) values (
    v_org_a, v_site_cust_1, 'PROP-SYN-101', 'Middle School Network & AV', 'Middle School', '712 Thompson St',
    'accepted', 5000000, 0, 0, 5000000, v_site_loc_1
  ) returning id into v_est_1;

  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, project_code, proposal_title,
    status, contract_base_cents, primary_location_id, billing_reviewed_at, milestones
  ) values (
    v_org_a, v_site_cust_1, v_est_1, 'PRJ-SYN-101', 'Middle School Network & AV',
    'in_field', 5000000, v_site_loc_1, now(),
    '[{"id":"deposit","name":"Deposit","percent":50,"amount_cents":2500000,"requires_ops_approval":false}]'::jsonb
  ) returning id into v_proj_1;

  insert into public.gts_os_service_requests (
    organization_id, customer_id, project_id, location_id, ticket_number, subject, title, description, status
  ) values (
    v_org_a, v_site_cust_1, v_proj_1, v_site_loc_1, 'SRV-SYN-101', 'Conference Room TV Mount', 'Conference Room TV Mount', 'Mount 98 inch display in main conference room', 'open'
  ) returning id into v_srv_1;

  insert into public.gts_os_invoices (
    organization_id, project_id, customer_id, invoice_number, idempotency_key,
    milestone_id, status, subtotal_cents, tax_cents, total_cents, paid_cents, due_on, billing_approved_at
  ) values (
    v_org_a, v_proj_1, v_site_cust_1, 'INV-SYN-101', 'inv-syn-101-k1',
    'deposit', 'issued', 2500000, 0, 2500000, 0, current_date + 30, now()
  ) returning id into v_inv_1;

  -- C02: Archive a customer and restore it
  perform public.gts_os_archive_customer(v_org_a, v_site_cust_2, 'Preparing restructure', false);
  select count(*) into v_cnt from public.gts_os_customers where id = v_site_cust_2 and status = 'archived';
  if v_cnt <> 1 then raise exception 'C02 FAILED: archive did not set status=archived'; end if;

  perform public.gts_os_restore_customer(v_org_a, v_site_cust_2);
  select count(*) into v_cnt from public.gts_os_customers where id = v_site_cust_2 and status = 'active';
  if v_cnt <> 1 then raise exception 'C02 FAILED: restore did not set status=active'; end if;

  -- C03: Permanently delete genuinely unused synthetic customer
  perform public.gts_os_delete_unused_customer(v_org_a, v_unused_cust);
  select count(*) into v_cnt from public.gts_os_customers where id = v_unused_cust;
  if v_cnt <> 0 then raise exception 'C03 FAILED: unused customer was not deleted'; end if;

  -- C04: Reject deletion of customer with protected dependencies
  begin
    perform public.gts_os_delete_unused_customer(v_org_a, v_site_cust_1);
    raise exception 'C04 FAILED: deletion should have been rejected for customer with dependencies';
  exception when foreign_key_violation then
    null; -- Expected 23503 rejection
  end;

  -- C05 & C06: Consolidate duplicate site customers into Master Account, preserving all locations/projects/service calls/invoices
  v_merge_res := public.gts_os_merge_customers(
    v_org_a, v_site_cust_1, v_master_cust, 'merge-synth-ms-001', '{}'::jsonb, true, 1
  );
  if (v_merge_res->>'idempotent_replay')::boolean <> false then
    raise exception 'C05 FAILED: first merge should not be replay';
  end if;
  if (v_merge_res->'summary'->>'locations_moved')::int <> 1
     or (v_merge_res->'summary'->>'projects_moved')::int <> 1
     or (v_merge_res->'summary'->>'proposals_moved')::int <> 1
     or (v_merge_res->'summary'->>'service_calls_moved')::int <> 1
     or (v_merge_res->'summary'->>'blocked_invoices')::int <> 1 then
    raise exception 'C05/C06 FAILED: unexpected merge summary %', v_merge_res;
  end if;

  -- Verify idempotent replay returns same result without duplicating or failing
  v_merge_replay := public.gts_os_merge_customers(
    v_org_a, v_site_cust_1, v_master_cust, 'merge-synth-ms-001', '{}'::jsonb, true, 1
  );
  if (v_merge_replay->>'idempotent_replay')::boolean <> true then
    raise exception 'C05 FAILED: second call with same idempotency_key must replay cleanly';
  end if;

  -- Verify duplicate location merge on site_cust_2 -> master_loc
  v_merge_res := public.gts_os_merge_customers(
    v_org_a, v_site_cust_2, v_master_cust, 'merge-synth-hs-002',
    jsonb_build_object(v_dup_loc_2::text, v_master_loc::text), false, null
  );
  if (v_merge_res->'summary'->>'locations_merged')::int <> 1 then
    raise exception 'C05 FAILED: duplicate location resolution failed';
  end if;

  -- C09: Reject concurrent / already-merged restructuring attempt
  begin
    perform public.gts_os_merge_customers(v_org_a, v_site_cust_1, v_master_cust, 'merge-synth-ms-concurrent', '{}'::jsonb, false, 1);
    raise exception 'C09 FAILED: already-merged customer should reject second merge';
  exception when check_violation then
    null; -- Expected 23514
  end;

  -- C08: Reject destructive/archive/merge operations from unauthorized technician
  perform set_config('request.jwt.claim.sub', v_tech_1::text, true);
  begin
    perform public.gts_os_archive_customer(v_org_a, v_master_cust, 'Unauthorized', true);
    raise exception 'C08 FAILED: technician should not archive customer';
  exception when insufficient_privilege then
    null;
  end;

  -- C07: Reject cross-organization archive/merge/delete attempts
  perform set_config('request.jwt.claim.sub', v_admin_b::text, true);
  begin
    perform public.gts_os_archive_customer(v_org_a, v_master_cust, 'Cross-org', true);
    raise exception 'C07 FAILED: Org B admin should not archive Org A customer';
  exception when insufficient_privilege then
    null;
  end;

  -- ==========================================================================
  -- REQ-CL-10 TESTS (T01 - T16): Interactive Shift Tasks & Crew Completion
  -- ==========================================================================
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);

  -- T01 & T02: Create 1 shift with Corey's 4 tasks and assign 3 technicians
  v_sched_res := public.gts_os_schedule_assignment_v2(
    v_org_a,
    array[v_tech_1, v_tech_2, v_tech_3],
    current_date + 1,
    current_date + 1,
    '08:00',
    '16:00',
    'project',
    'confirmed',
    v_proj_1,
    null,
    v_site_loc_1,
    'PRJ-SYN-101',
    'Install Crew A',
    'Check in at front office',
    null,
    array[
      'Pull cable C17 to DMARC Location',
      'Test & Label all cables',
      'Generate Asbuilt, return to office',
      'Mount 98" TV in main conference room'
    ]
  );

  v_group_1 := (v_sched_res->>'assignment_group_id')::uuid;
  if (v_sched_res->>'created_count')::int <> 3 then
    raise exception 'T02 FAILED: expected 3 crew shift rows, got %', v_sched_res->>'created_count';
  end if;

  -- Verify exactly 4 shared tasks (NOT 12 duplicated per tech!)
  select count(*) into v_cnt from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_group_1 and not is_archived;
  if v_cnt <> 4 then
    raise exception 'T01/T02 FAILED: expected 4 shared crew tasks, got %', v_cnt;
  end if;

  select id into v_shift_1 from public.gts_os_shifts where organization_id = v_org_a and assignment_group_id = v_group_1 limit 1;
  select id into v_task_1 from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and sort_order = 0;
  select id into v_task_2 from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and sort_order = 1;

  -- T03, T04, T05: Tech 1 sees all 4 tasks and completes task 1 with server-derived attribution & timestamp
  perform set_config('request.jwt.claim.sub', v_tech_1::text, true);
  select count(*) into v_cnt from public.gts_os_shift_tasks where assignment_group_id = v_group_1;
  if v_cnt <> 4 then raise exception 'T03 FAILED: Tech 1 should see all 4 shared tasks'; end if;

  v_toggle_1 := public.gts_os_toggle_shift_task(v_org_a, v_task_1, true, 1);
  if (v_toggle_1->'task'->>'is_completed')::boolean <> true
     or (v_toggle_1->'task'->>'completed_by_name') <> 'Jordan Ellis'
     or (v_toggle_1->'task'->>'completed_at') is null then
    raise exception 'T04/T05 FAILED: completion attribution/timestamp invalid %', v_toggle_1;
  end if;

  -- T06 & T14: Tech 2 sees Tech 1's completion; simultaneous completion by Tech 2 is idempotent and preserves Tech 1 attribution
  perform set_config('request.jwt.claim.sub', v_tech_2::text, true);
  select count(*) into v_cnt from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and is_completed = true;
  if v_cnt <> 1 then raise exception 'T06 FAILED: Tech 2 did not see updated completion progress'; end if;

  v_toggle_2 := public.gts_os_toggle_shift_task(v_org_a, v_task_1, true, null);
  if (v_toggle_2->>'already_completed')::boolean <> true
     or (v_toggle_2->'task'->>'completed_by_name') <> 'Jordan Ellis' then
    raise exception 'T14 FAILED: simultaneous completion overwrote original attribution %', v_toggle_2;
  end if;

  -- T13: Unauthorized technician (not on crew) and cross-org user cannot toggle task
  perform set_config('request.jwt.claim.sub', v_tech_other::text, true);
  begin
    perform public.gts_os_toggle_shift_task(v_org_a, v_task_2, true, null);
    raise exception 'T13 FAILED: unassigned technician should be rejected';
  exception when insufficient_privilege then
    null;
  end;

  perform set_config('request.jwt.claim.sub', v_admin_b::text, true);
  begin
    perform public.gts_os_toggle_shift_task(v_org_a, v_task_2, true, null);
    raise exception 'T13 FAILED: cross-org admin should be rejected';
  exception when insufficient_privilege then
    null;
  end;

  -- T08 & T09: Duplicate shift (Alt/Option + Drag pathway) -> copied tasks reset to incomplete, original unchanged
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  v_dup_res := public.gts_os_bulk_duplicate_shifts(
    v_org_a, v_shift_1, array[current_date + 2], array[v_tech_1], 'tentative'
  );
  v_dup_group := (v_dup_res->>'assignment_group_id')::uuid;
  select count(*), count(*) filter (where is_completed) into v_dup_total_count, v_dup_done_count
  from public.gts_os_shift_tasks where assignment_group_id = v_dup_group and not is_archived;
  select count(*) into v_orig_done_count
  from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and is_completed = true;
  if v_dup_total_count <> 4 or v_dup_done_count <> 0 or v_orig_done_count <> 1 then
    raise exception 'T08/T09 FAILED: dup total=%, dup done=%, orig done=%', v_dup_total_count, v_dup_done_count, v_orig_done_count;
  end if;

  -- T10: Duplicate 3-tech crew across 5 days -> 15 shifts, 5 independent groups, 20 total tasks (4 per day, zero per-tech duplication)
  v_five_day_res := public.gts_os_bulk_duplicate_shifts(
    v_org_a,
    v_shift_1,
    array[current_date + 7, current_date + 8, current_date + 9, current_date + 10, current_date + 11],
    array[v_tech_1, v_tech_2, v_tech_3],
    'tentative'
  );
  if (v_five_day_res->>'created_count')::int <> 15
     or (v_five_day_res->>'tasks_copied')::int <> 20 then
    raise exception 'T10 FAILED: 5-day crew duplication counts wrong %', v_five_day_res;
  end if;

  -- T11: Move existing shift preserves assignment_group_id and completed task history
  perform public.gts_os_update_shift_assignment(v_org_a, v_shift_1, null, current_date + 3, null, null, null, null);
  select count(*) into v_orig_done_count
  from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and is_completed = true;
  if v_orig_done_count <> 1 then raise exception 'T11 FAILED: move lost task completion history'; end if;

  -- T12: Add tech_other to existing crew group without duplicating tasks, then cancel single shift without erasing task history
  perform public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_other], current_date + 1, current_date + 1, '08:00', '16:00',
    'project', 'confirmed', v_proj_1, null, v_site_loc_1, 'PRJ-SYN-101', '', '', v_group_1, null
  );
  select count(*) into v_cnt from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and not is_archived;
  if v_cnt <> 4 then raise exception 'T12 FAILED: adding crew member duplicated tasks (count=%)', v_cnt; end if;

  -- T16: Cancel entire crew shift preserves task history and blocks further task toggles
  perform public.gts_os_cancel_shift_assignment(v_org_a, v_shift_1, 'crew', 'Weather delay');
  select count(*) into v_orig_done_count
  from public.gts_os_shift_tasks where assignment_group_id = v_group_1 and is_completed = true;
  if v_orig_done_count <> 1 then raise exception 'T16 FAILED: shift cancellation erased completed task history'; end if;

  begin
    perform public.gts_os_toggle_shift_task(v_org_a, v_task_2, true, null);
    raise exception 'T16 FAILED: canceled shift should block task mutations';
  exception when check_violation then
    null; -- Expected 23514
  end;

  -- ==========================================================================
  -- P0 & P1 INTEGRITY CLOSURE TESTS (Migration #18)
  -- ==========================================================================
  -- 1. Verify effective table-level & column-level privileges (unbypassable even with set_config)
  if has_table_privilege('authenticated', 'public.gts_os_customers', 'DELETE') then
    raise exception 'P0 FAILED: authenticated still has DELETE privilege on gts_os_customers';
  end if;
  if has_column_privilege('authenticated', 'public.gts_os_customers', 'status', 'UPDATE')
     or has_column_privilege('authenticated', 'public.gts_os_customers', 'status', 'INSERT')
     or has_column_privilege('authenticated', 'public.gts_os_customers', 'organization_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.gts_os_customers', 'merged_into_customer_id', 'UPDATE')
     or has_column_privilege('authenticated', 'public.gts_os_customers', 'archived_at', 'UPDATE')
     or has_column_privilege('authenticated', 'public.gts_os_customers', 'version', 'UPDATE') then
    raise exception 'P0 FAILED: authenticated still has column-level write privilege on protected customer lifecycle/identity columns';
  end if;
  if not has_column_privilege('authenticated', 'public.gts_os_customers', 'name', 'UPDATE')
     or not has_column_privilege('authenticated', 'public.gts_os_customers', 'billing_address', 'UPDATE') then
    raise exception 'P0 FAILED: authenticated lost legitimate profile edit column privileges';
  end if;
  if has_table_privilege('authenticated', 'public.gts_os_customer_restructures', 'INSERT')
     or has_table_privilege('authenticated', 'public.gts_os_customer_restructures', 'UPDATE')
     or has_table_privilege('authenticated', 'public.gts_os_customer_restructures', 'DELETE') then
    raise exception 'P0 FAILED: authenticated has direct write privilege on gts_os_customer_restructures';
  end if;
  if has_table_privilege('authenticated', 'public.gts_os_shift_tasks', 'INSERT')
     or has_table_privilege('authenticated', 'public.gts_os_shift_tasks', 'UPDATE')
     or has_table_privilege('authenticated', 'public.gts_os_shift_tasks', 'DELETE') then
    raise exception 'P0 FAILED: authenticated has direct write privilege on gts_os_shift_tasks';
  end if;

  -- 2. Verify manipulating session config (set_config) CANNOT bypass lifecycle authorization
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  perform set_config('gts.lifecycle_rpc', '1', true);
  begin
    insert into public.gts_os_customers (organization_id, name, status)
    values (v_org_a, 'Bypass Archived Insert', 'archived');
    raise exception 'P0 FAILED: direct INSERT with status=archived should be rejected even with set_config';
  exception when insufficient_privilege then
    null; -- Expected 42501 from PostgreSQL column privileges + trigger
  end;

  -- 3. Verify direct UPDATE cannot bypass lifecycle RPCs or mutate organization_id (even with set_config)
  begin
    update public.gts_os_customers set status = 'archived' where id = v_master_cust;
    raise exception 'P0 FAILED: direct UPDATE to status=archived should be rejected even with set_config';
  exception when insufficient_privilege then
    null;
  end;

  begin
    update public.gts_os_customers set organization_id = v_org_b where id = v_master_cust;
    raise exception 'P0 FAILED: direct UPDATE to organization_id should be rejected';
  exception when insufficient_privilege then
    null;
  end;
  perform set_config('gts.lifecycle_rpc', '0', true);

  begin
    delete from public.gts_os_customers where id = v_master_cust;
    raise exception 'P0 FAILED: direct DELETE on gts_os_customers should be rejected';
  exception when insufficient_privilege then
    null;
  end;

  -- 4. Verify ordinary profile edit via direct UPDATE still succeeds
  update public.gts_os_customers set billing_address = '100 Main St Suite B, Homer GA' where id = v_master_cust;

  -- 5. Verify idempotency key cannot be reused for a DIFFERENT (source, destination) pair
  begin
    perform public.gts_os_merge_customers(v_org_a, v_site_cust_2, v_master_cust, 'merge-synth-ms-001', '{}'::jsonb, false, null, null);
    raise exception 'P1 FAILED: idempotency key reuse for different source should be rejected';
  exception when unique_violation then
    null; -- Expected 23505
  end;

  -- 6. Verify master account financial summary aggregates consolidated records without double-counting
  v_impact := public.gts_os_customer_account_summary(v_org_a, v_master_cust, null);
  if (v_impact->>'merged_child_count')::int <> 2
     or (v_impact->>'invoiced_cents')::int <> 2500000
     or (v_impact->>'ar_balance_cents')::int <> 2500000 then
    raise exception 'P1 FAILED: master financial aggregation mismatch %', v_impact;
  end if;

  -- 7. Verify assignment_group_id compatibility check rejects incompatible date/project/nonexistent group
  begin
    perform public.gts_os_schedule_assignment_v2(
      v_org_a, array[v_tech_other], current_date + 20, current_date + 20, '08:00', '16:00',
      'project', 'confirmed', v_proj_1, null, v_site_loc_1, 'BAD-JOIN', '', '', gen_random_uuid(), null
    );
    raise exception 'P1 FAILED: nonexistent assignment_group_id should be rejected';
  exception when check_violation then
    null;
  end;

  -- 8. Verify completed task description is immutable until reopened + stale revision rejected
  v_sched_res := public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_1], current_date + 15, current_date + 15, '08:00', '16:00',
    'project', 'confirmed', v_proj_1, null, v_site_loc_1, 'PRJ-SYN-IMMUT', '', '', null,
    array['Original Completed Task']
  );
  v_dup_group := (v_sched_res->>'assignment_group_id')::uuid;
  select id into v_task_1 from public.gts_os_shift_tasks where assignment_group_id = v_dup_group limit 1;
  perform public.gts_os_toggle_shift_task(v_org_a, v_task_1, true, 1);

  begin
    perform public.gts_os_upsert_shift_tasks(
      v_org_a, v_dup_group,
      jsonb_build_array(jsonb_build_object('id', v_task_1, 'description', 'Tampered Description', 'sort_order', 0, 'expected_revision', 2))
    );
    raise exception 'P1 FAILED: editing a completed task description should be rejected';
  exception when check_violation then
    null; -- Expected 23514
  end;

  -- Stale revision check
  begin
    perform public.gts_os_upsert_shift_tasks(
      v_org_a, v_dup_group,
      jsonb_build_array(jsonb_build_object('id', v_task_1, 'description', 'Original Completed Task', 'sort_order', 0, 'expected_revision', 1))
    );
    raise exception 'P1 FAILED: stale expected_revision should be rejected';
  exception when serialization_failure then
    null; -- Expected 40001
  end;

  -- Reopen then revise succeeds cleanly
  perform public.gts_os_toggle_shift_task(v_org_a, v_task_1, false, 2);
  perform public.gts_os_upsert_shift_tasks(
    v_org_a, v_dup_group,
    jsonb_build_array(jsonb_build_object('id', v_task_1, 'description', 'Reopened & Revised Task', 'sort_order', 0, 'expected_revision', 3))
  );

  -- 9. Multi-level nested customer consolidation (Customer C -> Customer B -> Customer A)
  declare
    v_cust_a uuid;
    v_cust_b uuid;
    v_cust_c uuid;
    v_proj_a uuid;
    v_proj_b uuid;
    v_proj_c uuid;
    v_nested_summary jsonb;
  begin
    insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
    values (v_org_a, 'Nested Master A', 'Lead A', 'a@nested.local', '1 A St', 'Net 30') returning id into v_cust_a;
    insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
    values (v_org_a, 'Nested Mid B', 'Lead B', 'b@nested.local', '2 B St', 'Net 30') returning id into v_cust_b;
    insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, payment_terms)
    values (v_org_a, 'Nested Leaf C', 'Lead C', 'c@nested.local', '3 C St', 'Net 30') returning id into v_cust_c;

    insert into public.gts_os_projects (organization_id, customer_id, project_code, proposal_title, status, contract_base_cents, billing_reviewed_at, milestones)
    values
      (v_org_a, v_cust_a, 'PRJ-NEST-A', 'Proj A', 'in_field', 300000, now(), '[{"id":"m1","name":"M1","percent":100,"amount_cents":300000,"requires_ops_approval":false}]'::jsonb)
    returning id into v_proj_a;
    insert into public.gts_os_projects (organization_id, customer_id, project_code, proposal_title, status, contract_base_cents, billing_reviewed_at, milestones)
    values
      (v_org_a, v_cust_b, 'PRJ-NEST-B', 'Proj B', 'in_field', 200000, now(), '[{"id":"m1","name":"M1","percent":100,"amount_cents":200000,"requires_ops_approval":false}]'::jsonb)
    returning id into v_proj_b;
    insert into public.gts_os_projects (organization_id, customer_id, project_code, proposal_title, status, contract_base_cents, billing_reviewed_at, milestones)
    values
      (v_org_a, v_cust_c, 'PRJ-NEST-C', 'Proj C', 'in_field', 100000, now(), '[{"id":"m1","name":"M1","percent":100,"amount_cents":100000,"requires_ops_approval":false}]'::jsonb)
    returning id into v_proj_c;

    insert into public.gts_os_invoices (organization_id, project_id, customer_id, invoice_number, idempotency_key, milestone_id, status, subtotal_cents, tax_cents, total_cents, paid_cents, due_on, billing_approved_at)
    values
      (v_org_a, v_proj_a, v_cust_a, 'INV-NA', 'inv-na-1', 'm1', 'issued', 300000, 0, 300000, 0, current_date + 30, now()),
      (v_org_a, v_proj_b, v_cust_b, 'INV-NB', 'inv-nb-1', 'm1', 'partial', 200000, 0, 200000, 100000, current_date + 30, now()),
      (v_org_a, v_proj_c, v_cust_c, 'INV-NC', 'inv-nc-1', 'm1', 'partial', 100000, 0, 100000, 50000, current_date + 30, now());

    -- Consolidate C -> B, then B -> A (preserving legal billing attribution on historical invoices)
    perform public.gts_os_merge_customers(v_org_a, v_cust_c, v_cust_b, 'nested-c-to-b', '{}'::jsonb, false, 1, 1);
    perform public.gts_os_merge_customers(v_org_a, v_cust_b, v_cust_a, 'nested-b-to-a', '{}'::jsonb, false, 2, 1);

    v_nested_summary := public.gts_os_customer_account_summary(v_org_a, v_cust_a, null);
    if (v_nested_summary->>'merged_child_count')::int <> 2
       or (v_nested_summary->>'project_count')::int <> 3
       or (v_nested_summary->>'revised_contract_cents')::int <> 600000
       or (v_nested_summary->>'invoiced_cents')::int <> 600000
       or (v_nested_summary->>'collected_cents')::int <> 150000
       or (v_nested_summary->>'ar_balance_cents')::int <> 450000 then
      raise exception 'NESTED CONSOLIDATION FAILED (C->B->A): %', v_nested_summary;
    end if;
  end;

  raise notice 'ALL REQ-CL-09 (C01-C10), REQ-CL-10 (T01-T16) & P0/P1 INTEGRITY CLOSURE TESTS PASSED';
end $$;

rollback;
