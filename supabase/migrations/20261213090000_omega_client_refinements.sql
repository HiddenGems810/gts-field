-- Project Omega — Client-Driven Operational Refinements (REQ-CL-01 through REQ-CL-07)
-- Additive, backward-compatible migration preserving all existing data and RLS boundaries.

-- ============================================================================
-- 1. REQ-CL-04 & REQ-CL-01: Expanded Scope of Work (20,000 chars) + Geocode Metadata
-- ============================================================================
alter table public.gts_field_work_orders drop constraint if exists gts_field_work_orders_scope_check;
alter table public.gts_field_work_orders
  add constraint gts_field_work_orders_scope_check check (length(trim(scope)) between 2 and 20000);

alter table public.gts_field_work_orders
  add column if not exists site_lat numeric(10, 7),
  add column if not exists site_lng numeric(10, 7),
  add column if not exists place_id text;

alter table public.gts_os_customer_locations
  add column if not exists site_lat numeric(10, 7),
  add column if not exists site_lng numeric(10, 7),
  add column if not exists place_id text;

-- ============================================================================
-- 2. REQ-CL-02: Customer-Issued PO & Contract PDF Attachments (Distinct from Supplier POs)
-- ============================================================================
create table if not exists public.gts_os_customer_auth_docs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  estimate_id uuid references public.gts_os_estimates(id) on delete set null,
  project_id uuid references public.gts_os_projects(id) on delete set null,
  doc_type text not null default 'customer_po' check (doc_type in ('customer_po', 'signed_contract', 'notice_to_proceed', 'change_order_auth')),
  po_number text not null default '',
  contract_ref text not null default '',
  value_cents integer check (value_cents is null or value_cents >= 0),
  date_received date not null default current_date,
  revision_number integer not null default 1 check (revision_number >= 1),
  object_path text not null,
  file_name text not null,
  byte_size bigint not null default 0 check (byte_size >= 0),
  sha256_hex text not null default '',
  notes text not null default '',
  is_accepted_record boolean not null default true,
  uploaded_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_gts_os_cust_auth_docs_org on public.gts_os_customer_auth_docs (organization_id, created_at desc);
create index if not exists idx_gts_os_cust_auth_docs_est on public.gts_os_customer_auth_docs (estimate_id) where estimate_id is not null;
create index if not exists idx_gts_os_cust_auth_docs_proj on public.gts_os_customer_auth_docs (project_id) where project_id is not null;

alter table public.gts_os_customer_auth_docs enable row level security;

drop policy if exists "cust_auth_docs_select_managers" on public.gts_os_customer_auth_docs;
create policy "cust_auth_docs_select_managers" on public.gts_os_customer_auth_docs
  for select to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin','executive','account_manager','project_manager','billing_manager']));

drop policy if exists "cust_auth_docs_insert_managers" on public.gts_os_customer_auth_docs;
create policy "cust_auth_docs_insert_managers" on public.gts_os_customer_auth_docs
  for insert to authenticated
  with check (gts_field_private.has_os_role(organization_id, array['admin','executive','account_manager','project_manager','billing_manager']));

-- Prevent silent deletion/overwrite of accepted customer authorization records
drop policy if exists "cust_auth_docs_delete_unaccepted_only" on public.gts_os_customer_auth_docs;
create policy "cust_auth_docs_delete_unaccepted_only" on public.gts_os_customer_auth_docs
  for delete to authenticated
  using (
    is_accepted_record = false
    and gts_field_private.has_os_role(organization_id, array['admin','executive'])
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gts-customer-auth-docs',
  'gts-customer-auth-docs',
  false,
  15728640,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "cust_auth_storage_select" on storage.objects;
create policy "cust_auth_storage_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'gts-customer-auth-docs'
    and gts_field_private.has_os_role((storage.foldername(name))[1]::uuid, array['admin','executive','account_manager','project_manager','billing_manager'])
  );

drop policy if exists "cust_auth_storage_insert" on storage.objects;
create policy "cust_auth_storage_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'gts-customer-auth-docs'
    and gts_field_private.has_os_role((storage.foldername(name))[1]::uuid, array['admin','executive','account_manager','project_manager','billing_manager'])
  );

