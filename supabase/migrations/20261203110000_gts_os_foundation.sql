-- GTS OS Foundation: Portable additive multi-module schema extending GTS Field.
-- Applies organization-isolated RLS, integer-cents financial integrity,
-- operational-before-final-invoice enforcement, and GL CPA sign-off lock.
-- Rollback (if needed prior to production rows): drop gts_os_* tables in reverse dependency order.

-- 1. Organization control settings & workflow gates
create table if not exists public.gts_os_org_settings (
  organization_id uuid primary key references public.gts_field_organizations(id) on delete cascade,
  location_policy text not null default 'city_zone_only' check (location_policy in ('disabled', 'city_zone_only', 'site_radius_verified')),
  require_operational_approval_before_final_invoice boolean not null default true,
  require_billing_review_before_invoice_issue boolean not null default true,
  gl_production_enabled boolean not null default false,
  live_payroll_disbursement_enabled boolean not null default false,
  default_tax_rate_bps integer not null default 700 check (default_tax_rate_bps between 0 and 2500),
  overtime_daily_minutes_threshold integer not null default 480 check (overtime_daily_minutes_threshold between 240 and 720),
  updated_at timestamptz not null default now()
);

-- Extended GTS OS operational roles (billing_manager / customer_viewer) layered additively
create table if not exists public.gts_os_role_grants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  os_role text not null check (os_role in ('admin', 'project_manager', 'billing_manager', 'technician', 'customer_viewer')),
  customer_id uuid,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id, os_role)
);

-- 2. Customers & External Portal Bindings
create table if not exists public.gts_os_customers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  name text not null check (length(trim(name)) between 2 and 200),
  contact_name text not null default '',
  contact_email text not null default '',
  billing_address text not null default '',
  payment_terms text not null default 'Net 30' check (payment_terms in ('Due on receipt', 'Net 15', 'Net 30')),
  tax_exempt boolean not null default false,
  external_quickbooks_id text,
  import_batch_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists gts_os_customers_org_idx on public.gts_os_customers (organization_id, name);

-- 3. Workforce Directory & Certifications (Operations)
create table if not exists public.gts_os_employees (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,
  display_name text not null check (length(trim(display_name)) between 1 and 140),
  email text not null,
  title text not null default 'Field Technician',
  loaded_hourly_cost_cents integer not null check (loaded_hourly_cost_cents >= 0),
  billable_rate_cents integer not null check (billable_rate_cents >= 0),
  location_consent_granted boolean not null default false,
  external_connecteam_id text,
  active boolean not null default true,
  import_batch_id uuid,
  created_at timestamptz not null default now(),
  unique (organization_id, email)
);

create table if not exists public.gts_os_employee_certifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  employee_id uuid not null references public.gts_os_employees(id) on delete cascade,
  cert_name text not null,
  issuer text not null default '',
  expires_on date not null,
  required_for_field boolean not null default true,
  created_at timestamptz not null default now()
);

-- 4. Estimates -> Projects -> Field Bridges
create table if not exists public.gts_os_estimates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id),
  estimate_number text not null check (length(trim(estimate_number)) between 2 and 40),
  site_name text not null,
  site_location text not null,
  scope text not null,
  priority text not null default 'routine' check (priority in ('routine', 'priority', 'critical')),
  site_plan_required boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'sent', 'approved', 'converted', 'declined')),
  tax_rate_bps integer not null default 700,
  milestones jsonb not null default '[]'::jsonb,
  approved_at timestamptz,
  approved_by_customer text,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, estimate_number)
);

create table if not exists public.gts_os_estimate_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  estimate_id uuid not null references public.gts_os_estimates(id) on delete cascade,
  category text not null check (category in ('hardware', 'labor', 'cabling', 'service')),
  description text not null,
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  cost_unit_cents integer not null default 0 check (cost_unit_cents >= 0),
  taxable boolean not null default true
);

