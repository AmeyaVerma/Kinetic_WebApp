-- The company switches in the database (SQL 3620). On a local copy with every migration; nothing is kept.
--   psql -h /var/run/postgresql -d <copy> -X -v ON_ERROR_STOP=1 -f tests/access/features-db.sql
\set QUIET 1
\pset tuples_only on
begin;
do $$ declare rks uuid; kin uuid; fdx uuid; u uuid; portal uuid; got text[]; k text; n int; before text; after text;
begin
  select id into strict rks from public.tenants where company_kind = 'rks';
  select id into strict kin from public.tenants where company_kind = 'kinetic';
  select id into strict fdx from public.tenants where company_kind = 'fedrex';
  -- the one that must never change
  if public.is_rks_tenant(kin) or public.is_rks_tenant(fdx) or public._rks_tenant(kin) or public._rks_tenant(fdx) or not public.is_rks_tenant(rks) or not public._rks_tenant(rks) or public.is_rks_tenant(null) then
    raise exception 'is_rks_tenant must be true for RKS and for nobody else'; end if;
  raise notice 'ok is_rks_tenant: RKS only';
  -- the list per company
  for k in select key from public.kl_settings where tenant_id = kin and updated_by = 'migration 3620' order by key loop
    if not public.feature_on(rks, k) then raise exception '% is off for RKS', k; end if;
    if public.feature_on(fdx, k) then raise exception '% is on for Fedrex', k; end if;
    raise notice 'switch % rks on, kinetic %, fedrex off', rpad(k, 24), case when public.feature_on(kin, k) then 'on' else 'off' end;
  end loop;
  if exists (select 1 from public.kl_settings where tenant_id = fdx) then raise exception 'Fedrex has settings'; end if;
  if public.feature_on(kin, 'no_such_key') or public.feature_on(null, 'salary') then raise exception 'an unknown key or company must be off'; end if;
  raise notice 'ok feature_on';
  -- my_features gives the same answers, as a person
  select m.user_id into strict u from public.memberships m join public.profiles p on p.id = m.user_id
   where m.role = 'admin' and p.status = 'Active' and exists (select 1 from public.memberships x where x.user_id = m.user_id and x.tenant_id = rks) and exists (select 1 from public.memberships x where x.user_id = m.user_id and x.tenant_id = fdx) and m.tenant_id = kin limit 1;
  update public.kl_settings set value = 'true' where tenant_id = kin and key = 'salary';
  update public.kl_settings set value = 'false' where tenant_id = kin and key = 'my_work'; -- one that is off, whatever is switched on by now
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true);
  update public.profiles set active_tenant_id = kin where id = u; perform set_config('app.auth_tenant_c', '', true); got := public.my_features();
  if '*' = any(got) or not 'salary' = any(got) or 'my_work' = any(got) or exists (select 1 from unnest(got) g where not public.feature_on(kin, g)) then raise exception 'Kinetic: %', got; end if;
  update public.profiles set active_tenant_id = rks where id = u; perform set_config('app.auth_tenant_c', '', true);
  if public.my_features() <> array['*'] then raise exception 'RKS: %', public.my_features(); end if;
  update public.profiles set active_tenant_id = fdx where id = u; perform set_config('app.auth_tenant_c', '', true);
  if public.my_features() <> '{}'::text[] then raise exception 'Fedrex: %', public.my_features(); end if;
  raise notice 'ok my_features: Kinetic its own, RKS all, Fedrex none';
  -- a portal login hears only of portal_ switches
  select m.user_id into strict portal from public.memberships m where m.tenant_id = kin and m.role not in ('admin', 'customer', 'agent') order by m.user_id limit 1;
  set local session_replication_role = replica; -- the copy has no portal login, so one person is made one for this test
  update public.memberships set role = 'customer' where user_id = portal and tenant_id = kin; update public.profiles set role = 'customer', active_tenant_id = kin where id = portal;
  set local session_replication_role = origin;
  update public.kl_settings set value = 'true' where tenant_id = kin and key = 'portal_money_roles';
  perform set_config('request.jwt.claims', json_build_object('sub', portal, 'role', 'authenticated')::text, true); perform set_config('app.auth_tenant_c', '', true); perform set_config('app.auth_role_c', '', true);
  if public.is_staff() or public.my_features() <> array['portal_money_roles'] then raise exception 'portal: %', public.my_features(); end if;
  raise notice 'ok portal login: only portal_ switches';
  if has_function_privilege('anon', 'public.my_features()', 'execute') or has_function_privilege('anon', 'public.feature_on(uuid,text)', 'execute') then raise exception 'not signed in, but may ask'; end if;
  raise notice 'ok not signed in: refused';
  -- renaming RKS changes nothing
  perform set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true); perform set_config('app.auth_role_c', '', true);
  update public.profiles set active_tenant_id = rks where id = u; perform set_config('app.auth_tenant_c', '', true);
  select string_agg(public.is_rks_tenant(id)::text || public._rks_tenant(id)::text || public.fin_kind(id), ',' order by id) || public.data_use_pending(u, 'x')::text || (select count(*) from public.company_chooser_counts()) into before from public.tenants;
  update public.tenants set name = 'Another Name' where id = rks;
  select string_agg(public.is_rks_tenant(id)::text || public._rks_tenant(id)::text || public.fin_kind(id), ',' order by id) || public.data_use_pending(u, 'x')::text || (select count(*) from public.company_chooser_counts()) into after from public.tenants;
  if before is distinct from after then raise exception 'renaming RKS changed an answer: % / %', before, after; end if;
  perform public._require_rks_admin();
  select count(*) into n from pg_proc p where pronamespace = 'public'::regnamespace and prosrc ~* 'name ilike ''rks';
  if n > 0 then raise exception '% functions still read the name RKS', n; end if;
  raise notice 'ok renaming RKS changes nothing';
end $$;
rollback;
