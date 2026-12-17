-- ============================================================================
-- PROJECT OMEGA — ADDITIVE MIGRATION #26
-- Direct Data API Shift Task Materialization & Technician Visibility Closure
-- Preserves Migrations #1–#25 untouched.
-- ============================================================================

-- 1. Ensure every shift always has a canonical assignment_group_id even on direct Data API inserts
create or replace function gts_field_private.guard_shift_consistency_and_snapshot()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_type text := lower(trim(coalesce(new.assignment_type, 'project')));
  v_sr public.gts_os_service_requests%rowtype;
  v_proj public.gts_os_projects%rowtype;
  v_wo public.gts_field_work_orders%rowtype;
  v_est public.gts_os_estimates%rowtype;
  v_loc public.gts_os_customer_locations%rowtype;
  v_cust public.gts_os_customers%rowtype;
  v_cust_id uuid;
  v_eff_loc_id uuid := new.location_id;
  v_eff_address text := trim(coalesce(new.site_address, ''));
  v_eff_scope text := trim(coalesce(nullif(trim(new.scope_summary), ''), new.notes, ''));
  v_layers jsonb := '[]'::jsonb;
  v_poc jsonb;
begin
  if new.assignment_group_id is null then
    new.assignment_group_id := gen_random_uuid();
  end if;

  if new.employee_id is not null and not exists (
    select 1 from public.gts_os_employees e
    where e.id = new.employee_id
      and e.organization_id = new.organization_id
      and (tg_op = 'UPDATE' and new.employee_id = old.employee_id or e.active = true)
  ) then
    raise exception 'Assigned employee must be an active member of the shift organization' using errcode = '23514';
  end if;

  if gts_field_private.is_internal_assignment_type(v_type) then
    if new.project_id is not null or new.service_request_id is not null then
      raise exception 'Internal activity types (shop, training, warehouse, office, pto) cannot be linked to a customer project or service ticket'
        using errcode = '23514';
    end if;
    return new;
  end if;

  if new.service_request_id is not null then
    select * into v_sr
    from public.gts_os_service_requests
    where id = new.service_request_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Linked service ticket does not belong to the active organization' using errcode = '42501';
    end if;
    v_cust_id := v_sr.customer_id;
    v_eff_loc_id := coalesce(v_eff_loc_id, v_sr.location_id);
  end if;

  if new.project_id is not null then
    select * into v_proj
    from public.gts_os_projects
    where id = new.project_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Linked project does not belong to the active organization' using errcode = '42501';
    end if;
    if new.service_request_id is not null then
      if v_sr.project_id is not null and v_sr.project_id <> new.project_id then
        raise exception 'Service ticket is linked to a different project' using errcode = '23514';
      end if;
      if not gts_field_private.customers_are_compatible(new.organization_id, v_sr.customer_id, v_proj.customer_id) then
        raise exception 'Project and service ticket belong to different customers' using errcode = '23514';
      end if;
    end if;
    v_cust_id := coalesce(v_cust_id, v_proj.customer_id);
    v_eff_loc_id := coalesce(v_eff_loc_id, v_proj.primary_location_id);
  end if;

  if v_eff_loc_id is not null then
    select * into v_loc
    from public.gts_os_customer_locations
    where id = v_eff_loc_id and organization_id = new.organization_id;
    if not found then
      raise exception 'Selected physical location does not belong to the active organization' using errcode = '42501';
    end if;
    if v_cust_id is not null and not gts_field_private.customers_are_compatible(new.organization_id, v_cust_id, v_loc.customer_id) then
      raise exception 'Selected physical location does not belong to the shift customer account' using errcode = '23514';
    end if;
    v_cust_id := coalesce(v_cust_id, v_loc.customer_id);
  end if;

  if lower(trim(coalesce(new.confirmation_status, 'confirmed'))) = 'confirmed'
     and v_type <> 'tentative'
     and lower(trim(coalesce(new.status, 'scheduled'))) not in ('called_out', 'cancelled', 'completed') then

    v_layers := v_layers || jsonb_build_array(jsonb_build_object(
      'name', coalesce(new.poc_name, ''),
      'phone', coalesce(new.poc_phone, ''),
      'email', coalesce(new.poc_email, ''),
      'source', 'explicit'
    ));

    if new.service_request_id is not null then
      if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
        v_eff_address := trim(coalesce(v_sr.site_address, ''));
      end if;
      if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
        v_eff_scope := trim(coalesce(v_sr.description, ''));
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_sr.poc_name, ''),
        'phone', coalesce(v_sr.poc_phone, ''),
        'email', coalesce(v_sr.poc_email, ''),
        'source', 'ticket_or_order'
      ));
    end if;

    if new.project_id is not null then
      if v_proj.work_order_id is not null then
        select * into v_wo from public.gts_field_work_orders where id = v_proj.work_order_id and organization_id = new.organization_id;
        if found then
          if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
            v_eff_address := trim(coalesce(v_wo.site_location, ''));
          end if;
          if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
            v_eff_scope := trim(coalesce(v_wo.scope, ''));
          end if;
          v_layers := v_layers || jsonb_build_array(jsonb_build_object(
            'name', coalesce(v_wo.poc_name, ''),
            'phone', coalesce(v_wo.poc_phone, ''),
            'email', coalesce(v_wo.poc_email, ''),
            'source', 'ticket_or_order'
          ));
        end if;
      end if;
      if v_proj.estimate_id is not null then
        select * into v_est from public.gts_os_estimates where id = v_proj.estimate_id and organization_id = new.organization_id;
        if found then
          if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
            v_eff_address := trim(coalesce(v_est.site_location, ''));
          end if;
          if not gts_field_private.is_meaningful_text(v_eff_scope, 4) then
            v_eff_scope := trim(coalesce(v_est.scope, ''));
          end if;
          v_layers := v_layers || jsonb_build_array(jsonb_build_object(
            'name', coalesce(v_est.poc_name, ''),
            'phone', coalesce(v_est.poc_phone, ''),
            'email', coalesce(v_est.poc_email, ''),
            'source', 'ticket_or_order'
          ));
        end if;
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_proj.poc_name, ''),
        'phone', coalesce(v_proj.poc_phone, ''),
        'email', coalesce(v_proj.poc_email, ''),
        'source', 'ticket_or_order'
      ));
    end if;

    if v_eff_loc_id is not null and v_loc.id is not null then
      if not gts_field_private.is_meaningful_text(v_eff_address, 4) then
        v_eff_address := trim(concat_ws(', ', nullif(trim(v_loc.address), ''), nullif(trim(v_loc.city), ''), nullif(trim(v_loc.state), ''), nullif(trim(v_loc.postal_code), '')));
      end if;
      v_layers := v_layers || jsonb_build_array(jsonb_build_object(
        'name', coalesce(v_loc.site_contact_name, ''),
        'phone', coalesce(v_loc.site_contact_phone, ''),
        'email', coalesce(v_loc.site_contact_email, ''),
        'source', 'location'
      ));
    end if;

    if v_cust_id is not null then
      select * into v_cust from public.gts_os_customers where id = v_cust_id and organization_id = new.organization_id;
      if found then
        v_layers := v_layers || jsonb_build_array(jsonb_build_object(
          'name', coalesce(v_cust.contact_name, ''),
          'phone', coalesce(v_cust.contact_phone, ''),
          'email', coalesce(v_cust.contact_email, ''),
          'source', 'customer'
        ));
      end if;
    end if;

    v_poc := gts_field_private.resolve_coherent_contact(v_layers);

    if not gts_field_private.is_meaningful_text(new.site_address, 4) and gts_field_private.is_meaningful_text(v_eff_address, 4) then
      new.site_address := v_eff_address;
    end if;
    if coalesce((v_poc->>'complete')::boolean, false) then
      new.poc_name := v_poc->>'name';
      new.poc_phone := v_poc->>'phone';
      new.poc_email := v_poc->>'email';
    end if;
    if not gts_field_private.is_meaningful_text(new.scope_summary, 4) and gts_field_private.is_meaningful_text(v_eff_scope, 4) then
      new.scope_summary := v_eff_scope;
    end if;
  end if;

  return new;