create table if not exists public.gts_os_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id),
  estimate_id uuid references public.gts_os_estimates(id),
  work_order_id uuid unique references public.gts_field_work_orders(id),
  project_code text not null,
  status text not null default 'planning' check (status in ('planning', 'scheduled', 'in_field', 'awaiting_ops_approval', 'billing_ready', 'invoiced', 'closed', 'cancelled')),
  contract_base_cents integer not null check (contract_base_cents >= 0),
  tax_rate_bps integer not null default 700,
  milestones jsonb not null default '[]'::jsonb,
  operational_approved_at timestamptz,
  operational_approved_by uuid references auth.users(id),
  billing_reviewed_at timestamptz,
  billing_reviewed_by uuid references auth.users(id),
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, project_code)
);

create table if not exists public.gts_os_change_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  co_number text not null,
  title text not null,
  reason text not null,
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'rejected')),
  amount_cents integer not null check (amount_cents >= 0),
  cost_cents integer not null default 0 check (cost_cents >= 0),
  requested_by uuid references auth.users(id),
  approved_by text,
  customer_approved_at timestamptz,
  created_at timestamptz not null default now(),
  unique (project_id, co_number)
);

-- 5. Device Commissioning & Append-Only Review History
create table if not exists public.gts_os_devices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  work_order_id uuid not null references public.gts_field_work_orders(id) on delete cascade,
  device_code text not null,
  name text not null,
  category text not null check (category in ('camera', 'nvr', 'switch')),
  model text not null default '',
  zone text not null default '',
  serial_number text not null default '',
  ip_or_channel text not null default '',
  cable_label text not null default '',
  verified boolean not null default false,
  verified_at timestamptz,
  verified_by uuid references auth.users(id),
  note text not null default '',
  unique (work_order_id, device_code)
);

create table if not exists public.gts_os_review_decisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  field_record_id uuid not null references public.gts_field_records(id) on delete cascade,
  round integer not null check (round > 0),
  action text not null check (action in ('submitted', 'correction_requested', 'approved', 'closed')),
  actor_user_id uuid references auth.users(id),
  note text not null default '',
  target_device_codes text[] not null default '{}',
  target_check_ids text[] not null default '{}',
  resolved_at timestamptz,
  snapshot_summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 6. Timekeeping, Breaks, Leave & Expenses
create table if not exists public.gts_os_time_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  employee_id uuid not null references public.gts_os_employees(id),
  project_id uuid not null references public.gts_os_projects(id),
  work_date date not null,
  clock_in_at timestamptz not null,
  break_minutes integer not null default 0 check (break_minutes >= 0),
  clock_out_at timestamptz,
  status text not null default 'active' check (status in ('active', 'on_break', 'submitted', 'correction_requested', 'approved')),
  location_policy text not null default 'city_zone_only',
  location_summary text not null default '',
  computed_minutes integer not null default 0 check (computed_minutes >= 0),
  labor_cost_cents integer not null default 0 check (labor_cost_cents >= 0),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  import_batch_id uuid,
  created_at timestamptz not null default now()
);

create table if not exists public.gts_os_expenses (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  vendor text not null,
  category text not null check (category in ('hardware', 'cabling', 'subcontract', 'permit', 'other')),
  description text not null,
  amount_cents integer not null check (amount_cents > 0),
  incurred_on date not null,
  receipt_ref text not null default '',
  approved boolean not null default false,
  created_at timestamptz not null default now()
);

-- 7. Transactional Billing, Idempotent Invoices & Payments
create table if not exists public.gts_os_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id),
  customer_id uuid not null references public.gts_os_customers(id),
  invoice_number text not null,
  idempotency_key text not null,
  milestone_id text not null,
  status text not null default 'draft' check (status in ('draft', 'billing_review', 'issued', 'partial', 'paid', 'void')),
  subtotal_cents integer not null check (subtotal_cents >= 0),
  tax_cents integer not null default 0 check (tax_cents >= 0),
  total_cents integer not null check (total_cents = subtotal_cents + tax_cents),
  paid_cents integer not null default 0 check (paid_cents >= 0 and paid_cents <= total_cents),
  balance_cents integer generated always as (total_cents - paid_cents) stored,
  operational_approved_ref text,
  billing_approved_by uuid references auth.users(id),
  billing_approved_at timestamptz,
  issued_at timestamptz,
  due_on date not null,
  import_batch_id uuid,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  unique (organization_id, invoice_number),
  unique (organization_id, idempotency_key)
);

