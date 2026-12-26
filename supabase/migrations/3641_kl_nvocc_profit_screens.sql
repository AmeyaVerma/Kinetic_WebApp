-- A second run stops here and changes nothing; 3641_undo.sql opens it again. Run as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3641 and signature = '(done)') then raise exception '3641 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3641 The NVOCC profit of 3640 on Kinetic Home and in the Company report (B1). Both keep today's answer while the switch nv_profit is off.
--   kl_home_money       same name and columns. The month is worked out from 3640, in INR: only bookings with nothing missing, so the lines add up; the others are one line with their sales.
--   md_company_report   'profit' gains the NVOCC bookings (nv = true, with their parts), 'profit_kinds' says which kinds of booking the list covers, 'profit_month' holds the lines without a booking.
--                       The freight part opens with the switch freight_profit (3642). RKS gets exactly what it got.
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

select pg_temp.swap(3641, 'public.kl_home_money(date)', $a$  return query
  with bk as ($a$, $b$  if public.feature_on(public.auth_tenant_id(), 'nv_profit') then -- 3641
    return query
    with p as materialized (select * from public._kl_nv_profit(public.auth_tenant_id(), v_from, v_from)), k as materialized (select * from p where cardinality(p.missing) = 0),
    c as (select case when q.part in ('terminal', 'haulage', 'depot') then 'th' when q.part in ('slot', 'agent', 'port', 'repair', 'rebate') then q.part else 'other' end g, sum(q.inr) v
            from k cross join lateral jsonb_to_recordset(k.parts) q(side text, part text, inr numeric) where q.side = 'cost' group by 1
          union all select 'nb:' || k.booking_ref, k.cost from k where k.booking_id is null and k.cost <> 0)
    select 'month', x.line, case when x.o <> 11 then 'INR' end, x.amt, x.note from (
      select 1 o, 'Sell' line, coalesce((select sum(k.income) from k), 0) amt, 'Our invoices and what the agents collected for us, before GST'::text note
      union all select 1 + g.o, g.w, (select sum(c.v) from c where c.g = g.g), null from (values (1, 'slot', 'Slot cost'), (2, 'th', 'Terminal, haulage and depot'), (3, 'agent', 'Agents'' and ports'' share, commission'), (4, 'port', 'Port charges (our containers)'), (5, 'repair', 'Repairs'), (6, 'rebate', 'Rebate'), (7, 'other', 'Other costs')) g(o, g, w)
        where exists (select 1 from c where c.g = g.g)
      union all select 9, substr(c.g, 4), sum(c.v), 'Not part of one booking' from c where c.g like 'nb:%' group by 2
      union all select 10, 'Profit', coalesce((select sum(k.profit) from k), 0), (select count(*) from k where k.booking_id is not null) || ' of ' || (select count(*) from p where p.booking_id is not null) || ' bookings have nothing missing'
      union all select 11, 'Containers in the profit', sum(k.containers), null from k where k.booking_id is not null having sum(k.containers) > 0
      union all select 12, 'Not complete, not in the profit', sum(p.income), count(*) || case when count(*) = 1 then ' booking' else ' bookings' end from p where cardinality(p.missing) > 0 having count(*) > 0
    ) x where exists (select 1 from p) order by x.o;
  else
  return query
  with bk as ($b$, $a$  ) x order by x.cur, x.o;
$a$, $b$  ) x order by x.cur, x.o;
  end if;
$b$);

select pg_temp.swap(3641, 'public.md_company_report()', $a$'should', p.line_freight_should_inr)) from public._rks_profit(v_t) p), '[]'::jsonb) end)$a$,
  $b$'should', p.line_freight_should_inr)) from public._rks_profit(v_t) p), '[]'::jsonb) end)
   || case when public.is_rks_tenant(v_t) or not (public.feature_on(v_t, 'freight_profit') or public.kl_tenant(v_t) and public.feature_on(v_t, 'nv_profit')) then '{}'::jsonb else (
     -- 3641: another company, by its switches: freight by the RKS rule, NVOCC by the rule of 3640
     with n as materialized (select * from public._kl_nv_profit(v_t))
     select jsonb_build_object('profit_kinds', to_jsonb(array_remove(array[case when public.feature_on(v_t, 'freight_profit') then 'ff' end, case when public.kl_tenant(v_t) and public.feature_on(v_t, 'nv_profit') then 'nv' end], null)),
       'profit', coalesce((select jsonb_agg(z.j) from (
           select jsonb_build_object('ff', p.booking_id, 'terms', p.terms, 'sales', p.sales_inr, 'cost', p.cost_inr, 'margin', p.freight_margin_inr, 'profit', p.profit_inr, 'missing', to_jsonb(p.missing), 'line_fr', p.line_freight_inr, 'should', p.line_freight_should_inr) j
             from public._rks_profit(v_t) p where public.feature_on(v_t, 'freight_profit')
           union all
           select jsonb_build_object('ff', n.booking_id, 'nv', true, 'month', n.month, 'terms', n.terms, 'sales', n.income, 'cost', n.cost, 'margin', null, 'profit', n.profit, 'missing', to_jsonb(n.missing), 'line_fr', 0, 'should', null, 'parts', n.parts) from n where n.booking_id is not null) z), '[]'::jsonb),
       'profit_month', coalesce((select jsonb_agg(jsonb_build_object('what', n.booking_ref, 'month', n.month, 'inr', n.profit, 'open', cardinality(n.missing) > 0) order by n.month) from n where n.booking_id is null), '[]'::jsonb))) end$b$);

insert into public._functions_before (migration, signature, body) values (3641, '(done)', 'select 1');
notify pgrst, 'reload schema';
