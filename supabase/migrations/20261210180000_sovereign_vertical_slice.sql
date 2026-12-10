-- GTS Sovereign Vertical Slice: Authoritative DB transactions, Field->OS operational gate bridge,
-- idempotent billing review release, zero-trust client portal projection, and narrowed audit grants.
-- Additive migration; safe for isolated pilot validation. Rollback: drop the functions and trigger below.

-- 1. Narrow direct audit-table write privileges (writes occur strictly through security-definer triggers/RPCs)
revoke insert, update, delete, truncate on public.gts_field_audit_events from public, anon, authenticated;
grant select on public.gts_field_audit_events to authenticated;

-- 2. Bridge Field PM approval/closeout directly onto linked GTS OS Project operational approval gate
create or replace function gts_field_private.sync_field_approval_to_project()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.phase in ('approved', 'closed') and (old.phase is distinct from new.phase) then
    update public.gts_os_projects
    set
      operational_approved_at = coalesce(operational_approved_at, clock_timestamp()),
      operational_approved_by = coalesce(operational_approved_by, new.reviewed_by, (select auth.uid())),
      status = case
        when status in ('invoiced', 'closed', 'cancelled') then status
        else 'billing_ready'
      end,
      updated_at = clock_timestamp()
    where work_order_id = new.work_order_id
      and organization_id = new.organization_id;
  elsif new.phase = 'submitted' and (old.phase is distinct from new.phase) then
    update public.gts_os_projects
    set
      status = case
        when status in ('billing_ready', 'invoiced', 'closed', 'cancelled') then status
        else 'awaiting_ops_approval'
      end,
      updated_at = clock_timestamp()
    where work_order_id = new.work_order_id
      and organization_id = new.organization_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_field_approval_to_project on public.gts_field_records;
create trigger trg_sync_field_approval_to_project
  after update on public.gts_field_records
  for each row execute function gts_field_private.sync_field_approval_to_project();

-- 3. Atomic Estimate -> Project + Linked Field Work Order conversion
create or replace function public.gts_os_convert_estimate_to_project(
  target_organization_id uuid,
  target_estimate_id uuid,
  work_order_code text,
  assigned_to uuid default null,
  scheduled_for date default null
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  est public.gts_os_estimates%rowtype;
  existing_project public.gts_os_projects%rowtype;
  computed_base_cents integer := 0;
  clean_code text := upper(trim(coalesce(work_order_code, '')));
  new_work_order_id uuid;
  new_project_id uuid;
  default_milestones jsonb;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager']) then
    raise exception 'Only an admin or project manager can convert an estimate to a project' using errcode = '42501';
  end if;

  if length(clean_code) < 2 or length(clean_code) > 40 then
    raise exception 'Provide a work order code between 2 and 40 characters' using errcode = '23514';
  end if;

  select * into est
  from public.gts_os_estimates
  where id = target_estimate_id
    and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Estimate not found inside the active organization' using errcode = '42501';
  end if;

  if est.status = 'declined' then
    raise exception 'Declined estimates cannot be converted into projects' using errcode = '23514';
  end if;

  -- Idempotent return if this estimate was already converted
  select * into existing_project
  from public.gts_os_projects
  where estimate_id = est.id
    and organization_id = target_organization_id
  limit 1;

  if found then
    return jsonb_build_object(
      'project_id', existing_project.id,
      'work_order_id', existing_project.work_order_id,
      'project_code', existing_project.project_code,
      'contract_base_cents', existing_project.contract_base_cents,
      'idempotent_replay', true
    );
  end if;

  if assigned_to is not null and not exists (
    select 1 from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.user_id = assigned_to
      and m.active
  ) then
    raise exception 'Assigned technician must be an active member of this organization' using errcode = '42501';
  end if;

  select coalesce(sum(round(l.quantity * l.unit_price_cents))::integer, 0)
    into computed_base_cents
  from public.gts_os_estimate_lines l
  where l.estimate_id = est.id
    and l.organization_id = target_organization_id;

  if computed_base_cents <= 0 then
    raise exception 'Estimate must have at least one positive line item before conversion' using errcode = '23514';
  end if;

  default_milestones := case
    when jsonb_typeof(est.milestones) = 'array' and jsonb_array_length(est.milestones) > 0 then est.milestones
    else jsonb_build_array(
      jsonb_build_object('id', 'deposit-50', 'label', '50% Project Deposit', 'percent', 50, 'requiresOpsApproval', false),
      jsonb_build_object('id', 'final-50', 'label', '50% Final Completion', 'percent', 50, 'requiresOpsApproval', true)
    )
  end;

  insert into public.gts_field_work_orders (
    organization_id, code, site_name, site_location, scope,
    assigned_to, scheduled_for, site_plan_required, status
  ) values (
    target_organization_id, clean_code, est.site_name, est.site_location, est.scope,
    assigned_to, scheduled_for, est.site_plan_required, 'active'
  ) returning id into new_work_order_id;

  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, work_order_id, project_code,
    status, contract_base_cents, tax_rate_bps, milestones
  ) values (
    target_organization_id, est.customer_id, est.id, new_work_order_id, clean_code,
    case when assigned_to is not null then 'scheduled' else 'planning' end,
    computed_base_cents, est.tax_rate_bps, default_milestones
  ) returning id into new_project_id;

  update public.gts_os_estimates
  set
    status = 'converted',
    approved_at = coalesce(approved_at, clock_timestamp()),
    updated_at = clock_timestamp()
  where id = est.id;

  perform gts_field_private.audit_event(
    target_organization_id,
    'work_order',
    new_work_order_id,
    'estimate_converted_to_project',
    null,
    new_work_order_id,
    jsonb_build_object('estimate_id', est.id, 'project_id', new_project_id, 'contract_base_cents', computed_base_cents),
    null,
    jsonb_build_object('project_code', clean_code)
  );

  return jsonb_build_object(
    'project_id', new_project_id,
    'work_order_id', new_work_order_id,
    'project_code', clean_code,
    'contract_base_cents', computed_base_cents,
    'idempotent_replay', false
  );
