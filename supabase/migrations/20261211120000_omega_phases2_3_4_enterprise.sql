-- GTS OS — Project Omega Phases 2, 3 & 4:
-- Phase 2: CRM Opportunities, 19-Item Project Milestone Checklist, Vendors/Material Requests/POs, Change Order Approval RPC, Communications Log
-- Phase 3: Estimated vs Actual Project Costs, Expanded Expense Categories, Atomic Payment Recording RPC, Restricted Executive Profitability RPC
-- Phase 4: Recurring Preventive Maintenance Agreements & Lightweight Warehouse Inventory
-- 100% additive, integer-cent, RLS-enforced, QuickBooks remains accounting authority (gl_production_enabled = false).

-- ============================================================================
-- PHASE 2: SALES CRM, MILESTONES, PURCHASING, CHANGE ORDERS & COMMUNICATIONS
-- ============================================================================

create table if not exists public.gts_os_opportunities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id) on delete cascade,
  account_manager_id uuid references auth.users(id) on delete set null,
  title text not null check (length(trim(title)) between 2 and 180),
  description text not null default '',
  estimated_value_cents integer not null default 0 check (estimated_value_cents >= 0),
  anticipated_award_date date,
  follow_up_date date,
  status text not null default 'new_opportunity' check (status in (
    'new_opportunity', 'estimating', 'proposal_submitted', 'pending_approval',
    'awarded', 'converted', 'declined', 'canceled', 'on_hold'
  )),
  linked_estimate_id uuid references public.gts_os_estimates(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gts_os_opps_org_status_idx on public.gts_os_opportunities (organization_id, status, created_at desc);

alter table public.gts_os_opportunities enable row level security;
revoke all on public.gts_os_opportunities from public, anon;
grant select, insert, update on public.gts_os_opportunities to authenticated;

drop policy if exists os_opps_read on public.gts_os_opportunities;
create policy os_opps_read on public.gts_os_opportunities
  for select to authenticated using (
    gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'billing_manager'])
  );

drop policy if exists os_opps_write on public.gts_os_opportunities;
create policy os_opps_write on public.gts_os_opportunities
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager']));

-- 19-Item Interactive Project Milestone Checklist (Section 8.1)
create table if not exists public.gts_os_project_milestones (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  sort_order integer not null,
  code text not null,
  label text not null,
  completed boolean not null default false,
  completed_by uuid references auth.users(id) on delete set null,
  completed_by_name text not null default '',
  completed_at timestamptz,
  note text not null default '',
  unique (project_id, code)
);
create index if not exists gts_os_proj_milestones_idx on public.gts_os_project_milestones (project_id, sort_order);

alter table public.gts_os_project_milestones enable row level security;
revoke all on public.gts_os_project_milestones from public, anon;
grant select, insert, update on public.gts_os_project_milestones to authenticated;

drop policy if exists os_proj_milestones_read on public.gts_os_project_milestones;
create policy os_proj_milestones_read on public.gts_os_project_milestones
  for select to authenticated using (
    gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager'])
  );

drop policy if exists os_proj_milestones_write on public.gts_os_project_milestones;
create policy os_proj_milestones_write on public.gts_os_project_milestones
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']));

