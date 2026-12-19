-- Phase 10 fix (TEST S2): the year-end statement failed with 'column reference soa_id is ambiguous' (an OUT column clashed with a subquery column). Same function, every column qualified.
create or replace function public.soa_year_statement_data(p_agent uuid, p_fy text) returns table (month date, soa_id uuid, status text, opening numeric, soa_total numeric, giveback numeric, net_payable numeric, receipt_name text, receipt_at timestamptz)
language plpgsql stable security definer set search_path to 'public' as $fn$
declare v_y integer;
begin
  perform public.soa_admin();
  if p_fy !~ '^[0-9]{4}-[0-9]{2}$' then raise exception 'The financial year looks like 2026-27.' using errcode = 'restrict_violation'; end if;
  v_y := substr(p_fy, 1, 4)::int;
  return query
    select gs.mo::date, sm.id, coalesce(sm.status, 'No SOA'), case when sm.status = 'Completed' then sm.opening_balance end,
           case when sm.status = 'Completed' then (select coalesce(sum(sl.billed_usd) filter (where sl.kind = 'collection'), 0) - coalesce(sum(sl.billed_usd) filter (where sl.kind = 'expense'), 0) from public.soa_lines sl where sl.month_id = sm.id) end,
           case when sm.status = 'Completed' then (select coalesce(sum(g.owed_amount), 0) from public.soa_giveback g where g.soa_id = sm.id and g.dispute_status = 'Agreed') end,
           case when sm.status = 'Completed' then sm.net_payable end, case when sm.status = 'Completed' then sm.receipt_name end, case when sm.status = 'Completed' then sm.receipt_at end
      from generate_series(make_date(v_y, 4, 1), make_date(v_y + 1, 3, 1), interval '1 month') gs(mo)
      left join public.soa_months sm on sm.tenant_id = public.auth_tenant_id() and sm.agent_id = p_agent and sm.month = gs.mo::date
     order by 1;
end $fn$;

