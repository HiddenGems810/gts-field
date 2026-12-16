-- ============================================================================
-- PROJECT OMEGA — REQ-CL-06A (LIVE JOB COSTING INTEGRITY) &
--                 REQ-CL-02A (POST-CREATION CONTRACT & CUSTOMER PO ATTACHMENTS)
-- Additive Migration #22 (preserves Migrations #1–#21 untouched)
-- ============================================================================

-- ============================================================================
-- 1. REQ-CL-06A — PURCHASE ORDER RECEIPT & EXPENSE ASSOCIATION SCHEMA
-- ============================================================================

alter table public.gts_os_purchase_orders
  add column if not exists received_cents integer not null default 0 check (received_cents >= 0);

alter table public.gts_os_expenses
  add column if not exists purchase_order_id uuid references public.gts_os_purchase_orders(id) on delete set null,
  add column if not exists idempotency_key text;

-- Support legitimate supplier credits (negative amount_cents) while blocking zero-amount noise
do $$
declare
  v_con record;
begin
  for v_con in
    select conname
    from pg_constraint
    where conrelid = 'public.gts_os_expenses'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%amount_cents%'
  loop
    execute format('alter table public.gts_os_expenses drop constraint if exists %I', v_con.conname);
  end loop;
end $$;

alter table public.gts_os_expenses
  add constraint gts_os_expenses_amount_nonzero check (amount_cents <> 0);

create unique index if not exists idx_gts_os_expenses_org_idemp
  on public.gts_os_expenses (organization_id, idempotency_key)
  where idempotency_key is not null;

create index if not exists idx_gts_os_expenses_po
  on public.gts_os_expenses (purchase_order_id)
  where purchase_order_id is not null;

-- Authoritative PO receipt / status update RPC
create or replace function public.gts_os_record_po_receipt(
  target_organization_id uuid,
  target_purchase_order_id uuid,
  target_status text,
  target_received_cents integer default null,
  target_delivery_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_po public.gts_os_purchase_orders%rowtype;
  v_clean_status text := lower(trim(coalesce(target_status, '')));
  v_new_received integer;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']) then
    raise exception 'Not authorized to update purchase order status or receipt' using errcode = '42501';
  end if;

  if v_clean_status not in ('draft', 'ordered', 'partially_received', 'received', 'backordered', 'canceled') then
    raise exception 'Invalid purchase order status "%"', v_clean_status using errcode = '22023';
  end if;

  select * into v_po
  from public.gts_os_purchase_orders
  where id = target_purchase_order_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Purchase order not found in active organization' using errcode = 'P0002';
  end if;

  if v_clean_status = 'canceled' then
    v_new_received := 0;
  elsif v_clean_status = 'received' then
    v_new_received := coalesce(target_received_cents, v_po.total_cents);
  elsif v_clean_status = 'partially_received' then
    v_new_received := coalesce(target_received_cents, v_po.received_cents);
    if v_new_received <= 0 then
      raise exception 'Partially received status requires a positive received_cents amount' using errcode = '22023';
    end if;
  else
    v_new_received := coalesce(target_received_cents, v_po.received_cents);
  end if;

  if v_new_received < 0 then
    raise exception 'Received amount cannot be negative' using errcode = '22023';
  end if;

  update public.gts_os_purchase_orders
  set status = v_clean_status,
      received_cents = v_new_received,
      delivery_notes = coalesce(trim(target_delivery_notes), delivery_notes)
  where id = v_po.id and organization_id = target_organization_id
  returning * into v_po;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'purchase_order', v_po.id, v_uid, 'po_receipt_updated',
    jsonb_build_object(
      'po_number', v_po.po_number,
      'project_id', v_po.project_id,
      'status', v_po.status,
      'total_cents', v_po.total_cents,
      'received_cents', v_po.received_cents
    )
  );

  return to_jsonb(v_po);
end;
$$;