create table if not exists public.gts_os_invoice_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  invoice_id uuid not null references public.gts_os_invoices(id) on delete cascade,
  description text not null,
  quantity numeric(10, 2) not null check (quantity > 0),
  unit_price_cents integer not null check (unit_price_cents >= 0),
  amount_cents integer not null check (amount_cents >= 0),
  taxable boolean not null default true
);

create table if not exists public.gts_os_payments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  invoice_id uuid not null references public.gts_os_invoices(id),
  project_id uuid not null references public.gts_os_projects(id),
  customer_id uuid not null references public.gts_os_customers(id),
  amount_cents integer not null check (amount_cents > 0),
  method text not null check (method in ('ach', 'check', 'wire', 'sandbox_card_token')),
  reference text not null,
  received_at timestamptz not null default now(),
  recorded_by uuid references auth.users(id)
);

-- 8. Client Warranties, Service Requests & External Import Batches
create table if not exists public.gts_os_warranties (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id),
  project_id uuid not null references public.gts_os_projects(id),
  device_code text not null,
  device_model text not null,
  serial_number text not null,
  zone text not null default '',
  installed_on date not null,
  warranty_expires_on date not null,
  coverage_terms text not null
);

create table if not exists public.gts_os_service_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id),
  project_id uuid references public.gts_os_projects(id),
  subject text not null,
  severity text not null default 'routine' check (severity in ('routine', 'priority', 'urgent')),
  description text not null,
  status text not null default 'open' check (status in ('open', 'dispatched', 'resolved')),
  created_at timestamptz not null default now()
);

alter table public.gts_os_service_requests alter column project_id drop not null;

create table if not exists public.gts_os_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  source_system text not null check (source_system in ('connecteam_timesheets', 'quickbooks_customers_invoices')),
  file_name text not null,
  created_count integer not null default 0,
  skipped_duplicate_count integer not null default 0,
  rejected_count integer not null default 0,
  rolled_back_at timestamptz,
  imported_by uuid references auth.users(id),
  imported_at timestamptz not null default now()
);

-- 9. Future General Ledger Architecture Blueprint (Locked Until CPA Sign-Off)
create table if not exists public.gts_os_gl_accounts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  account_code text not null,
  account_name text not null,
  account_type text not null check (account_type in ('Asset', 'Liability', 'Equity', 'Revenue', 'COGS', 'Expense')),
  quickbooks_mapping text not null default '',
  unique (organization_id, account_code)
);

create table if not exists public.gts_os_gl_journal_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  entry_date date not null,
  account_id uuid not null references public.gts_os_gl_accounts(id),
  project_id uuid references public.gts_os_projects(id),
  debit_cents integer not null default 0 check (debit_cents >= 0),
  credit_cents integer not null default 0 check (credit_cents >= 0),
  memo text not null,
  check ((debit_cents > 0 and credit_cents = 0) or (credit_cents > 0 and debit_cents = 0))
);

create or replace function gts_field_private.guard_gl_production_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  gl_enabled boolean := false;
begin
  select s.gl_production_enabled into gl_enabled
  from public.gts_os_org_settings s
  where s.organization_id = new.organization_id;

  if coalesce(gl_enabled, false) = false then
    raise exception 'Production General Ledger posting is locked pending CPA accounting certification'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_gl_lock on public.gts_os_gl_journal_entries;
create trigger trg_guard_gl_lock
  before insert or update on public.gts_os_gl_journal_entries
  for each row execute function gts_field_private.guard_gl_production_lock();

