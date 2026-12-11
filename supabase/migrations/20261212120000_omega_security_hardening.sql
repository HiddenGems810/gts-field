-- GTS OS — Project Omega Final Security Hardening Migration
-- 1. Revoke anonymous & PUBLIC execute on Supabase-provisioned `public.rls_auto_enable()` if present
--    (resolves the 1 anonymous SECURITY DEFINER advisor finding on soyispnlyjaudagosvcv).
-- 2. Assert every `public.gts_*` SECURITY DEFINER business RPC has `anon` execute revoked
--    and `search_path` explicitly pinned to `''`.
-- 100% additive, idempotent, zero impact on legitimate authenticated business RPCs.

do $$
declare
  fn record;
begin
  -- 1. Lock down public.rls_auto_enable() if present (event trigger helper; anon never needs execute)
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'rls_auto_enable'
  loop
    execute format('revoke all on function %s from public, anon, authenticated', fn.sig);
  end loop;

  -- 2. Defense-in-depth sweep across all public.gts_* SECURITY DEFINER RPCs
  for fn in
    select p.oid::regprocedure as sig
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname like 'gts_%'
      and p.prosecdef = true
  loop
    execute format('revoke all on function %s from public, anon', fn.sig);
    execute format('alter function %s set search_path = ''''', fn.sig);
  end loop;
end;
$$;
