-- GTS Sovereign Service-Agnostic Evolution:
-- 1. Configurable service templates & project workflow snapshots (non-surveillance projects require zero cameras/devices)
-- 2. Private PDF proposal storage bucket (gts-proposals) + revision history + accepted-revision immutability
-- 3. Explicit proposal lifecycle (draft -> submitted -> accepted -> converted / declined / withdrawn / superseded)
-- 4. Atomic proposal creation (lump-sum or optional itemized, configurable tax & revenue classification, never auto-approved)
-- 5. Authoritative milestone billing validation against stored contractual milestones (eliminates name-based bypasses & duplicate milestone billing)
-- Additive and 100% backward-compatible with historical surveillance projects, work orders, and invoices.

-- 1. Configurable org proposal file-size setting
alter table public.gts_os_org_settings
  add column if not exists proposal_max_file_bytes bigint not null default 26214400
    check (proposal_max_file_bytes between 1048576 and 52428800);

-- 2. Configurable Service Categories & Workflow Templates
create table if not exists public.gts_os_service_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  code text not null check (length(trim(code)) between 2 and 60),
  name text not null check (length(trim(name)) between 2 and 120),
  description text not null default '',
  default_revenue_category text not null default 'services',
  requires_devices boolean not null default false,
  requires_coverage_photos boolean not null default false,
  requires_site_plan boolean not null default false,
  checklist_items jsonb not null default '[]'::jsonb,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);
create index if not exists gts_os_service_templates_org_idx on public.gts_os_service_templates (organization_id, active);

alter table public.gts_os_service_templates enable row level security;
revoke all on public.gts_os_service_templates from public, anon;
grant select, insert, update on public.gts_os_service_templates to authenticated;

drop policy if exists os_service_templates_read on public.gts_os_service_templates;
create policy os_service_templates_read on public.gts_os_service_templates
  for select to authenticated using (gts_field_private.is_member(organization_id));

drop policy if exists os_service_templates_write on public.gts_os_service_templates;
create policy os_service_templates_write on public.gts_os_service_templates
  for all to authenticated
  using (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']))
  with check (gts_field_private.has_os_role(organization_id, array['admin', 'project_manager']));

-- Seed configurable starter templates per organization (idempotent, admin-customizable)
create or replace function public.gts_os_ensure_default_service_templates(target_organization_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not gts_field_private.is_member(target_organization_id) then
    raise exception 'Organization membership required' using errcode = '42501';
  end if;

  insert into public.gts_os_service_templates (
    organization_id, code, name, description, default_revenue_category,
    requires_devices, requires_coverage_photos, requires_site_plan, checklist_items
  ) values
    (target_organization_id, 'general_service', 'General / Custom Services', 'Flexible technology services, installations, and custom deliverables.', 'services', false, false, false,
      '[{"id":"scope_verified","title":"Scope deliverables completed"},{"id":"handoff","title":"Client handoff documented"}]'::jsonb),
    (target_organization_id, 'video_surveillance', 'Video Surveillance', 'Camera installation, mounting, NVR recording, and coverage verification.', 'surveillance', true, true, false,
      '[{"id":"coverage","title":"Camera coverage verified"},{"id":"mounting","title":"Hardware mounted and weather-sealed"},{"id":"labels","title":"Cables and endpoints labeled"},{"id":"recording","title":"Recording and retention verified"},{"id":"handoff","title":"Client handoff completed"}]'::jsonb),
    (target_organization_id, 'access_control', 'Access Control', 'Badge readers, door controllers, maglocks, and credential testing.', 'access_control', true, false, false,
      '[{"id":"hardware_test","title":"Controllers and readers verified"},{"id":"fail_safe","title":"Fail-safe / egress tested"},{"id":"handoff","title":"Client handoff completed"}]'::jsonb),
    (target_organization_id, 'network_infrastructure', 'Network Infrastructure', 'Switching, routing, wireless access points, and rack commissioning.', 'networking', false, false, false,
      '[{"id":"connectivity","title":"Link and throughput verified"},{"id":"labeling","title":"Ports and patch panels documented"},{"id":"handoff","title":"Client handoff completed"}]'::jsonb),
    (target_organization_id, 'structured_cabling', 'Structured Cabling', 'Low-voltage cabling, termination, testing, and pathway dress.', 'cabling', false, false, false,
      '[{"id":"termination","title":"Runs terminated and labeled"},{"id":"continuity","title":"Cable test results documented"},{"id":"handoff","title":"Client handoff completed"}]'::jsonb),
    (target_organization_id, 'technology_installation', 'Technology Installation', 'General commercial AV, workstation, and equipment deployment.', 'installation', false, false, false,
      '[{"id":"install_verified","title":"Equipment installed and powered"},{"id":"handoff","title":"Client walkthrough completed"}]'::jsonb),
    (target_organization_id, 'maintenance_support', 'Maintenance & Support', 'Preventative maintenance, troubleshooting, and service calls.', 'maintenance', false, false, false,
      '[{"id":"diagnostics","title":"Diagnostics and resolution logged"},{"id":"handoff","title":"Service confirmation recorded"}]'::jsonb),
    (target_organization_id, 'consulting', 'Consulting & Advisory', 'Assessments, architecture design, documentation, and project advisory.', 'consulting', false, false, false,
      '[{"id":"deliverable","title":"Documentation and deliverables submitted"},{"id":"handoff","title":"Milestone acceptance confirmed"}]'::jsonb)
  on conflict (organization_id, code) do nothing;
end;
$$;

-- 3. Additive Service-Agnostic Proposal Fields on gts_os_estimates (backward-compatible)
alter table public.gts_os_estimates
  add column if not exists title text not null default '',
  add column if not exists entry_mode text not null default 'manual' check (entry_mode in ('pdf_upload', 'manual')),
  add column if not exists service_categories text[] not null default array['general_service']::text[],
  add column if not exists revenue_classification text not null default 'services',
  add column if not exists pricing_mode text not null default 'lump_sum' check (pricing_mode in ('lump_sum', 'itemized')),
  add column if not exists subtotal_cents integer not null default 0 check (subtotal_cents >= 0),
  add column if not exists tax_cents integer not null default 0 check (tax_cents >= 0),
  add column if not exists total_cents integer not null default 0 check (total_cents >= 0),
  add column if not exists tax_treatment text not null default 'taxable' check (tax_treatment in ('taxable', 'tax_exempt', 'custom')),
  add column if not exists billing_terms text not null default 'Single payment upon completion',
  add column if not exists internal_notes text not null default '',
  add column if not exists revision_number integer not null default 1 check (revision_number > 0),
  add column if not exists accepted_document_id uuid,
  add column if not exists acceptance_source text,
  add column if not exists acceptance_reference text,
  add column if not exists accepted_by_user_id uuid references auth.users(id),
  add column if not exists superseded_by_estimate_id uuid references public.gts_os_estimates(id);

alter table public.gts_os_estimates alter column tax_rate_bps set default 0;
alter table public.gts_os_estimates alter column scope set default '';

-- Expand estimate status constraint additively (preserves legacy 'sent' and 'approved')
do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gts_os_estimates'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%status%'
  loop
    execute format('alter table public.gts_os_estimates drop constraint %I', cname);
  end loop;
  alter table public.gts_os_estimates
    add constraint gts_os_estimates_status_check
    check (status in ('draft', 'sent', 'submitted', 'approved', 'accepted', 'converted', 'declined', 'withdrawn', 'superseded'));
end;
$$;

-- Expand estimate line categories additively
do $$
declare
  cname text;
begin
  for cname in
    select con.conname
    from pg_constraint con
    where con.conrelid = 'public.gts_os_estimate_lines'::regclass
      and con.contype = 'c'
      and pg_get_constraintdef(con.oid) like '%category%'
  loop
    execute format('alter table public.gts_os_estimate_lines drop constraint %I', cname);
  end loop;
  alter table public.gts_os_estimate_lines
    add constraint gts_os_estimate_lines_category_check
    check (category in ('hardware', 'labor', 'cabling', 'service', 'services', 'networking', 'access_control', 'surveillance', 'consulting', 'maintenance', 'general'));
end;
$$;

-- 4. Proposal PDF Document Revisions Table + Private Storage Bucket (gts-proposals)
create table if not exists public.gts_os_proposal_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id) on delete cascade,
  estimate_id uuid not null references public.gts_os_estimates(id) on delete cascade,
  revision_number integer not null check (revision_number > 0),
  file_name text not null check (length(trim(file_name)) between 1 and 255),
  media_type text not null default 'application/pdf' check (media_type = 'application/pdf'),
  byte_size bigint not null check (byte_size between 1 and 52428800),
  sha256_hex text not null check (sha256_hex ~ '^[a-f0-9]{64}$'),
  object_path text not null unique,
  scan_status text not null default 'pending' check (scan_status in ('pending', 'clean', 'quarantined')),
  is_accepted_revision boolean not null default false,
  uploaded_by uuid not null default auth.uid() references auth.users(id),
  created_at timestamptz not null default now(),
  unique (estimate_id, revision_number)
);
create index if not exists gts_os_proposal_docs_est_idx on public.gts_os_proposal_documents (estimate_id, revision_number desc);

