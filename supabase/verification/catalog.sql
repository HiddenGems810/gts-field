-- Run this read-only query on the target and a clean baseline with the same
-- PostgreSQL major version and search_path. Compare by object_key. A difference
-- requires review. Fingerprints contain no row data or object definitions.
with
api_roles(role_name) as (
  values ('anon'::name), ('authenticated'::name), ('service_role'::name)
),
app_relations as (
  select c.*, n.nspname, format('%I.%I', n.nspname, c.relname) as relation_key
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
    and (
      (n.nspname = 'public' and c.relname ~ '^gts_(field|os)_')
      or n.nspname = 'gts_field_private'
    )
),
policy_relations as (
  select oid, relation_key from app_relations
  union all
  select c.oid, format('%I.%I', n.nspname, c.relname)
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'storage' and c.relname in ('buckets', 'objects')
),
app_functions as (
  select p.*, format('%I.%I(%s)', n.nspname, p.proname,
    pg_catalog.pg_get_function_identity_arguments(p.oid)) as function_key
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where p.prokind in ('f', 'p', 'w')
    and (
      (n.nspname = 'public' and p.proname ~ '^gts_(field|os)_')
      or n.nspname = 'gts_field_private'
    )
),
catalog as (
  select 'schema/' || n.nspname as object_key,
    jsonb_build_array(
      exists (
        select 1 from pg_catalog.aclexplode(coalesce(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) acl
        where acl.grantee = 0 and acl.privilege_type = 'USAGE'
      ),
      (
        select jsonb_object_agg(role_name, jsonb_build_array(
          pg_catalog.has_schema_privilege(role_name, n.oid, 'USAGE'),
          pg_catalog.has_schema_privilege(role_name, n.oid, 'CREATE')
        ))
        from api_roles
      )
    ) as properties
  from pg_catalog.pg_namespace n
  where n.nspname in ('gts_field_private', 'public', 'storage')

  union all
  select 'relation/' || r.relation_key,
    jsonb_build_array(r.relkind, r.relpersistence, r.relrowsecurity, r.relforcerowsecurity,
      r.relreplident, to_jsonb(r.reloptions),
      case when r.relkind in ('v', 'm') then pg_catalog.pg_get_viewdef(r.oid, false) end,
      case when r.relkind = 'p' then pg_catalog.pg_get_partkeydef(r.oid) end,
      case when r.relispartition then pg_catalog.pg_get_expr(r.relpartbound, r.oid) end
    )
  from app_relations r

  union all
  select 'relation/storage.' || c.relname,
    jsonb_build_array(c.relkind, c.relrowsecurity, c.relforcerowsecurity)
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'storage' and c.relname in ('buckets', 'objects')

  union all
  select 'grants/' || r.relation_key,
    jsonb_build_array(
      (
        select jsonb_agg(acl.privilege_type order by acl.privilege_type)
        from pg_catalog.aclexplode(coalesce(c.relacl, pg_catalog.acldefault('r', c.relowner))) acl
        where acl.grantee = 0
      ),
      (
        select jsonb_object_agg(roles.role_name, (
          select jsonb_object_agg(privilege, pg_catalog.has_table_privilege(roles.role_name, c.oid, privilege))
          from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) privilege
        ))
        from api_roles roles
      )
    )
  from policy_relations r
  join pg_catalog.pg_class c on c.oid = r.oid
  where c.relkind <> 'S'

  union all
  select 'sequence/' || r.relation_key,
    jsonb_build_array(
      s.seqtypid::regtype::text, s.seqstart, s.seqincrement, s.seqmax, s.seqmin, s.seqcache, s.seqcycle,
      (
        select jsonb_object_agg(roles.role_name, (
          select jsonb_object_agg(privilege, pg_catalog.has_sequence_privilege(roles.role_name, r.oid, privilege))
          from unnest(array['USAGE', 'SELECT', 'UPDATE']) privilege
        ))
        from api_roles roles
      )
    )
  from app_relations r
  join pg_catalog.pg_sequence s on s.seqrelid = r.oid

  union all
  select 'column/' || r.relation_key || '/' || quote_ident(a.attname),
    jsonb_build_array(
      pg_catalog.format_type(a.atttypid, a.atttypmod), a.attnotnull, a.attidentity, a.attgenerated,
      pg_catalog.pg_get_expr(d.adbin, d.adrelid), a.attcollation::regcollation::text,
      (
        select jsonb_agg(acl.privilege_type order by acl.privilege_type)
        from pg_catalog.aclexplode(a.attacl) acl
        where acl.grantee = 0
      ),
      (
        select jsonb_object_agg(roles.role_name, (
          select jsonb_object_agg(privilege, pg_catalog.has_column_privilege(roles.role_name, r.oid, a.attnum, privilege))
          from unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES']) privilege
        ))
        from api_roles roles
      )
    )
  from app_relations r
  join pg_catalog.pg_attribute a on a.attrelid = r.oid and a.attnum > 0 and not a.attisdropped
  left join pg_catalog.pg_attrdef d on d.adrelid = r.oid and d.adnum = a.attnum
  where r.relkind <> 'S'

  union all
  select 'constraint/' || r.relation_key || '/' || quote_ident(c.conname),
    jsonb_build_array(pg_catalog.pg_get_constraintdef(c.oid, false), c.convalidated,
      c.conislocal, c.connoinherit)
  from app_relations r
  join pg_catalog.pg_constraint c on c.conrelid = r.oid

  union all
  select 'index/' || r.relation_key || '/' || quote_ident(c.relname),
    jsonb_build_array(pg_catalog.pg_get_indexdef(i.indexrelid), i.indisvalid, i.indisready, i.indislive)
  from app_relations r
  join pg_catalog.pg_index i on i.indrelid = r.oid
  join pg_catalog.pg_class c on c.oid = i.indexrelid

  union all
  select 'function/' || p.function_key,
    jsonb_build_array(pg_catalog.pg_get_functiondef(p.oid),
      exists (
        select 1 from pg_catalog.aclexplode(coalesce(p.proacl, pg_catalog.acldefault('f', p.proowner))) acl
        where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
      ),
      (
        select jsonb_object_agg(role_name, pg_catalog.has_function_privilege(role_name, p.oid, 'EXECUTE'))
        from api_roles
      )
    )
  from app_functions p

  union all
  select 'trigger/' || r.relation_key || '/' || quote_ident(t.tgname),
    jsonb_build_array(pg_catalog.pg_get_triggerdef(t.oid, false), t.tgenabled)
  from policy_relations r
  join pg_catalog.pg_trigger t on t.tgrelid = r.oid
  where not t.tgisinternal

  union all
  select 'policy/' || r.relation_key || '/' || quote_ident(p.polname),
    jsonb_build_array(p.polcmd, p.polpermissive, pg_catalog.pg_get_expr(p.polqual, p.polrelid),
      pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid),
      (
        select jsonb_agg(role_name order by role_name)
        from (
          select case when ids.role_oid = 0 then 'PUBLIC' else pg_catalog.pg_get_userbyid(ids.role_oid)::text end as role_name
          from unnest(p.polroles) ids(role_oid)
        ) policy_roles
      )
    )
  from policy_relations r
  join pg_catalog.pg_policy p on p.polrelid = r.oid

  union all
  select 'bucket/' || id,
    jsonb_build_array(public, file_size_limit, array(select unnest(allowed_mime_types) order by 1))
  from storage.buckets
  where id like 'gts-field-%' or id like 'gts-os-%'

  union all
  select 'publication/' || quote_ident(p.pubname),
    jsonb_build_array(p.puballtables, p.pubinsert, p.pubupdate, p.pubdelete, p.pubtruncate, p.pubviaroot)
  from pg_catalog.pg_publication p
  where p.pubname = 'supabase_realtime'
    or exists (
      select 1 from pg_catalog.pg_publication_tables t
      join app_relations r on r.nspname = t.schemaname and r.relname = t.tablename
      where t.pubname = p.pubname
    )

  union all
  select 'publication_member/' || quote_ident(p.pubname) || '/' || r.relation_key,
    jsonb_build_array(p.attnames, p.rowfilter)
  from pg_catalog.pg_publication_tables p
  join app_relations r on r.nspname = p.schemaname and r.relname = p.tablename
)
select object_key, md5(properties::text) as fingerprint
from catalog
order by object_key collate "C";
