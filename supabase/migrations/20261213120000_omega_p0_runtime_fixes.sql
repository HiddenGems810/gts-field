-- Project Omega — P0 Runtime & Integrity Corrections (REQ-CL-01 through REQ-CL-08)
-- Fixes:
--   1. P0 gts_os_review_timesheet_revision(): updates computed_minutes, labor_cost_cents, status='approved', protects locked import_batch_id
--   2. P0 gts_os_client_portal_overview() & gts_os_client_submit_service_request(): uses authoritative project_code + work_order/estimate joins + strict location ownership
--   3. P0 gts_os_update_shift_assignment(): atomic server-side move/edit mapping user_id -> employee_id safely + persistent assignment_group_id
--   4. P1 gts_os_convert_opportunity_to_customer(): authoritative case-insensitive duplicate detection

-- Allow all Omega operational entity types in immutable audit events
alter table public.gts_field_audit_events drop constraint if exists gts_field_audit_events_entity_type_check;
alter table public.gts_field_audit_events add constraint gts_field_audit_events_entity_type_check check (length(trim(entity_type)) between 2 and 64);

-- ============================================================================
-- 1. P0: Fix gts_os_request_timesheet_revision() & gts_os_review_timesheet_revision()
-- ============================================================================
create or replace function public.gts_os_request_timesheet_revision(
  target_organization_id uuid,
  target_time_entry_id uuid,
  target_requested_clock_in timestamptz,
  target_requested_clock_out timestamptz,
  target_requested_break_minutes integer default 0,
  target_reason text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_entry public.gts_os_time_entries%rowtype;
  v_owner_uid uuid;
  v_rev_id uuid;
begin
  if v_uid is null or not gts_field_private.is_member(target_organization_id) then
    raise exception 'Not authorized for organization' using errcode = '42501';
  end if;

  if target_requested_clock_out <= target_requested_clock_in then
    raise exception 'Requested clock-out must be after clock-in' using errcode = '22023';
  end if;

  if length(trim(coalesce(target_reason, ''))) < 3 then
    raise exception 'A brief reason is required for a timesheet revision request' using errcode = '22023';
  end if;

  select * into v_entry
  from public.gts_os_time_entries
  where id = target_time_entry_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Time entry not found' using errcode = 'P0002';
  end if;

  select coalesce(v_entry.user_id, e.user_id) into v_owner_uid
  from public.gts_os_employees e
  where e.id = v_entry.employee_id;

  v_owner_uid := coalesce(v_owner_uid, v_entry.user_id, v_uid);

  if v_owner_uid <> v_uid and not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','billing_manager']) then
    raise exception 'Cannot request revision for another employee time entry' using errcode = '42501';
  end if;

  insert into public.gts_os_timesheet_revisions (
    organization_id, time_entry_id, user_id, status,
    original_clock_in, original_clock_out, original_break_minutes,
    requested_clock_in, requested_clock_out, requested_break_minutes,
    reason
  ) values (
    target_organization_id, target_time_entry_id, v_owner_uid, 'pending',
    v_entry.clock_in_at, v_entry.clock_out_at, coalesce(v_entry.break_minutes, 0),
    target_requested_clock_in, target_requested_clock_out, greatest(0, coalesce(target_requested_break_minutes, 0)),
    trim(target_reason)
  )
  returning id into v_rev_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'timesheet_revision', v_rev_id, v_uid, 'timesheet_revision_requested',
    jsonb_build_object('revision_id', v_rev_id, 'time_entry_id', target_time_entry_id)
  );

  return jsonb_build_object('revision_id', v_rev_id, 'status', 'pending');
end;
$$;