alter table public.gts_os_proposal_documents enable row level security;
revoke all on public.gts_os_proposal_documents from public, anon;
grant select, insert on public.gts_os_proposal_documents to authenticated;

drop policy if exists os_proposal_docs_read on public.gts_os_proposal_documents;
create policy os_proposal_docs_read on public.gts_os_proposal_documents
  for select to authenticated using (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
  );

drop policy if exists os_proposal_docs_insert on public.gts_os_proposal_documents;
create policy os_proposal_docs_insert on public.gts_os_proposal_documents
  for insert to authenticated with check (
    gts_field_private.has_os_role(organization_id, array['admin', 'project_manager', 'billing_manager'])
  );

-- Storage bucket for private proposal PDFs
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gts-proposals', 'gts-proposals', false, 26214400, array['application/pdf'])
on conflict (id) do nothing;

create or replace function gts_field_private.can_read_proposal_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 2 then return false; end if;
  if lower(coalesce(storage.extension(object_name), '')) <> 'pdf' then return false; end if;
  return exists (
    select 1 from public.gts_os_proposal_documents d
    where d.organization_id = folders[1]::uuid
      and d.estimate_id = folders[2]::uuid
      and d.object_path = object_name
      and d.scan_status <> 'quarantined'
      and gts_field_private.has_os_role(d.organization_id, array['admin', 'project_manager', 'billing_manager'])
  );
exception when invalid_text_representation then
  return false;
end;
$$;

create or replace function gts_field_private.can_write_proposal_path(object_name text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  folders text[];
begin
  folders := storage.foldername(object_name);
  if coalesce(array_length(folders, 1), 0) <> 2 then return false; end if;
  if lower(coalesce(storage.extension(object_name), '')) <> 'pdf' then return false; end if;
  return exists (
    select 1 from public.gts_os_estimates e
    where e.id = folders[2]::uuid
      and e.organization_id = folders[1]::uuid
      and e.status not in ('declined', 'withdrawn', 'superseded')
      and gts_field_private.has_os_role(e.organization_id, array['admin', 'project_manager', 'billing_manager'])
  );
exception when invalid_text_representation then
  return false;
end;
$$;

drop policy if exists gts_proposals_storage_read on storage.objects;
create policy gts_proposals_storage_read on storage.objects
  for select to authenticated using (
    bucket_id = 'gts-proposals'
    and (select gts_field_private.can_read_proposal_path(name))
  );

drop policy if exists gts_proposals_storage_upload on storage.objects;
create policy gts_proposals_storage_upload on storage.objects
  for insert to authenticated with check (
    bucket_id = 'gts-proposals'
    and (select gts_field_private.can_write_proposal_path(name))
  );

drop policy if exists gts_proposals_storage_orphan_cleanup on storage.objects;
create policy gts_proposals_storage_orphan_cleanup on storage.objects
  for delete to authenticated using (
    bucket_id = 'gts-proposals'
    and (select gts_field_private.can_write_proposal_path(name))
    and not exists (select 1 from public.gts_os_proposal_documents d where d.object_path = name)
  );

-- Guard proposal document metadata: require uploaded storage object & block tampering/deletion of accepted revisions
create or replace function gts_field_private.guard_proposal_document()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  max_bytes bigint := 26214400;
begin
  if tg_op = 'DELETE' then
    if old.is_accepted_revision then
      raise exception 'Accepted proposal document revision is immutable and cannot be deleted' using errcode = '42501';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' then
    if old.is_accepted_revision and (
      new.object_path is distinct from old.object_path
      or new.sha256_hex is distinct from old.sha256_hex
      or new.file_name is distinct from old.file_name
      or new.is_accepted_revision = false
    ) then
      raise exception 'Accepted proposal document revision is immutable' using errcode = '42501';
    end if;
    return new;
  end if;

  select coalesce(s.proposal_max_file_bytes, 26214400) into max_bytes
  from public.gts_os_org_settings s
  where s.organization_id = new.organization_id;

  if new.byte_size > max_bytes then
    raise exception 'Proposal PDF exceeds organization file size limit (% bytes)', max_bytes using errcode = '23514';
  end if;

  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'gts-proposals'
      and o.name = new.object_path
  ) then
    raise exception 'Proposal document metadata must refer to an uploaded private PDF object' using errcode = '23514';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_proposal_document on public.gts_os_proposal_documents;