-- 10. Append-only immutability on review decisions
create or replace function gts_field_private.guard_os_review_immutable()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Review decisions are immutable' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and (new.action is distinct from old.action or new.note is distinct from old.note or new.round is distinct from old.round) then
    raise exception 'Review decision note/action/round cannot be overwritten' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_os_review on public.gts_os_review_decisions;
create trigger trg_guard_os_review
  before update or delete on public.gts_os_review_decisions
  for each row execute function gts_field_private.guard_os_review_immutable();

-- 11. Role-scoped & Tenant-isolated RLS across all GTS OS tables
create or replace function gts_field_private.has_os_role(target_organization_id uuid, accepted_roles text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select gts_field_private.has_role(target_organization_id, array['admin'])
    or exists (
      select 1 from public.gts_field_members m
      where m.organization_id = target_organization_id
        and m.user_id = (select auth.uid())
        and m.active
        and m.role = any (accepted_roles)
    )
    or exists (
      select 1 from public.gts_os_role_grants g
      where g.organization_id = target_organization_id
        and g.user_id = (select auth.uid())
        and g.active
        and g.os_role = any (accepted_roles)
    );
$$;

create or replace function gts_field_private.is_customer_owner(target_organization_id uuid, target_customer_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'billing_manager'])
    or exists (
      select 1 from public.gts_os_role_grants g
      where g.organization_id = target_organization_id
        and g.user_id = (select auth.uid())
        and g.active
        and g.os_role = 'customer_viewer'
        and g.customer_id = target_customer_id
    );
$$;

do $$
declare
  tbl text;
begin
  -- Management & finance-restricted tables (excludes wages/costs/GL from technicians & customers)
  for tbl in select unnest(array[
    'gts_os_org_settings', 'gts_os_role_grants', 'gts_os_estimates', 'gts_os_estimate_lines',
    'gts_os_expenses', 'gts_os_change_orders', 'gts_os_import_batches',
    'gts_os_gl_accounts', 'gts_os_gl_journal_entries'
  ])
  loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('drop policy if exists os_manager_select on public.%I', tbl);
    execute format(
      'create policy os_manager_select on public.%I for select to authenticated using (gts_field_private.has_os_role(organization_id, array[''admin'', ''project_manager'', ''billing_manager'']))',
      tbl
    );
  end loop;
end $$;

alter table public.gts_os_employees enable row level security;
drop policy if exists os_employees_self_or_manager on public.gts_os_employees;
create policy os_employees_self_or_manager on public.gts_os_employees for select to authenticated
  using (user_id = (select auth.uid()) or gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

alter table public.gts_os_employee_certifications enable row level security;
drop policy if exists os_certs_self_or_manager on public.gts_os_employee_certifications;
create policy os_certs_self_or_manager on public.gts_os_employee_certifications for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );

alter table public.gts_os_time_entries enable row level security;
drop policy if exists os_time_self_or_manager on public.gts_os_time_entries;
create policy os_time_self_or_manager on public.gts_os_time_entries for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );

alter table public.gts_os_projects enable row level security;
drop policy if exists os_projects_scoped on public.gts_os_projects;
create policy os_projects_scoped on public.gts_os_projects for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or (work_order_id is not null and gts_field_private.can_view_work_order(work_order_id))
  );

alter table public.gts_os_devices enable row level security;
drop policy if exists os_devices_scoped on public.gts_os_devices;
create policy os_devices_scoped on public.gts_os_devices for select to authenticated
  using (gts_field_private.can_view_work_order(work_order_id));

alter table public.gts_os_review_decisions enable row level security;
drop policy if exists os_review_scoped on public.gts_os_review_decisions;
create policy os_review_scoped on public.gts_os_review_decisions for select to authenticated
  using (gts_field_private.can_change_field_record(field_record_id));

alter table public.gts_os_customers enable row level security;
drop policy if exists os_customers_scoped on public.gts_os_customers;
create policy os_customers_scoped on public.gts_os_customers for select to authenticated
  using (gts_field_private.is_customer_owner(organization_id, id));

