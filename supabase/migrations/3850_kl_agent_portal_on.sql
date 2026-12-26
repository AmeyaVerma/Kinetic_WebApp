-- A second run stops here and changes nothing; 3850_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3850 and signature = '(done)') then raise exception '3850 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3850 (26 Dec 2026): the agent portal starts at Kinetic. After 3844, and only once the new web app and the two server functions (portal-login-create, portal-download) are live.
-- It stops if the files before it have not all been run. It makes no login: an Admin does that on the agent's page.
do $x$
declare v text; n int;
begin
  select string_agg(x.m::text, ', ' order by x.m) into v from unnest(array[3830, 3840, 3841, 3842, 3843, 3844]) x(m)
   where not exists (select 1 from public._functions_before b where b.migration = x.m and b.signature = '(done)');
  if v is not null then raise exception '3850: run these files first: %. Nothing was changed.', v; end if;
  -- the value of now, as the line that puts it back (3850_undo.sql)
  insert into public._functions_before (migration, signature, body)
  select 3850, 'kl_settings ' || s.key, format('update public.kl_settings set value = %L::jsonb, updated_by = %L where tenant_id = %L and key = %L', s.value, s.updated_by, s.tenant_id, s.key)
    from public.kl_settings s join public.tenants t on t.id = s.tenant_id where t.company_kind = 'kinetic' and s.key = 'agent_portal';
  update public.kl_settings s set value = 'true'::jsonb, updated_by = 'migration 3850' from public.tenants t where t.id = s.tenant_id and t.company_kind = 'kinetic' and s.key = 'agent_portal';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '3850: expected 1 switch, found %', n; end if;
end $x$;
insert into public._functions_before (migration, signature, body) values (3850, '(done)', 'select 1');
notify pgrst, 'reload schema';