create trigger trg_guard_proposal_document
  before insert or update or delete on public.gts_os_proposal_documents
  for each row execute function gts_field_private.guard_proposal_document();

-- 5. Additive Service-Agnostic Fields on gts_os_projects (workflow snapshot + revenue classification)
alter table public.gts_os_projects
  add column if not exists proposal_title text not null default '',
  add column if not exists service_categories text[] not null default array['general_service']::text[],
  add column if not exists revenue_classification text not null default 'services',
  add column if not exists workflow_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists accepted_document_id uuid references public.gts_os_proposal_documents(id),
  add column if not exists tax_treatment text not null default 'taxable',
  add column if not exists tax_cents integer not null default 0 check (tax_cents >= 0);

-- 6. Atomic Proposal Creation RPC (PDF-first or Manual; never auto-approved; configurable tax, revenue & billing schedule)
create or replace function public.gts_os_create_proposal(
  target_organization_id uuid,
  target_customer_id uuid,
  target_estimate_number text,
  target_title text,
  target_site_name text,
  target_site_location text,
  target_scope text default '',
  target_entry_mode text default 'pdf_upload',
  target_service_categories text[] default array['general_service']::text[],
  target_revenue_classification text default 'services',
  target_pricing_mode text default 'lump_sum',
  target_subtotal_cents integer default 0,
  target_tax_treatment text default 'taxable',
  target_tax_rate_bps integer default 0,
  target_tax_cents integer default 0,
  target_billing_terms text default 'Single payment upon completion',
  target_milestones jsonb default '[]'::jsonb,
  target_line_items jsonb default '[]'::jsonb,
  target_site_plan_required boolean default false,
  target_internal_notes text default '',
  target_initial_status text default 'draft'
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  clean_num text := upper(trim(coalesce(target_estimate_number, '')));
  clean_title text := trim(coalesce(target_title, ''));
  clean_status text := lower(trim(coalesce(target_initial_status, 'draft')));
  clean_mode text := lower(trim(coalesce(target_entry_mode, 'pdf_upload')));
  clean_pricing text := lower(trim(coalesce(target_pricing_mode, 'lump_sum')));
  clean_tax_treatment text := lower(trim(coalesce(target_tax_treatment, 'taxable')));
  effective_categories text[];
  computed_subtotal integer := 0;
  computed_tax integer := 0;
  computed_total integer := 0;
  normalized_milestones jsonb := '[]'::jsonb;
  milestone_sum integer := 0;
  m_item jsonb;
  l_item jsonb;
  new_estimate_id uuid;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'billing_manager']) then
    raise exception 'Only authorized commercial staff can create proposals' using errcode = '42501';
  end if;

  -- Never allow unearned approval on creation!
  if clean_status not in ('draft', 'submitted') then
    raise exception 'New proposals must start in draft or submitted status (cannot be pre-approved)' using errcode = '23514';
  end if;

  if clean_mode not in ('pdf_upload', 'manual') then
    raise exception 'Invalid proposal entry mode' using errcode = '23514';
  end if;

  if clean_pricing not in ('lump_sum', 'itemized') then
    raise exception 'Invalid pricing mode' using errcode = '23514';
  end if;

  if clean_tax_treatment not in ('taxable', 'tax_exempt', 'custom') then
    raise exception 'Invalid tax treatment' using errcode = '23514';
  end if;

  if length(clean_num) < 2 or length(clean_num) > 40 then
    raise exception 'Proposal reference number must be between 2 and 40 characters' using errcode = '23514';
  end if;

  if length(clean_title) < 2 then
    raise exception 'Proposal title is required' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.gts_os_customers c
    where c.id = target_customer_id and c.organization_id = target_organization_id
  ) then
    raise exception 'Customer not found in the active organization' using errcode = '42501';
  end if;

  effective_categories := case
    when target_service_categories is null or coalesce(array_length(target_service_categories, 1), 0) = 0
      then array['general_service']::text[]
    else target_service_categories
  end;

  if clean_pricing = 'itemized' and jsonb_typeof(target_line_items) = 'array' and jsonb_array_length(target_line_items) > 0 then
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      if coalesce((l_item->>'quantity')::numeric, 0) <= 0 or coalesce((l_item->>'unit_price_cents')::integer, -1) < 0 then
        raise exception 'Each line item requires positive quantity and non-negative unit_price_cents' using errcode = '23514';
      end if;
      computed_subtotal := computed_subtotal + round((l_item->>'quantity')::numeric * (l_item->>'unit_price_cents')::integer)::integer;
    end loop;
  else
    computed_subtotal := coalesce(target_subtotal_cents, 0);
  end if;

  if computed_subtotal <= 0 then
    raise exception 'Contract subtotal must be greater than zero' using errcode = '23514';
  end if;

  if coalesce(target_tax_rate_bps, 0) < 0 or coalesce(target_tax_rate_bps, 0) > 2500 then
    raise exception 'Tax rate must be between 0 and 25%% (0-2500 bps)' using errcode = '23514';
  end if;

  if clean_tax_treatment = 'tax_exempt' then
    computed_tax := 0;
  elsif clean_tax_treatment = 'custom' then
    if coalesce(target_tax_cents, -1) < 0 then
      raise exception 'Custom tax amount cannot be negative' using errcode = '23514';
    end if;
    computed_tax := target_tax_cents;
  else
    computed_tax := round(computed_subtotal::numeric * coalesce(target_tax_rate_bps, 0) / 10000.0)::integer;
  end if;
  computed_total := computed_subtotal + computed_tax;

  -- Validate contractual milestones (or default to single completion payment — never hardcoded 50/50!)
  if jsonb_typeof(target_milestones) = 'array' and jsonb_array_length(target_milestones) > 0 then
    for m_item in select * from jsonb_array_elements(target_milestones) loop
      if length(trim(coalesce(m_item->>'id', ''))) < 2 or length(trim(coalesce(m_item->>'label', ''))) < 2 then
        raise exception 'Each billing milestone requires an id and label' using errcode = '23514';
      end if;
      if coalesce((m_item->>'amount_cents')::integer, 0) <= 0 then
        raise exception 'Each billing milestone requires a positive amount_cents' using errcode = '23514';
      end if;
      milestone_sum := milestone_sum + (m_item->>'amount_cents')::integer;
    end loop;
    if milestone_sum > computed_subtotal then
      raise exception 'Sum of contractual milestones (%) exceeds contract subtotal (%)', milestone_sum, computed_subtotal using errcode = '23514';
    end if;
    normalized_milestones := target_milestones;
  else
    normalized_milestones := jsonb_build_array(
      jsonb_build_object(
        'id', 'completion',
        'label', 'Single Payment Upon Completion',
        'amount_cents', computed_subtotal,
        'requires_ops_approval', true
      )
    );
  end if;

  insert into public.gts_os_estimates (
    organization_id, customer_id, estimate_number, title, site_name, site_location, scope,
    site_plan_required, status, tax_rate_bps, milestones,
    entry_mode, service_categories, revenue_classification, pricing_mode,
    subtotal_cents, tax_cents, total_cents, tax_treatment, billing_terms, internal_notes, revision_number
  ) values (
    target_organization_id, target_customer_id, clean_num, clean_title,
    coalesce(nullif(trim(target_site_name), ''), clean_title),
    coalesce(nullif(trim(target_site_location), ''), 'Client location per proposal'),
    coalesce(trim(target_scope), ''),
    coalesce(target_site_plan_required, false),
    clean_status,
    case when clean_tax_treatment = 'tax_exempt' then 0 else coalesce(target_tax_rate_bps, 0) end,
    normalized_milestones,
    clean_mode, effective_categories, coalesce(nullif(trim(target_revenue_classification), ''), 'services'), clean_pricing,
    computed_subtotal, computed_tax, computed_total, clean_tax_treatment,
    coalesce(nullif(trim(target_billing_terms), ''), 'Single payment upon completion'),
    coalesce(trim(target_internal_notes), ''), 1
  ) returning id into new_estimate_id;

  if clean_pricing = 'itemized' and jsonb_typeof(target_line_items) = 'array' and jsonb_array_length(target_line_items) > 0 then
    for l_item in select * from jsonb_array_elements(target_line_items) loop
      insert into public.gts_os_estimate_lines (
        organization_id, estimate_id, category, description, quantity, unit_price_cents, cost_unit_cents, taxable
      ) values (
        target_organization_id,
        new_estimate_id,
        coalesce(nullif(lower(trim(l_item->>'category')), ''), 'service'),
        trim(coalesce(l_item->>'description', 'Service line item')),
        (l_item->>'quantity')::numeric,
        (l_item->>'unit_price_cents')::integer,
        coalesce((l_item->>'cost_unit_cents')::integer, 0),
        coalesce((l_item->>'taxable')::boolean, clean_tax_treatment <> 'tax_exempt')
      );
    end loop;
  end if;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', new_estimate_id, 'proposal_created', null, null,
    jsonb_build_object(
      'estimate_number', clean_num,
      'entry_mode', clean_mode,
      'status', clean_status,
      'subtotal_cents', computed_subtotal,
      'tax_cents', computed_tax,
      'total_cents', computed_total,
      'service_categories', effective_categories
    ),
    null, null
  );

  return jsonb_build_object(
    'estimate_id', new_estimate_id,
    'estimate_number', clean_num,
    'status', clean_status,
    'subtotal_cents', computed_subtotal,
    'tax_cents', computed_tax,
    'total_cents', computed_total
  );
