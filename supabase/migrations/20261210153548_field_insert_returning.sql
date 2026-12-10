-- Authorize returned rows without re-reading the row being inserted.
-- Work-order visibility remains limited to its assigned technician and managers.
alter policy gts_field_work_orders_read on public.gts_field_work_orders
using (
  (select gts_field_private.is_member(organization_id))
  and (
    assigned_to = (select auth.uid())
    or (select gts_field_private.has_role(organization_id, array['project_manager', 'admin']))
  )
);

-- The parent lookup remains subject to work-order RLS and must match the
-- record's organization.
alter policy gts_field_records_read on public.gts_field_records
using (
  exists (
    select 1 from public.gts_field_work_orders w
    where w.id = gts_field_records.work_order_id
      and w.organization_id = gts_field_records.organization_id
  )
);