create or replace function public.gts_os_ensure_project_milestones(
  target_organization_id uuid,
  target_project_id uuid
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']) then
    raise exception 'Manager permission required' using errcode = '42501';
  end if;

  insert into public.gts_os_project_milestones (organization_id, project_id, sort_order, code, label) values
    (target_organization_id, target_project_id, 1, 'proposal_approved', 'Customer proposal approved'),
    (target_organization_id, target_project_id, 2, 'contract_po_received', 'Contract or purchase order received'),
    (target_organization_id, target_project_id, 3, 'job_number_assigned', 'Job number assigned'),
    (target_organization_id, target_project_id, 4, 'pm_assigned', 'Project manager assigned'),
    (target_organization_id, target_project_id, 5, 'deposit_invoiced', 'Deposit invoice generated'),
    (target_organization_id, target_project_id, 6, 'deposit_paid', 'Deposit payment received'),
    (target_organization_id, target_project_id, 7, 'materials_ordered', 'Materials ordered'),
    (target_organization_id, target_project_id, 8, 'materials_received', 'Materials received'),
    (target_organization_id, target_project_id, 9, 'docs_uploaded', 'Project documentation uploaded'),
    (target_organization_id, target_project_id, 10, 'techs_assigned', 'Technicians assigned'),
    (target_organization_id, target_project_id, 11, 'project_scheduled', 'Project scheduled'),
    (target_organization_id, target_project_id, 12, 'install_completed', 'Installation completed'),
    (target_organization_id, target_project_id, 13, 'testing_commissioned', 'Testing and commissioning completed'),
    (target_organization_id, target_project_id, 14, 'customer_accepted', 'Customer acceptance received'),
    (target_organization_id, target_project_id, 15, 'closeout_submitted', 'Closeout documentation submitted'),
    (target_organization_id, target_project_id, 16, 'final_invoiced', 'Final invoice generated'),
    (target_organization_id, target_project_id, 17, 'final_paid', 'Final payment received'),
    (target_organization_id, target_project_id, 18, 'financially_reconciled', 'Project financially reconciled'),
    (target_organization_id, target_project_id, 19, 'project_closed', 'Project closed')
  on conflict (project_id, code) do nothing;
end;
$$;

-- Purchasing & Material Management (Section 11)
create table if not exists public.gts_os_vendors (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 160),
  contact_name text not null default '',
  contact_email text not null default '',
  contact_phone text not null default '',
  account_number text not null default '',
  created_at timestamptz not null default now()
);
alter table public.gts_os_vendors enable row level security;
revoke all on public.gts_os_vendors from public, anon;
grant select, insert, update on public.gts_os_vendors to authenticated;
drop policy if exists os_vendors_mgr on public.gts_os_vendors;
create policy os_vendors_mgr on public.gts_os_vendors
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']));

create table if not exists public.gts_os_material_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid references public.gts_os_projects(id) on delete set null,
  requested_by uuid not null default auth.uid() references auth.users(id),
  requested_by_name text not null default '',
  item_description text not null check (length(trim(item_description)) >= 2),
  quantity numeric(10,2) not null default 1 check (quantity > 0),
  needed_by date,
  status text not null default 'requested' check (status in ('requested', 'ordered', 'partially_received', 'received', 'backordered', 'canceled')),
  created_at timestamptz not null default now()
);
alter table public.gts_os_material_requests enable row level security;
revoke all on public.gts_os_material_requests from public, anon;
grant select, insert, update on public.gts_os_material_requests to authenticated;
drop policy if exists os_mat_req_read on public.gts_os_material_requests;
create policy os_mat_req_read on public.gts_os_material_requests
  for select to authenticated using (
    requested_by = (select auth.uid())
    or gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'service_manager', 'billing_manager'])
  );
drop policy if exists os_mat_req_insert on public.gts_os_material_requests;
create policy os_mat_req_insert on public.gts_os_material_requests
  for insert to authenticated with check (gts_field_private.is_member(organization_id) and requested_by = (select auth.uid()));
drop policy if exists os_mat_req_update on public.gts_os_material_requests;
create policy os_mat_req_update on public.gts_os_material_requests
  for update to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']));

create table if not exists public.gts_os_purchase_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  vendor_id uuid references public.gts_os_vendors(id) on delete set null,
  vendor_name text not null check (length(trim(vendor_name)) >= 2),
  po_number text not null check (length(trim(po_number)) between 2 and 40),
  description text not null default '',
  total_cents integer not null check (total_cents > 0),
  order_date date not null default current_date,
  expected_delivery_date date,
  status text not null default 'ordered' check (status in ('draft', 'ordered', 'partially_received', 'received', 'backordered', 'canceled')),
  delivery_notes text not null default '',
  created_at timestamptz not null default now(),
  unique (organization_id, po_number)
);
alter table public.gts_os_purchase_orders enable row level security;
revoke all on public.gts_os_purchase_orders from public, anon;
grant select, insert, update on public.gts_os_purchase_orders to authenticated;
drop policy if exists os_pos_mgr on public.gts_os_purchase_orders;
create policy os_pos_mgr on public.gts_os_purchase_orders
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']));