create or replace function public.gts_os_review_timesheet_revision(
  target_organization_id uuid,
  target_revision_id uuid,
  target_decision text,
  target_review_notes text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_rev public.gts_os_timesheet_revisions%rowtype;
  v_entry public.gts_os_time_entries%rowtype;
  v_total_minutes integer;
  v_hourly_cost_cents integer := 0;
  v_new_labor_cents integer := 0;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','billing_manager']) then
    raise exception 'Only administrators or managers may review timesheet revisions' using errcode = '42501';
  end if;

  if target_decision not in ('approved', 'denied') then
    raise exception 'Decision must be approved or denied' using errcode = '22023';
  end if;

  select * into v_rev
  from public.gts_os_timesheet_revisions
  where id = target_revision_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Timesheet revision request not found' using errcode = 'P0002';
  end if;

  if v_rev.status <> 'pending' then
    raise exception 'Timesheet revision request is already %', v_rev.status using errcode = '22023';
  end if;

  if v_rev.user_id = v_uid and not gts_field_private.has_os_role(target_organization_id, array['admin','executive']) then
    raise exception 'Employees cannot approve their own timesheet revision requests' using errcode = '42501';
  end if;

  select * into v_entry
  from public.gts_os_time_entries
  where id = v_rev.time_entry_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Associated time entry not found' using errcode = 'P0002';
  end if;

  if target_decision = 'approved' and v_entry.import_batch_id is not null then
    raise exception 'Time entry belongs to an exported/locked payroll batch and cannot be overwritten directly' using errcode = '22023';
  end if;

  update public.gts_os_timesheet_revisions
  set status = target_decision,
      reviewer_id = v_uid,
      review_notes = trim(coalesce(target_review_notes, '')),
      reviewed_at = now()
  where id = target_revision_id;

  if target_decision = 'approved' then
    v_total_minutes := greatest(
      0,
      floor(extract(epoch from (v_rev.requested_clock_out - v_rev.requested_clock_in)) / 60)::integer - v_rev.requested_break_minutes
    );
    select coalesce(loaded_hourly_cost_cents, 0) into v_hourly_cost_cents
    from public.gts_os_employees
    where id = v_entry.employee_id;

    v_new_labor_cents := greatest(0, round((v_total_minutes::numeric / 60.0) * coalesce(v_hourly_cost_cents, 0))::integer);

    update public.gts_os_time_entries
    set clock_in_at = v_rev.requested_clock_in,
        clock_out_at = v_rev.requested_clock_out,
        break_minutes = v_rev.requested_break_minutes,
        computed_minutes = v_total_minutes,
        labor_cost_cents = v_new_labor_cents,
        status = 'approved',
        reviewed_by = v_uid,
        reviewed_at = now()
    where id = v_rev.time_entry_id and organization_id = target_organization_id;
  end if;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'timesheet_revision', target_revision_id, v_uid, 'timesheet_revision_' || target_decision,
    jsonb_build_object(
      'revision_id', target_revision_id,
      'time_entry_id', v_rev.time_entry_id,
      'computed_minutes', v_total_minutes,
      'labor_cost_cents', v_new_labor_cents,
      'notes', trim(coalesce(target_review_notes, ''))
    )
  );

  return jsonb_build_object(
    'revision_id', target_revision_id,
    'status', target_decision,
    'computed_minutes', v_total_minutes,
    'labor_cost_cents', v_new_labor_cents
  );
end;
$$;

