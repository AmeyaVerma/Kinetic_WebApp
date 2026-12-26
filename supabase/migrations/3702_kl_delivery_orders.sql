-- A second run stops here and changes nothing; 3702_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3702 and signature = '(done)') then raise exception '3702 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3702 Delivery orders for Kinetic FREIGHT imports (E2: S4; audit F187). The page RKS has: rks_delivery_orders, "line is paid" and Remind open by the switch delivery_orders.
-- The release keeps its one rule (_rks_do_block_reason, 3522); the list only adds, for Kinetic, two facts read from that same reason: the agent's confirmation is waited for,
-- and Prepaid or Collect is not chosen; and it holds every open import. RKS gets the very same answer as before; Fedrex is refused as before.
create or replace function pg_temp.swap(p_mig int, p_fn text, p_old text, p_new text, p_times int default 1) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int := (length(d) - length(replace(d, p_old, ''))) / length(p_old);
begin
  if n <> p_times then raise exception '%: % is not as expected (% times, not %) near: %', p_mig, p_fn, n, p_times, left(p_old, 80); end if;
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  execute replace(d, p_old, p_new);
end $s$;
select pg_temp.swap(3702, 'public.rks_delivery_orders()', 'not public.is_rks_tenant(v_t)', $n$not public.feature_on(v_t, 'delivery_orders')$n$);
select pg_temp.swap(3702, 'public.rks_delivery_orders()', $o$'on_hold', f.on_hold, 'hold_reason', f.hold_reason) order by$o$,
  $n$'on_hold', f.on_hold, 'hold_reason', f.hold_reason)
      || case when public.kl_tenant(v_t) then jsonb_build_object('agent_wait', w.why like '%confirmation of collection is not marked%', 'no_terms', w.why like '%not marked Prepaid or Collect%') else '{}'::jsonb end order by$n$);
-- Kinetic has a handful of freight imports: every open one stands on the page, not only those within 10 days of arrival
select pg_temp.swap(3702, 'public.rks_delivery_orders()', '<= v_day + 10 or d.started is not null)', '<= v_day + 10 or d.started is not null or public.kl_tenant(v_t))');
select pg_temp.swap(3702, 'public.rks_line_paid_set(uuid,date,boolean)', 'not public.is_rks_tenant(v_t)', $n$not public.feature_on(v_t, 'delivery_orders')$n$);
select pg_temp.swap(3702, 'public.rks_do_remind(uuid,text)', 'not public.is_rks_tenant(v_t)', $n$not public.feature_on(v_t, 'delivery_orders')$n$);

insert into public._functions_before (migration, signature, body) values (3702, '(done)', 'select 1');
notify pgrst, 'reload schema';