-- Customer Communications Log (Section 16 — transport-agnostic; outbound SMTP/OAuth gated on client credentials)
create table if not exists public.gts_os_communications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid references public.gts_os_customers(id) on delete set null,
  project_id uuid references public.gts_os_projects(id) on delete set null,
  opportunity_id uuid references public.gts_os_opportunities(id) on delete set null,
  channel text not null default 'email_log' check (channel in ('email_log', 'phone', 'site_visit', 'portal_note')),
  recipient_email text not null default '',
  subject text not null,
  body text not null default '',
  logged_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.gts_os_communications enable row level security;
revoke all on public.gts_os_communications from public, anon;
grant select, insert on public.gts_os_communications to authenticated;
drop policy if exists os_comms_mgr on public.gts_os_communications;
create policy os_comms_mgr on public.gts_os_communications
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']));

-- Authoritative Change Order Approval RPC (Section 15)
create or replace function public.gts_os_approve_change_order(
  target_organization_id uuid,
  target_change_order_id uuid,
  target_approved_by_customer text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  co public.gts_os_change_orders%rowtype;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']) then
    raise exception 'Only authorized managers can record change order approval' using errcode = '42501';
  end if;

  if length(trim(coalesce(target_approved_by_customer, ''))) < 2 then
    raise exception 'Customer approver name is required' using errcode = '23514';
  end if;

  select * into co
  from public.gts_os_change_orders
  where id = target_change_order_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Change order not found in active organization' using errcode = '42501';
  end if;

  if co.status = 'approved' then
    return jsonb_build_object('change_order_id', co.id, 'status', 'approved', 'amount_cents', co.amount_cents, 'idempotent_replay', true);
  end if;

  update public.gts_os_change_orders
  set status = 'approved', approved_by = trim(target_approved_by_customer), customer_approved_at = clock_timestamp()
  where id = co.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', co.project_id, 'change_order_approved', null, null,
    jsonb_build_object('change_order_id', co.id, 'co_number', co.co_number, 'amount_cents', co.amount_cents, 'approved_by_customer', trim(target_approved_by_customer)),
    null, null
  );

  return jsonb_build_object('change_order_id', co.id, 'status', 'approved', 'amount_cents', co.amount_cents, 'idempotent_replay', false);
end;
$$;

-- ============================================================================
-- PHASE 3: FINANCIAL COSTING, EXPENSES, ATOMIC AR PAYMENTS & PROFITABILITY
-- ============================================================================

alter table public.gts_os_projects
  add column if not exists est_material_cents integer not null default 0 check (est_material_cents >= 0),
  add column if not exists est_labor_hours numeric(8,2) not null default 0 check (est_labor_hours >= 0),
  add column if not exists est_labor_cents integer not null default 0 check (est_labor_cents >= 0),
  add column if not exists est_subcontractor_cents integer not null default 0 check (est_subcontractor_cents >= 0),
  add column if not exists est_misc_cents integer not null default 0 check (est_misc_cents >= 0),
  add column if not exists est_remaining_cents integer not null default 0 check (est_remaining_cents >= 0);

do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gts_os_expenses'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%category%'
  loop
    execute format('alter table public.gts_os_expenses drop constraint %I', cname);
  end loop;
  alter table public.gts_os_expenses
    add constraint gts_os_expenses_category_check
    check (category in ('hardware', 'materials', 'cabling', 'subcontract', 'rental', 'shipping', 'travel', 'permit', 'misc', 'other'));
end;
$$;

alter table public.gts_os_expenses
  add column if not exists approved_by uuid references auth.users(id),
  add column if not exists approved_at timestamptz;

