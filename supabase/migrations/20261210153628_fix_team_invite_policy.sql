-- Keep the duplicate check out of the invite table's own RLS policy expansion.
create function gts_field_private.can_record_invite(
  target_organization_id uuid,
  invited_email text,
  invited_role text
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when gts_field_private.can_invite(target_organization_id, invited_role) then
      not exists (
        select 1
        from public.gts_field_invites as pending
        where pending.organization_id = target_organization_id
          and lower(pending.email) = lower(invited_email)
          and pending.accepted_at is null
          and pending.expires_at > now()
      )
    else false
  end;
$$;

revoke all on function gts_field_private.can_record_invite(uuid, text, text)
  from public, anon;
grant execute on function gts_field_private.can_record_invite(uuid, text, text)
  to authenticated;

alter policy gts_field_invites_create on public.gts_field_invites
  with check (
    (select gts_field_private.can_record_invite(organization_id, email, role))
    and invited_by = (select auth.uid())
    and accepted_at is null
  );