revoke all on function public.gts_os_record_po_receipt(uuid, uuid, text, integer, text) from public, anon;
grant execute on function public.gts_os_record_po_receipt(uuid, uuid, text, integer, text) to authenticated;

-- Authoritative PO-linked supplier invoice / credit / expense RPC (idempotent — zero double-counting!)
create or replace function public.gts_os_record_po_expense(
  target_organization_id uuid,
  target_purchase_order_id uuid,
  target_amount_cents integer,
  target_invoice_ref text default '',
  target_due_date date default null,
  target_description text default null,
  target_idempotency_key text default null,
  target_receipt_object_path text default null,
  target_receipt_file_name text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_po public.gts_os_purchase_orders%rowtype;
  v_existing public.gts_os_expenses%rowtype;
  v_inserted public.gts_os_expenses%rowtype;
  v_clean_key text := nullif(trim(coalesce(target_idempotency_key, '')), '');
  v_desc text;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'project_manager', 'billing_manager']) then
    raise exception 'Not authorized to record supplier invoices or job expenses' using errcode = '42501';
  end if;

  if target_amount_cents is null or target_amount_cents = 0 then
    raise exception 'Supplier invoice or credit amount must be non-zero' using errcode = '22023';
  end if;

  if v_clean_key is not null then
    select * into v_existing
    from public.gts_os_expenses
    where organization_id = target_organization_id
      and idempotency_key = v_clean_key;
    if found then
      return jsonb_build_object('idempotent_replay', true, 'expense', to_jsonb(v_existing));
    end if;
  end if;

  select * into v_po
  from public.gts_os_purchase_orders
  where id = target_purchase_order_id and organization_id = target_organization_id
  for update;

  if not found then
    raise exception 'Purchase order not found in active organization' using errcode = '42501';
  end if;

  if v_po.status = 'canceled' and target_amount_cents > 0 then
    raise exception 'Cannot record a positive supplier invoice against a canceled purchase order' using errcode = '23514';
  end if;

  v_desc := coalesce(
    nullif(trim(target_description), ''),
    case when target_amount_cents < 0 then 'Supplier credit for ' || v_po.po_number else 'Supplier invoice for ' || v_po.po_number end
  );

  insert into public.gts_os_expenses (
    organization_id, project_id, purchase_order_id, category, vendor, description,
    amount_cents, incurred_on, invoice_ref, due_date,
    amount_paid_cents, payment_status, receipt_object_path, receipt_file_name, idempotency_key
  ) values (
    target_organization_id,
    v_po.project_id,
    v_po.id,
    'materials',
    v_po.vendor_name,
    v_desc,
    target_amount_cents,
    current_date,
    trim(coalesce(target_invoice_ref, '')),
    target_due_date,
    0,
    case when target_amount_cents < 0 then 'paid' else 'outstanding' end,
    nullif(trim(coalesce(target_receipt_object_path, '')), ''),
    nullif(trim(coalesce(target_receipt_file_name, '')), ''),
    v_clean_key
  )
  returning * into v_inserted;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'expense', v_inserted.id, v_uid, 'po_expense_recorded',
    jsonb_build_object(
      'purchase_order_id', v_po.id,
      'po_number', v_po.po_number,
      'project_id', v_po.project_id,
      'amount_cents', target_amount_cents,
      'invoice_ref', v_inserted.invoice_ref
    )
  );

  return jsonb_build_object('idempotent_replay', false, 'expense', to_jsonb(v_inserted));
end;
$$;

revoke all on function public.gts_os_record_po_expense(uuid, uuid, integer, text, date, text, text, text, text) from public, anon;
grant execute on function public.gts_os_record_po_expense(uuid, uuid, integer, text, date, text, text, text, text) to authenticated;

-- ============================================================================
-- 2. REQ-CL-06A — AUTHORITATIVE LIVE JOB COSTING & PROFITABILITY ENGINE
-- ============================================================================

