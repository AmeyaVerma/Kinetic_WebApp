-- A second run stops here and changes nothing; 3648_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3648 and signature = '(done)') then raise exception '3648 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3648 Rates missing: the reminder for Admins at Kinetic too (B7), by the switch rates_missing. RKS gets what it got, with kind = freight.
--   NVOCC: sell (the ocean freight), slot cost (typed, or a slot invoice in) and Prepaid or Collect; open bookings only, not on hold. Admins only: staff are refused, so they learn nothing about buy.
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

do $m$
declare d text := pg_get_functiondef('public.rks_rates_missing()'::regprocedure); i int; p text[] := array[
  $a$missing text[])$a$, $b$missing text[], kind text)$b$,
  $a$not public.is_rks_tenant(v_t) then$a$, $b$not public.feature_on(v_t, 'rates_missing') then$b$,
  $a$case when not x.t then 'MBL freight terms' end], null)$a$, $b$case when not x.t then 'MBL freight terms' end], null), 'freight'::text$b$,
  $a$   where not (x.b and x.s and x.t) order by x.eta nulls last, x.ref;$a$, $b$   where not (x.b and x.s and x.t)
  union all
  select n.id, n.booking_ref::text, n.booking_party_name::text, n.direction::text, public.kl_local_date(n.eta), not n.b, not n.s, not n.t, array_remove(array[case when not n.b then 'Slot cost' end, case when not n.s then 'Sell' end, case when not n.t then 'Prepaid or Collect' end], null), 'nvocc'::text
    from (select b.*, public._freight_terms(b.freight_terms) is not null t, coalesce((public.kl_booking_ocean_freight(b.id)).amount, 0) > 0 or exists (select 1 from public.booking_charges c where c.booking_id = b.id and c.type = 'sell' and c.charge_name ilike '%ocean freight%' and c.amount > 0) s,
                 exists (select 1 from public.kl_booking_slot_costs k where k.booking_id = b.id and k.rate > 0) or exists (select 1 from public.booking_charges c where c.booking_id = b.id and c.type = 'buy' and public._kl_cost_part(c.charge_name) = 'slot' and c.amount > 0)
                   or exists (select 1 from public.sales_purchase_docs d where d.booking_id = b.id and d.tenant_id = v_t and d.kind in ('slot', 'freight') and d.confirmed_at is not null and d.removed_at is null) b
            from public.bookings b
           where public.kl_tenant(v_t) and b.tenant_id = v_t and b.module = 'nvocc' and not coalesce(b.is_test, false) and not coalesce(b.cancelled, false) and not coalesce(b.voided, false) and not (b.hold_reason is not null and b.workflow_status = 'Hold')
             and b.direction in ('Import', 'Export') and not exists (select 1 from public.booking_milestones m where m.booking_id = b.id and m.key = 'lc_close' and m.completed_at is not null)) n
   where not (n.b and n.s and n.t)
   order by 5 nulls last, 2;$b$];
begin
  insert into public._functions_before (migration, signature, body) values (3648, 'rates', d);
  for i in 1 .. array_length(p, 1) / 2 loop
    if (length(d) - length(replace(d, p[2 * i - 1], ''))) / length(p[2 * i - 1]) <> 1 then raise exception '3648: public.rks_rates_missing() is not as expected near: %', left(p[2 * i - 1], 60); end if;
    d := replace(d, p[2 * i - 1], p[2 * i]);
  end loop;
  drop function public.rks_rates_missing();
  execute d;
end $m$;
revoke all on function public.rks_rates_missing() from public, anon;
grant execute on function public.rks_rates_missing() to authenticated, service_role;

insert into public._functions_before (migration, signature, body) values (3648, '(done)', 'select 1');
notify pgrst, 'reload schema';