end;
$$;

-- 2. Materialize meaningful service-ticket tasks into gts_os_shift_tasks on ANY publish path
--    (including direct Data API inserts/updates) and require actual persisted shift tasks or scope.
create or replace function gts_field_private.guard_shift_readiness_deferred()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.gts_os_shifts%rowtype;
  v_type text;
  v_conf text;
  v_status text;
  v_has_tasks boolean := false;
  v_has_scope boolean := false;
  v_missing text[] := '{}'::text[];
  v_elem text;
  v_sort integer := 0;
begin
  select * into v_row from public.gts_os_shifts where id = new.id;
  if not found then
    return null;
  end if;

  v_type := lower(trim(coalesce(v_row.assignment_type, 'project')));
  v_conf := lower(trim(coalesce(v_row.confirmation_status, 'confirmed')));
  v_status := lower(trim(coalesce(v_row.status, 'scheduled')));

  if gts_field_private.is_internal_assignment_type(v_type)
     or v_conf <> 'confirmed'
     or v_type = 'tentative'
     or v_status in ('called_out', 'cancelled', 'completed') then
    return null;
  end if;

  v_has_scope := gts_field_private.is_meaningful_text(v_row.scope_summary, 4)
              or gts_field_private.is_meaningful_text(v_row.notes, 4);

  if v_row.assignment_group_id is not null then
    select exists (
      select 1 from public.gts_os_shift_tasks t
      where t.organization_id = v_row.organization_id
        and t.assignment_group_id = v_row.assignment_group_id
        and not t.is_archived
        and gts_field_private.is_meaningful_text(t.description, 2)
    ) into v_has_tasks;
  end if;

  -- If this published shift links a service ticket and has no persisted shift tasks yet
  -- (e.g., direct Data API insert or draft-to-confirmed update bypassing gts_os_schedule_assignment_v2),
  -- materialize ONLY genuine JSON string elements (rejecting objects, numbers, booleans, arrays, null)
  -- that pass is_meaningful_text into gts_os_shift_tasks so technicians see them.
  if not v_has_tasks and v_row.service_request_id is not null and v_row.assignment_group_id is not null then
    for v_elem in
      select elem #>> '{}'
      from public.gts_os_service_requests sr,
           lateral jsonb_array_elements(
             case when jsonb_typeof(sr.tasks) = 'array' then sr.tasks else '[]'::jsonb end
           ) as elem
      where sr.id = v_row.service_request_id
        and sr.organization_id = v_row.organization_id
        and jsonb_typeof(elem) = 'string'
    loop
      if gts_field_private.is_meaningful_text(v_elem, 2) then
        insert into public.gts_os_shift_tasks (
          organization_id, assignment_group_id, description, sort_order, created_by_user_id
        ) values (
          v_row.organization_id, v_row.assignment_group_id, left(trim(v_elem), 500), v_sort, auth.uid()
        );
        v_sort := v_sort + 1;
      end if;
    end loop;

    if v_sort > 0 then
      v_has_tasks := true;
    end if;
  end if;

  if not gts_field_private.is_meaningful_text(v_row.site_address, 4) then
    v_missing := array_append(v_missing, 'physical service address');
  end if;
  if not gts_field_private.is_meaningful_text(v_row.poc_name, 2) then
    v_missing := array_append(v_missing, 'point-of-contact name');
  end if;
  if not gts_field_private.has_valid_contact_method(v_row.poc_phone, v_row.poc_email) then
    v_missing := array_append(v_missing, 'valid contact phone or email');
  end if;
  if not v_has_scope and not v_has_tasks then
    v_missing := array_append(v_missing, 'meaningful scope of work or actionable shift tasks');
  end if;

  if coalesce(array_length(v_missing, 1), 0) > 0 then
    raise exception 'Complete the required job information before publishing (missing: %)', array_to_string(v_missing, ', ')
      using errcode = '23514';
  end if;

  return null;
