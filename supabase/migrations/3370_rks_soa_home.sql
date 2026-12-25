-- 3370 (F160, 25 Dec 2026): the agents still to settle, for the "SOA to settle" card on the MD view's Home (Capt. Khurana and Seema).
-- One line per agent and month that is not settled: how many bookings, the rebate to invoice, the credits asked for, what is missing, and
-- whether the debit note is made. The figures are the ones of the SOA sheet itself (_rks_soa_build, SQL 3350): the approved copy once a month
-- is approved, the live sheet before that. Admins of RKS only (_rks_soa_admin refuses everyone else). It only reads.
-- A booking with its rates in rupees is not counted as one that needs a buy: the SOA adds up USD rates only and says so on the sheet.
-- Left out: settled months, months marked "nothing to settle", and months carried into a later approved SOA.
create or replace function public.rks_soa_home() returns jsonb language plpgsql stable security definer set search_path to 'public' as $function$
declare v_t uuid := public._rks_soa_admin(); v_now date := date_trunc('month', now() at time zone 'Asia/Kolkata')::date;
begin
  return coalesce((
    with want as (
      select b.agent_id, date_trunc('month', b.day)::date as month from public._rks_soa_bookings(v_t) b where b.left_out is null and date_trunc('month', b.day)::date <= v_now
      union select m.agent_id, m.month from public.soa_months m where m.tenant_id = v_t and m.month <= v_now),
    x as (
      select w.agent_id, a.name, w.month, m.id, m.status, m.sent_at,
             case when m.status in ('Finalised', 'Completed') and m.sheet_snapshot is not null then m.sheet_snapshot else public._rks_soa_build(v_t, w.agent_id, w.month) end as sheet
        from want w join public.agents a on a.id = w.agent_id and a.tenant_id = v_t and not coalesce(a.is_test, false)
        left join public.soa_months m on m.tenant_id = v_t and m.agent_id = w.agent_id and m.month = w.month
       where (m.id is null or (m.status <> 'Completed' and not m.carry_excluded
                               and not exists (select 1 from public.soa_months n where n.id = m.carried_to_soa_id and n.status in ('Finalised', 'Completed'))))
         and not exists (select 1 from public.soa_nothing_to_settle z where z.tenant_id = v_t and z.agent_id = w.agent_id and z.month = w.month))
    select jsonb_agg(jsonb_build_object('agent_id', x.agent_id, 'agent', x.name, 'month', x.month,
             'step', case when x.id is null then 'Not started' when x.status = 'Finalised' then case when x.sent_at is null then 'Approved' else 'Sent' end else 'Draft' end,
             'bookings', (x.sheet -> 'totals' ->> 'bookings')::int, 'rebate', (x.sheet -> 'totals' ->> 'rebate')::numeric, 'credits', (x.sheet -> 'totals' ->> 'credits')::numeric,
             'to_invoice', (x.sheet -> 'totals' ->> 'to_invoice')::numeric, 'net', (x.sheet -> 'totals' ->> 'net')::numeric,
             'no_terms', (select count(*) from jsonb_array_elements(x.sheet -> 'rows') r where r ->> 'terms' is null),
             'no_buy', (select count(*) from jsonb_array_elements(x.sheet -> 'rows') r where coalesce((r ->> 'buy')::numeric, 0) = 0 and coalesce((r ->> 'other_cur')::int, 0) = 0),
             'to_fix', (select count(*) from jsonb_array_elements(x.sheet -> 'rows') r where r ->> 'terms' is null or (coalesce((r ->> 'buy')::numeric, 0) = 0 and coalesce((r ->> 'other_cur')::int, 0) = 0)),
             'invoiced', exists (select 1 from public.soa_rebate_invoices i where i.month_id = x.id and i.status = 'Raised')) order by x.month, x.name) from x), '[]'::jsonb);
end $function$;
revoke all on function public.rks_soa_home() from public, anon;
grant execute on function public.rks_soa_home() to authenticated;
