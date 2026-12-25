-- 2730: speed (Siddharth, 22 Dec: "speed up everything, optimise", "do it for everyone").
-- auth_tenant_id() and auth_role() are asked hundreds of times in one request (every access check, every row rule) and cost 1-3.5 ms each.
-- Now each is worked out once per request and kept for the rest of that request (transaction-local setting), keyed by the caller's
-- sign-in and company header, so a function that acts as several people in one transaction still gets the right answer for each.
-- Any change to profiles, memberships, tenants, portal_accounts or data_use_acceptances clears the kept answers at once.
-- The old bodies stay as _auth_tenant_id_raw() / _auth_role_raw(); undo: 2730_undo.sql.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.auth_tenant_id()'::regprocedure);
  d := replace(d, 'FUNCTION public.auth_tenant_id()', 'FUNCTION public._auth_tenant_id_raw()');
  if d !~ '_auth_tenant_id_raw' then raise exception 'auth_tenant_id not matched'; end if;
  execute d;
  d := pg_get_functiondef('public.auth_role()'::regprocedure);
  d := replace(d, 'FUNCTION public.auth_role()', 'FUNCTION public._auth_role_raw()');
  if d !~ '_auth_role_raw' then raise exception 'auth_role not matched'; end if;
  execute d;
end $$;
revoke execute on function public._auth_tenant_id_raw() from public, anon, authenticated;
revoke execute on function public._auth_role_raw() from public, anon, authenticated;

create or replace function public._auth_cache_key() returns text
language sql stable set search_path to 'public' as $$
  select coalesce(current_setting('request.jwt.claims', true), '') || chr(31) || coalesce(current_setting('request.headers', true), '') || chr(31) || current_user
$$;

create or replace function public.auth_tenant_id() returns uuid
language plpgsql stable security definer set search_path to 'public' as $$
declare k text := public._auth_cache_key(); c text := current_setting('app.auth_tenant_c', true); v uuid;
begin
  if c is not null and c <> '' and left(c, length(k) + 1) = k || chr(30) then
    return nullif(substr(c, length(k) + 2), '')::uuid;
  end if;
  v := public._auth_tenant_id_raw();
  perform set_config('app.auth_tenant_c', k || chr(30) || coalesce(v::text, ''), true);
  return v;
end $$;

create or replace function public.auth_role() returns text
language plpgsql stable security definer set search_path to 'public' as $$
declare k text := public._auth_cache_key(); c text := current_setting('app.auth_role_c', true); v text;
begin
  if c is not null and c <> '' and left(c, length(k) + 1) = k || chr(30) then
    return nullif(substr(c, length(k) + 2), '');
  end if;
  v := public._auth_role_raw();
  perform set_config('app.auth_role_c', k || chr(30) || coalesce(v, ''), true);
  return v;
end $$;

create or replace function public._auth_cache_clear() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  perform set_config('app.auth_tenant_c', '', true);
  perform set_config('app.auth_role_c', '', true);
  return null;
end $$;
revoke execute on function public._auth_cache_clear() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['profiles','memberships','tenants','portal_accounts','data_use_acceptances'] loop
    execute format('drop trigger if exists zz_auth_cache_clear on public.%I', t);
    execute format('create trigger zz_auth_cache_clear after insert or update or delete on public.%I for each statement execute function public._auth_cache_clear()', t);
  end loop;
end $$;