-- ============================================================================
-- 3. REQ-CL-03: Technician Timesheet Revision Requests & Admin Approval Workflow
-- ============================================================================
create table if not exists public.gts_os_timesheet_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  time_entry_id uuid not null references public.gts_os_time_entries(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied', 'withdrawn')),
  original_clock_in timestamptz not null,
  original_clock_out timestamptz,
  original_break_minutes integer not null default 0,
  requested_clock_in timestamptz not null,
  requested_clock_out timestamptz not null,
  requested_break_minutes integer not null default 0 check (requested_break_minutes between 0 and 480),
  reason text not null check (length(trim(reason)) between 3 and 1000),
  reviewer_id uuid references auth.users(id) on delete set null,
  review_notes text not null default '',
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (requested_clock_out > requested_clock_in)
);

create unique index if not exists idx_gts_os_ts_rev_one_pending
  on public.gts_os_timesheet_revisions (time_entry_id) where status = 'pending';
create index if not exists idx_gts_os_ts_rev_org_status
  on public.gts_os_timesheet_revisions (organization_id, status, created_at desc);

alter table public.gts_os_timesheet_revisions enable row level security;

drop policy if exists "ts_rev_select_own_or_manager" on public.gts_os_timesheet_revisions;
create policy "ts_rev_select_own_or_manager" on public.gts_os_timesheet_revisions
  for select to authenticated
  using (
    user_id = auth.uid()
    or gts_field_private.has_os_role(organization_id, array['admin','executive','project_manager','billing_manager'])
  );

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

  if v_entry.user_id <> v_uid and not gts_field_private.has_os_role(target_organization_id, array['admin','executive','project_manager','billing_manager']) then
    raise exception 'Cannot request revision for another employee time entry' using errcode = '42501';
  end if;

  insert into public.gts_os_timesheet_revisions (
    organization_id, time_entry_id, user_id, status,
    original_clock_in, original_clock_out, original_break_minutes,
    requested_clock_in, requested_clock_out, requested_break_minutes,
    reason
  ) values (
    target_organization_id, target_time_entry_id, v_entry.user_id, 'pending',
    v_entry.clock_in_at, v_entry.clock_out_at, coalesce(v_entry.break_minutes, 0),
    target_requested_clock_in, target_requested_clock_out, greatest(0, coalesce(target_requested_break_minutes, 0)),
    trim(target_reason)
  )
  returning id into v_rev_id;

  insert into public.gts_field_audit_events (organization_id, actor_user_id, action, details)
  values (
    target_organization_id, v_uid, 'timesheet_revision_requested',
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
  v_total_minutes integer;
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
    update public.gts_os_time_entries
    set clock_in_at = v_rev.requested_clock_in,
        clock_out_at = v_rev.requested_clock_out,
        break_minutes = v_rev.requested_break_minutes,
        duration_minutes = v_total_minutes,
        status = 'completed'
    where id = v_rev.time_entry_id and organization_id = target_organization_id;
  end if;

  insert into public.gts_field_audit_events (organization_id, actor_user_id, action, details)
  values (
    target_organization_id, v_uid, 'timesheet_revision_' || target_decision,
    jsonb_build_object('revision_id', target_revision_id, 'time_entry_id', v_rev.time_entry_id, 'notes', trim(coalesce(target_review_notes, '')))
  );

  return jsonb_build_object('revision_id', target_revision_id, 'status', target_decision);
end;
$$;

revoke all on function public.gts_os_request_timesheet_revision(uuid, uuid, timestamptz, timestamptz, integer, text) from public, anon;
grant execute on function public.gts_os_request_timesheet_revision(uuid, uuid, timestamptz, timestamptz, integer, text) to authenticated;

revoke all on function public.gts_os_review_timesheet_revision(uuid, uuid, text, text) from public, anon;
grant execute on function public.gts_os_review_timesheet_revision(uuid, uuid, text, text) to authenticated;

-- ============================================================================
-- 4. REQ-CL-05: Prospect-First Opportunity Management & Atomic Conversion
-- ============================================================================
alter table public.gts_os_opportunities
  alter column customer_id drop not null;

alter table public.gts_os_opportunities
  add column if not exists prospect_company text not null default '',
  add column if not exists prospect_contact_name text not null default '',
  add column if not exists prospect_email text not null default '',
  add column if not exists prospect_phone text not null default '',
  add column if not exists prospect_address text not null default '',
  add column if not exists converted_customer_id uuid references public.gts_os_customers(id) on delete set null,
  add column if not exists converted_at timestamptz;

alter table public.gts_os_opportunities drop constraint if exists gts_os_opportunities_customer_or_prospect_check;
alter table public.gts_os_opportunities
  add constraint gts_os_opportunities_customer_or_prospect_check
  check (customer_id is not null or length(trim(prospect_company)) >= 2);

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

  -- Idempotent return if already converted or linked
  if v_opp.customer_id is not null then
    return jsonb_build_object('customer_id', v_opp.customer_id, 'created_new', false);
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
  end if;

  update public.gts_os_opportunities
  set customer_id = v_customer_id,
      converted_customer_id = v_customer_id,
      converted_at = now(),
      status = case when status in ('lead', 'qualified', 'proposal_sent') then 'awarded' else status end
  where id = target_opportunity_id;

  insert into public.gts_field_audit_events (organization_id, actor_user_id, action, details)
  values (
    target_organization_id, v_uid, 'opportunity_prospect_converted',
    jsonb_build_object('opportunity_id', target_opportunity_id, 'customer_id', v_customer_id, 'linked_existing', target_existing_customer_id is not null)
  );

  return jsonb_build_object('customer_id', v_customer_id, 'created_new', target_existing_customer_id is null);
end;
$$;

revoke all on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid) from public, anon;
grant execute on function public.gts_os_convert_opportunity_to_customer(uuid, uuid, uuid) to authenticated;