end;
$$;

-- 7. Register Proposal PDF Document Revision (Preserves Accepted Revision!)
create or replace function public.gts_os_register_proposal_document(
  target_organization_id uuid,
  target_estimate_id uuid,
  target_file_name text,
  target_byte_size bigint,
  target_sha256_hex text,
  target_object_path text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  est public.gts_os_estimates%rowtype;
  next_rev integer;
  new_doc_id uuid;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'billing_manager']) then
    raise exception 'Only authorized commercial staff can attach proposal documents' using errcode = '42501';
  end if;

  select * into est
  from public.gts_os_estimates
  where id = target_estimate_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Proposal not found in active organization' using errcode = '42501';
  end if;

  if est.status in ('declined', 'withdrawn', 'superseded') then
    raise exception 'Cannot attach documents to a closed or superseded proposal' using errcode = '23514';
  end if;

  select coalesce(max(revision_number), 0) + 1 into next_rev
  from public.gts_os_proposal_documents
  where estimate_id = est.id;

  insert into public.gts_os_proposal_documents (
    organization_id, estimate_id, revision_number, file_name, media_type,
    byte_size, sha256_hex, object_path, scan_status, is_accepted_revision, uploaded_by
  ) values (
    target_organization_id, est.id, next_rev, trim(target_file_name), 'application/pdf',
    target_byte_size, lower(trim(target_sha256_hex)), target_object_path, 'clean', false, (select auth.uid())
  ) returning id into new_doc_id;

  -- Note: If the proposal already has an accepted_document_id, we NEVER overwrite accepted_document_id!
  update public.gts_os_estimates
  set revision_number = next_rev, updated_at = clock_timestamp()
  where id = est.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', est.id,
    case when next_rev = 1 then 'proposal_document_uploaded' else 'proposal_document_revised' end,
    null, null,
    jsonb_build_object('document_id', new_doc_id, 'revision_number', next_rev, 'file_name', trim(target_file_name), 'sha256', lower(trim(target_sha256_hex))),
    null, null
  );

  return jsonb_build_object(
    'document_id', new_doc_id,
    'revision_number', next_rev,
    'accepted_document_preserved', est.accepted_document_id is not null
  );