-- ============================================================================
-- 2. P0: Fix gts_os_client_portal_overview() & gts_os_client_submit_service_request()
-- ============================================================================
create or replace function public.gts_os_client_portal_overview()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_portal public.gts_os_client_portal_users%rowtype;
  v_customer jsonb;
  v_projects jsonb;
  v_proposals jsonb;
  v_invoices jsonb;
  v_docs jsonb;
  v_service_calls jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_portal
  from public.gts_os_client_portal_users
  where user_id = v_uid and active = true
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No active client portal access for this account' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'contact_name', c.contact_name,
    'payment_terms', c.payment_terms,
    'restricted_locations', coalesce(array_length(v_portal.location_ids, 1), 0) > 0
  ) into v_customer
  from public.gts_os_customers c
  where c.id = v_portal.customer_id and c.organization_id = v_portal.organization_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'code', p.project_code,
    'title', coalesce(e.title, w.site_name, p.project_code),
    'status', p.status,
    'site_name', coalesce(w.site_name, e.site_name, ''),
    'site_location', coalesce(w.site_location, e.site_location, ''),
    'created_at', p.created_at
  ) order by p.created_at desc), '[]'::jsonb) into v_projects
  from public.gts_os_projects p
  left join public.gts_os_estimates e on e.id = p.estimate_id
  left join public.gts_field_work_orders w on w.id = p.work_order_id
  where p.organization_id = v_portal.organization_id
    and p.customer_id = v_portal.customer_id
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or p.primary_location_id = any(v_portal.location_ids)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'estimate_number', e.estimate_number,
    'title', e.title,
    'status', e.status,
    'total_cents', e.total_cents,
    'billing_terms', e.billing_terms,
    'created_at', e.created_at
  ) order by e.created_at desc), '[]'::jsonb) into v_proposals
  from public.gts_os_estimates e
  where e.organization_id = v_portal.organization_id
    and e.customer_id = v_portal.customer_id
    and e.status <> 'draft'
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or e.primary_location_id = any(v_portal.location_ids)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'invoice_number', i.invoice_number,
    'status', i.status,
    'total_cents', i.total_cents,
    'due_on', i.due_on,
    'created_at', i.created_at
  ) order by i.created_at desc), '[]'::jsonb) into v_invoices
  from public.gts_os_invoices i
  join public.gts_os_projects p on p.id = i.project_id
  where i.organization_id = v_portal.organization_id
    and p.customer_id = v_portal.customer_id
    and i.status <> 'draft'
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or p.primary_location_id = any(v_portal.location_ids)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id,
    'project_id', d.project_id,
    'folder_code', d.folder_code,
    'file_name', d.file_name,
    'created_at', d.created_at
  ) order by d.created_at desc), '[]'::jsonb) into v_docs
  from public.gts_os_project_documents d
  join public.gts_os_projects p on p.id = d.project_id
  where d.organization_id = v_portal.organization_id
    and p.customer_id = v_portal.customer_id
    and d.client_visible = true
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or p.primary_location_id = any(v_portal.location_ids)
    );

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'ticket_number', s.ticket_number,
    'title', s.title,
    'severity', s.severity,
    'status', s.status,
    'site_address', s.site_address,
    'created_at', s.created_at
  ) order by s.created_at desc), '[]'::jsonb) into v_service_calls
  from public.gts_os_service_requests s
  where s.organization_id = v_portal.organization_id
    and s.customer_id = v_portal.customer_id
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or s.location_id = any(v_portal.location_ids)
    );

  return jsonb_build_object(
    'organization_id', v_portal.organization_id,
    'customer', v_customer,
    'projects', v_projects,
    'proposals', v_proposals,
    'invoices', v_invoices,
    'documents', v_docs,
    'service_calls', v_service_calls
  );
end;
$$;