-- ============================================================================
-- 5. REQ-CL-06: Job Expense Receipts, Due Dates & Paid/Outstanding Tracking
-- ============================================================================
alter table public.gts_os_expenses
  add column if not exists invoice_ref text not null default '',
  add column if not exists due_date date,
  add column if not exists amount_paid_cents integer not null default 0 check (amount_paid_cents >= 0),
  add column if not exists payment_status text not null default 'outstanding' check (payment_status in ('outstanding', 'partial', 'paid')),
  add column if not exists paid_at date,
  add column if not exists payment_reference text not null default '',
  add column if not exists receipt_object_path text,
  add column if not exists receipt_file_name text,
  add column if not exists location_id uuid references public.gts_os_customer_locations(id) on delete set null;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'gts-expense-receipts',
  'gts-expense-receipts',
  false,
  15728640,
  array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do nothing;

drop policy if exists "expense_receipts_select" on storage.objects;
create policy "expense_receipts_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'gts-expense-receipts'
    and gts_field_private.has_os_role((storage.foldername(name))[1]::uuid, array['admin','executive','billing_manager','project_manager'])
  );

drop policy if exists "expense_receipts_insert" on storage.objects;
create policy "expense_receipts_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'gts-expense-receipts'
    and gts_field_private.has_os_role((storage.foldername(name))[1]::uuid, array['admin','executive','billing_manager','project_manager'])
  );

-- ============================================================================
-- 6. REQ-CL-07: Secure Authenticated Client Portal Membership & Scoped Snapshot
-- ============================================================================
create table if not exists public.gts_os_client_portal_users (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  customer_id uuid not null references public.gts_os_customers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  location_ids uuid[] not null default '{}',
  display_name text not null default '',
  active boolean not null default true,
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (organization_id, customer_id, user_id)
);

alter table public.gts_os_client_portal_users enable row level security;

drop policy if exists "portal_users_select_self_or_admin" on public.gts_os_client_portal_users;
create policy "portal_users_select_self_or_admin" on public.gts_os_client_portal_users
  for select to authenticated
  using (
    user_id = auth.uid()
    or gts_field_private.has_os_role(organization_id, array['admin','executive','account_manager'])
  );

drop policy if exists "portal_users_manage_admin" on public.gts_os_client_portal_users;
create policy "portal_users_manage_admin" on public.gts_os_client_portal_users
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin','executive','account_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin','executive','account_manager']));

alter table public.gts_os_project_documents
  add column if not exists client_visible boolean not null default false;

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
    'code', p.code,
    'title', p.title,
    'status', p.status,
    'site_name', p.site_name,
    'site_location', p.site_location,
    'created_at', p.created_at
  ) order by p.created_at desc), '[]'::jsonb) into v_projects
  from public.gts_os_projects p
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

  if target_location_id is not null and coalesce(array_length(v_portal.location_ids, 1), 0) > 0 then
    if not (target_location_id = any(v_portal.location_ids)) then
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

revoke all on function public.gts_os_client_portal_overview() from public, anon;
grant execute on function public.gts_os_client_portal_overview() to authenticated;

revoke all on function public.gts_os_client_submit_service_request(text, text, text, uuid) from public, anon;
grant execute on function public.gts_os_client_submit_service_request(text, text, text, uuid) to authenticated;
