-- Replace both placeholders, add this email to Supabase Auth first, then run as the database owner.
do $$
declare
  target_user_id uuid;
  target_organization_id uuid;
begin
  select id into target_user_id
  from auth.users
  where lower(email) = lower('replace-with-admin-email@example.com');

  if target_user_id is null then
    raise exception 'Create the first admin in Supabase Auth and replace the email placeholder before running this script';
  end if;

  select id into target_organization_id
  from public.gts_field_organizations
  where slug = 'gts';

  if target_organization_id is null then
    raise exception 'Apply the GTS Field workflow migration before running this script';
  end if;

  insert into public.gts_field_members (organization_id, user_id, role, display_name)
  values (target_organization_id, target_user_id, 'admin', 'Replace with administrator name')
  on conflict (organization_id, user_id) do nothing;
end;
$$;
