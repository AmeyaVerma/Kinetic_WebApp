-- A second run stops here and changes nothing; 3730_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3730 and signature = '(done)') then raise exception '3730 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3730 (joining round two): the weekly check and the morning summary read the same unsettled agents as the screens. 3626 made its copy of kl_agents_unsettled before
-- 3652 added the agents that had bookings last month and no agreement; the copy is made again here, and both reports get words for that state. Run after 3626, 3629 and 3652.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
do $clone$ declare d text := pg_get_functiondef('public.kl_agents_unsettled(uuid)'::regprocedure); n text; begin
  if position('''no agreement''' in d) = 0 then raise exception '3730: run 3652 first'; end if;
  n := replace(replace(replace(d, 'public.kl_agents_unsettled(p_agent uuid DEFAULT NULL::uuid)', 'public._kl_agents_unsettled(p_tenant uuid, p_agent uuid DEFAULT NULL::uuid)'), 'v_ten uuid := public.auth_tenant_id()', 'v_ten uuid := p_tenant'), ' or not public.kl_sees_profit() then return;', ' then return;');
  if length(n) - length(d) <> length('_') + length('p_tenant uuid, ') + length('p_tenant') - length('public.auth_tenant_id()') - length(' or not public.kl_sees_profit()') then raise exception '3730: kl_agents_unsettled is not as expected'; end if;
  insert into public._functions_before (migration, signature, body) values (3730, 'public._kl_agents_unsettled(uuid,uuid)', pg_get_functiondef('public._kl_agents_unsettled(uuid,uuid)'::regprocedure));
  execute n;
end $clone$;
select pg_temp.swap(3730, 'public._kl_chk_money(uuid,date)', $a$when 'draft' then ': the statement is not sent' else$a$, $b$when 'draft' then ': the statement is not sent' when 'no agreement' then ': it had bookings but no agreement, so no statement can be made' else$b$);
select pg_temp.swap(3730, 'public._kl_mng_accounts(uuid,date)', $a$when 'draft' then ': the statement is not sent' else$a$, $b$when 'draft' then ': the statement is not sent' when 'no agreement' then ': it had bookings but no agreement, so no statement can be made' else$b$);

insert into public._functions_before (migration, signature, body) values (3730, '(done)', 'select 1');
notify pgrst, 'reload schema';