-- Atomic Accounts Receivable Payment Recording RPC (prevents overpayment & updates balance atomically!)
create or replace function public.gts_os_record_payment(
  target_organization_id uuid,
  target_invoice_id uuid,
  target_amount_cents integer,
  target_method text default 'ach',
  target_reference text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  inv public.gts_os_invoices%rowtype;
  new_paid integer;
  new_status text;
  pay_id uuid;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'billing_manager']) then
    raise exception 'Only accounting or admin roles can record customer payments' using errcode = '42501';
  end if;

  if target_amount_cents is null or target_amount_cents <= 0 then
    raise exception 'Payment amount must be greater than zero' using errcode = '23514';
  end if;

  if target_method not in ('ach', 'check', 'wire', 'sandbox_card_token') then
    raise exception 'Unsupported payment method' using errcode = '23514';
  end if;

  select * into inv
  from public.gts_os_invoices
  where id = target_invoice_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Invoice not found in active organization' using errcode = '42501';
  end if;

  if inv.status in ('draft', 'void') then
    raise exception 'Cannot apply payment to a draft or void invoice' using errcode = '23514';
  end if;

  new_paid := inv.paid_cents + target_amount_cents;
  if new_paid > inv.total_cents then
    raise exception 'Payment (%) exceeds remaining invoice balance (%)', target_amount_cents, (inv.total_cents - inv.paid_cents) using errcode = '23514';
  end if;

  new_status := case when new_paid = inv.total_cents then 'paid' else 'partial' end;

  insert into public.gts_os_payments (
    organization_id, invoice_id, project_id, customer_id, amount_cents, method, reference
  ) values (
    target_organization_id, inv.id, inv.project_id, inv.customer_id, target_amount_cents, target_method, coalesce(trim(target_reference), 'PMT')
  ) returning id into pay_id;

  update public.gts_os_invoices
  set paid_cents = new_paid, status = new_status
  where id = inv.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', inv.project_id, 'payment_recorded', null, null,
    jsonb_build_object('payment_id', pay_id, 'invoice_id', inv.id, 'amount_cents', target_amount_cents, 'new_status', new_status),
    null, null
  );

  return jsonb_build_object(
    'payment_id', pay_id,
    'invoice_id', inv.id,
    'paid_cents', new_paid,
    'balance_cents', inv.total_cents - new_paid,
    'status', new_status
  );
end;
$$;

-- Restricted Executive Project Profitability RPC (Section 13.3 — strictly denied to technicians!)
create or replace function public.gts_os_project_financial_summary(
  target_organization_id uuid,
  target_project_id uuid
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  proj public.gts_os_projects%rowtype;
  approved_co_cents integer := 0;
  invoiced_cents integer := 0;
  collected_cents integer := 0;
  labor_cost_cents integer := 0;
  expense_cost_cents integer := 0;
  committed_po_cents integer := 0;
  revised_contract integer := 0;
  actual_cost integer := 0;
  projected_final_cost integer := 0;
  projected_profit integer := 0;
  projected_margin_pct numeric(6,1) := 0;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'billing_manager']) then
    raise exception 'Project profitability is restricted to executives and accounting' using errcode = '42501';
  end if;

  select * into proj from public.gts_os_projects where id = target_project_id and organization_id = target_organization_id;
  if not found then
    raise exception 'Project not found' using errcode = '42501';
  end if;

  select coalesce(sum(co.amount_cents), 0)::integer into approved_co_cents
  from public.gts_os_change_orders co where co.project_id = proj.id and co.organization_id = target_organization_id and co.status = 'approved';

  select coalesce(sum(i.total_cents), 0)::integer, coalesce(sum(i.paid_cents), 0)::integer
    into invoiced_cents, collected_cents
  from public.gts_os_invoices i where i.project_id = proj.id and i.organization_id = target_organization_id and i.status <> 'void';

  select coalesce(sum(t.labor_cost_cents), 0)::integer into labor_cost_cents
  from public.gts_os_time_entries t where (t.project_id = proj.id or (proj.work_order_id is not null and t.work_order_id = proj.work_order_id)) and t.organization_id = target_organization_id;

  select coalesce(sum(e.amount_cents), 0)::integer into expense_cost_cents
  from public.gts_os_expenses e where e.project_id = proj.id and e.organization_id = target_organization_id;

  select coalesce(sum(po.total_cents), 0)::integer into committed_po_cents
  from public.gts_os_purchase_orders po where po.project_id = proj.id and po.organization_id = target_organization_id and po.status not in ('canceled', 'received');

  revised_contract := proj.contract_base_cents + approved_co_cents;
  actual_cost := labor_cost_cents + expense_cost_cents;
  projected_final_cost := actual_cost + committed_po_cents + proj.est_remaining_cents;
  projected_profit := revised_contract - projected_final_cost;
  if revised_contract > 0 then
    projected_margin_pct := round((projected_profit::numeric / revised_contract::numeric) * 100.0, 1);
  end if;

  return jsonb_build_object(
    'project_id', proj.id,
    'project_code', proj.project_code,
    'original_contract_cents', proj.contract_base_cents,
    'approved_change_orders_cents', approved_co_cents,
    'revised_contract_cents', revised_contract,
    'invoiced_cents', invoiced_cents,
    'collected_cents', collected_cents,
    'ar_balance_cents', invoiced_cents - collected_cents,
    'unbilled_contract_cents', greatest(0, revised_contract - invoiced_cents),
    'labor_cost_cents', labor_cost_cents,
    'expense_cost_cents', expense_cost_cents,
    'committed_po_cents', committed_po_cents,
    'est_remaining_cents', proj.est_remaining_cents,
    'actual_cost_cents', actual_cost,
    'projected_final_cost_cents', projected_final_cost,
    'projected_profit_cents', projected_profit,
    'projected_margin_pct', projected_margin_pct,
    'cost_data_recorded', (actual_cost > 0 or committed_po_cents > 0)
  );