create or replace function public.gts_os_project_financial_summary(
  target_organization_id uuid,
  target_project_id uuid
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  proj public.gts_os_projects%rowtype;
  v_approved_co_cents bigint := 0;
  v_invoiced_cents bigint := 0;
  v_collected_cents bigint := 0;
  v_labor_cost_cents bigint := 0;
  v_reconciled_po_invoice_cents bigint := 0;
  v_received_pending_reconciliation_cents bigint := 0;
  v_other_expenses_cents bigint := 0;
  v_open_po_commitments_cents bigint := 0;
  v_supplier_liabilities_cents bigint := 0;
  v_revised_contract bigint := 0;
  v_total_recognized_cost bigint := 0;
  v_projected_final_cost bigint := 0;
  v_projected_profit bigint := 0;
  v_projected_margin_pct numeric(6,1) := 0;
  v_flags text[] := array[]::text[];
  v_pos_json jsonb := '[]'::jsonb;
  v_expenses_json jsonb := '[]'::jsonb;
begin
  if not gts_field_private.has_os_role(target_organization_id, array['admin', 'executive', 'billing_manager']) then
    raise exception 'Project profitability is restricted to executives and accounting' using errcode = '42501';
  end if;

  select * into proj
  from public.gts_os_projects
  where id = target_project_id and organization_id = target_organization_id;

  if not found then
    raise exception 'Project not found' using errcode = '42501';
  end if;

  -- Approved change orders
  select coalesce(sum(co.amount_cents), 0)::bigint into v_approved_co_cents
  from public.gts_os_change_orders co
  where co.project_id = proj.id
    and co.organization_id = target_organization_id
    and co.status = 'approved';

  -- Customer invoices & collections (cash flow — distinct from job costs!)
  select coalesce(sum(i.total_cents), 0)::bigint, coalesce(sum(i.paid_cents), 0)::bigint
    into v_invoiced_cents, v_collected_cents
  from public.gts_os_invoices i
  where i.project_id = proj.id
    and i.organization_id = target_organization_id
    and i.status <> 'void';

  -- Approved / valid technician labor (excludes rejected/invalid entries)
  select coalesce(sum(t.labor_cost_cents), 0)::bigint into v_labor_cost_cents
  from public.gts_os_time_entries t
  where (t.project_id = proj.id or (proj.work_order_id is not null and t.work_order_id = proj.work_order_id))
    and t.organization_id = target_organization_id
    and coalesce(t.status, 'approved') not in ('rejected', 'void');

  -- Authoritative PO Cost Lifecycle Aggregation (zero double-counting!)
  with po_stats as (
    select
      po.id,
      po.po_number,
      po.vendor_name,
      po.status,
      po.total_cents::bigint as total_cents,
      case
        when po.status = 'canceled' then 0::bigint
        when po.status = 'received' and coalesce(po.received_cents, 0) = 0 then po.total_cents::bigint
        else greatest(0, coalesce(po.received_cents, 0))::bigint
      end as effective_received_cents,
      coalesce((
        select sum(e.amount_cents)::bigint
        from public.gts_os_expenses e
        where e.organization_id = target_organization_id
          and e.purchase_order_id = po.id
      ), 0::bigint) as invoiced_cents
    from public.gts_os_purchase_orders po
    where po.project_id = proj.id
      and po.organization_id = target_organization_id
  ),
  po_calc as (
    select
      s.*,
      case
        when s.status = 'canceled' then 0::bigint
        else greatest(0::bigint, s.effective_received_cents - greatest(0::bigint, s.invoiced_cents))
      end as pending_reconciliation_cents,
      case
        when s.status in ('canceled', 'received') then 0::bigint
        else greatest(0::bigint, s.total_cents - greatest(s.effective_received_cents, s.invoiced_cents))
      end as open_commitment_cents
    from po_stats s
  )
  select
    coalesce(sum(pending_reconciliation_cents), 0)::bigint,
    coalesce(sum(invoiced_cents), 0)::bigint,
    coalesce(sum(open_commitment_cents), 0)::bigint,
    coalesce(jsonb_agg(jsonb_build_object(
      'id', id,
      'po_number', po_number,
      'vendor_name', vendor_name,
      'status', status,
      'total_cents', total_cents,
      'effective_received_cents', effective_received_cents,
      'invoiced_cents', invoiced_cents,
      'pending_reconciliation_cents', pending_reconciliation_cents,
      'open_commitment_cents', open_commitment_cents
    ) order by po_number), '[]'::jsonb)
  into v_received_pending_reconciliation_cents, v_reconciled_po_invoice_cents, v_open_po_commitments_cents, v_pos_json
  from po_calc;

  -- Separate project expenses NOT linked to a PO
  select coalesce(sum(e.amount_cents), 0)::bigint into v_other_expenses_cents
  from public.gts_os_expenses e
  where e.project_id = proj.id
    and e.organization_id = target_organization_id
    and e.purchase_order_id is null;

  -- Outstanding supplier liabilities (unpaid portion of positive expenses — payments reduce this without adding cost!)
  select coalesce(sum(greatest(0, e.amount_cents - coalesce(e.amount_paid_cents, 0))), 0)::bigint
    into v_supplier_liabilities_cents
  from public.gts_os_expenses e
  where e.project_id = proj.id
    and e.organization_id = target_organization_id
    and e.amount_cents > 0;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'vendor', e.vendor,
    'invoice_ref', e.invoice_ref,
    'purchase_order_id', e.purchase_order_id,
    'category', e.category,
    'description', e.description,
    'amount_cents', e.amount_cents,
    'amount_paid_cents', coalesce(e.amount_paid_cents, 0),
    'payment_status', e.payment_status,
    'incurred_on', e.incurred_on
  ) order by e.incurred_on desc), '[]'::jsonb)
  into v_expenses_json
  from public.gts_os_expenses e
  where e.project_id = proj.id
    and e.organization_id = target_organization_id;

  v_revised_contract := proj.contract_base_cents::bigint + v_approved_co_cents;
  v_total_recognized_cost := v_labor_cost_cents + v_received_pending_reconciliation_cents + v_reconciled_po_invoice_cents + v_other_expenses_cents;
  v_projected_final_cost := v_total_recognized_cost + v_open_po_commitments_cents + coalesce(proj.est_remaining_cents, 0)::bigint;
  v_projected_profit := v_revised_contract - v_projected_final_cost;

  if v_revised_contract > 0 then
    v_projected_margin_pct := round((v_projected_profit::numeric / v_revised_contract::numeric) * 100.0, 1);
  end if;

  if v_received_pending_reconciliation_cents > 0 then
    v_flags := array_append(v_flags, 'pending_supplier_invoices');
  end if;
  if v_open_po_commitments_cents > 0 then
    v_flags := array_append(v_flags, 'open_po_commitments');
  end if;
  if v_labor_cost_cents = 0 then
    v_flags := array_append(v_flags, 'no_labor_recorded');
  end if;
  if v_total_recognized_cost = 0 and v_open_po_commitments_cents = 0 then
    v_flags := array_append(v_flags, 'no_costs_recorded');
  end if;

  return jsonb_build_object(
    'project_id', proj.id,
    'project_code', proj.project_code,
    'original_contract_cents', proj.contract_base_cents,
    'approved_change_orders_cents', v_approved_co_cents,
    'revised_contract_cents', v_revised_contract,
    'invoiced_cents', v_invoiced_cents,
    'collected_cents', v_collected_cents,
    'ar_balance_cents', v_invoiced_cents - v_collected_cents,
    'unbilled_contract_cents', greatest(0::bigint, v_revised_contract - v_invoiced_cents),
    'labor_cost_cents', v_labor_cost_cents,
    'received_pending_reconciliation_cents', v_received_pending_reconciliation_cents,
    'reconciled_po_invoice_cents', v_reconciled_po_invoice_cents,
    'other_expenses_cents', v_other_expenses_cents,
    'expense_cost_cents', v_reconciled_po_invoice_cents + v_other_expenses_cents,
    'total_recognized_cost_cents', v_total_recognized_cost,
    'committed_po_cents', v_open_po_commitments_cents,
    'est_remaining_cents', coalesce(proj.est_remaining_cents, 0),
    'actual_cost_cents', v_total_recognized_cost,
    'projected_final_cost_cents', v_projected_final_cost,
    'projected_profit_cents', v_projected_profit,
    'projected_margin_pct', v_projected_margin_pct,
    'supplier_liabilities_cents', v_supplier_liabilities_cents,
    'cost_data_recorded', (v_total_recognized_cost > 0 or v_open_po_commitments_cents > 0),
    'is_provisional', (coalesce(array_length(v_flags, 1), 0) > 0),
    'cost_completeness_flags', to_jsonb(v_flags),
    'contributing_pos', v_pos_json,
    'contributing_expenses', v_expenses_json
  );