end;
$$;

-- 8. Explicit Proposal Acceptance & Status Transitions
create or replace function public.gts_os_record_proposal_acceptance(
  target_organization_id uuid,
  target_estimate_id uuid,
  target_accepted_by_customer text,
  target_acceptance_source text,
  target_acceptance_reference text default ''
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  est public.gts_os_estimates%rowtype;
  latest_doc_id uuid;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'billing_manager']) then
    raise exception 'Only authorized commercial staff can record proposal acceptance' using errcode = '42501';
  end if;

  if length(trim(coalesce(target_accepted_by_customer, ''))) < 2 or length(trim(coalesce(target_acceptance_source, ''))) < 2 then
    raise exception 'Customer approver name and acceptance source are required' using errcode = '23514';
  end if;

  select * into est
  from public.gts_os_estimates
  where id = target_estimate_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Proposal not found in active organization' using errcode = '42501';
  end if;

  if est.status not in ('draft', 'sent', 'submitted') then
    raise exception 'Only draft or submitted proposals can be accepted (current status: %)', est.status using errcode = '23514';
  end if;

  select d.id into latest_doc_id
  from public.gts_os_proposal_documents d
  where d.estimate_id = est.id and d.organization_id = target_organization_id
  order by d.revision_number desc
  limit 1;

  if latest_doc_id is not null then
    update public.gts_os_proposal_documents
    set is_accepted_revision = true
    where id = latest_doc_id;
  end if;

  update public.gts_os_estimates
  set
    status = 'accepted',
    approved_at = clock_timestamp(),
    approved_by_customer = trim(target_accepted_by_customer),
    acceptance_source = trim(target_acceptance_source),
    acceptance_reference = trim(coalesce(target_acceptance_reference, '')),
    accepted_by_user_id = (select auth.uid()),
    accepted_document_id = coalesce(latest_doc_id, accepted_document_id),
    updated_at = clock_timestamp()
  where id = est.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', est.id, 'proposal_accepted', null, null,
    jsonb_build_object(
      'accepted_by_customer', trim(target_accepted_by_customer),
      'acceptance_source', trim(target_acceptance_source),
      'accepted_document_id', latest_doc_id
    ),
    null, null
  );

  return jsonb_build_object(
    'estimate_id', est.id,
    'status', 'accepted',
    'accepted_document_id', latest_doc_id
  );
end;
$$;

create or replace function public.gts_os_update_proposal_status(
  target_organization_id uuid,
  target_estimate_id uuid,
  target_status text
)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  est public.gts_os_estimates%rowtype;
  clean_status text := lower(trim(coalesce(target_status, '')));
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager', 'billing_manager']) then
    raise exception 'Only authorized commercial staff can update proposal status' using errcode = '42501';
  end if;

  if clean_status not in ('submitted', 'declined', 'withdrawn', 'superseded') then
    raise exception 'Unsupported status transition: %', clean_status using errcode = '23514';
  end if;

  select * into est
  from public.gts_os_estimates
  where id = target_estimate_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Proposal not found in active organization' using errcode = '42501';
  end if;

  if est.status = 'converted' then
    raise exception 'Converted proposals cannot change status' using errcode = '23514';
  end if;

  update public.gts_os_estimates
  set status = clean_status, updated_at = clock_timestamp()
  where id = est.id;

  return jsonb_build_object('estimate_id', est.id, 'status', clean_status);
end;
$$;

