-- Project Omega — Client Requirements Closure Migration (#16)
-- Resolves all remaining closure gaps across REQ-CL-01 through REQ-CL-08:
--   1. Fail-closed timesheet revision ownership (removes unsafe coalesce(..., v_uid) fallback)
--   2. Atomic batch shift duplication & crew-group update using persistent assignment_group_id
--   3. Client portal accurate invoice remaining balances after partial payments + customer locations list
--   4. Atomic expense payment RPC (prevents overpayment & never double-counts expenses)
--   5. Explicit prospect conversion mode (no silent merge of unrelated companies unless explicitly linked)

-- ============================================================================
-- 1. Fail-closed gts_os_request_timesheet_revision()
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

  if coalesce(target_requested_break_minutes, 0) < 0 or coalesce(target_requested_break_minutes, 0) > 480 then
    raise exception 'Break minutes must be between 0 and 480' using errcode = '22023';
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

  if v_entry.import_batch_id is not null then
    raise exception 'Time entry belongs to a locked/exported payroll batch' using errcode = '22023';
  end if;

  -- Fail closed: resolve authoritative owner strictly from time_entry.user_id or employee.user_id
  select coalesce(v_entry.user_id, e.user_id) into v_owner_uid
  from public.gts_os_employees e
  where e.id = v_entry.employee_id and e.organization_id = target_organization_id;

  if v_owner_uid is null then
    raise exception 'Time entry has no resolvable employee user identity; contact an administrator' using errcode = '42501';
  end if;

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
    target_requested_clock_in, target_requested_clock_out, coalesce(target_requested_break_minutes, 0),
    trim(target_reason)
  )
  returning id into v_rev_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'timesheet_revision', v_rev_id, v_uid, 'timesheet_revision_requested',
    jsonb_build_object('revision_id', v_rev_id, 'time_entry_id', target_time_entry_id, 'owner_user_id', v_owner_uid)
  );

  return jsonb_build_object('revision_id', v_rev_id, 'status', 'pending');
end;
$$;

-- ============================================================================
-- 2. Atomic Batch Shift Duplication & Crew Group Update (persistent assignment_group_id)
-- ============================================================================
create index if not exists idx_gts_os_shifts_group on public.gts_os_shifts (organization_id, assignment_group_id) where assignment_group_id is not null;

create or replace function public.gts_os_bulk_duplicate_shifts(
  target_organization_id uuid,
  target_source_shift_id uuid,
  target_dates date[],
  target_user_ids uuid[],
  target_confirmation_status text default 'tentative'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_src public.gts_os_shifts%rowtype;
  v_day date;
  v_target_uid uuid;
  v_emp_id uuid;
  v_group_id uuid := gen_random_uuid();
  v_created_count integer := 0;
  v_conflict_count integer := 0;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','service_manager']) then
    raise exception 'Not authorized to duplicate company schedules' using errcode = '42501';
  end if;

  if coalesce(array_length(target_dates, 1), 0) = 0 or coalesce(array_length(target_user_ids, 1), 0) = 0 then
    raise exception 'At least one target date and one technician are required' using errcode = '22023';
  end if;

  select * into v_src
  from public.gts_os_shifts
  where id = target_source_shift_id and organization_id = target_organization_id;

  if not found then
    raise exception 'Source shift not found' using errcode = 'P0002';
  end if;

  foreach v_day in array target_dates loop
    foreach v_target_uid in array target_user_ids loop
      select id into v_emp_id
      from public.gts_os_employees
      where organization_id = target_organization_id and user_id = v_target_uid and active = true
      limit 1;

      if v_emp_id is null then
        raise exception 'Technician % is not an active employee in this organization', v_target_uid using errcode = '22023';
      end if;

      if exists (
        select 1 from public.gts_os_shifts
        where organization_id = target_organization_id
          and employee_id = v_emp_id
          and shift_date = v_day
          and status <> 'called_out'
          and start_time < v_src.end_time
          and end_time > v_src.start_time
      ) or exists (
        select 1 from public.gts_os_leave_requests
        where organization_id = target_organization_id
          and employee_id = v_emp_id
          and status = 'approved'
          and v_day between start_date and end_date
      ) then
        v_conflict_count := v_conflict_count + 1;
      end if;

      insert into public.gts_os_shifts (
        organization_id, employee_id, project_id, work_order_code,
        shift_date, start_time, end_time, zone_label, status,
        assignment_type, confirmation_status, assignment_group_id
      ) values (
        target_organization_id, v_emp_id, v_src.project_id, v_src.work_order_code,
        v_day, v_src.start_time, v_src.end_time, v_src.zone_label, 'scheduled',
        coalesce(v_src.assignment_type, 'project'),
        coalesce(nullif(trim(target_confirmation_status), ''), 'tentative'),
        v_group_id
      );
      v_created_count := v_created_count + 1;
    end loop;
  end loop;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'shift', target_source_shift_id, v_uid, 'shifts_bulk_duplicated',
    jsonb_build_object('assignment_group_id', v_group_id, 'created_count', v_created_count, 'conflict_count', v_conflict_count)
  );

  return jsonb_build_object(
    'assignment_group_id', v_group_id,
    'created_count', v_created_count,
    'conflict_count', v_conflict_count
  );