end;
$$;

revoke all on function public.gts_os_project_financial_summary(uuid, uuid) from public, anon;
grant execute on function public.gts_os_project_financial_summary(uuid, uuid) to authenticated;

-- ============================================================================
-- 3. REQ-CL-02A — AUTHORITATIVE POST-CREATION CONTRACT & CUSTOMER PO REGISTRATION
-- ============================================================================

alter table public.gts_os_customer_auth_docs
  add column if not exists idempotency_key text;

create unique index if not exists idx_gts_os_cust_auth_docs_org_idemp
  on public.gts_os_customer_auth_docs (organization_id, idempotency_key)
  where idempotency_key is not null;

create or replace function public.gts_os_register_customer_auth_doc(
  target_organization_id uuid,
  target_estimate_id uuid default null,
  target_project_id uuid default null,
  target_doc_type text default 'signed_contract',
  target_po_number text default '',
  target_contract_ref text default '',
  target_date_received date default current_date,
  target_object_path text default '',
  target_file_name text default '',
  target_byte_size bigint default 0,
  target_sha256_hex text default '',
  target_notes text default '',
  target_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_clean_type text := lower(trim(coalesce(target_doc_type, 'signed_contract')));
  v_clean_path text := trim(coalesce(target_object_path, ''));
  v_clean_name text := trim(coalesce(target_file_name, ''));
  v_clean_sha text := lower(trim(coalesce(target_sha256_hex, '')));
  v_clean_key text := nullif(trim(coalesce(target_idempotency_key, '')), '');
  v_resolved_est_id uuid := target_estimate_id;
  v_resolved_proj_id uuid := target_project_id;
  v_proj_est_id uuid;
  v_existing public.gts_os_customer_auth_docs%rowtype;
  v_inserted public.gts_os_customer_auth_docs%rowtype;
  v_next_rev integer := 1;
begin
  if v_uid is null or not gts_field_private.has_os_role(target_organization_id, array['admin','executive','account_manager','project_manager','billing_manager']) then
    raise exception 'Not authorized to register customer contracts or purchase orders' using errcode = '42501';
  end if;

  if v_clean_key is not null then
    select * into v_existing
    from public.gts_os_customer_auth_docs
    where organization_id = target_organization_id and idempotency_key = v_clean_key;
    if found then
      return jsonb_build_object('idempotent_replay', true, 'document', to_jsonb(v_existing));
    end if;
  end if;

  if v_clean_type not in ('customer_po', 'signed_contract', 'notice_to_proceed', 'change_order_auth') then
    raise exception 'Invalid customer authorization document type "%"', v_clean_type using errcode = '22023';
  end if;

  if v_resolved_est_id is null and v_resolved_proj_id is null then
    raise exception 'Provide either a proposal (estimate_id) or project (project_id) to attach this document' using errcode = '22023';
  end if;

  if v_resolved_est_id is not null and not exists (
    select 1 from public.gts_os_estimates
    where id = v_resolved_est_id and organization_id = target_organization_id
  ) then
    raise exception 'Proposal not found in active organization' using errcode = '42501';
  end if;

  if v_resolved_proj_id is not null then
    select estimate_id into v_proj_est_id
    from public.gts_os_projects
    where id = v_resolved_proj_id and organization_id = target_organization_id;
    if not found then
      raise exception 'Project not found in active organization' using errcode = '42501';
    end if;
    if v_resolved_est_id is not null and v_proj_est_id is not null and v_proj_est_id <> v_resolved_est_id then
      raise exception 'Project does not match the specified proposal' using errcode = '23514';
    end if;
    if v_resolved_est_id is null then
      v_resolved_est_id := v_proj_est_id;
    end if;
  elsif v_resolved_est_id is not null then
    -- Automatically link to converted project if one exists so both views share one authoritative record
    select id into v_resolved_proj_id
    from public.gts_os_projects
    where estimate_id = v_resolved_est_id and organization_id = target_organization_id
    limit 1;
  end if;

  if length(v_clean_name) < 2 or length(v_clean_name) > 240 then
    raise exception 'Provide a valid file name' using errcode = '22023';
  end if;

  if target_byte_size is null or target_byte_size < 1 or target_byte_size > 15728640 then
    raise exception 'File size must be between 1 byte and 15 MB' using errcode = '22023';
  end if;

  if v_clean_sha !~ '^[0-9a-f]{64}$' then
    raise exception 'Valid 64-character SHA-256 hex digest is required' using errcode = '22023';
  end if;

  if split_part(v_clean_path, '/', 1) <> target_organization_id::text then
    raise exception 'Document storage path must be scoped to the active organization' using errcode = '42501';
  end if;

  if not exists (
    select 1 from storage.objects
    where bucket_id = 'gts-customer-auth-docs'
      and name = v_clean_path
  ) then
    raise exception 'Uploaded file object not found in private customer authorization storage' using errcode = '23503';
  end if;

  select coalesce(max(revision_number), 0) + 1 into v_next_rev
  from public.gts_os_customer_auth_docs
  where organization_id = target_organization_id
    and doc_type = v_clean_type
    and (
      (v_resolved_est_id is not null and estimate_id = v_resolved_est_id)
      or (v_resolved_proj_id is not null and project_id = v_resolved_proj_id)
    );

  insert into public.gts_os_customer_auth_docs (
    organization_id, estimate_id, project_id, doc_type, po_number, contract_ref,
    date_received, revision_number, object_path, file_name, byte_size, sha256_hex,
    notes, is_accepted_record, uploaded_by, idempotency_key
  ) values (
    target_organization_id, v_resolved_est_id, v_resolved_proj_id, v_clean_type,
    trim(coalesce(target_po_number, '')), trim(coalesce(target_contract_ref, '')),
    coalesce(target_date_received, current_date), v_next_rev, v_clean_path, v_clean_name,
    target_byte_size, v_clean_sha, trim(coalesce(target_notes, '')), true, v_uid, v_clean_key
  )
  returning * into v_inserted;

  insert into public.gts_field_audit_events (organization_id, entity_type, entity_id, actor_user_id, action, details)
  values (
    target_organization_id, 'customer_auth_doc', v_inserted.id, v_uid, 'customer_auth_doc_registered',
    jsonb_build_object(
      'estimate_id', v_resolved_est_id,
      'project_id', v_resolved_proj_id,
      'doc_type', v_clean_type,
      'revision_number', v_next_rev,
      'file_name', v_clean_name,
      'sha256_hex', v_clean_sha
    )
  );

  return jsonb_build_object('idempotent_replay', false, 'document', to_jsonb(v_inserted));
end;
$$;

revoke all on function public.gts_os_register_customer_auth_doc(uuid, uuid, uuid, text, text, text, date, text, text, bigint, text, text, text) from public, anon;
grant execute on function public.gts_os_register_customer_auth_doc(uuid, uuid, uuid, text, text, text, date, text, text, bigint, text, text, text) to authenticated;