-- 9. Upgrade Atomic Estimate/Proposal -> Project + Work Order Conversion (Service-Agnostic + Workflow Snapshot!)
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
  effective_milestones jsonb;
  wf_requires_devices boolean := false;
  wf_requires_coverage boolean := false;
  wf_requires_plan boolean := false;
  wf_snapshot jsonb;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'project_manager']) then
    raise exception 'Only an admin or project manager can convert a proposal to a project' using errcode = '42501';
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
    raise exception 'Proposal not found inside the active organization' using errcode = '42501';
  end if;

  -- Idempotent return if this proposal was already converted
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
      'workflow_snapshot', existing_project.workflow_snapshot,
      'idempotent_replay', true
    );
  end if;

  -- Enforce explicit acceptance before project conversion!
  -- Backward compatibility: allow legacy 'approved' rows or new 'accepted' rows.
  if est.status not in ('accepted', 'approved') then
    raise exception 'Proposal must be accepted before project conversion (current status: %)', est.status using errcode = '23514';
  end if;

  if assigned_to is not null and not exists (
    select 1 from public.gts_field_members m
    where m.organization_id = target_organization_id
      and m.user_id = assigned_to
      and m.active
  ) then
    raise exception 'Assigned team member must be an active member of this organization' using errcode = '42501';
  end if;

  -- Compute contract subtotal: prefer itemized lines if present, otherwise use reviewed lump-sum subtotal_cents
  select coalesce(sum(round(l.quantity * l.unit_price_cents))::integer, 0)
    into computed_base_cents
  from public.gts_os_estimate_lines l
  where l.estimate_id = est.id
    and l.organization_id = target_organization_id;

  if computed_base_cents <= 0 then
    computed_base_cents := coalesce(est.subtotal_cents, 0);
  end if;

  if computed_base_cents <= 0 then
    raise exception 'Proposal must have a positive contract subtotal or line items before conversion' using errcode = '23514';
  end if;

  -- Ensure starter service templates exist for org and snapshot merged operational requirements
  perform public.gts_os_ensure_default_service_templates(target_organization_id);

  select
    coalesce(bool_or(t.requires_devices), false),
    coalesce(bool_or(t.requires_coverage_photos), false),
    coalesce(bool_or(t.requires_site_plan), false)
  into wf_requires_devices, wf_requires_coverage, wf_requires_plan
  from public.gts_os_service_templates t
  where t.organization_id = target_organization_id
    and t.code = any(coalesce(est.service_categories, array['general_service']::text[]))
    and t.active;

  wf_requires_plan := wf_requires_plan or coalesce(est.site_plan_required, false);

  wf_snapshot := jsonb_build_object(
    'service_categories', coalesce(est.service_categories, array['general_service']::text[]),
    'requires_devices', wf_requires_devices,
    'requires_coverage_photos', wf_requires_coverage,
    'requires_site_plan', wf_requires_plan,
    'snapshotted_at', clock_timestamp()
  );

  -- Use stored contractual milestones (fallback to single completion milestone if legacy estimate had empty milestones)
  effective_milestones := case
    when jsonb_typeof(est.milestones) = 'array' and jsonb_array_length(est.milestones) > 0 then est.milestones
    else jsonb_build_array(
      jsonb_build_object('id', 'deposit-50', 'label', '50% Project Deposit', 'amount_cents', floor(computed_base_cents / 2.0)::integer, 'requires_ops_approval', false),
      jsonb_build_object('id', 'final-50', 'label', '50% Final Completion', 'amount_cents', computed_base_cents - floor(computed_base_cents / 2.0)::integer, 'requires_ops_approval', true)
    )
  end;

  insert into public.gts_field_work_orders (
    organization_id, code, site_name, site_location, scope,
    assigned_to, scheduled_for, site_plan_required, status
  ) values (
    target_organization_id, clean_code,
    coalesce(nullif(trim(est.site_name), ''), nullif(trim(est.title), ''), clean_code),
    coalesce(nullif(trim(est.site_location), ''), 'Client location'),
    coalesce(nullif(trim(est.scope), ''), nullif(trim(est.title), ''), 'Per accepted proposal'),
    assigned_to, scheduled_for, wf_requires_plan, 'active'
  ) returning id into new_work_order_id;

  insert into public.gts_os_projects (
    organization_id, customer_id, estimate_id, work_order_id, project_code,
    proposal_title, service_categories, revenue_classification, workflow_snapshot,
    accepted_document_id, status, contract_base_cents, tax_rate_bps, tax_treatment, tax_cents, milestones
  ) values (
    target_organization_id, est.customer_id, est.id, new_work_order_id, clean_code,
    coalesce(nullif(trim(est.title), ''), est.site_name),
    coalesce(est.service_categories, array['general_service']::text[]),
    coalesce(nullif(trim(est.revenue_classification), ''), 'services'),
    wf_snapshot,
    est.accepted_document_id,
    case when assigned_to is not null then 'scheduled' else 'planning' end,
    computed_base_cents, est.tax_rate_bps, coalesce(est.tax_treatment, 'taxable'), coalesce(est.tax_cents, 0), effective_milestones
  ) returning id into new_project_id;

  update public.gts_os_estimates
  set
    status = 'converted',
    approved_at = coalesce(approved_at, clock_timestamp()),
    updated_at = clock_timestamp()
  where id = est.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', new_work_order_id, 'estimate_converted_to_project',
    null, new_work_order_id,
    jsonb_build_object(
      'estimate_id', est.id,
      'project_id', new_project_id,
      'contract_base_cents', computed_base_cents,
      'service_categories', coalesce(est.service_categories, array['general_service']::text[]),
      'workflow_snapshot', wf_snapshot
    ),
    null, jsonb_build_object('project_code', clean_code)
  );

  return jsonb_build_object(
    'project_id', new_project_id,
    'work_order_id', new_work_order_id,
    'project_code', clean_code,
    'contract_base_cents', computed_base_cents,
    'workflow_snapshot', wf_snapshot,
    'idempotent_replay', false
  );
end;
$$;