end;
$$;

revoke all on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) from public, anon;
grant execute on function public.gts_os_bulk_duplicate_shifts(uuid, uuid, date[], uuid[], text) to authenticated;

-- ============================================================================
-- 3. Client Portal: Accurate Invoice Remaining Balances (After Partial Payments) + Locations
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
  v_locations jsonb;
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
    'id', l.id,
    'location_code', l.location_code,
    'label', l.label,
    'address', l.address
  ) order by l.location_code asc), '[]'::jsonb) into v_locations
  from public.gts_os_customer_locations l
  where l.organization_id = v_portal.organization_id
    and l.customer_id = v_portal.customer_id
    and (
      coalesce(array_length(v_portal.location_ids, 1), 0) = 0
      or l.id = any(v_portal.location_ids)
    );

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

  -- Compute authoritative paid_cents & balance_cents from gts_os_payments
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'invoice_number', i.invoice_number,
    'status', i.status,
    'total_cents', i.total_cents,
    'paid_cents', coalesce(pay.paid_cents, 0),
    'balance_cents', greatest(0, i.total_cents - coalesce(pay.paid_cents, 0)),
    'due_on', i.due_on,
    'created_at', i.created_at
  ) order by i.created_at desc), '[]'::jsonb) into v_invoices
  from public.gts_os_invoices i
  join public.gts_os_projects p on p.id = i.project_id
  left join (
    select invoice_id, sum(amount_cents)::integer as paid_cents
    from public.gts_os_payments
    group by invoice_id
  ) pay on pay.invoice_id = i.id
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
    'object_path', d.object_path,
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
    'locations', v_locations,
    'projects', v_projects,
    'proposals', v_proposals,
    'invoices', v_invoices,
    'documents', v_docs,
    'service_calls', v_service_calls
  );
end;
$$;

-- ============================================================================
-- 4. Atomic Expense Payment RPC (no overpayment, no double-counting)
-- ============================================================================
create or replace function public.gts_os_record_expense_payment(
  target_organization_id uuid,
  target_expense_id uuid,
  target_payment_cents integer,
  target_paid_at date default current_date,
  target_payment_reference text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_exp public.gts_os_expenses%rowtype;
  v_new_paid integer;
  v_new_status text;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','billing_manager']) then
    raise exception 'Not authorized to record expense payments' using errcode = '42501';
  end if;

  if coalesce(target_payment_cents, 0) <= 0 then
    raise exception 'Payment amount must be greater than zero' using errcode = '22023';
  end if;

  select * into v_exp
  from public.gts_os_expenses
  where id = target_expense_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Expense record not found' using errcode = 'P0002';
  end if;

  v_new_paid := coalesce(v_exp.amount_paid_cents, 0) + target_payment_cents;
  if v_new_paid > v_exp.amount_cents then
    raise exception 'Payment exceeds remaining expense balance (% cents remaining)', (v_exp.amount_cents - coalesce(v_exp.amount_paid_cents, 0)) using errcode = '22023';
  end if;

  v_new_status := case when v_new_paid = v_exp.amount_cents then 'paid' else 'partial' end;

  update public.gts_os_expenses
  set amount_paid_cents = v_new_paid,
      payment_status = v_new_status,
      paid_at = coalesce(target_paid_at, current_date),
      payment_reference = coalesce(nullif(trim(target_payment_reference), ''), payment_reference)
  where id = target_expense_id and organization_id = target_organization_id;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'expense', target_expense_id, v_uid, 'expense_payment_recorded',
    jsonb_build_object('payment_cents', target_payment_cents, 'total_paid_cents', v_new_paid, 'payment_status', v_new_status)
  );

  return jsonb_build_object(
    'expense_id', target_expense_id,
    'amount_cents', v_exp.amount_cents,
    'amount_paid_cents', v_new_paid,
    'balance_cents', v_exp.amount_cents - v_new_paid,
    'payment_status', v_new_status
  );
end;
$$;

revoke all on function public.gts_os_record_expense_payment(uuid, uuid, integer, date, text) from public, anon;
grant execute on function public.gts_os_record_expense_payment(uuid, uuid, integer, date, text) to authenticated;

-- ============================================================================
-- 5. Explicit Prospect Duplicate Guard (no silent merge unless explicitly linked)
-- ============================================================================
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
      -- Return explicit duplicate match candidate without silently merging unrelated companies
      return jsonb_build_object(
        'duplicate_detected', true,
        'matched_customer_id', v_match_id,
        'created_new', false,
        'matched_existing', true,
        'customer_id', v_match_id
      );
    end if;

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

  return jsonb_build_object('customer_id', v_customer_id, 'created_new', v_created_new, 'matched_existing', not v_created_new, 'duplicate_detected', false);
end;
$$;

revoke all on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) from public, anon;
grant execute on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid, boolean) to authenticated;