alter table public.gts_os_invoices enable row level security;
drop policy if exists os_invoices_scoped on public.gts_os_invoices;
create policy os_invoices_scoped on public.gts_os_invoices for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager', 'project_manager'])
    or (status <> 'draft' and status <> 'void' and gts_field_private.is_customer_owner(organization_id, customer_id))
  );

alter table public.gts_os_invoice_lines enable row level security;
drop policy if exists os_invoice_lines_scoped on public.gts_os_invoice_lines;
create policy os_invoice_lines_scoped on public.gts_os_invoice_lines for select to authenticated
  using (
    exists (
      select 1 from public.gts_os_invoices i
      where i.id = invoice_id
        and (
          gts_field_private.has_os_role(i.organization_id, array['admin', 'billing_manager', 'project_manager'])
          or (i.status <> 'draft' and i.status <> 'void' and gts_field_private.is_customer_owner(i.organization_id, i.customer_id))
        )
    )
  );

alter table public.gts_os_payments enable row level security;
drop policy if exists os_payments_scoped on public.gts_os_payments;
create policy os_payments_scoped on public.gts_os_payments for select to authenticated
  using (gts_field_private.is_customer_owner(organization_id, customer_id));

alter table public.gts_os_warranties enable row level security;
drop policy if exists os_warranties_scoped on public.gts_os_warranties;
create policy os_warranties_scoped on public.gts_os_warranties for select to authenticated
  using (gts_field_private.is_customer_owner(organization_id, customer_id));

alter table public.gts_os_service_requests enable row level security;
drop policy if exists os_service_requests_scoped on public.gts_os_service_requests;
create policy os_service_requests_scoped on public.gts_os_service_requests for select to authenticated
  using (gts_field_private.is_customer_owner(organization_id, customer_id));

-- 12. Operations Dispatch Shifts, Leave Requests & OS Audit Stream
create table if not exists public.gts_os_shifts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  employee_id uuid not null references public.gts_os_employees(id) on delete cascade,
  project_id uuid not null references public.gts_os_projects(id) on delete cascade,
  work_order_code text not null,
  shift_date date not null,
  start_time text not null,
  end_time text not null,
  zone_label text not null default '',
  status text not null default 'scheduled' check (status in ('scheduled', 'in_progress', 'completed', 'called_out')),
  callout_reason text,
  reassigned_from_employee_id uuid references public.gts_os_employees(id) on delete set null,
  created_at timestamptz not null default now(),
  check (start_time < end_time)
);
create index if not exists gts_os_shifts_emp_date_idx on public.gts_os_shifts (employee_id, shift_date);

create table if not exists public.gts_os_leave_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  employee_id uuid not null references public.gts_os_employees(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  reason text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  decided_by uuid references auth.users(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  check (start_date <= end_date)
);

create table if not exists public.gts_os_audit_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  domain text not null check (domain in ('pipeline', 'operations', 'field', 'finance', 'client', 'control')),
  action text not null,
  entity_type text not null,
  entity_id text not null,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  actor_role text not null,
  summary text not null,
  created_at timestamptz not null default now()
);
create index if not exists gts_os_audit_org_time_idx on public.gts_os_audit_events (organization_id, created_at desc);

-- 13. Server-Side Guards: Invoice Gate, Time Entry Self-Approval Prevention, Shift Overlap Prevention, Immutable Audit
create or replace function gts_field_private.guard_os_invoice()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  require_ops boolean := true;
  require_billing boolean := true;
  project_ops_approved timestamptz;
