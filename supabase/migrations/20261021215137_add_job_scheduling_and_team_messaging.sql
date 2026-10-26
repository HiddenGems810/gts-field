alter table public.gts_field_work_orders
  add column if not exists scheduled_for date;

create index if not exists gts_field_work_orders_schedule
  on public.gts_field_work_orders (organization_id, scheduled_for)
  where status = 'active';

create table public.gts_field_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.gts_field_organizations(id),
  sender_id uuid not null default auth.uid() references auth.users(id),
  recipient_id uuid not null references auth.users(id),
  body text not null check (length(trim(body)) between 1 and 2000),
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);

create index gts_field_messages_sender on public.gts_field_messages (organization_id, sender_id, created_at desc);
create index gts_field_messages_recipient on public.gts_field_messages (organization_id, recipient_id, created_at desc);

create or replace function gts_field_private.can_message_member(target_organization_id uuid, target_recipient_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select target_recipient_id <> (select auth.uid())
    and exists (
      select 1 from public.gts_field_members m
      where m.organization_id = target_organization_id
        and m.user_id = (select auth.uid())
        and m.active
    )
    and exists (
      select 1 from public.gts_field_members m
      where m.organization_id = target_organization_id
        and m.user_id = target_recipient_id
        and m.active
    );
$$;

alter table public.gts_field_messages enable row level security;
revoke all on public.gts_field_messages from public, anon;
grant select, insert on public.gts_field_messages to authenticated;

drop policy gts_field_members_read on public.gts_field_members;
create policy gts_field_members_read on public.gts_field_members
  for select to authenticated using ((select gts_field_private.is_member(organization_id)) and active);

create policy gts_field_messages_read on public.gts_field_messages
  for select to authenticated using (
    (select gts_field_private.is_member(organization_id))
    and (sender_id = (select auth.uid()) or recipient_id = (select auth.uid()))
  );
create policy gts_field_messages_create on public.gts_field_messages
  for insert to authenticated with check (
    sender_id = (select auth.uid())
    and (select gts_field_private.can_message_member(organization_id, recipient_id))
  );

revoke all on function gts_field_private.can_message_member(uuid, uuid) from public, anon, authenticated;
grant execute on function gts_field_private.can_message_member(uuid, uuid) to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'gts_field_work_orders'
     ) then
    execute 'alter publication supabase_realtime add table public.gts_field_work_orders';
  end if;
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'gts_field_messages'
     ) then
    execute 'alter publication supabase_realtime add table public.gts_field_messages';
  end if;
end;
$$;