end;
$$;

-- 3. Expose persisted active task_count in technician dispatch feed for direct verification
create or replace function public.gts_os_technician_dispatch_feed(
  target_organization_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_is_manager boolean := false;
  v_emp_id uuid;
  v_items jsonb;
begin
  if v_uid is null or not gts_field_private.is_member(target_organization_id) then
    raise exception 'Active organization membership required' using errcode = '42501';
  end if;

  v_is_manager := gts_field_private.has_os_role(
    target_organization_id,
    array['admin', 'executive', 'project_manager', 'service_manager', 'account_manager', 'billing_manager']
  );

  if not v_is_manager then
    select e.id into v_emp_id
    from public.gts_os_employees e
    where e.organization_id = target_organization_id
      and e.user_id = v_uid
      and e.active = true
    limit 1;

    if v_emp_id is null then
      raise exception 'Active employee association required for technician dispatch access' using errcode = '42501';
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'assignment_group_id', s.assignment_group_id,
    'work_order_code', s.work_order_code,
    'shift_date', s.shift_date,
    'start_time', s.start_time,
    'end_time', s.end_time,
    'assignment_type', s.assignment_type,
    'confirmation_status', s.confirmation_status,
    'status', s.status,
    'crew_label', s.crew_label,
    'customer_name', coalesce(c_sr.name, c_p.name, c_l.name, ''),
    'site_name', coalesce(l.label, wo.site_name, sr.title, s.work_order_code),
    'site_address', coalesce(
      nullif(trim(s.site_address), ''),
      nullif(trim(sr.site_address), ''),
      nullif(trim(wo.site_location), ''),
      nullif(trim(concat_ws(', ', nullif(trim(l.address), ''), nullif(trim(l.city), ''), nullif(trim(l.state), ''), nullif(trim(l.postal_code), ''))), ''),
      ''
    ),
    'poc_name', coalesce(poc->>'name', ''),
    'poc_phone', coalesce(poc->>'phone', ''),
    'poc_email', coalesce(poc->>'email', ''),
    'scope_summary', coalesce(
      nullif(trim(s.scope_summary), ''),
      nullif(trim(sr.description), ''),
      nullif(trim(wo.scope), ''),
      nullif(trim(s.notes), ''),
      ''
    ),
    'access_instructions', coalesce(
      nullif(trim(s.access_instructions), ''),
      nullif(trim(sr.access_instructions), ''),
      nullif(trim(wo.access_instructions), ''),
      nullif(trim(p.access_instructions), ''),
      nullif(trim(l.access_instructions), ''),
      nullif(trim(l.site_notes), ''),
      ''
    ),
    'priority', coalesce(sr.severity, 'routine'),
    'task_count', coalesce((
      select count(*)::integer
      from public.gts_os_shift_tasks t
      where t.organization_id = target_organization_id
        and t.assignment_group_id = s.assignment_group_id
        and not t.is_archived
    ), 0)
  ) order by s.shift_date asc, s.start_time asc), '[]'::jsonb)
  into v_items
  from public.gts_os_shifts s
  left join public.gts_os_projects p on p.id = s.project_id and p.organization_id = target_organization_id
  left join public.gts_field_work_orders wo on wo.id = p.work_order_id and wo.organization_id = target_organization_id
  left join public.gts_os_service_requests sr on sr.id = s.service_request_id and sr.organization_id = target_organization_id
  left join public.gts_os_customer_locations l on l.id = coalesce(s.location_id, sr.location_id, p.primary_location_id) and l.organization_id = target_organization_id
  left join public.gts_os_customers c_sr on c_sr.id = sr.customer_id and c_sr.organization_id = target_organization_id
  left join public.gts_os_customers c_p on c_p.id = p.customer_id and c_p.organization_id = target_organization_id
  left join public.gts_os_customers c_l on c_l.id = l.customer_id and c_l.organization_id = target_organization_id
  cross join lateral (
    select gts_field_private.resolve_coherent_contact(jsonb_build_array(
      jsonb_build_object('name', coalesce(s.poc_name, ''), 'phone', coalesce(s.poc_phone, ''), 'email', coalesce(s.poc_email, ''), 'source', 'explicit'),
      jsonb_build_object('name', coalesce(sr.poc_name, ''), 'phone', coalesce(sr.poc_phone, ''), 'email', coalesce(sr.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(wo.poc_name, ''), 'phone', coalesce(wo.poc_phone, ''), 'email', coalesce(wo.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(p.poc_name, ''), 'phone', coalesce(p.poc_phone, ''), 'email', coalesce(p.poc_email, ''), 'source', 'ticket_or_order'),
      jsonb_build_object('name', coalesce(l.site_contact_name, ''), 'phone', coalesce(l.site_contact_phone, ''), 'email', coalesce(l.site_contact_email, ''), 'source', 'location'),
      jsonb_build_object('name', coalesce(c_sr.contact_name, c_p.contact_name, c_l.contact_name, ''), 'phone', coalesce(c_sr.contact_phone, c_p.contact_phone, c_l.contact_phone, ''), 'email', coalesce(c_sr.contact_email, c_p.contact_email, c_l.contact_email, ''), 'source', 'customer')
    )) as poc
  ) resolved_poc
  where s.organization_id = target_organization_id
    and s.confirmation_status = 'confirmed'
    and s.assignment_type <> 'tentative'
    and s.status not in ('called_out', 'cancelled')
    and (v_is_manager or s.employee_id = v_emp_id);

  return jsonb_build_object('shifts', v_items);
end;
$$;

revoke all on function public.gts_os_technician_dispatch_feed(uuid) from public, anon;
grant execute on function public.gts_os_technician_dispatch_feed(uuid) to authenticated;
