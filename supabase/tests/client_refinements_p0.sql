-- Executable SQL Acceptance & Red-Team Suite for REQ-CL-01 through REQ-CL-08 P0/P1 Fixes
-- Runs inside verify-sovereign.mjs on PostgreSQL 17 after replaying all 15 migrations.

do $$
declare
  v_org uuid := gen_random_uuid();
  v_admin uuid := gen_random_uuid();
  v_tech uuid := gen_random_uuid();
  v_client uuid := gen_random_uuid();
  v_emp_tech uuid := gen_random_uuid();
  v_cust uuid := gen_random_uuid();
  v_est uuid := gen_random_uuid();
  v_wo uuid := gen_random_uuid();
  v_proj uuid := gen_random_uuid();
  v_te uuid := gen_random_uuid();
  v_shift uuid := gen_random_uuid();
  v_opp uuid := gen_random_uuid();
  v_rev jsonb;
  v_review jsonb;
  v_portal jsonb;
  v_conv jsonb;
  v_shift_res jsonb;
  v_mins integer;
  v_cost integer;
begin
  -- Seed minimal isolated org, auth users, roles, employee, customer, project, time entry, shift, opportunity
  insert into auth.users (id, email) values
    (v_admin, 'p0-admin@gts.test'),
    (v_tech, 'p0-tech@gts.test'),
    (v_client, 'p0-client@gts.test');

  insert into public.gts_field_organizations (id, slug, name) values (v_org, 'p0-test-' || substr(v_org::text, 1, 6), 'P0 Test Org');
  insert into public.gts_field_members (organization_id, user_id, role, display_name, active) values
    (v_org, v_admin, 'admin', 'P0 Admin', true),
    (v_org, v_tech, 'technician', 'P0 Tech', true);
  insert into public.gts_os_role_grants (organization_id, user_id, os_role, active) values
    (v_org, v_admin, 'executive', true);
  insert into public.gts_os_employees (id, organization_id, user_id, display_name, title, email, loaded_hourly_cost_cents, billable_rate_cents, active) values
    (v_emp_tech, v_org, v_tech, 'P0 Tech', 'Technician', 'p0-tech@gts.test', 5000, 12500, true);

  insert into public.gts_os_customers (id, organization_id, name, contact_name, contact_email, billing_address, payment_terms) values
    (v_cust, v_org, 'Banks County Schools', 'Jason McNabb', 'jason@banks.test', '712 Thompson St, Homer GA', 'Net 30');

  -- REQ-CL-04: Verify 2,500-char scope of work persists cleanly (as authenticated Admin)
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  insert into public.gts_field_work_orders (id, organization_id, code, site_name, site_location, scope, assigned_to, status) values
    (v_wo, v_org, 'WO-P0-01', 'Banks County Middle School', '712 Thompson St, Homer GA', repeat('Detailed scope line. ', 120), v_tech, 'active');

  insert into public.gts_os_estimates (id, organization_id, customer_id, estimate_number, title, site_name, site_location, scope, status, subtotal_cents, total_cents) values
    (v_est, v_org, v_cust, 'PROP-P0-01', 'Surveillance Upgrade', 'Banks County Middle School', '712 Thompson St, Homer GA', 'Scope', 'accepted', 500000, 500000);

  insert into public.gts_os_projects (id, organization_id, customer_id, estimate_id, work_order_id, project_code, status, contract_base_cents) values
    (v_proj, v_org, v_cust, v_est, v_wo, 'PRJ-P0-01', 'in_field', 500000);

  insert into public.gts_os_time_entries (id, organization_id, employee_id, project_id, work_date, clock_in_at, clock_out_at, break_minutes, computed_minutes, labor_cost_cents, status) values
    (v_te, v_org, v_emp_tech, v_proj, current_date, now() - interval '6 hours', now(), 0, 360, 30000, 'submitted');

  -- 1. P0 Timesheet Revision Request (as Tech) + Approval (as Admin) -> updates computed_minutes & labor_cost_cents
  perform set_config('request.jwt.claim.sub', v_tech::text, true);
  v_rev := public.gts_os_request_timesheet_revision(v_org, v_te, now() - interval '8 hours', now(), 0, 'Forgot to clock in on arrival');
  if (v_rev->>'status') <> 'pending' then raise exception 'Expected pending revision'; end if;

  -- Tech cannot approve own revision
  begin
    perform public.gts_os_review_timesheet_revision(v_org, (v_rev->>'revision_id')::uuid, 'approved', 'self');
    raise exception 'Tech self-approval should have failed';
  exception when sqlstate '42501' then null;
  end;

  -- Admin approves -> 480 computed_minutes, $400.00 (40000 cents) labor cost at $50/hr
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_review := public.gts_os_review_timesheet_revision(v_org, (v_rev->>'revision_id')::uuid, 'approved', 'Verified on site log');
  select computed_minutes, labor_cost_cents into v_mins, v_cost from public.gts_os_time_entries where id = v_te;
  if v_mins <> 480 or v_cost <> 40000 then
    raise exception 'Expected computed_minutes=480 and labor_cost_cents=40000, got % and %', v_mins, v_cost;
  end if;

  -- 2. P0 Client Portal Overview (as Client) -> projects use project_code & work_order joins
  insert into public.gts_os_client_portal_users (organization_id, customer_id, user_id, display_name, active) values
    (v_org, v_cust, v_client, 'Jason McNabb', true);
  perform set_config('request.jwt.claim.sub', v_client::text, true);
  v_portal := public.gts_os_client_portal_overview();
  if jsonb_array_length(v_portal->'projects') <> 1 or (v_portal->'projects'->0->>'code') <> 'PRJ-P0-01' then
    raise exception 'Client portal project projection failed: %', v_portal;
  end if;

  -- 3. P0 Atomic Shift Move/Edit RPC (maps user_id -> employee_id safely)
  insert into public.gts_os_shifts (id, organization_id, employee_id, project_id, work_order_code, shift_date, start_time, end_time) values
    (v_shift, v_org, v_emp_tech, v_proj, 'WO-P0-01', current_date, '07:00', '15:00');
  perform set_config('request.jwt.claim.sub', v_admin::text, true);
  v_shift_res := public.gts_os_update_shift_assignment(v_org, v_shift, v_tech, current_date + 1, '08:00', '16:00', 'confirmed', 'WO-P0-01');
  if (v_shift_res->>'employee_id')::uuid <> v_emp_tech then
    raise exception 'Shift RPC did not preserve employee_id';
  end if;

  -- 4. P1 Prospect-First Opportunity Duplicate Detection
  insert into public.gts_os_opportunities (id, organization_id, customer_id, prospect_company, title, estimated_value_cents, status) values
    (v_opp, v_org, null, '  banks county schools  ', 'Phase 2 Cabling', 2500000, 'new_opportunity');
  v_conv := public.gts_os_convert_opportunity_to_customer(v_org, v_opp, null);
  if (v_conv->>'customer_id')::uuid <> v_cust or (v_conv->>'created_new')::boolean <> false then
    raise exception 'Expected duplicate match to existing Banks County Schools customer, got %', v_conv;
  end if;

  raise notice 'ALL P0/P1 CLIENT REFINEMENT SQL ACCEPTANCE CHECKS PASSED';
end $$;
