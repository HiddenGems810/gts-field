-- Sovereign Vertical Slice & Red-Team SQL Verification Suite
-- Run inside a transaction (ROLLBACK at end) against a local/isolated PostgreSQL 17 / Supabase instance.
-- Executes all application tests under SET LOCAL ROLE authenticated (no superuser RLS bypass!).
-- Covers:
--   1. Customer -> Estimate -> Atomic Project + Linked Field Work Order conversion (with idempotent replay)
--   2. Deposit invoice allowed BEFORE operational PM approval (Mandate §6)
--   3. Final invoice BLOCKED BEFORE operational PM approval (Mandate §5 & §9)
--   4. Technician role BLOCKED from conversion & billing release (Mandate §9)
--   5. Cross-organization isolation BLOCKED on RPCs and direct table RLS reads (Mandate §9)
--   6. Over-billing BLOCKED & duplicate idempotency_key returns existing invoice idempotently (Mandate §6)
--   7. Direct authenticated writes to gts_field_audit_events BLOCKED (Mandate §9)
--   8. Real Field approval trigger automatically stamps gts_os_projects.operational_approved_at
--   9. Zero-trust client portal projection excludes drafts/voids and internal costs (Mandate §9)

begin;

do $$
declare
  org_a uuid := '11111111-1111-4111-8111-111111111111';
  org_b uuid := '22222222-2222-4222-8222-222222222222';
  admin_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  tech_a uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  admin_b uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
begin
  -- Seed isolated organizations and synthetic identities as superuser before dropping to authenticated
  insert into auth.users (id, email) values
    (admin_a, 'sovereign-admin-a@example.test'),
    (tech_a, 'sovereign-tech-a@example.test'),
    (admin_b, 'sovereign-admin-b@example.test');

  insert into public.gts_field_organizations (id, slug, name) values
    (org_a, 'sov-a-test', 'Sovereign Org A'),
    (org_b, 'sov-b-test', 'Sovereign Org B');

  insert into public.gts_field_members (organization_id, user_id, role, display_name) values
    (org_a, admin_a, 'admin', 'Admin A'),
    (org_a, tech_a, 'technician', 'Tech A'),
    (org_b, admin_b, 'admin', 'Admin B');
end;
$$;

-- Drop privileges to the actual non-superuser authenticated role so ALL RLS & grants are enforced!
set local role authenticated;

do $$
declare
  org_a uuid := '11111111-1111-4111-8111-111111111111';
  admin_a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  tech_a uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  admin_b uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  cust_a uuid;
  est_a uuid;
  conv_res jsonb;
  conv_replay jsonb;
  proj_id uuid;
  wo_id uuid;
  rec_id uuid;
  dep_inv jsonb;
  dep_replay jsonb;
  final_inv jsonb;
  portal_json jsonb;
  leaked_count integer := 0;
  ops_approved_ts timestamptz;
  failed_as_expected boolean := false;
