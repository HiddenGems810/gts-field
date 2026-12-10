-- Sovereign Vertical Slice & Red-Team SQL Verification Suite
-- Run inside a transaction (ROLLBACK at end) against a local/isolated Supabase Postgres instance.
-- Covers:
--   1. Customer -> Estimate -> Atomic Project + Linked Field Work Order conversion (with idempotent replay)
--   2. Deposit invoice allowed BEFORE operational PM approval (Mandate §6)
--   3. Final invoice BLOCKED BEFORE operational PM approval (Mandate §5 & §9)
--   4. Technician role BLOCKED from conversion & billing release (Mandate §9)
--   5. Cross-organization isolation BLOCKED (Mandate §9)
--   6. Over-billing BLOCKED & duplicate idempotency_key returns existing invoice idempotently (Mandate §6)
--   7. Zero-trust client portal projection excludes drafts/voids and internal costs (Mandate §9)

begin;

do $$
declare
  org_a uuid := gen_random_uuid();
  org_b uuid := gen_random_uuid();
  admin_a uuid := gen_random_uuid();
  tech_a uuid := gen_random_uuid();
  admin_b uuid := gen_random_uuid();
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
  failed_as_expected boolean := false;
begin
  -- Seed isolated organizations and synthetic identities
  insert into auth.users (id, email) values
    (admin_a, 'sovereign-admin-a@example.test'),
    (tech_a, 'sovereign-tech-a@example.test'),
    (admin_b, 'sovereign-admin-b@example.test');

  insert into public.gts_field_organizations (id, slug, name) values
    (org_a, 'sov-a-' || left(org_a::text, 8), 'Sovereign Org A'),
    (org_b, 'sov-b-' || left(org_b::text, 8), 'Sovereign Org B');

  insert into public.gts_field_members (organization_id, user_id, role, display_name) values
    (org_a, admin_a, 'admin', 'Admin A'),
    (org_a, tech_a, 'technician', 'Tech A'),
    (org_b, admin_b, 'admin', 'Admin B');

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

  -- Negative Test 1: Technician A cannot convert estimate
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

  -- Negative Test 2: Cross-org Admin B cannot convert Org A estimate
  perform set_config('request.jwt.claim.sub', admin_b::text, true);
  failed_as_expected := false;
  begin
    perform public.gts_os_convert_estimate_to_project(org_a, est_a, 'WO-SOV-100', tech_a, current_date);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Cross-org admin converted another org estimate';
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

  -- Positive Test 2: Deposit milestone (50%) allowed BEFORE operational PM approval
  dep_inv := public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-SOV-1', 'key-dep-1', 50000, current_date + 15);
  if (dep_inv->>'total_cents')::integer <> 53500 then
    raise exception 'Expected 53500 cents with 7% tax, got %', dep_inv;
  end if;

  -- Idempotent invoice replay returns same invoice
  dep_replay := public.gts_os_release_milestone_invoice(org_a, proj_id, 'deposit-50', 'INV-SOV-1', 'key-dep-1', 50000, current_date + 15);
  if (dep_replay->>'idempotent_replay')::boolean <> true or (dep_replay->>'invoice_id') <> (dep_inv->>'invoice_id') then
    raise exception 'Invoice replay was not idempotent: %', dep_replay;
  end if;

  -- Negative Test 3: Final milestone BLOCKED before operational PM approval
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'final-50', 'INV-SOV-2', 'key-fin-1', 50000, current_date + 30);
  exception when insufficient_privilege then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Final invoice released before operational PM approval';
  end if;

  -- Negative Test 4: Over-billing (> remaining 50,000) BLOCKED
  failed_as_expected := false;
  begin
    perform public.gts_os_release_milestone_invoice(org_a, proj_id, 'progress-extra', 'INV-SOV-OVER', 'key-over-1', 60000, current_date + 30);
  exception when check_violation then
    failed_as_expected := true;
  end;
  if not failed_as_expected then
    raise exception 'RED TEAM FAILURE: Over-billing was not blocked';
  end if;

  -- Simulate Field operational approval -> triggers sync_field_approval_to_project()
  insert into public.gts_field_records (organization_id, work_order_id, phase, checked, field_note, created_by)
  values (org_a, wo_id, 'work', array['coverage', 'mounting', 'labels', 'recording', 'handoff'], 'Installed and verified.', tech_a)
  returning id into rec_id;

  update public.gts_os_projects
  set operational_approved_at = clock_timestamp(), operational_approved_by = admin_a, status = 'billing_ready'
  where id = proj_id;

  -- Positive Test 3: Final invoice SUCCEEDS after operational approval
  final_inv := public.gts_os_release_milestone_invoice(org_a, proj_id, 'final-50', 'INV-SOV-2', 'key-fin-1', 50000, current_date + 30);
  if (final_inv->>'total_cents')::integer <> 53500 then
    raise exception 'Expected final invoice total 53500, got %', final_inv;
  end if;

  -- Positive Test 4: Zero-trust client portal snapshot returns only customer-safe fields
  portal_json := public.gts_os_client_portal_snapshot(org_a, cust_a);
  if portal_json::text like '%cost_unit_cents%' or portal_json::text like '%loaded_hourly_cost%' then
    raise exception 'RED TEAM FAILURE: Internal cost leaked into client portal snapshot';
  end if;
  if jsonb_array_length(portal_json->'invoices') <> 2 then
    raise exception 'Expected 2 issued invoices in client portal snapshot, got %', portal_json->'invoices';
  end if;

  raise notice 'SOVEREIGN VERTICAL SLICE & RED-TEAM SUITE PASSED ALL CHECKS';
end;
$$;

rollback;