-- 10. Hardened Authoritative Milestone Billing RPC (Eliminates Name-Based Bypasses & Cross-Key Duplicate Milestone Billing!)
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
  milestone_obj jsonb;
  milestone_cap_cents integer;
  milestone_requires_ops boolean := false;
  linked_record_phase text;
  approved_co_cents integer := 0;
  already_invoiced_subtotal integer := 0;
  authorized_contract_cents integer := 0;
  computed_tax_cents integer := 0;
  computed_total_cents integer := 0;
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

  -- Serialize all billing operations for this project FIRST
  select * into proj
  from public.gts_os_projects
  where id = target_project_id
    and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Project not found inside the active organization' using errcode = '42501';
  end if;

  -- Check idempotency key AFTER holding the project lock, AND validate request consistency!
  select * into existing_inv
  from public.gts_os_invoices
  where organization_id = target_organization_id
    and idempotency_key = clean_key;

  if found then
    if existing_inv.project_id <> target_project_id
       or existing_inv.milestone_id <> clean_milestone
       or existing_inv.subtotal_cents <> target_subtotal_cents then
      raise exception 'Idempotency key already used for a different billing request' using errcode = '23514';
    end if;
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

  -- Authoritative lookup against stored contractual milestones (rejects unknown/spoofed milestone IDs!)
  select m into milestone_obj
  from jsonb_array_elements(coalesce(proj.milestones, '[]'::jsonb)) as m
  where m->>'id' = clean_milestone
  limit 1;

  if milestone_obj is null then
    raise exception 'Milestone "%" is not defined in this project''s contractual billing schedule', clean_milestone using errcode = '23514';
  end if;

  -- Prevent duplicate milestone billing EVEN WHEN a different idempotency_key is supplied!
  if exists (
    select 1 from public.gts_os_invoices i
    where i.project_id = proj.id
      and i.organization_id = target_organization_id
      and i.milestone_id = clean_milestone
      and i.status <> 'void'
  ) then
    raise exception 'Contractual milestone "%" has already been billed on this project', clean_milestone using errcode = '23514';
  end if;

  -- Enforce stored milestone cap if defined in contractual schedule
  if milestone_obj ? 'amount_cents' then
    milestone_cap_cents := (milestone_obj->>'amount_cents')::integer;
    if target_subtotal_cents > milestone_cap_cents then
      raise exception 'Requested invoice subtotal (%) exceeds contractual milestone cap (%)',
        target_subtotal_cents, milestone_cap_cents using errcode = '23514';
    end if;
  end if;

  -- Authoritative operational-approval check from stored milestone definition (NOT caller-provided naming!)
  milestone_requires_ops := coalesce(
    (milestone_obj->>'requires_ops_approval')::boolean,
    (milestone_obj->>'requiresOpsApproval')::boolean,
    (lower(clean_milestone) like '%final%' or lower(clean_milestone) like '%close%')
  );

  if milestone_requires_ops then
    select r.phase into linked_record_phase
    from public.gts_field_records r
    where r.work_order_id = proj.work_order_id
      and r.organization_id = target_organization_id;

    if proj.operational_approved_at is null and coalesce(linked_record_phase, '') not in ('approved', 'closed') then
      raise exception 'Operational approval is required before releasing milestone "%"', clean_milestone using errcode = '42501';
    end if;

    if proj.operational_approved_at is null and linked_record_phase in ('approved', 'closed') then
      update public.gts_os_projects
      set operational_approved_at = clock_timestamp(), updated_at = clock_timestamp()
      where id = proj.id;
      proj.operational_approved_at := clock_timestamp();
    end if;
  end if;

  select * into cust
  from public.gts_os_customers
  where id = proj.customer_id
    and organization_id = target_organization_id;

  if not found then
    raise exception 'Customer record not found for project' using errcode = '42501';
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
    when cust.tax_exempt or proj.tax_treatment = 'tax_exempt' then 0
    when proj.tax_treatment = 'custom' and proj.contract_base_cents > 0 then
      round(proj.tax_cents::numeric * target_subtotal_cents / proj.contract_base_cents)::integer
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
    case when milestone_requires_ops then coalesce(proj.work_order_id::text, proj.id::text) else null end,
    (select auth.uid()), clock_timestamp(), clock_timestamp(), target_due_on
  ) returning id into new_invoice_id;

  update public.gts_os_projects
  set
    billing_reviewed_at = clock_timestamp(),
    billing_reviewed_by = (select auth.uid()),
    status = case when (already_invoiced_subtotal + target_subtotal_cents) >= authorized_contract_cents then 'invoiced' else status end,
    updated_at = clock_timestamp()
  where id = proj.id;

  perform gts_field_private.audit_event(
    target_organization_id, 'work_order', coalesce(proj.work_order_id, proj.id), 'billing_invoice_released',
    null, proj.work_order_id,
    jsonb_build_object(
      'invoice_id', new_invoice_id,
      'invoice_number', clean_invoice_number,
      'milestone_id', clean_milestone,
      'requires_ops_approval', milestone_requires_ops,
      'subtotal_cents', target_subtotal_cents,
      'tax_cents', computed_tax_cents,
      'total_cents', computed_total_cents
    ),
    null, null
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

-- 11. Upgrade guard_os_invoice trigger to also inspect stored contractual milestone operational gate
create or replace function gts_field_private.guard_os_invoice()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  require_ops boolean := true;
  require_billing boolean := true;
  project_ops_approved timestamptz;
  project_milestones jsonb;
  milestone_obj jsonb;
  milestone_needs_ops boolean := false;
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

    select p.operational_approved_at, p.milestones
      into project_ops_approved, project_milestones
    from public.gts_os_projects p
    where p.id = new.project_id;

    select m into milestone_obj
    from jsonb_array_elements(coalesce(project_milestones, '[]'::jsonb)) as m
    where m->>'id' = new.milestone_id
    limit 1;

    milestone_needs_ops := coalesce(
      (milestone_obj->>'requires_ops_approval')::boolean,
      (milestone_obj->>'requiresOpsApproval')::boolean,
      (lower(new.milestone_id) like '%final%' or lower(new.milestone_id) like '%close%')
    );

    if coalesce(require_ops, true) and milestone_needs_ops then
      if project_ops_approved is null and new.operational_approved_ref is null then
        raise exception 'Operational approval is required before issuing milestone "%"', new.milestone_id using errcode = '42501';
      end if;
    end if;
  end if;

  return new;
end;
$$;

-- 12. Service-Agnostic Field Record Submission Guard (preserves full surveillance checks when required; allows zero-device general projects!)
create or replace function gts_field_private.guard_record()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  current_user_id uuid := (select auth.uid());
  assigned_user_id uuid;
  manager_access boolean;
  wf_snapshot jsonb;
  needs_devices boolean := true;
  needs_coverage boolean := true;
begin
  if current_user_id is null then
    raise exception 'An authenticated team member is required' using errcode = '42501';
  end if;

  select w.assigned_to into assigned_user_id
  from public.gts_field_work_orders w
  where w.id = new.work_order_id and w.organization_id = new.organization_id;
  if not found or not gts_field_private.is_member(new.organization_id) then
    raise exception 'Work order is outside the active team' using errcode = '42501';
  end if;
  manager_access := gts_field_private.has_role(new.organization_id, array['project_manager', 'admin']);

  if tg_op = 'INSERT' then
    if manager_access or assigned_user_id is distinct from current_user_id or new.phase <> 'work' then
      raise exception 'Only the assigned technician can start a field record' using errcode = '42501';
    end if;
    new.created_by := current_user_id;
    new.version := 1;
    return new;
  end if;

  if new.organization_id is distinct from old.organization_id
     or new.work_order_id is distinct from old.work_order_id
     or new.created_by is distinct from old.created_by
     or old.phase = 'closed' then
    raise exception 'Record ownership is immutable and closed records cannot change' using errcode = '23514';
  end if;

  if manager_access then
    if new.checked is distinct from old.checked or new.field_note is distinct from old.field_note
       or new.submitted_by is distinct from old.submitted_by or new.submitted_at is distinct from old.submitted_at then
      raise exception 'Project managers cannot alter the technician submission' using errcode = '42501';
    end if;
    if new.closed_at is distinct from old.closed_at or new.closeout_snapshot is distinct from old.closeout_snapshot then
      raise exception 'Closeout fields are generated by the workflow and cannot be supplied by a client' using errcode = '42501';
    end if;
    if old.phase = 'submitted' and new.phase = 'changes-requested' then
      if length(trim(new.manager_note)) = 0 then
        raise exception 'A correction request requires a clear note' using errcode = '23514';
      end if;
      new.reviewed_by := current_user_id;
      new.reviewed_at := clock_timestamp();
    elsif old.phase = 'submitted' and new.phase = 'approved' then
      if new.manager_note is distinct from old.manager_note then
        raise exception 'Use a correction request to change the review note' using errcode = '23514';
      end if;
      new.reviewed_by := current_user_id;
      new.reviewed_at := clock_timestamp();
    elsif old.phase = 'approved' and new.phase = 'closed' then
      if new.manager_note is distinct from old.manager_note then
        raise exception 'The review note is immutable during closeout' using errcode = '23514';
      end if;
      new.closed_at := clock_timestamp();
      new.closeout_snapshot := jsonb_build_object(
        'generated_at', new.closed_at,
        'work_order', (select jsonb_build_object('code', w.code, 'site_name', w.site_name, 'site_location', w.site_location, 'scope', w.scope)
          from public.gts_field_work_orders w where w.id = new.work_order_id),
        'record', jsonb_build_object('phase', 'closed', 'checked', new.checked, 'field_note', new.field_note,
          'manager_note', new.manager_note, 'submitted_by', new.submitted_by, 'submitted_at', new.submitted_at,
          'reviewed_by', new.reviewed_by, 'reviewed_at', new.reviewed_at,
          'closed_by', (select auth.uid()), 'closed_at', new.closed_at),
        'evidence', coalesce((select jsonb_agg(jsonb_build_object('kind', e.kind, 'file_name', e.file_name,
          'media_type', e.media_type, 'byte_size', e.byte_size, 'caption', e.caption, 'object_path', e.object_path,
          'uploaded_at', e.created_at) order by e.created_at)
          from public.gts_field_evidence e where e.field_record_id = new.id), '[]'::jsonb)
      );
    else
      raise exception 'Invalid project manager workflow transition' using errcode = '23514';
    end if;
  else
    if assigned_user_id is distinct from current_user_id then
      raise exception 'Only the assigned technician can update this record' using errcode = '42501';
    end if;
    if new.manager_note is distinct from old.manager_note
       or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
       or new.closed_at is distinct from old.closed_at or new.closeout_snapshot is distinct from old.closeout_snapshot then
      raise exception 'Technicians cannot alter review or closeout fields' using errcode = '42501';
    end if;
    if old.phase not in ('work', 'changes-requested') or new.phase not in (old.phase, 'submitted') then
      raise exception 'Invalid technician workflow transition' using errcode = '23514';
    end if;
    if new.phase = 'submitted' then
      -- Check if linked project has a service-agnostic workflow snapshot
      select p.workflow_snapshot into wf_snapshot
      from public.gts_os_projects p
      where p.work_order_id = new.work_order_id
        and p.organization_id = new.organization_id
      limit 1;

      if wf_snapshot is not null and wf_snapshot <> '{}'::jsonb then
        needs_devices := coalesce((wf_snapshot->>'requires_devices')::boolean, false);
        needs_coverage := coalesce((wf_snapshot->>'requires_coverage_photos')::boolean, false);
      end if;

      if length(trim(new.field_note)) = 0 then
        raise exception 'Add a completion note before submission' using errcode = '23514';
      end if;

      if needs_coverage or needs_devices then
        if needs_coverage and (
          not (new.checked @> array['coverage', 'mounting', 'labels', 'recording', 'handoff']::text[])
          or not exists (select 1 from public.gts_field_evidence e where e.field_record_id = new.id and e.kind = 'coverage')
        ) then
          raise exception 'Complete all checks, required coverage photos, and the field note before submission' using errcode = '23514';
        end if;
        if needs_devices and not exists (select 1 from public.gts_field_evidence e where e.field_record_id = new.id and e.kind = 'device') then
          raise exception 'Upload at least one installed device photo before submission' using errcode = '23514';
        end if;
      end if;

      new.submitted_by := current_user_id;
      new.submitted_at := clock_timestamp();
    else
      new.submitted_by := old.submitted_by;
      new.submitted_at := old.submitted_at;
    end if;
  end if;

  new.version := old.version + 1;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- 13. Function Grants
revoke all on function gts_field_private.can_read_proposal_path(text) from public, anon, authenticated;
revoke all on function gts_field_private.can_write_proposal_path(text) from public, anon, authenticated;
revoke all on function gts_field_private.guard_proposal_document() from public, anon, authenticated;
grant execute on function gts_field_private.can_read_proposal_path(text) to authenticated;
grant execute on function gts_field_private.can_write_proposal_path(text) to authenticated;

revoke all on function public.gts_os_ensure_default_service_templates(uuid) from public, anon;
revoke all on function public.gts_os_create_proposal(uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text) from public, anon;
revoke all on function public.gts_os_register_proposal_document(uuid, uuid, text, bigint, text, text) from public, anon;
revoke all on function public.gts_os_record_proposal_acceptance(uuid, uuid, text, text, text) from public, anon;
revoke all on function public.gts_os_update_proposal_status(uuid, uuid, text) from public, anon;

grant execute on function public.gts_os_ensure_default_service_templates(uuid) to authenticated;
grant execute on function public.gts_os_create_proposal(uuid, uuid, text, text, text, text, text, text, text[], text, text, integer, text, integer, integer, text, jsonb, jsonb, boolean, text, text) to authenticated;
grant execute on function public.gts_os_register_proposal_document(uuid, uuid, text, bigint, text, text) to authenticated;
grant execute on function public.gts_os_record_proposal_acceptance(uuid, uuid, text, text, text) to authenticated;
grant execute on function public.gts_os_update_proposal_status(uuid, uuid, text) to authenticated;
