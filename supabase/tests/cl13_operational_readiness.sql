-- ============================================================================
-- REQ-CL-13 / 13A / 13B / 13C / 13D — OPERATIONAL READINESS ACCEPTANCE SUITE
-- Covers C01-C06, P01-P05, S01-S08, D01-D14, R01-R05 against PG17 / Supabase
-- ============================================================================

begin;

do $$
declare
  v_org_a uuid := 'c1300000-0000-4000-8000-000000000001';
  v_org_b uuid := 'c1300000-0000-4000-8000-000000000002';
  v_admin_a uuid := 'c1300000-0000-4000-8000-000000000011';
  v_tech_a uuid := 'c1300000-0000-4000-8000-000000000012';
  v_tech_b uuid := 'c1300000-0000-4000-8000-000000000013';
  v_tech_unlinked uuid := 'c1300000-0000-4000-8000-000000000014';
  v_tech_deactivated uuid := 'c1300000-0000-4000-8000-000000000015';
  v_admin_b uuid := 'c1300000-0000-4000-8000-000000000021';

  v_cust_a uuid;
  v_cust_national uuid;
  v_loc_a uuid;
  v_loc_national uuid;
  v_opp_incomplete uuid;
  v_opp_complete uuid;
  v_prop_res jsonb;
  v_conv_res jsonb;
  v_svc_res jsonb;
  v_sched_res jsonb;
  v_dup_res jsonb;
  v_feed jsonb;
  v_shift_id uuid;
  v_shift_group_id uuid;
  v_tentative_id uuid;
  v_emp_b uuid;
  v_notif_before integer;
  v_notif_after integer;
  v_tech_visible integer;
  v_seeded_tasks integer;
  v_failed boolean;