end;
$$;

-- 4. Authoritative Billing Review & Idempotent Milestone Invoice Release
create or replace function public.gts_os_release_milestone_invoice(
  target_organization_id uuid,
  target_project_id uuid,
  target_milestone_id text,
  target_invoice_number text,
  target_idempotency_key text,
  target_subtotal_cents integer,
  target_due_on date
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  proj public.gts_os_projects%rowtype;
  cust public.gts_os_customers%rowtype;
  existing_inv public.gts_os_invoices%rowtype;
  linked_record_phase text;
  approved_co_cents integer := 0;
  already_invoiced_subtotal integer := 0;
  authorized_contract_cents integer := 0;
  computed_tax_cents integer := 0;
  computed_total_cents integer := 0;
  is_final_milestone boolean := false;
  new_invoice_id uuid;
  clean_invoice_number text := upper(trim(coalesce(target_invoice_number, '')));
  clean_key text := trim(coalesce(target_idempotency_key, ''));
  clean_milestone text := trim(coalesce(target_milestone_id, ''));
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'billing_manager']) then
    raise exception 'Only an admin or billing manager can release a billing review invoice' using errcode = '42501';
  end if;

  if target_subtotal_cents is null or target_subtotal_cents <= 0 then
    raise exception 'Invoice subtotal_cents must be greater than zero' using errcode = '23514';
  end if;

  if length(clean_key) < 4 or length(clean_invoice_number) < 2 or length(clean_milestone) < 2 then
    raise exception 'Invoice number, milestone ID, and idempotency key are required' using errcode = '23514';
  end if;

  -- Lock the project row FIRST so concurrent invoice requests for the same project serialize cleanly
  select * into proj
  from public.gts_os_projects
  where id = target_project_id
    and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Project not found inside the active organization' using errcode = '42501';
  end if;

  -- Idempotent return on replay (checked AFTER holding the project lock to prevent concurrent 23505 races)
  select * into existing_inv
  from public.gts_os_invoices
  where organization_id = target_organization_id
    and idempotency_key = clean_key;

  if found then
    return jsonb_build_object(
      'invoice_id', existing_inv.id,
      'invoice_number', existing_inv.invoice_number,
      'subtotal_cents', existing_inv.subtotal_cents,
      'tax_cents', existing_inv.tax_cents,
      'total_cents', existing_inv.total_cents,
      'status', existing_inv.status,
      'idempotent_replay', true
    );
  end if;

  select * into cust
  from public.gts_os_customers
  where id = proj.customer_id
    and organization_id = target_organization_id;

  if not found then
    raise exception 'Customer record not found for project' using errcode = '42501';
  end if;

  is_final_milestone := (lower(clean_milestone) like '%final%' or lower(clean_milestone) like '%close%');

  if is_final_milestone then
    select r.phase into linked_record_phase
    from public.gts_field_records r
    where r.work_order_id = proj.work_order_id
      and r.organization_id = target_organization_id;

    if proj.operational_approved_at is null and coalesce(linked_record_phase, '') not in ('approved', 'closed') then
      raise exception 'Operational PM approval in GTS Field is required before releasing the final invoice' using errcode = '42501';
    end if;

    if proj.operational_approved_at is null and linked_record_phase in ('approved', 'closed') then
      update public.gts_os_projects
      set operational_approved_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = proj.id;
      proj.operational_approved_at := clock_timestamp();
    end if;
  end if;

  select coalesce(sum(co.amount_cents), 0)::integer
    into approved_co_cents
  from public.gts_os_change_orders co
  where co.project_id = proj.id
    and co.organization_id = target_organization_id
    and co.status = 'approved';

  select coalesce(sum(i.subtotal_cents), 0)::integer
    into already_invoiced_subtotal
  from public.gts_os_invoices i
  where i.project_id = proj.id
    and i.organization_id = target_organization_id
    and i.status <> 'void';

  authorized_contract_cents := proj.contract_base_cents + approved_co_cents;

  if (already_invoiced_subtotal + target_subtotal_cents) > authorized_contract_cents then
    raise exception 'Invoice subtotal exceeds authorized contract value (already invoiced: %, requested: %, authorized: %)',
      already_invoiced_subtotal, target_subtotal_cents, authorized_contract_cents
      using errcode = '23514';
  end if;

  computed_tax_cents := case
    when cust.tax_exempt then 0
    else round(target_subtotal_cents::numeric * proj.tax_rate_bps / 10000.0)::integer
  end;
  computed_total_cents := target_subtotal_cents + computed_tax_cents;

  insert into public.gts_os_invoices (
    organization_id, project_id, customer_id, invoice_number, idempotency_key,
    milestone_id, status, subtotal_cents, tax_cents, total_cents, paid_cents,
    operational_approved_ref, billing_approved_by, billing_approved_at, issued_at, due_on
  ) values (
    target_organization_id, proj.id, proj.customer_id, clean_invoice_number, clean_key,
    clean_milestone, 'issued', target_subtotal_cents, computed_tax_cents, computed_total_cents, 0,
    case when is_final_milestone then coalesce(proj.work_order_id::text, proj.id::text) else null end,
    (select auth.uid()), clock_timestamp(), clock_timestamp(), target_due_on
  ) returning id into new_invoice_id;

  update public.gts_os_projects
  set
    billing_reviewed_at = clock_timestamp(),
    billing_reviewed_by = (select auth.uid()),
    status = case when is_final_milestone then 'invoiced' else status end,
    updated_at = clock_timestamp()
  where id = proj.id;

  perform gts_field_private.audit_event(
    target_organization_id,
    'work_order',
    coalesce(proj.work_order_id, proj.id),
    'billing_invoice_released',
    null,
    proj.work_order_id,
    jsonb_build_object(
      'invoice_id', new_invoice_id,
      'invoice_number', clean_invoice_number,
      'milestone_id', clean_milestone,
      'subtotal_cents', target_subtotal_cents,
      'tax_cents', computed_tax_cents,
      'total_cents', computed_total_cents
    ),
    null,
    null
  );

  return jsonb_build_object(
    'invoice_id', new_invoice_id,
    'invoice_number', clean_invoice_number,
    'subtotal_cents', target_subtotal_cents,
    'tax_cents', computed_tax_cents,
    'total_cents', computed_total_cents,
    'status', 'issued',
    'idempotent_replay', false
  );
