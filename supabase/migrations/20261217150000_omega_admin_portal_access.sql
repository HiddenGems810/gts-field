-- ============================================================================
-- PROJECT OMEGA — ADMIN CLIENT PORTAL ACCESS (PREVIEW & CUSTOMER SWITCHER)
-- Additive Migration #24 (preserves Migrations #1–#23 untouched)
--   * Grants active organization administrators read access to /portal for any
--     customer in their organization without weakening external client portal
--     isolation (gts_os_client_portal_overview remains strictly customer-scoped).
-- ============================================================================

create or replace function public.gts_os_admin_portal_preview(
  target_customer_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_org_id uuid;
  v_cust_id uuid;
  v_customer jsonb;
  v_available_customers jsonb;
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

  select m.organization_id into v_org_id
  from public.gts_field_members m
  where m.user_id = v_uid
    and m.role = 'admin'
    and m.active = true
  limit 1;

  if v_org_id is null then
    raise exception 'Administrator access required to preview the Client Portal' using errcode = '42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'name', c.name
  ) order by c.name asc), '[]'::jsonb)
  into v_available_customers
  from public.gts_os_customers c
  where c.organization_id = v_org_id
    and c.status = 'active';

  if target_customer_id is not null then
    select c.id into v_cust_id
    from public.gts_os_customers c
    where c.id = target_customer_id
      and c.organization_id = v_org_id
    limit 1;
  end if;

  if v_cust_id is null then
    select c.id into v_cust_id
    from public.gts_os_customers c
    where c.organization_id = v_org_id
      and c.status = 'active'
    order by c.name asc
    limit 1;
  end if;

  if v_cust_id is null then
    raise exception 'No active customers exist in this organization yet' using errcode = 'P0002';
  end if;

  select jsonb_build_object(
    'id', c.id,
    'name', c.name,
    'contact_name', c.contact_name,
    'payment_terms', c.payment_terms,
    'restricted_locations', false
  ) into v_customer
  from public.gts_os_customers c
  where c.id = v_cust_id and c.organization_id = v_org_id;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'location_code', l.location_code,
    'label', l.label,
    'address', l.address
  ) order by l.location_code asc), '[]'::jsonb) into v_locations
  from public.gts_os_customer_locations l
  where l.organization_id = v_org_id
    and l.customer_id = v_cust_id
    and l.active = true;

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
  where p.organization_id = v_org_id
    and p.customer_id = v_cust_id;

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
  where e.organization_id = v_org_id
    and e.customer_id = v_cust_id
    and e.status <> 'draft';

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
  where i.organization_id = v_org_id
    and p.customer_id = v_cust_id
    and i.status <> 'draft';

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
  where d.organization_id = v_org_id
    and p.customer_id = v_cust_id
    and d.client_visible = true;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', s.id,
    'ticket_number', s.ticket_number,
    'title', s.title,
    'severity', s.severity,
    'status', s.status,
    'created_at', s.created_at
  ) order by s.created_at desc), '[]'::jsonb) into v_service_calls
  from public.gts_os_service_requests s
  where s.organization_id = v_org_id
    and s.customer_id = v_cust_id;

  return jsonb_build_object(
    'organization_id', v_org_id,
    'admin_preview', true,
    'available_customers', v_available_customers,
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

revoke all on function public.gts_os_admin_portal_preview(uuid) from public, anon;
grant execute on function public.gts_os_admin_portal_preview(uuid) to authenticated;
