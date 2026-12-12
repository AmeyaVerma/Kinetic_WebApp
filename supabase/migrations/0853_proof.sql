-- Read-only proof for 0853 (run from supabase/migrations with psql). Everything is rolled back.
-- Runs as a real RKS Admin on the 3 latest real RKS agent months that have bookings with agent rates: the statement rows, the
-- month total (the debit note), the rebate beside the profit engine's, a hand-typed extra charge, and the refusals.
begin;
\i 0850_fin_engine_rules.sql
\i 0851_fin_profit_engine.sql
\i 0853_agent_soa_from_bookings.sql

-- act as a real, active RKS Admin
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_admin
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role = 'admin' and p.status = 'Active' order by p.name limit 1;

-- 3 real RKS agent months: the latest three (agent, booking month) with at least one booking that has agent rates
create temp table pick on commit drop as
select s.agent_ref as agent_id, a.name as agent, date_trunc('month', (s.created_at at time zone 'Asia/Kolkata'))::date as month, count(distinct s.id) as bookings
  from public.ff_shipments s join public.agents a on a.id = s.agent_ref
 where public.is_rks_tenant(s.tenant_id) and s.deleted_at is null and not coalesce(s.is_test, false)
   and exists (select 1 from public.ff_agent_rates r where r.ff_shipment_id = s.id)
 group by 1, 2, 3 order by 3 desc, 4 desc limit 3;
select * from pick order by month desc, agent;

-- 1. The statement rows of each month (booking rows, paid-to-agent lines, extra charges)
select p.agent, p.month, x.line_no, x.row_kind, x.ref, x.sizes, x.containers, x.currency, x.buy, x.paid_to_line, x.rebate, x.paid_to_agent, x.debit_note, x.narration
  from pick p cross join lateral public.agent_soa_month(p.agent_id, p.month) x order by p.month desc, p.agent, x.line_no;

-- 2. The month total per currency: debit note = rebate + extra charges, net = debit note - paid to agent
select p.agent, p.month, t.* from pick p cross join lateral public.agent_soa_month_total(p.agent_id, p.month) t order by p.month desc, p.agent;
select case when bool_and(t.debit_note = t.rebate + t.extra_charges and t.net = t.debit_note - t.paid_to_agent) then 'PROOF OK: debit note = rebate + extra charges'
            else 'PROOF FAILED: totals do not add up' end as totals_check
  from pick p cross join lateral public.agent_soa_month_total(p.agent_id, p.month) t;

-- 3. Same rebate rule as the profit engine (R8): each USD booking row beside fin_booking_profit's estimated rebate
select x.ref, x.row_kind, x.currency, x.paid_to_line - x.buy as paid_less_buy, x.rebate as soa_rebate,
       (e.est_rebate ->> 'usd_part')::numeric as engine_rebate_usd,
       case when x.rebate = round((e.est_rebate ->> 'usd_part')::numeric, 2) then 'same' else 'DIFFERENT' end as check_
  from pick p cross join lateral public.agent_soa_month(p.agent_id, p.month) x
  cross join lateral public.fin_booking_profit(null, null, null, x.booking_id) e
 where x.row_kind in ('Booking', 'Prepaid booking') and x.currency = 'USD' order by x.ref;

-- 4. A hand-typed extra charge on the newest month raises the debit note by the same amount (or is refused once approved)
do $$
declare p record; before_ numeric; after_ numeric; st text;
begin
  select * into p from pick order by month desc, bookings desc limit 1;
  select m.status into st from public.soa_months m where m.agent_id = p.agent_id and m.month = p.month;
  select coalesce(sum(debit_note), 0) into before_ from public.agent_soa_month_total(p.agent_id, p.month) where currency = 'USD';
  begin
    insert into public.soa_agent_extras (tenant_id, agent_id, month, kind, narration, currency, amount)
    select a.tenant_id, a.id, p.month, 'Extra charge', 'Proof: courier charge', 'USD', 25 from public.agents a where a.id = p.agent_id;
    select coalesce(sum(debit_note), 0) into after_ from public.agent_soa_month_total(p.agent_id, p.month) where currency = 'USD';
    raise notice '%', case when after_ = before_ + 25 then format('PROOF OK: extra charge raised the debit note from %s to %s', before_, after_)
                           else format('PROOF FAILED: debit note %s -> %s', before_, after_) end;
  exception when restrict_violation then
    raise notice 'PROOF OK: month is % so the extra charge was refused: %', st, sqlerrm;
  end;
end $$;

-- 5. Refusals: a real RKS non-Admin, then no user; a debit-note link to something that is not a debit note; the grants
do $$ begin
  perform public.soa_link_debit_note(m.id, i.id) from public.soa_months m join public.invoices i on i.tenant_id = m.tenant_id and i.doc_kind = 'Tax Invoice'
   where m.agent_id in (select agent_id from pick) limit 1;
  raise notice 'PROOF FAILED (or no month/invoice to try): a tax invoice was linked as the debit note';
exception when check_violation then raise notice 'PROOF OK, a tax invoice is refused as the debit note: %', sqlerrm; end $$;
select set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true) as acting_as_rks_staff
  from public.memberships m join public.profiles p on p.id = m.user_id join public.tenants t on t.id = m.tenant_id
 where t.name ilike 'rks%' and m.role <> 'admin' and p.status = 'Active'
   and not exists (select 1 from public.memberships a where a.user_id = m.user_id and a.role = 'admin') order by p.name limit 1;
do $$ begin perform * from public.agent_soa_month((select agent_id from pick limit 1), (select month from pick limit 1)); raise notice 'PROOF FAILED: staff read the agent statement';
exception when insufficient_privilege then raise notice 'PROOF OK, staff refused: %', sqlerrm; end $$;
select count(*) as extras_staff_can_see from public.soa_agent_extras;
select set_config('request.jwt.claims', '', true) as no_user;
do $$ begin perform * from public.agent_soa_month_total((select agent_id from pick limit 1), (select month from pick limit 1)); raise notice 'PROOF FAILED: no user read the total';
exception when insufficient_privilege then raise notice 'PROOF OK, no user refused: %', sqlerrm; end $$;
select f as function, has_function_privilege('anon', f, 'execute') as anon_can, has_function_privilege('authenticated', f, 'execute') as signed_in_can
  from unnest(array['public.agent_soa_month(uuid, date)', 'public.agent_soa_month_total(uuid, date)', 'public.soa_link_debit_note(uuid, uuid)', 'public._soa_agent_tenant(uuid)']) f;

rollback;