begin
  if new.total_cents is distinct from (new.subtotal_cents + new.tax_cents) then
    raise exception 'Invoice total_cents must equal subtotal_cents + tax_cents' using errcode = '23514';
  end if;

  if new.paid_cents > new.total_cents then
    raise exception 'Paid cents cannot exceed invoice total_cents' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and (
    new.organization_id is distinct from old.organization_id
    or new.project_id is distinct from old.project_id
    or new.customer_id is distinct from old.customer_id
    or new.idempotency_key is distinct from old.idempotency_key
  ) then
    raise exception 'Invoice identity and idempotency key are immutable' using errcode = '23514';
  end if;

  select s.require_operational_approval_before_final_invoice, s.require_billing_review_before_invoice_issue
    into require_ops, require_billing
  from public.gts_os_org_settings s
  where s.organization_id = new.organization_id;

  if new.status in ('issued', 'partial', 'paid') then
    if coalesce(require_billing, true) and new.billing_approved_at is null then
      raise exception 'Billing review approval timestamp is required before issuing invoice' using errcode = '42501';
    end if;

    if coalesce(require_ops, true) and (lower(new.milestone_id) like '%final%' or lower(new.milestone_id) like '%close%') then
      select p.operational_approved_at into project_ops_approved
      from public.gts_os_projects p
      where p.id = new.project_id;
      if project_ops_approved is null and new.operational_approved_ref is null then
        raise exception 'Operational PM approval is required before issuing final invoice' using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_os_invoice on public.gts_os_invoices;
create trigger trg_guard_os_invoice
  before insert or update on public.gts_os_invoices
  for each row execute function gts_field_private.guard_os_invoice();

create or replace function gts_field_private.guard_os_time_entry()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status in ('approved', 'correction_requested') and not gts_field_private.has_os_role(new.organization_id, array['admin', 'project_manager']) then
    raise exception 'Only an admin or project manager may approve or request correction on time entries' using errcode = '42501';
  end if;
  if tg_op = 'UPDATE' and new.status = 'approved' and new.reviewed_at is null then
    new.reviewed_at := clock_timestamp();
    new.reviewed_by := coalesce(new.reviewed_by, (select auth.uid()));
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_os_time_entry on public.gts_os_time_entries;
create trigger trg_guard_os_time_entry
  before insert or update on public.gts_os_time_entries
  for each row execute function gts_field_private.guard_os_time_entry();

create or replace function gts_field_private.guard_os_shift_overlap()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status <> 'called_out' and exists (
    select 1 from public.gts_os_shifts s
    where s.id is distinct from new.id
      and s.employee_id = new.employee_id
      and s.shift_date = new.shift_date
      and s.status <> 'called_out'
      and s.start_time < new.end_time
      and s.end_time > new.start_time
  ) then
    raise exception 'Shift overlaps an existing scheduled shift for this technician' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_os_shift_overlap on public.gts_os_shifts;
create trigger trg_guard_os_shift_overlap
  before insert or update on public.gts_os_shifts
  for each row execute function gts_field_private.guard_os_shift_overlap();

create or replace function gts_field_private.guard_os_audit_immutable()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  raise exception 'OS audit events are append-only and immutable' using errcode = '42501';
end;
$$;

drop trigger if exists trg_guard_os_audit on public.gts_os_audit_events;
create trigger trg_guard_os_audit
  before update or delete on public.gts_os_audit_events
  for each row execute function gts_field_private.guard_os_audit_immutable();

-- 14. RLS Policies for New Operations & Audit Tables + Least-Privilege Write Policies
alter table public.gts_os_shifts enable row level security;
drop policy if exists os_shifts_select on public.gts_os_shifts;
create policy os_shifts_select on public.gts_os_shifts for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );
drop policy if exists os_shifts_write on public.gts_os_shifts;
create policy os_shifts_write on public.gts_os_shifts for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

alter table public.gts_os_leave_requests enable row level security;
drop policy if exists os_leave_select on public.gts_os_leave_requests;
create policy os_leave_select on public.gts_os_leave_requests for select to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );
drop policy if exists os_leave_insert on public.gts_os_leave_requests;
create policy os_leave_insert on public.gts_os_leave_requests for insert to authenticated
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or (status = 'pending' and exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid())))
  );
drop policy if exists os_leave_update on public.gts_os_leave_requests;
create policy os_leave_update on public.gts_os_leave_requests for update to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

