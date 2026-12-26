-- A second run stops here and changes nothing; 3544_undo.sql opens it again. Run each file as one transaction.
do $once$ begin if exists (select 1 from public._functions_before where migration = 3544 and signature = '(done)') then raise exception '3544 has already been run. Nothing was changed.'; end if; end $once$;
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
-- 3544 · Kinetic: agent money and port charges count in the month's profit and in what is owed (kagree b, d; D7 "count it like the rest", D8)
--
-- What, in kl_home_money (the month's money of the NVOCC reports, Admins only as before):
--   * our share of local charges, detention and other lines on the agents' statements counts as income; the agents' share, handling and commission count as cost.
--     Freight the agent collected is NOT added again: it is already in "Sell";
--   * port charges (our share, before tax) count as cost;
--   * a line belongs to the month its booking sails, like sell and buy; a line without a booking to the month of its statement;
--   * two new lines say what is open today: "Agents owe us" and "We owe agents", from the statements sent and not settled.
-- Only this one function changes. RKS and Fedrex cannot open it (kl_on).
-- Undo: 3544_undo.sql

create or replace function public._kl_agent_month_money(p_from date) returns table (cur text, income numeric, agent_share numeric, commission numeric)
language sql stable security definer set search_path to 'public' as $$
  select s.currency, sum(case when l.kind in ('local_charge', 'dnd_share', 'manual') then coalesce(l.kinetic_due, 0) else 0 end),
         sum(case when l.kind <> 'commission' then coalesce(l.agent_due, 0) else 0 end), sum(case when l.kind = 'commission' then coalesce(l.agent_due, 0) else 0 end)
    from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id left join public.bookings b on b.id = l.booking_id
   where s.tenant_id = public.auth_tenant_id() and not l.removed
     and date_trunc('month', case when l.booking_id is null then s.month::timestamp else coalesce(b.etd at time zone 'UTC', s.month::timestamp) end)::date = p_from
   group by 1 $$;
revoke all on function public._kl_agent_month_money(date) from public, anon, authenticated;
create or replace function public._kl_port_month_money(p_from date) returns table (cur text, cost numeric)
language sql stable security definer set search_path to 'public' as $$
  select i.currency, sum(l.amount) from public.kl_port_invoice_lines l join public.kl_port_invoices i on i.id = l.port_invoice_id join public.bookings b on b.id = l.booking_id
   where i.tenant_id = public.auth_tenant_id() and i.removed_at is null and date_trunc('month', coalesce(b.etd at time zone 'UTC', i.inv_date::timestamp))::date = p_from group by 1 $$;
revoke all on function public._kl_port_month_money(date) from public, anon, authenticated;

do $$
declare d text; a text; b text; i int; pair text[][] := array[
  [$a$  ), com as (
    select s.currency cur, sum(coalesce(l.agent_due, 0)) amt
      from public.kl_settlement_lines l join public.kl_settlements s on s.id = l.settlement_id
     where s.tenant_id = public.auth_tenant_id() and s.month = v_from and l.kind = 'commission' and not coalesce(l.removed, false)
     group by 1
  ), cur as (select ch.cur from ch union select com.cur from com)$a$,
   $b$  ), com as (select m.cur, m.commission amt, m.income inc, m.agent_share ag from public._kl_agent_month_money(v_from) m
  ), prt as (select m.cur, m.cost from public._kl_port_month_money(v_from) m
  ), cur as (select ch.cur from ch union select com.cur from com union select prt.cur from prt)$b$],
  [$a$    union all select c.cur, 5, 'Profit', coalesce(ch.sell, 0) - coalesce(ch.buy, 0) - coalesce(ch.rebate, 0) - coalesce(com.amt, 0)
      from cur c left join ch on ch.cur = c.cur left join com on com.cur = c.cur$a$,
   $b$    union all select c.cur, 5, 'Our share of agents'' collections', com.inc from cur c join com on com.cur = c.cur and com.inc <> 0
    union all select c.cur, 6, 'Agents'' share', com.ag from cur c join com on com.cur = c.cur and com.ag <> 0
    union all select c.cur, 7, 'Port charges (our containers)', prt.cost from cur c join prt on prt.cur = c.cur
    union all select c.cur, 8, 'Profit', coalesce(ch.sell, 0) - coalesce(ch.buy, 0) - coalesce(ch.rebate, 0) - coalesce(com.amt, 0) + coalesce(com.inc, 0) - coalesce(com.ag, 0) - coalesce(prt.cost, 0)
      from cur c left join ch on ch.cur = c.cur left join com on com.cur = c.cur left join prt on prt.cur = c.cur$b$],
  [$a$  ) x order by x.cur, x.o;
$a$, $b$  ) x order by x.cur, x.o;

  -- 3544: open today, whatever the month
  return query
  select 'agents', case when o.bal > 0 then 'Agents owe us' else 'We owe agents' end, o.cur, sum(abs(o.bal)), count(*)::text || case when count(*) = 1 then ' statement' else ' statements' end || ' not settled'
    from (select s.currency cur, public._kl_settlement_open(s.id) bal from public.kl_settlements s where s.tenant_id = public.auth_tenant_id() and s.status in ('sent', 'finalised')) o
   where o.bal <> 0 group by 2, 3 order by 2, 3;
$b$]];
begin
  select pg_get_functiondef('public.kl_home_money(date)'::regprocedure) into d;
  for i in 1 .. array_length(pair, 1) loop
    a := pair[i][1]; b := pair[i][2];
    if (length(d) - length(replace(d, a, ''))) / length(a) <> 1 then raise exception 'kl_home_money has changed (%): look at it again', i; end if;
    d := replace(d, a, b);
  end loop;
  execute d;
end $$;

insert into public._functions_before (migration, signature, body) values (3544, '(done)', 'select 1');
