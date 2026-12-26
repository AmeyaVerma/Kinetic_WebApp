-- A second run stops here and changes nothing; 3642_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3642 and signature = '(done)') then raise exception '3642 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3642 Kinetic freight profit by the RKS rule (B2), by the switch freight_profit. RKS and Fedrex get what they got.
--   Collect: all sales invoices less all line invoices. Prepaid: ocean freight sell less buy, plus locals. Something missing: 'Not complete', in no total.
--   The branch of 3360/3361 is opened by its own switch in place of 'is this RKS'; with it, profit is for Admins only at that company too.
--   fin_rate: a day without a rate takes the last rate before it, as at RKS, so a dollar figure is not left out.
create or replace function pg_temp.swap(p_mig int, p_fn text, variadic p text[]) returns void language plpgsql as $s$
declare d text := pg_get_functiondef(p_fn::regprocedure); n int; i int; -- pairs: the text as it stands (exactly once), the text in its place
begin
  insert into public._functions_before (migration, signature, body) values (p_mig, p_fn, d) on conflict do nothing;
  for i in 1 .. array_length(p, 1) / 2 loop
    n := (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]);
    if n <> 1 then raise exception '%: % is not as expected (% times) near: %', p_mig, p_fn, n, left(p[2 * i - 1], 80); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  execute d;
end $s$;

select pg_temp.swap(3642, 'public._fin_lines(uuid[])',
  $a$where not public.is_rks_tenant(t)),$a$, $b$where not public.feature_on(t, 'freight_profit')),$b$,
  $a$where t.id = any(p_tenants) and public.is_rks_tenant(t.id) and (k.kind$a$, $b$where t.id = any(p_tenants) and public.feature_on(t.id, 'freight_profit') and (k.kind$b$,
  $a$where t.id = any(p_tenants) and public.is_rks_tenant(t.id)),$a$, $b$where t.id = any(p_tenants) and public.feature_on(t.id, 'freight_profit')),$b$);
select pg_temp.swap(3642, 'public._fin_core_fin_booking_profit(text,date,date,uuid)',
  $a$public._rks_profit(t) p where public.is_rks_tenant(t))$a$, $b$public._rks_profit(t) p where public.feature_on(t, 'freight_profit'))$b$,
  $a$case when not public.is_rks_tenant(b.tenant_id) then$a$, $b$case when not public.feature_on(b.tenant_id, 'freight_profit') then$b$);
select pg_temp.swap(3642, 'public.profit_actual(date,date)', $a$if public.is_rks_tenant(v_t) then$a$, $b$if public.feature_on(v_t, 'freight_profit') then$b$);
select pg_temp.swap(3642, 'public.profit_by_shipment()',
  $a$where not public.is_rks_tenant(public.auth_tenant_id()) and$a$, $b$where not public.feature_on(public.auth_tenant_id(), 'freight_profit') and$b$,
  $a$and public.is_rks_tenant(public.auth_tenant_id())) t$a$, $b$and public.feature_on(public.auth_tenant_id(), 'freight_profit')) t$b$);
select pg_temp.swap(3642, 'public.rks_booking_profit(uuid)', $a$not public.is_rks_tenant(public.auth_tenant_id())$a$, $b$not coalesce(public.feature_on(public.auth_tenant_id(), 'freight_profit'), false)$b$);
select pg_temp.swap(3642, 'public.rks_customer_profit(uuid)', $a$if public.is_rks_tenant(public.auth_tenant_id()) then$a$, $b$if public.feature_on(public.auth_tenant_id(), 'freight_profit') then$b$);
select pg_temp.swap(3642, 'public._rks_profit_only_admin()', $a$if public.is_rks_tenant(public.auth_tenant_id()) and$a$, $b$if public.feature_on(public.auth_tenant_id(), 'freight_profit') and$b$);
select pg_temp.swap(3642, 'public.fin_rate(uuid,text,date)', $a$public.is_rks_tenant(p_tenant)$a$, $b$public.feature_on(p_tenant, 'freight_profit')$b$);

insert into public._functions_before (migration, signature, body) values (3642, '(done)', 'select 1');
notify pgrst, 'reload schema';
