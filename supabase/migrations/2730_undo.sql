-- undo 2730: put the original bodies back (same signature, so every rule that uses them keeps working) and remove the cache.
do $$
begin
  execute replace(pg_get_functiondef('public._auth_tenant_id_raw()'::regprocedure), 'FUNCTION public._auth_tenant_id_raw()', 'FUNCTION public.auth_tenant_id()');
  execute replace(pg_get_functiondef('public._auth_role_raw()'::regprocedure), 'FUNCTION public._auth_role_raw()', 'FUNCTION public.auth_role()');
end $$;
do $$
declare t text;
begin
  foreach t in array array['profiles','memberships','tenants','portal_accounts','data_use_acceptances'] loop
    execute format('drop trigger if exists zz_auth_cache_clear on public.%I', t);
  end loop;
end $$;
drop function if exists public._auth_cache_clear();
drop function if exists public._auth_cache_key();
drop function if exists public._auth_tenant_id_raw();
drop function if exists public._auth_role_raw();