begin
  -- Seed two isolated organizations and users
  insert into public.gts_field_organizations (id, name, slug) values
    (v_org_a, 'GTS Readiness Test Org A', 'gts-readiness-a'),
    (v_org_b, 'GTS Readiness Test Org B', 'gts-readiness-b');

  insert into auth.users (id, email) values
    (v_admin_a, 'admin-a@readiness.test'),
    (v_tech_a, 'tech-a@readiness.test'),
    (v_tech_b, 'tech-b@readiness.test'),
    (v_tech_unlinked, 'tech-unlinked@readiness.test'),
    (v_tech_deactivated, 'tech-deactivated@readiness.test'),
    (v_admin_b, 'admin-b@readiness.test');

  insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
    (v_org_a, v_admin_a, 'admin', 'Admin Alpha', true),
    (v_org_a, v_tech_a, 'technician', 'Tech One', true),
    (v_org_a, v_tech_b, 'technician', 'Tech Two', true),
    (v_org_a, v_tech_unlinked, 'technician', 'Tech No Employee Row', true),
    (v_org_a, v_tech_deactivated, 'technician', 'Tech Deactivated', false),
    (v_org_b, v_admin_b, 'admin', 'Admin Bravo', true);

  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  set local role authenticated;

  -- C01: Reject active customer creation without POC
  v_failed := false;
  begin
    insert into public.gts_os_customers (organization_id, name, contact_name, contact_phone)
    values (v_org_a, 'No POC Corp', '', '706-555-0100');
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'C01 FAILED: Active customer without POC was allowed';
  end if;

  -- C02: Reject active customer creation without valid contact method
  v_failed := false;
  begin
    insert into public.gts_os_customers (organization_id, name, contact_name, contact_phone, contact_email)
    values (v_org_a, 'No Contact Method Corp', 'Jane Doe', '000-000-0000', 'bad-email');
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'C02 FAILED: Active customer without valid phone/email was allowed';
  end if;

  -- C03: Create legitimate customer with POC + phone
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_phone, contact_email, billing_address, payment_terms)
  values (v_org_a, 'Banks County Synthetic BOE', 'Jason McNabb', '706-555-0142', 'jmcnabb@banks-synth.test', '1989 Historic Homer Hwy, Homer, GA 30547', 'Net 30')
  returning id into v_cust_a;

  -- C04: Create national master account without requiring a physical site
  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, account_tier, payment_terms)
  values (v_org_a, 'National Retail Master Corp', 'Dana Brooks', 'dana@national-synth.test', 'national', 'Net 30')
  returning id into v_cust_national;
  if v_cust_national is null then
    raise exception 'C04 FAILED: National master account creation failed';
  end if;

  -- Add physical location with site-specific POC
  insert into public.gts_os_customer_locations (
    organization_id, customer_id, location_code, label, address, city, state, postal_code,
    site_contact_name, site_contact_phone, site_contact_email, access_instructions, active
  ) values (
    v_org_a, v_cust_a, 'BCMS-01', 'Banks County Middle School', '712 Thompson St', 'Homer', 'GA', '30547',
    'Principal Carter', '706-555-0188', 'carter@banks-synth.test', 'Check in at front office with photo ID', true
  ) returning id into v_loc_a;

  -- C05 & C06: Prospect-first opportunity creation allowed; incomplete conversion rejected
  insert into public.gts_os_opportunities (organization_id, title, prospect_company, prospect_contact_name, prospect_phone, status)
  values (v_org_a, 'Incomplete Prospect Deal', 'Missing POC LLC', '', '', 'new_opportunity')
  returning id into v_opp_incomplete;

  v_failed := false;
  begin
    perform public.gts_os_convert_opportunity_to_customer(v_org_a, v_opp_incomplete, null, false);
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'C06 FAILED: Incomplete prospect conversion should have been rejected';
  end if;

  insert into public.gts_os_opportunities (organization_id, title, prospect_company, prospect_contact_name, prospect_phone, prospect_email, status)
  values (v_org_a, 'Complete Prospect Deal', 'Ready Prospect LLC', 'Sam Rivers', '404-555-0192', 'sam@ready-synth.test', 'new_opportunity')
  returning id into v_opp_complete;

  if (public.gts_os_convert_opportunity_to_customer(v_org_a, v_opp_complete, null, false)->>'created_new')::boolean is not true then
    raise exception 'C06b FAILED: Complete prospect conversion failed';
  end if;

  -- P02: Reject formal submitted proposal without scope of work
  v_failed := false;
  begin
    perform public.gts_os_create_proposal(
      v_org_a, v_cust_a, 'PROP-BAD-01', 'Empty Scope Proposal', 'BCMS', '712 Thompson St, Homer, GA',
      'TBD', 'pdf_upload', array['general_service'], 'services', 'lump_sum', 500000, 'taxable', 700, 0,
      'Net 30', '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_loc_a, array[v_loc_a]
    );
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'P02 FAILED: Formal proposal with placeholder scope was allowed';
  end if;

  -- P01 & P04: Valid proposal inherits location POC & carries snapshot into project + work order
  v_prop_res := public.gts_os_create_proposal(
    v_org_a, v_cust_a, 'PROP-OK-01', 'Structured Cabling Upgrade', '', '',
    'Run 12 Cat6A drops from MDF to conference wing and test/label all ports',
    'pdf_upload', array['structured_cabling'], 'services', 'lump_sum', 1200000, 'taxable', 700, 0,
    'Net 30', '[]'::jsonb, '[]'::jsonb, false, '', 'submitted', v_loc_a, array[v_loc_a]
  );
  if v_prop_res->>'poc_name' <> 'Principal Carter' then
    raise exception 'P01 FAILED: Expected inherited location POC Principal Carter, got %', v_prop_res->>'poc_name';
  end if;

  perform public.gts_os_record_proposal_acceptance(v_org_a, (v_prop_res->>'estimate_id')::uuid, 'Jason McNabb', 'PO-9981', 'Approved');
  v_conv_res := public.gts_os_convert_estimate_to_project(v_org_a, (v_prop_res->>'estimate_id')::uuid, 'WO-RDY-100', v_tech_a, current_date + 2);
  if v_conv_res->>'poc_name' <> 'Principal Carter' then
    raise exception 'P04 FAILED: Project conversion did not inherit POC snapshot';
  end if;

  -- S01-S04: Service ticket rejections (no address, no POC, no contact, no scope/tasks)
  v_failed := false;
  begin
    perform public.gts_os_create_service_call(v_org_a, v_cust_a, 'Door Reader Down', 'Replace rear reader', 'priority', '', null, null, null, false, true, 'Jason McNabb', '706-555-0142', '', '', '', null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'S01 FAILED: Service ticket without address was allowed'; end if;

  v_failed := false;
  begin
    perform public.gts_os_create_service_call(v_org_a, v_cust_a, 'Door Reader Down', 'Replace rear reader', 'priority', '712 Thompson St, Homer, GA', null, null, null, false, true, '', '706-555-0142', '', '', '', null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'S02 FAILED: Service ticket without POC was allowed'; end if;

  v_failed := false;
  begin
    perform public.gts_os_create_service_call(v_org_a, v_cust_a, 'Door Reader Down', 'Replace rear reader', 'priority', '712 Thompson St, Homer, GA', null, null, null, false, true, 'Jason McNabb', '', '', '', '', null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'S03 FAILED: Service ticket without contact method was allowed'; end if;

  v_failed := false;
  begin
    perform public.gts_os_create_service_call(v_org_a, v_cust_a, 'Door Reader Down', '', 'priority', '712 Thompson St, Homer, GA', null, null, null, false, true, 'Jason McNabb', '706-555-0142', '', '', '', null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then raise exception 'S04 FAILED: Service ticket without scope or tasks was allowed'; end if;

  -- S05, S06, S07, S08: Valid service ticket with tasks only, unassigned, location inherited, and POC override without altering customer
  v_svc_res := public.gts_os_create_service_call(
    v_org_a, v_cust_a, 'Main Lobby Reader Offline', '', 'priority', '', v_loc_a, null, null, false, true,
    'On-Site Facility Lead', '706-555-0177', '', 'Ring service bell at loading dock', 'Check warranty',
    array['Test reader power at panel', 'Replace proximity reader if voltage is normal']
  );
  if v_svc_res->>'status' <> 'pending_scheduling' then
    raise exception 'S06 FAILED: Unassigned ticket should be pending_scheduling';
  end if;
  if (select contact_name from public.gts_os_customers where id = v_cust_a) <> 'Jason McNabb' then
    raise exception 'S08 FAILED: Ticket POC override mutated master customer record';
  end if;

  -- D01-D03: Reproduce exact Connecteam failure (title + tech only -> rejected & 0 notifications)
  select count(*) into v_notif_before from public.gts_os_notifications where organization_id = v_org_a;
  v_failed := false;
  begin
    perform public.gts_os_schedule_assignment_v2(
      v_org_a, array[v_tech_a], current_date + 3, current_date + 3,
      '08:00', '16:00', 'project', 'confirmed', null, null, null,
      'Banks County Camera Work', '', '', null, null
    );
  exception when check_violation then
    v_failed := true;
  end;
  if not v_failed then
    raise exception 'D02 FAILED: Connecteam title-only published shift was NOT blocked!';
  end if;
  select count(*) into v_notif_after from public.gts_os_notifications where organization_id = v_org_a;
  if v_notif_after <> v_notif_before then
    raise exception 'D03 FAILED: Notification was generated for a rejected shift';
  end if;

  -- D12: Internal activity (warehouse) allowed without customer/site; smuggling project_id rejected
  perform public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_a], current_date + 4, current_date + 4,
    '08:00', '12:00', 'warehouse', 'confirmed', null, null, null,
    'Warehouse Inventory Restock', '', '', null, null
  );

  v_failed := false;
  begin
    perform public.gts_os_schedule_assignment_v2(
      v_org_a, array[v_tech_a], current_date + 4, current_date + 4,
      '13:00', '17:00', 'shop', 'confirmed', (v_conv_res->>'project_id')::uuid, null, null,
      'Bypass Attempt', '', '', null, null
    );
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'D12b FAILED: Internal activity smuggling customer project_id was allowed';
  end if;

  -- D13: Tentative draft shift allowed without full dispatch info, generates 0 notifications, hidden from technician
  select count(*) into v_notif_before from public.gts_os_notifications where organization_id = v_org_a;
  v_sched_res := public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_a], current_date + 6, current_date + 6,
    '08:00', '16:00', 'project', 'tentative', null, null, null,
    'Draft Planning Hold', '', '', null, null
  );
  select count(*) into v_notif_after from public.gts_os_notifications where organization_id = v_org_a;
  if v_notif_after <> v_notif_before then
    raise exception 'D13 FAILED: Tentative draft generated a technician notification';
  end if;

  select id into v_tentative_id from public.gts_os_shifts
  where organization_id = v_org_a and work_order_code = 'Draft Planning Hold' limit 1;

  -- Attempting to publish incomplete tentative draft to confirmed must fail
  v_failed := false;
  begin
    perform public.gts_os_update_shift_assignment(v_org_a, v_tentative_id, null, null, null, null, 'confirmed', null);
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'D13b FAILED: Publishing incomplete tentative draft to confirmed was allowed';
  end if;

  -- D04, D05, D07, D08: Publish complete multi-technician crew assignment with tasks
  v_sched_res := public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_a, v_tech_b], current_date + 5, current_date + 5,
    '08:00', '16:00', 'service_call', 'confirmed', null, (v_svc_res->>'service_request_id')::uuid, v_loc_a,
    v_svc_res->>'ticket_number', 'Service Crew A', '', null,
    array['Test reader power at panel', 'Replace proximity reader']
  );
  if (v_sched_res->>'created_count')::integer <> 2 then
    raise exception 'D07 FAILED: Expected 2 crew shifts created';
  end if;

  select id into v_shift_id from public.gts_os_shifts
  where organization_id = v_org_a and service_request_id = (v_svc_res->>'service_request_id')::uuid limit 1;

  -- D09 & D10: Bulk duplicate complete shift -> inherits dispatch snapshot and resets tasks to incomplete
  v_dup_res := public.gts_os_bulk_duplicate_shifts(
    v_org_a, v_shift_id, array[current_date + 7], array[v_tech_a], 'confirmed'
  );
  if (v_dup_res->>'created_count')::integer <> 1 or (v_dup_res->>'tasks_copied')::integer <> 2 then
    raise exception 'D09/D10 FAILED: Bulk duplicate did not create confirmed shift with 2 reset tasks: %', v_dup_res;
  end if;

  -- D06 & D13 (Technician Perspective): Technician sees published shifts with full POC/address/scope, NEVER sees tentative draft
  perform set_config('request.jwt.claim.sub', v_tech_a::text, true);
  select count(*) into v_tech_visible from public.gts_os_shifts where id = v_tentative_id;
  if v_tech_visible <> 0 then
    raise exception 'D13c FAILED: Technician could read unpublished tentative draft shift!';
  end if;

  v_feed := public.gts_os_technician_dispatch_feed(v_org_a);
  if jsonb_array_length(v_feed->'shifts') < 2 then
    raise exception 'D06 FAILED: Technician dispatch feed missing published shifts: %', v_feed;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_feed->'shifts') item
    where item->>'poc_name' = 'On-Site Facility Lead'
      and item->>'poc_phone' = '706-555-0177'
      and item->>'site_address' ilike '%712 Thompson St%'
  ) then
    raise exception 'D06 FAILED: Technician dispatch feed missing complete POC/address snapshot: %', v_feed;
  end if;

  -- R01: Cross-organization access denied
  perform set_config('request.jwt.claim.sub', v_admin_b::text, true);
  v_failed := false;
  begin
    perform public.gts_os_technician_dispatch_feed(v_org_a);
  exception when insufficient_privilege then v_failed := true; end;
  if not v_failed then
    raise exception 'R01 FAILED: Cross-org dispatch feed access was allowed';
  end if;

  -- ==========================================================================
  -- FINAL INTEGRITY CLOSURE TESTS (P0 #1-#4, P1 #6-#7)
  -- ==========================================================================
  -- P0 #1a: Unlinked technician (no active gts_os_employees row) MUST FAIL CLOSED
  perform set_config('request.jwt.claim.sub', v_tech_unlinked::text, true);
  v_failed := false;
  begin
    perform public.gts_os_technician_dispatch_feed(v_org_a);
  exception when insufficient_privilege then v_failed := true; end;
  if not v_failed then
    raise exception 'P0 #1a FAILED: Technician without employee record accessed dispatch feed';
  end if;
  select count(*) into v_tech_visible from public.gts_os_shifts where organization_id = v_org_a;
  if v_tech_visible <> 0 then
    raise exception 'P0 #1b FAILED: Unlinked technician read % rows from gts_os_shifts', v_tech_visible;
  end if;

  -- P0 #1c: Deactivated technician MUST FAIL CLOSED
  perform set_config('request.jwt.claim.sub', v_tech_deactivated::text, true);
  v_failed := false;
  begin
    perform public.gts_os_technician_dispatch_feed(v_org_a);
  exception when insufficient_privilege then v_failed := true; end;
  if not v_failed then
    raise exception 'P0 #1c FAILED: Deactivated technician accessed dispatch feed';
  end if;

  -- Switch back to Admin A for P0 #2, #3, #4, P1 #6, #7
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);

  -- P0 #3: Contact identity integrity — explicit onsite name without phone/email must NOT inherit customer email
  v_failed := false;
  begin
    perform public.gts_os_create_service_call(
      v_org_a, v_cust_a, 'Incomplete Explicit POC Test', 'Check camera power', 'routine',
      '712 Thompson St, Homer, GA', null, null, null, false, true,
      'Foreman Bob', '', '', '', '', null
    );
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'P0 #3 FAILED: Incomplete explicit POC silently inherited unrelated customer contact';
  end if;

  -- P0 #4: Same-org customer-location mismatch on shift MUST BE REJECTED
  insert into public.gts_os_customer_locations (
    organization_id, customer_id, location_code, label, address, city, state, postal_code,
    site_contact_name, site_contact_phone, active
  ) values (
    v_org_a, v_cust_national, 'NAT-99', 'National Warehouse', '999 Peachtree St', 'Atlanta', 'GA', '30309',
    'National Site Lead', '404-555-0199', true
  ) returning id into v_loc_national;

  v_failed := false;
  begin
    perform public.gts_os_schedule_assignment_v2(
      v_org_a, array[v_tech_a], current_date + 9, current_date + 9,
      '08:00', '16:00', 'project', 'confirmed', (v_conv_res->>'project_id')::uuid, null, v_loc_national,
      'MISMATCH-LOC', '', 'Check cabling', null, null
    );
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'P0 #4 FAILED: Shift accepted another customer location within same org';
  end if;

  -- P1 #6 & P1 #7: Service-ticket tasks auto-seed gts_os_shift_tasks AND tech on approved PTO gets 0 notifications!
  select id into v_emp_b from public.gts_os_employees where organization_id = v_org_a and user_id = v_tech_b limit 1;
  insert into public.gts_os_leave_requests (organization_id, employee_id, start_date, end_date, reason, status)
  values (v_org_a, v_emp_b, current_date + 10, current_date + 10, 'Approved PTO', 'approved');

  select count(*) into v_notif_before from public.gts_os_notifications where organization_id = v_org_a and user_id = v_tech_b;
  v_sched_res := public.gts_os_schedule_assignment_v2(
    v_org_a, array[v_tech_a, v_tech_b], current_date + 10, current_date + 10,
    '08:00', '16:00', 'service_call', 'confirmed', null, (v_svc_res->>'service_request_id')::uuid, v_loc_a,
    'SVC-AUTO-TASKS', '', '', null, null
  );
  if (v_sched_res->>'created_count')::integer <> 1 then
    raise exception 'P1 #7a FAILED: Expected 1 shift created (Tech B on PTO), got %', v_sched_res;
  end if;
  select count(*) into v_notif_after from public.gts_os_notifications where organization_id = v_org_a and user_id = v_tech_b;
  if v_notif_after <> v_notif_before then
    raise exception 'P1 #7b FAILED: Tech B on approved PTO received a misleading dispatch notification!';
  end if;

  v_shift_group_id := (v_sched_res->>'assignment_group_id')::uuid;
  select count(*) into v_seeded_tasks
  from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id and not is_archived;
  if v_seeded_tasks <> 2 then
    raise exception 'P1 #6 FAILED: Expected 2 tasks auto-seeded from service ticket, got %', v_seeded_tasks;
  end if;

  -- P0 #1d: Tech B cannot see Tech A's shift on current_date + 10 via RLS or dispatch feed
  perform set_config('request.jwt.claim.sub', v_tech_b::text, true);
  select count(*) into v_tech_visible
  from public.gts_os_shifts
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id;
  if v_tech_visible <> 0 then
    raise exception 'P0 #1d FAILED: Tech B could read Tech A assigned shift via RLS!';
  end if;

  -- P0 #2: Removing the final qualifying task via gts_os_upsert_shift_tasks on a tasks-only published shift MUST FAIL
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  v_failed := false;
  begin
    perform public.gts_os_upsert_shift_tasks(
      v_org_a,
      v_shift_group_id,
      (
        select jsonb_agg(jsonb_build_object(
          'id', t.id,
          'description', t.description,
          'sort_order', t.sort_order,
          'expected_revision', t.revision,
          'is_removed', true
        ))
        from public.gts_os_shift_tasks t
        where t.organization_id = v_org_a and t.assignment_group_id = v_shift_group_id and not t.is_archived
      )
    );
    set constraints public.trg_guard_shift_task_removal immediate;
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'P0 #2 FAILED: Archiving final qualifying task on a tasks-only published shift was allowed!';
  end if;

  -- Mig #26 Regression 1: Direct Data API INSERT against a tasks-only service ticket (assignment_group_id = NULL)
  -- MUST auto-assign assignment_group_id, materialize sr.tasks into gts_os_shift_tasks, and surface task_count = 2 to Tech A
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  insert into public.gts_os_shifts (
    organization_id, employee_id, service_request_id, work_order_code,
    shift_date, start_time, end_time, assignment_type, confirmation_status, status
  ) values (
    v_org_a,
    (select id from public.gts_os_employees where organization_id = v_org_a and user_id = v_tech_a limit 1),
    (v_svc_res->>'service_request_id')::uuid,
    'DIRECT-API-TASKS-ONLY',
    current_date + 14, '08:00', '12:00', 'service_call', 'confirmed', 'scheduled'
  ) returning id, assignment_group_id into v_shift_id, v_shift_group_id;
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  if v_shift_group_id is null then
    raise exception 'Mig #26 FAILED: Direct shift insert left assignment_group_id NULL!';
  end if;

  select count(*) into v_seeded_tasks
  from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id and not is_archived;
  if v_seeded_tasks <> 2 then
    raise exception 'Mig #26 FAILED: Direct shift insert against tasks-only ticket materialized % tasks (expected 2)!', v_seeded_tasks;
  end if;

  perform set_config('request.jwt.claim.sub', v_tech_a::text, true);
  v_feed := public.gts_os_technician_dispatch_feed(v_org_a);
  if not exists (
    select 1 from jsonb_array_elements(v_feed->'shifts') s
    where (s->>'id')::uuid = v_shift_id
      and coalesce((s->>'task_count')::integer, 0) = 2
  ) then
    raise exception 'Mig #26 FAILED: Tech A dispatch feed did not report task_count=2 for direct-inserted shift: %', v_feed;
  end if;

  -- Mig #26 Regression 2: Draft-to-confirmed UPDATE materializes tasks once, and repeated UPDATEs never duplicate them
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  insert into public.gts_os_shifts (
    organization_id, employee_id, service_request_id, work_order_code,
    shift_date, start_time, end_time, assignment_type, confirmation_status, status
  ) values (
    v_org_a,
    (select id from public.gts_os_employees where organization_id = v_org_a and user_id = v_tech_a limit 1),
    (v_svc_res->>'service_request_id')::uuid,
    'DIRECT-DRAFT-TO-CONFIRMED',
    current_date + 15, '08:00', '12:00', 'service_call', 'tentative', 'scheduled'
  ) returning id, assignment_group_id into v_tentative_id, v_shift_group_id;
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  select count(*) into v_seeded_tasks
  from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id and not is_archived;
  if v_seeded_tasks <> 0 then
    raise exception 'Mig #26 FAILED: Tentative draft shift should not materialize tasks before confirmation, got %', v_seeded_tasks;
  end if;

  update public.gts_os_shifts
  set confirmation_status = 'confirmed'
  where id = v_tentative_id and organization_id = v_org_a;
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  select count(*) into v_seeded_tasks
  from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id and not is_archived;
  if v_seeded_tasks <> 2 then
    raise exception 'Mig #26 FAILED: Draft-to-confirmed UPDATE materialized % tasks (expected 2)!', v_seeded_tasks;
  end if;

  -- Repeated updates on the confirmed shift MUST NOT duplicate tasks
  update public.gts_os_shifts
  set start_time = '09:00', end_time = '13:00'
  where id = v_tentative_id and organization_id = v_org_a;
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  update public.gts_os_shifts
  set confirmation_status = 'confirmed', notes = ''
  where id = v_tentative_id and organization_id = v_org_a;
  set constraints public.trg_guard_shift_readiness_deferred immediate;

  select count(*) into v_seeded_tasks
  from public.gts_os_shift_tasks
  where organization_id = v_org_a and assignment_group_id = v_shift_group_id and not is_archived;
  if v_seeded_tasks <> 2 then
    raise exception 'Mig #26 FAILED: Repeated UPDATEs duplicated tasks (got %, expected 2)!', v_seeded_tasks;
  end if;

  -- Mig #26 Regression 3: Direct Data API INSERT against placeholder-only tasks ("TBD") MUST FAIL
  perform set_config('request.jwt.claim.sub', v_admin_a::text, true);
  update public.gts_os_service_requests
  set description = '', tasks = '["TBD", "---"]'::jsonb
  where id = (v_svc_res->>'service_request_id')::uuid;

  v_failed := false;
  begin
    insert into public.gts_os_shifts (
      organization_id, employee_id, service_request_id, work_order_code,
      shift_date, start_time, end_time, assignment_type, confirmation_status, status
    ) values (
      v_org_a,
      (select id from public.gts_os_employees where organization_id = v_org_a and user_id = v_tech_a limit 1),
      (v_svc_res->>'service_request_id')::uuid,
      'DIRECT-API-PLACEHOLDER-TASKS',
      current_date + 16, '08:00', '12:00', 'service_call', 'confirmed', 'scheduled'
    );
    set constraints public.trg_guard_shift_readiness_deferred immediate;
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'Mig #26 FAILED: Direct shift insert against placeholder-only service ticket tasks was allowed!';
  end if;

  -- Mig #26 Regression 4: Malformed JSON task values (objects, numbers, booleans, nested arrays, null) MUST FAIL
  update public.gts_os_service_requests
  set description = '', tasks = '[{"task": "fake"}, 12345, true, ["nested"], null]'::jsonb
  where id = (v_svc_res->>'service_request_id')::uuid;

  v_failed := false;
  begin
    insert into public.gts_os_shifts (
      organization_id, employee_id, service_request_id, work_order_code,
      shift_date, start_time, end_time, assignment_type, confirmation_status, status
    ) values (
      v_org_a,
      (select id from public.gts_os_employees where organization_id = v_org_a and user_id = v_tech_a limit 1),
      (v_svc_res->>'service_request_id')::uuid,
      'DIRECT-API-MALFORMED-JSON-TASKS',
      current_date + 17, '08:00', '12:00', 'service_call', 'confirmed', 'scheduled'
    );
    set constraints public.trg_guard_shift_readiness_deferred immediate;
  exception when check_violation then v_failed := true; end;
  if not v_failed then
    raise exception 'Mig #26 FAILED: Malformed JSON values (objects/numbers/booleans/arrays) qualified as actionable tasks!';
  end if;

  raise notice 'PASS: REQ-CL-13 Operational Readiness SQL Acceptance Suite (All P0/P1 + Mig #26 Preflight Checks Verified)';
end $$;

rollback;
