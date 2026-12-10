-- Run only against a disposable local database with the GTS migrations applied.
begin;

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'closeout-pm@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'closeout-tech@example.test');
insert into public.gts_field_members (organization_id, user_id, display_name, role)
select id, '00000000-0000-4000-8000-000000000001'::uuid, 'Test manager', 'project_manager'
from public.gts_field_organizations where slug = 'gts'
union all
select id, '00000000-0000-4000-8000-000000000002'::uuid, 'Test technician', 'technician'
from public.gts_field_organizations where slug = 'gts';

-- Seed approved installations before testing closeout under the ordinary manager role.
alter table public.gts_field_work_orders disable trigger user;
alter table public.gts_field_records disable trigger user;
insert into public.gts_field_work_orders
  (id, organization_id, code, site_name, site_location, scope, assigned_to, status, created_by)
select fixture.id, o.id, fixture.code, 'Test site', 'Test location', 'Test scope',
  '00000000-0000-4000-8000-000000000002', fixture.status, '00000000-0000-4000-8000-000000000001'
from public.gts_field_organizations o
cross join (values
  ('00000000-0000-4000-8000-000000000011'::uuid, 'CLOSEOUT-A', 'active'),
  ('00000000-0000-4000-8000-000000000012'::uuid, 'CLOSEOUT-B', 'cancelled'),
  ('00000000-0000-4000-8000-000000000013'::uuid, 'CLOSEOUT-C', 'active')
) fixture(id, code, status)
where o.slug = 'gts';
insert into public.gts_field_records (organization_id, work_order_id, phase, created_by)
select organization_id, id, 'approved', '00000000-0000-4000-8000-000000000002'
from public.gts_field_work_orders
where id in ('00000000-0000-4000-8000-000000000011', '00000000-0000-4000-8000-000000000012');
alter table public.gts_field_work_orders enable trigger user;
alter table public.gts_field_records enable trigger user;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
declare
  active_order constant uuid := '00000000-0000-4000-8000-000000000011';
  cancelled_order constant uuid := '00000000-0000-4000-8000-000000000012';
  unreviewed_order constant uuid := '00000000-0000-4000-8000-000000000013';
begin
  update public.gts_field_records set phase = 'closed'
  where work_order_id = active_order and version = 1;
  if not found or not exists (
    select 1 from public.gts_field_records r join public.gts_field_work_orders w on w.id = r.work_order_id
    where w.id = active_order and r.phase = 'closed' and r.version = 2
      and r.closeout_snapshot is not null and w.status = 'complete'
  ) then
    raise exception 'A single closeout must close the record and complete its work order';
  end if;
  if 2 <> (
    select count(*) from public.gts_field_audit_events
    where work_order_id = active_order and action in ('closed', 'work_order_updated')
  ) then
    raise exception 'Closeout must preserve both audit events';
  end if;

  begin
    update public.gts_field_records set phase = 'closed' where work_order_id = cancelled_order;
    raise exception 'A cancelled work order must reject closeout';
  exception when check_violation then null;
  end;
  if not exists (
    select 1 from public.gts_field_records r join public.gts_field_work_orders w on w.id = r.work_order_id
    where w.id = cancelled_order and r.phase = 'approved' and r.version = 1
      and r.closeout_snapshot is null and w.status = 'cancelled'
  ) or exists (
    select 1 from public.gts_field_audit_events where work_order_id = cancelled_order and action = 'closed'
  ) then
    raise exception 'Failed closeout must preserve the prior record, order, and audit';
  end if;

  begin
    update public.gts_field_work_orders set status = 'complete' where id = unreviewed_order;
    raise exception 'Completion requires a closed field record';
  exception when check_violation then null;
  end;
end;
$$;


-- Exercise the same persisted workflow used by the field and review screens.
-- Storage rows stand in for uploads on this PostgreSQL-only test database.
do $$
declare
  manager constant uuid := '00000000-0000-4000-8000-000000000001';
  technician constant uuid := '00000000-0000-4000-8000-000000000002';
  order_id constant uuid := '00000000-0000-4000-8000-000000000014';
  plan_id constant uuid := '00000000-0000-4000-8000-000000000015';
  organization uuid;
  created_order public.gts_field_work_orders%rowtype;
  plan_path text;
  evidence_prefix text;
  installation public.gts_field_records%rowtype;