end;
$$;

-- ============================================================================
-- PHASE 4: PREVENTIVE MAINTENANCE AGREEMENTS & LIGHTWEIGHT INVENTORY
-- ============================================================================

create table if not exists public.gts_os_service_agreements (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id) on delete cascade,
  title text not null check (length(trim(title)) between 2 and 160),
  cadence text not null default 'quarterly' check (cadence in ('monthly', 'quarterly', 'semiannual', 'annual')),
  next_service_date date not null,
  annual_value_cents integer not null default 0 check (annual_value_cents >= 0),
  status text not null default 'active' check (status in ('active', 'paused', 'expired')),
  notes text not null default '',
  created_at timestamptz not null default now()
);
alter table public.gts_os_service_agreements enable row level security;
revoke all on public.gts_os_service_agreements from public, anon;
grant select, insert, update on public.gts_os_service_agreements to authenticated;
drop policy if exists os_agreements_mgr on public.gts_os_service_agreements;
create policy os_agreements_mgr on public.gts_os_service_agreements
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'account_manager', 'project_manager', 'service_manager', 'billing_manager']));

create table if not exists public.gts_os_inventory_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  sku text not null check (length(trim(sku)) between 2 and 60),
  name text not null check (length(trim(name)) between 2 and 160),
  category text not null default 'general',
  qty_on_hand integer not null default 0 check (qty_on_hand >= 0),
  reorder_point integer not null default 0 check (reorder_point >= 0),
  unit_cost_cents integer not null default 0 check (unit_cost_cents >= 0),
  warehouse_location text not null default 'Main Shop',
  updated_at timestamptz not null default now(),
  unique (organization_id, sku)
);
alter table public.gts_os_inventory_items enable row level security;
revoke all on public.gts_os_inventory_items from public, anon;
grant select, insert, update on public.gts_os_inventory_items to authenticated;
drop policy if exists os_inventory_read on public.gts_os_inventory_items;
create policy os_inventory_read on public.gts_os_inventory_items
  for select to authenticated using (gts_field_private.is_member(organization_id));
drop policy if exists os_inventory_write on public.gts_os_inventory_items;
create policy os_inventory_write on public.gts_os_inventory_items
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'service_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'executive', 'project_manager', 'service_manager']));

-- Function Grants
revoke all on function public.gts_os_ensure_project_milestones(uuid, uuid) from public, anon;
revoke all on function public.gts_os_approve_change_order(uuid, uuid, text) from public, anon;
revoke all on function public.gts_os_record_payment(uuid, uuid, integer, text, text) from public, anon;
revoke all on function public.gts_os_project_financial_summary(uuid, uuid) from public, anon;

grant execute on function public.gts_os_ensure_project_milestones(uuid, uuid) to authenticated;
grant execute on function public.gts_os_approve_change_order(uuid, uuid, text) to authenticated;
grant execute on function public.gts_os_record_payment(uuid, uuid, integer, text, text) to authenticated;
grant execute on function public.gts_os_project_financial_summary(uuid, uuid) to authenticated;