create or replace function public.gts_os_client_submit_service_request(
  target_title text,
  target_description text,
  target_site_address text default '',
  target_location_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_portal public.gts_os_client_portal_users%rowtype;
  v_ticket text;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into v_portal
  from public.gts_os_client_portal_users
  where user_id = v_uid and active = true
  order by created_at desc
  limit 1;

  if not found then
    raise exception 'No active client portal access' using errcode = '42501';
  end if;

  if target_location_id is not null then
    if not exists (
      select 1 from public.gts_os_customer_locations
      where id = target_location_id
        and customer_id = v_portal.customer_id
        and organization_id = v_portal.organization_id
    ) then
      raise exception 'Location does not belong to your customer account' using errcode = '42501';
    end if;
    if coalesce(array_length(v_portal.location_ids, 1), 0) > 0 and not (target_location_id = any(v_portal.location_ids)) then
      raise exception 'Not authorized for this service location' using errcode = '42501';
    end if;
  end if;

  v_ticket := 'SVC-' || to_char(now(), 'YYYY') || '-' || upper(substring(replace(gen_random_uuid()::text, '-', ''), 1, 6));

  insert into public.gts_os_service_requests (
    organization_id, customer_id, location_id, ticket_number,
    title, description, severity, site_address, status
  ) values (
    v_portal.organization_id, v_portal.customer_id, target_location_id, v_ticket,
    trim(target_title), trim(target_description), 'standard', trim(coalesce(target_site_address, '')), 'open'
  )
  returning id into v_id;

  return jsonb_build_object('service_request_id', v_id, 'ticket_number', v_ticket);
end;
$$;

-- ============================================================================
-- 3. P0: Atomic Shift Move/Edit RPC (maps user_id -> employee_id safely)
-- ============================================================================
alter table public.gts_os_shifts
  add column if not exists assignment_group_id uuid;

create or replace function public.gts_os_update_shift_assignment(
  target_organization_id uuid,
  target_shift_id uuid,
  target_user_id uuid default null,
  target_shift_date date default null,
  target_start_time text default null,
  target_end_time text default null,
  target_confirmation_status text default null,
  target_work_order_code text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_shift public.gts_os_shifts%rowtype;
  v_emp_id uuid;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','service_manager']) then
    raise exception 'Not authorized to modify company schedules' using errcode = '42501';
  end if;

  select * into v_shift
  from public.gts_os_shifts
  where id = target_shift_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Shift not found' using errcode = 'P0002';
  end if;

  v_emp_id := v_shift.employee_id;
  if target_user_id is not null then
    select id into v_emp_id
    from public.gts_os_employees
    where organization_id = target_organization_id and user_id = target_user_id and active = true
    limit 1;
    if v_emp_id is null then
      raise exception 'Target technician is not an active employee in this organization' using errcode = '22023';
    end if;
  end if;

  update public.gts_os_shifts
  set employee_id = v_emp_id,
      shift_date = coalesce(target_shift_date, shift_date),
      start_time = coalesce(nullif(trim(target_start_time), ''), start_time),
      end_time = coalesce(nullif(trim(target_end_time), ''), end_time),
      confirmation_status = coalesce(nullif(trim(target_confirmation_status), ''), confirmation_status),
      work_order_code = coalesce(nullif(trim(target_work_order_code), ''), work_order_code)
  where id = target_shift_id and organization_id = target_organization_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift', target_shift_id, v_uid, 'shift_updated',
    jsonb_build_object('shift_id', target_shift_id, 'employee_id', v_emp_id, 'shift_date', coalesce(target_shift_date, v_shift.shift_date))
  );

  return jsonb_build_object('shift_id', target_shift_id, 'employee_id', v_emp_id, 'shift_date', coalesce(target_shift_date, v_shift.shift_date));
end;
$$;

revoke all on function public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text) from public, anon;
grant execute on function public.gts_os_update_shift_assignment(uuid, uuid, uuid, date, text, text, text, text) to authenticated;

-- ============================================================================
-- 4. P1: Authoritative Duplicate Detection in gts_os_convert_opportunity_to_customer()
-- ============================================================================
create or replace function public.gts_os_convert_opportunity_to_customer(
  target_organization_id uuid,
  target_opportunity_id uuid,
  target_existing_customer_id uuid default null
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
    -- Authoritative case-insensitive duplicate check within organization
    select id into v_customer_id
    from public.gts_os_customers
    where organization_id = target_organization_id
      and lower(trim(name)) = lower(trim(v_opp.prospect_company))
    limit 1;

    if v_customer_id is null then
      insert into public.gts_os_customers (
        organization_id, name, contact_name, contact_email, billing_address, payment_terms
      ) values (
        target_organization_id,
        trim(v_opp.prospect_company),
        coalesce(nullif(trim(v_opp.prospect_contact_name), ''), 'Primary Contact'),
        coalesce(nullif(trim(v_opp.prospect_email), ''), 'pending@prospect.local'),
        coalesce(nullif(trim(v_opp.prospect_address), ''), 'Address pending'),
        'Net 30'
      )
      returning id into v_customer_id;
      v_created_new := true;
    end if;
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
    jsonb_build_object('opportunity_id', target_opportunity_id, 'customer_id', v_customer_id, 'created_new', v_created_new)
  );

  return jsonb_build_object('customer_id', v_customer_id, 'created_new', v_created_new, 'matched_existing', not v_created_new);
end;
$$;