begin
  select id into strict organization from public.gts_field_organizations where slug = 'gts';

  insert into public.gts_field_work_orders
    (id, organization_id, code, site_name, site_location, scope, assigned_to, site_plan_required)
  values
    (order_id, organization, 'CLOSEOUT-LIFECYCLE', 'Training site', 'Test location', 'Install two cameras', technician, true)
  returning * into strict created_order;
  if created_order.status <> 'active' or created_order.created_by is distinct from manager
     or created_order.assigned_to is distinct from technician then
    raise exception 'Work-order creation must return the assigned technician and original manager';
  end if;

  plan_path := format('%s/%s/%s/plan.pdf', organization, order_id, plan_id);
  insert into storage.objects (bucket_id, name) values ('gts-field-site-plans', plan_path);
  insert into public.gts_field_site_plans
    (id, organization_id, work_order_id, revision, file_name, media_type, byte_size, object_path)
  values (plan_id, organization, order_id, '1', 'plan.pdf', 'application/pdf', 1024, plan_path);
  perform public.gts_field_approve_site_plan(plan_id);
  if not exists (
    select 1 from public.gts_field_site_plans
    where id = plan_id and status = 'approved' and approved_by = manager
  ) then
    raise exception 'The project manager must approve the plan for the assigned work order';
  end if;

  perform set_config('request.jwt.claim.sub', technician::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', technician, 'role', 'authenticated')::text, true);

  insert into public.gts_field_records (organization_id, work_order_id, checked, field_note)
  values (organization, order_id, array['coverage', 'mounting', 'labels', 'recording', 'handoff'], 'Initial installation and handoff complete.')
  returning * into strict installation;
  if installation.phase <> 'work' or installation.version <> 1
     or installation.created_by is distinct from technician then
    raise exception 'Starting field work must return the assigned technician and initial version';
  end if;

  evidence_prefix := format('%s/%s', organization, installation.id);
  insert into storage.objects (bucket_id, name) values
    ('gts-field-evidence', evidence_prefix || '/coverage.jpg'),
    ('gts-field-evidence', evidence_prefix || '/device.jpg');
  insert into public.gts_field_evidence
    (organization_id, field_record_id, kind, file_name, media_type, byte_size, object_path)
  values
    (organization, installation.id, 'coverage', 'coverage.jpg', 'image/jpeg', 1024, evidence_prefix || '/coverage.jpg'),
    (organization, installation.id, 'device', 'device.jpg', 'image/jpeg', 1024, evidence_prefix || '/device.jpg');

  update public.gts_field_records set phase = 'submitted', site_plan_id = plan_id
  where id = installation.id and version = 1
  returning * into strict installation;
  if installation.version <> 2 or installation.submitted_by is distinct from technician
     or installation.submitted_at is null or installation.site_plan_id is distinct from plan_id then
    raise exception 'Submission must persist the assigned technician and approved plan';
  end if;

  perform set_config('request.jwt.claim.sub', manager::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager, 'role', 'authenticated')::text, true);

  update public.gts_field_records set phase = 'changes-requested', manager_note = 'Confirm recorder playback after handoff.'
  where id = installation.id and version = 2
  returning * into strict installation;
  if installation.version <> 3 or installation.reviewed_by is distinct from manager
     or installation.reviewed_at is null then
    raise exception 'The correction must persist the project manager and advance the version';
  end if;

  perform set_config('request.jwt.claim.sub', technician::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', technician, 'role', 'authenticated')::text, true);

  update public.gts_field_records set phase = 'submitted', field_note = 'Recorder playback verified with the site contact.'
  where id = installation.id and version = 3
  returning * into strict installation;
  if installation.version <> 4 or installation.submitted_by is distinct from technician
     or installation.manager_note <> 'Confirm recorder playback after handoff.' then
    raise exception 'Resubmission must preserve the review note and identify the technician';
  end if;

  perform set_config('request.jwt.claim.sub', manager::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', manager, 'role', 'authenticated')::text, true);

  update public.gts_field_records set phase = 'approved'
  where id = installation.id and version = 4
  returning * into strict installation;
  if installation.version <> 5 or installation.reviewed_by is distinct from manager then
    raise exception 'Approval must persist the reviewing manager and advance the version';
  end if;

  update public.gts_field_records set phase = 'closed'
  where id = installation.id and version = 5
  returning * into strict installation;
  if installation.version <> 6 or installation.closed_at is null
     or installation.closeout_snapshot #>> '{record,field_note}' is distinct from 'Recorder playback verified with the site contact.'
     or installation.closeout_snapshot #>> '{record,closed_by}' is distinct from manager::text
     or installation.closeout_snapshot #>> '{site_plan,id}' is distinct from plan_id::text
     or jsonb_array_length(installation.closeout_snapshot -> 'evidence') is distinct from 2
     or not exists (select 1 from public.gts_field_work_orders where id = order_id and status = 'complete') then
    raise exception 'Closeout must preserve the corrected record, manager, site plan, evidence, and completed order';
  end if;

  if (
    select array_agg(action || ':' || actor_user_id::text order by (details ->> 'version')::integer)
    from public.gts_field_audit_events
    where field_record_id = installation.id
      and action in ('submitted', 'correction_requested', 'approved', 'closed')
  ) is distinct from array[
    'submitted:' || technician::text,
    'correction_requested:' || manager::text,
    'submitted:' || technician::text,
    'approved:' || manager::text,
    'closed:' || manager::text
  ] then
    raise exception 'Every review round and transition must retain its original actor and version';
  end if;
end;
$$;

rollback;