alter table public.gts_os_audit_events enable row level security;
drop policy if exists os_audit_select on public.gts_os_audit_events;
create policy os_audit_select on public.gts_os_audit_events for select to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));
drop policy if exists os_audit_insert on public.gts_os_audit_events;
create policy os_audit_insert on public.gts_os_audit_events for insert to authenticated
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager', 'technician'])
    and (actor_user_id is null or actor_user_id = (select auth.uid()))
  );

-- Domain-separated write policies for core GTS OS tables
drop policy if exists os_org_settings_write on public.gts_os_org_settings;
create policy os_org_settings_write on public.gts_os_org_settings for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

drop policy if exists os_role_grants_write on public.gts_os_role_grants;
create policy os_role_grants_write on public.gts_os_role_grants for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin']))
  with check (gts_field_private.has_os_role(organization_id, array['admin']));

drop policy if exists os_customers_write on public.gts_os_customers;
create policy os_customers_write on public.gts_os_customers for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

drop policy if exists os_employees_write on public.gts_os_employees;
create policy os_employees_write on public.gts_os_employees for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

drop policy if exists os_certs_write on public.gts_os_employee_certifications;
create policy os_certs_write on public.gts_os_employee_certifications for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

drop policy if exists os_estimates_write on public.gts_os_estimates;
create policy os_estimates_write on public.gts_os_estimates for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

drop policy if exists os_estimate_lines_write on public.gts_os_estimate_lines;
create policy os_estimate_lines_write on public.gts_os_estimate_lines for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

drop policy if exists os_projects_write on public.gts_os_projects;
create policy os_projects_write on public.gts_os_projects for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

drop policy if exists os_change_orders_write on public.gts_os_change_orders;
create policy os_change_orders_write on public.gts_os_change_orders for insert to authenticated
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager']));

drop policy if exists os_change_orders_update on public.gts_os_change_orders;
create policy os_change_orders_update on public.gts_os_change_orders for update to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or exists (
      select 1 from public.gts_os_projects p
      where p.id = project_id and gts_field_private.is_customer_owner(p.organization_id, p.customer_id)
    )
  )
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
    or exists (
      select 1 from public.gts_os_projects p
      where p.id = project_id and gts_field_private.is_customer_owner(p.organization_id, p.customer_id)
    )
  );

drop policy if exists os_devices_write on public.gts_os_devices;
create policy os_devices_write on public.gts_os_devices for all to authenticated
  using (gts_field_private.can_view_work_order(work_order_id))
  with check (gts_field_private.can_view_work_order(work_order_id));

drop policy if exists os_review_insert on public.gts_os_review_decisions;
create policy os_review_insert on public.gts_os_review_decisions for insert to authenticated
  with check (gts_field_private.can_change_field_record(field_record_id));

drop policy if exists os_time_write on public.gts_os_time_entries;
create policy os_time_write on public.gts_os_time_entries for insert to authenticated
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );
drop policy if exists os_time_update on public.gts_os_time_entries;
create policy os_time_update on public.gts_os_time_entries for update to authenticated
  using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  )
  with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager'])
    or exists (select 1 from public.gts_os_employees e where e.id = employee_id and e.user_id = (select auth.uid()))
  );

drop policy if exists os_expenses_write on public.gts_os_expenses;
create policy os_expenses_write on public.gts_os_expenses for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager', 'project_manager']));

drop policy if exists os_invoices_write on public.gts_os_invoices;
create policy os_invoices_write on public.gts_os_invoices for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

drop policy if exists os_invoice_lines_write on public.gts_os_invoice_lines;
create policy os_invoice_lines_write on public.gts_os_invoice_lines for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

drop policy if exists os_payments_write on public.gts_os_payments;
create policy os_payments_write on public.gts_os_payments for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

drop policy if exists os_warranties_write on public.gts_os_warranties;
create policy os_warranties_write on public.gts_os_warranties for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

drop policy if exists os_service_requests_insert on public.gts_os_service_requests;
create policy os_service_requests_insert on public.gts_os_service_requests for insert to authenticated
  with check (gts_field_private.is_customer_owner(organization_id, customer_id));

