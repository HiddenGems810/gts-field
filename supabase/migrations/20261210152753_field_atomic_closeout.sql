-- Close the Field record and complete its work order in the same transaction.
-- Existing Field guards and caller RLS still govern both writes.
create function gts_field_private.complete_work_order_at_closeout()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  update public.gts_field_work_orders
  set status = 'complete'
  where id = new.work_order_id
    and organization_id = new.organization_id
    and status = 'active';

  if not found then
    raise exception 'Closeout requires an active work order' using errcode = '23514';
  end if;
  return new;
end;
$$;

create function gts_field_private.require_closed_record_for_completion()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if new.status = 'complete'
     and (tg_op = 'INSERT' or old.status is distinct from new.status)
     and not exists (
       select 1 from public.gts_field_records r
       where r.work_order_id = new.id
         and r.organization_id = new.organization_id
         and r.phase = 'closed'
     ) then
    raise exception 'Completing a work order requires a closed field record' using errcode = '23514';
  end if;
  return new;
end;
$$;

revoke all on function gts_field_private.complete_work_order_at_closeout() from public, anon, authenticated;
revoke all on function gts_field_private.require_closed_record_for_completion() from public, anon, authenticated;

create trigger gts_field_records_complete_work_order
after update of phase on public.gts_field_records
for each row when (old.phase = 'approved' and new.phase = 'closed')
execute function gts_field_private.complete_work_order_at_closeout();

create trigger gts_field_work_orders_require_closed_record
before insert or update of status on public.gts_field_work_orders
for each row execute function gts_field_private.require_closed_record_for_completion();