end;
$$;

-- 5. Zero-Trust Server-Side Client Portal Projection (strict allowlist; strips internal wages, costs, margins, private notes)
create or replace function public.gts_os_client_portal_snapshot(
  target_organization_id uuid,
  target_customer_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  cust_json jsonb;
  projects_json jsonb;
  invoices_json jsonb;
begin
  if not gts_field_private.is_customer_owner(target_organization_id, target_customer_id) then
    raise exception 'Access denied to customer portal snapshot' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'contact_name', c.contact_name,
    'payment_terms', c.payment_terms
  ) into cust_json
  from public.gts_os_customers c
  where c.id = target_customer_id
    and c.organization_id = target_organization_id;

  if cust_json is null then
    raise exception 'Customer not found' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', p.id,
    'project_code', p.project_code,
    'status', p.status,
    'contract_base_cents', p.contract_base_cents,
    'operational_approved_at', p.operational_approved_at
  ) order by p.created_at desc), '[]'::jsonb)
  into projects_json
  from public.gts_os_projects p
  where p.organization_id = target_organization_id
    and p.customer_id = target_customer_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', i.id,
    'invoice_number', i.invoice_number,
    'milestone_id', i.milestone_id,
    'status', i.status,
    'subtotal_cents', i.subtotal_cents,
    'tax_cents', i.tax_cents,
    'total_cents', i.total_cents,
    'paid_cents', i.paid_cents,
    'balance_cents', i.balance_cents,
    'issued_at', i.issued_at,
    'due_on', i.due_on
  ) order by i.created_at desc), '[]'::jsonb)
  into invoices_json
  from public.gts_os_invoices i
  where i.organization_id = target_organization_id
    and i.customer_id = target_customer_id
    and i.status not in ('draft', 'void');

  return jsonb_build_object(
    'customer', cust_json,
    'projects', projects_json,
    'invoices', invoices_json
  );
end;
$$;

revoke all on function gts_field_private.sync_field_approval_to_project() from public, anon, authenticated;
revoke all on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) from public, anon;
revoke all on function public.gts_os_release_milestone_invoice(uuid, uuid, text, text, text, integer, date) from public, anon;
revoke all on function public.gts_os_client_portal_snapshot(uuid, uuid) from public, anon;

grant execute on function public.gts_os_convert_estimate_to_project(uuid, uuid, text, uuid, date) to authenticated;
grant execute on function public.gts_os_release_milestone_invoice(uuid, uuid, text, text, text, integer, date) to authenticated;
grant execute on function public.gts_os_client_portal_snapshot(uuid, uuid) to authenticated;