begin
  -- Act as Admin A
  perform set_config('request.jwt.claim.sub', admin_a::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);

  insert into public.gts_os_customers (organization_id, name, contact_name, contact_email, billing_address, tax_exempt)
  values (org_a, 'Peachtree Logistics', 'Dana Cole', 'dana@peachtree.test', '100 Peachtree St, Atlanta, GA', false)
  returning id into cust_a;

  insert into public.gts_os_estimates (organization_id, customer_id, estimate_number, site_name, site_location, scope, tax_rate_bps)
  values (org_a, cust_a, 'EST-SOV-100', 'Peachtree Dock', '100 Peachtree St', '8-camera perimeter upgrade', 700)
  returning id into est_a;

  insert into public.gts_os_estimate_lines (organization_id, estimate_id, category, description, quantity, unit_price_cents, cost_unit_cents)
  values (org_a, est_a, 'hardware', '4K Turret Camera', 4, 25000, 12000); -- 100,000 cents ($1,000.00)

  -- Negative Test 0: Unaccepted draft proposal CANNOT be converted to a project
  failed_as_expected := false;
  begin
    perform public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  exception when check_violation then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Draft proposal was converted before customer acceptance';
  end if;

  -- Record explicit customer acceptance before conversion
  perform public.gts_os_record_proposal_acceptance(org_a, est_a, 'Dana Cole', 'signed_pdf', 'PO-100');

  -- Negative Test 1: Direct authenticated INSERT into gts_field_audit_events must be BLOCKED
  failed_as_expected := false;
  begin
    insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, action)
    values (org_a, 'work_order', gen_random_uuid(), 'spoofed_event');
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Direct insert into gts_field_audit_events was allowed';
  end if;

  -- Negative Test 2: Technician A cannot convert estimate
  perform set_config('request.jwt.claim.sub', tech_a::text, true);
  failed_as_expected := false;
  begin
    perform public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Technician was allowed to convert estimate';
  end if;

  -- Negative Test 3: Cross-org Admin B cannot convert Org A estimate OR read Org A customers
  perform set_config('request.jwt.claim.sub', admin_b::text, true);
  select count(*) into leaked_count from public.gts_os_customers where organization_id = org_a;
  if leaked_count <> 0 then
    raise exception 'RED TEAM FAILURE: Cross-org admin read % Org A customers', leaked_count;
  end if;

  failed_as_expected := false;
  begin
    perform public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Cross-org admin converted another org estimate';
  end if;

  failed_as_expected := false;
  begin
    perform public.gts_os_client_portal_snapshot(org_a, cust_a);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Cross-org admin accessed Org A client portal snapshot';
  end if;

  -- Positive Test 1: Admin A converts estimate atomically + idempotent replay
  perform set_config('request.jwt.claim.sub', admin_a::text, true);
  conv_res := public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  if (conv_res->>'contract_base_cents')::integer <> 100000 or (conv_res->>'idempotent_replay')::boolean <> false then
    raise exception 'Unexpected conversion result: %', conv_res;
  end if;
  conv_replay := public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  if (conv_replay->>'idempotent_replay')::boolean <> true or (conv_replay->>'project_id') <> (conv_res->>'project_id') then
    raise exception 'Conversion replay was not idempotent: %', conv_replay;
  end if;

  proj_id := (conv_res->>'project_id')::uuid;
  wo_id := (conv_res->>'work_order_id')::uuid;

  -- Negative Test 4: Technician A cannot release billing invoice
  perform set_config('request.jwt.claim.sub', tech_a::text, true);
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-TECH-FAIL', 'key-tech-1', 50000, current_date + 15);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Technician was allowed to release invoice';
  end if;

  -- Positive Test 2: Deposit milestone (50%%) allowed BEFORE operational PM approval
  perform set_config('request.jwt.claim.sub', admin_a::text, true);
  dep_inv := public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-SOV-1', 'key-dep-1', 50000, current_date + 15);
  if (dep_inv->>'total_cents')::integer <> 53500 then
    raise exception 'Expected 53500 cents with 7%% tax, got %', dep_inv;
  end if;

  -- Idempotent invoice replay returns same invoice without double-billing
  dep_replay := public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-SOV-1', 'key-dep-1', 50000, current_date + 15);
  if (dep_replay->>'idempotent_replay')::boolean <> true or (dep_replay->>'invoice_id') <> (dep_inv->>'invoice_id') then
    raise exception 'Invoice replay was not idempotent: %', dep_replay;
  end if;

  -- Negative Test 5: Final milestone BLOCKED before operational PM approval
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'final-50', 'INV-SOV-2', 'key-fin-1', 50000, current_date + 30);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Final invoice released before operational PM approval';
  end if;

  -- Negative Test 6: Over-billing & unknown/spoofed milestone IDs BLOCKED
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'sneaky-spoofed-milestone', 'INV-SOV-SPOOF', 'key-spoof-1', 10000, current_date + 30);
  exception when check_violation then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Unknown milestone ID was not blocked';
  end if;

  -- Negative Test 6b: Duplicate milestone billing with DIFFERENT idempotency_key BLOCKED
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-SOV-DUP2', 'key-dep-different', 50000, current_date + 30);
  exception when check_violation then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Duplicate milestone billing with different idempotency_key was not blocked';
  end if;

  -- Positive Test 3: Technician A starts Field record, uploads private storage objects, registers evidence, submits; Admin A approves -> trigger stamps project
  perform set_config('request.jwt.claim.sub', tech_a::text, true);
  insert into public.gts_field_records (organization_id, work_order_id, phase, checked, field_note)
  values (org_a, wo_id, 'work', array['coverage', 'mounting', 'labels', 'recording', 'handoff'], 'Installed and verified.')
  returning id into rec_id;

  insert into storage.objects (bucket_id, name, owner)
  values
    ('gts-field-evidence', org_a::text || '/' || rec_id::text || '/cov.jpg', tech_a),
    ('gts-field-evidence', org_a::text || '/' || rec_id::text || '/dev.jpg', tech_a);

  insert into public.gts_field_evidence (organization_id, field_record_id, kind, file_name, media_type, byte_size, object_path)
  values
    (org_a, rec_id, 'coverage', 'cov.jpg', 'image/jpeg', 1024, org_a::text || '/' || rec_id::text || '/cov.jpg'),
    (org_a, rec_id, 'device', 'dev.jpg', 'image/jpeg', 1024, org_a::text || '/' || rec_id::text || '/dev.jpg');

  update public.gts_field_records set phase = 'submitted' where id = rec_id;

  -- Admin A approves Field record -> trg_sync_field_approval_to_project automatically stamps operational_approved_at!
  perform set_config('request.jwt.claim.sub', admin_a::text, true);
  update public.gts_field_records set phase = 'approved' where id = rec_id;

  select operational_approved_at into ops_approved_ts from public.gts_os_projects where id = proj_id;
  if ops_approved_ts is null then
    raise exception 'TRIGGER FAILURE: Field PM approval did not stamp gts_os_projects.operational_approved_at';
  end if;

  -- Positive Test 4: Final invoice SUCCEEDS after trigger-stamped operational approval
  final_inv := public.gts_os_release_milestone_invoice(org_a, proj_id, 'final-50', 'INV-SOV-2', 'key-fin-1', 50000, current_date + 30);
  if (final_inv->>'total_cents')::integer <> 53500 then
    raise exception 'Expected final invoice total 53500, got %', final_inv;
  end if;

  -- Positive Test 5: Zero-trust client portal snapshot returns only customer-safe fields
  portal_json := public.gts_os_client_portal_snapshot(org_a, cust_a);
  if portal_json::text like '%cost_unit_cents%' or portal_json::text like '%loaded_hourly_cost%' then
    raise exception 'RED TEAM FAILURE: Internal cost leaked into client portal snapshot';
  end if;
  if jsonb_array_length(portal_json->'invoices') <> 2 then
    raise exception 'Expected 2 issued invoices in client portal snapshot, got %', portal_json->'invoices';
  end if;

  raise notice 'SOVEREIGN VERTICAL SLICE & RED-TEAM SUITE PASSED ALL CHECKS (UNDER ROLE authenticated)';
end;
$$;

rollback;