drop policy if exists os_service_requests_update on public.gts_os_service_requests;
create policy os_service_requests_update on public.gts_os_service_requests for update to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

drop policy if exists os_import_batches_write on public.gts_os_import_batches;
create policy os_import_batches_write on public.gts_os_import_batches for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

drop policy if exists os_gl_accounts_write on public.gts_os_gl_accounts;
create policy os_gl_accounts_write on public.gts_os_gl_accounts for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'billing_manager']));

-- 15. Explicit Least-Privilege Privilege Grants (Revoke Anon; Non-Destructive Authenticated Only)
revoke all on
  public.gts_os_org_settings, public.gts_os_role_grants, public.gts_os_customers,
  public.gts_os_employees, public.gts_os_employee_certifications, public.gts_os_estimates,
  public.gts_os_estimate_lines, public.gts_os_projects, public.gts_os_change_orders,
  public.gts_os_devices, public.gts_os_review_decisions, public.gts_os_time_entries,
  public.gts_os_expenses, public.gts_os_invoices, public.gts_os_invoice_lines,
  public.gts_os_payments, public.gts_os_warranties, public.gts_os_service_requests,
  public.gts_os_import_batches, public.gts_os_gl_accounts, public.gts_os_gl_journal_entries,
  public.gts_os_shifts, public.gts_os_leave_requests, public.gts_os_audit_events
from anon;

grant select, insert, update on
  public.gts_os_org_settings, public.gts_os_role_grants, public.gts_os_customers,
  public.gts_os_employees, public.gts_os_employee_certifications, public.gts_os_estimates,
  public.gts_os_estimate_lines, public.gts_os_projects, public.gts_os_change_orders,
  public.gts_os_devices, public.gts_os_time_entries, public.gts_os_expenses,
  public.gts_os_invoices, public.gts_os_invoice_lines, public.gts_os_payments,
  public.gts_os_warranties, public.gts_os_service_requests, public.gts_os_import_batches,
  public.gts_os_gl_accounts, public.gts_os_gl_journal_entries, public.gts_os_shifts,
  public.gts_os_leave_requests
to authenticated;

grant select, insert on public.gts_os_review_decisions, public.gts_os_audit_events to authenticated;

-- 16. Baseline Non-PII Organization Settings & QuickBooks GL Chart-of-Accounts Blueprint Seed
insert into public.gts_os_org_settings (
  organization_id, location_policy, require_operational_approval_before_final_invoice,
  require_billing_review_before_invoice_issue, gl_production_enabled, live_payroll_disbursement_enabled,
  default_tax_rate_bps, overtime_daily_minutes_threshold
)
select o.id, 'city_zone_only', true, true, false, false, 700, 480
from public.gts_field_organizations o
where o.slug = 'gts'
on conflict (organization_id) do nothing;

insert into public.gts_os_gl_accounts (organization_id, account_code, account_name, account_type, quickbooks_mapping)
select o.id, acct.account_code, acct.account_name, acct.account_type, acct.quickbooks_mapping
from public.gts_field_organizations o
cross join (values
  ('1200', 'Accounts Receivable (A/R)', 'Asset', 'Accounts Receivable'),
  ('1210', 'Undeposited Funds / Clearing', 'Asset', 'Undeposited Funds'),
  ('2100', 'Sales Tax Payable', 'Liability', 'Georgia Sales Tax Payable'),
  ('4000', 'Surveillance Installation Revenue', 'Revenue', 'Security Installation Income'),
  ('4050', 'Change Order & Service Revenue', 'Revenue', 'Field Service Revenue'),
  ('5100', 'Field Hardware & Subcontract COGS', 'COGS', 'Cost of Goods Sold - Hardware'),
  ('5200', 'Direct Field Labor COGS', 'COGS', 'Direct Field Technician Labor')
) as acct(account_code, account_name, account_type, quickbooks_mapping)
where o.slug = 'gts'
on conflict (organization_id, account_code) do nothing;
